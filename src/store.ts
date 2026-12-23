import { DEFAULT_SETTINGS, TTL, emptyMetadata, type CacheEntry, type RecordItem, type Settings, type Snapshot } from './types';
import { annualReviewsPdfTarget } from './core/urls';
export interface State { settings: Settings; snapshots: Snapshot[]; records: RecordItem[]; crossrefCache: Record<string, CacheEntry> }
let queue: Promise<unknown> = Promise.resolve();
// Before 0.1.10, Crossref fields (including a possible user override) were copied
// into page snapshots. Resolve these from the unexpired DOI entry at download time.
function restorePageFields(snapshot: Snapshot): Snapshot {
  const m = snapshot.metadata;
  if (m.sources?.title === 'Crossref' && snapshot.links.length === 1) {
    const target = annualReviewsPdfTarget(snapshot.links[0].url);
    if (target && target.page === snapshot.pageUrl && target.doi === m.doi) {
      snapshot.metadata = { ...emptyMetadata(), doi: m.doi, issues: m.issues };
      return snapshot;
    }
  }
  for (const field of ['journal', 'author', 'title', 'year'] as const) {
    if (m.sources?.[field]?.startsWith('Crossref')) {
      m[field] = '';
      delete m.sources[field];
    }
  }
  return snapshot;
}
function view(raw: Partial<State>) {
  return { settings: { ...DEFAULT_SETTINGS, ...raw.settings }, records: (raw.records || []).slice(0, 100) };
}
export async function readView(): Promise<Pick<State, 'settings' | 'records'>> {
  return view(await chrome.storage.local.get(['settings', 'records']) as Partial<State>);
}
export async function readState(): Promise<State> {
  const raw = await chrome.storage.local.get(['settings', 'snapshots', 'records', 'crossrefCache']) as Partial<State>;
  return {
    ...view(raw),
    snapshots: (raw.snapshots || []).filter((s: Snapshot) => Date.now() - s.capturedAt < TTL).slice(-150).map(restorePageFields),
    crossrefCache: Object.fromEntries(Object.entries(raw.crossrefCache || {}).filter(([, c]) => Date.now() - (c as CacheEntry).at < TTL)) as Record<string, CacheEntry>
  };
}
export function updateState(change: (state: State) => void): Promise<State> {
  const task = queue.then(async () => {
    const state = await readState(); change(state);
    state.records = state.records.slice(0, 100);
    state.snapshots = state.snapshots.filter(s => Date.now() - s.capturedAt < TTL).slice(-150);
    state.crossrefCache = Object.fromEntries(Object.entries(state.crossrefCache).sort((a, b) => b[1].at - a[1].at).slice(0, 150));
    await chrome.storage.local.set(state); return state;
  });
  queue = task.catch(() => {}); return task;
}
