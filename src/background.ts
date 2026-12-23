import { decide, bounded } from './core/decision';
import { needsReview } from './core/record-status';
import { unmatchedEvidence } from './core/evidence';
import { isPdf } from './core/match';
import { basename, parentPath, validateTemplate, filename } from './core/naming';
import { doiValue, urlKey, annualReviewsPdfTarget } from './core/urls';
import { readState, readView, updateState } from './store';
import { CROSSREF_ORIGIN, notifyOpenTabs, syncScripts } from './permissions';
import type { RecordItem, Snapshot, Settings } from './types';
import { emptyMetadata } from './types';
import { copernicusTarget, parsePublisherPage } from './core/publisher';

const lookups = new Map<string, Promise<unknown>>();
const publisherLookups = new Map<string, Promise<void>>();
let generation = 0;
let badgeVersion = 0;
let permissionQueue: Promise<unknown> = Promise.resolve();
function synchronize(inject = false, pause = false) {
  const epoch = generation;
  permissionQueue = permissionQueue.catch(() => {}).then(async () => {
    const { settings } = await readView();
    if (pause || !settings.enabled) await notifyOpenTabs('PAUSE_CAPTURE');
    // Keep registration in step with real permissions even if a concurrent clear
    // invalidated the prefetch. Never let that clear trigger a new capture.
    await syncScripts(inject, () => epoch === generation, settings.enabled);
    if (epoch !== generation || !settings.enabled) return;
    // PDF viewers cannot host our content script. Also warm PDFs already open when permission is granted.
    const tabs = await chrome.tabs.query({ url: ['https://acp.copernicus.org/articles/*', 'https://www.annualreviews.org/docserver/fulltext/*'] });
    if (epoch !== generation) return;
    for (const tab of tabs) if (tab.url && !tab.incognito) void preparePdf(tab.url).catch(() => {});
  });
  void permissionQueue.catch(console.error);
}
async function preparePdf(url: string): Promise<void> {
  const annual = annualReviewsPdfTarget(url);
  if (annual) {
    const epoch = generation;
    if (!await chrome.permissions.contains({ origins: [annual.origin + '/*'] })) return;
    const state = await readState();
    if (epoch !== generation || !state.settings.enabled) return;
    const existing = state.snapshots.find(s => s.metadata.doi === annual.doi);
    if (existing) {
      if (state.settings.crossref && !state.crossrefCache[annual.doi]) void warm(existing, epoch).catch(console.error);
      return;
    }
    const snapshot: Snapshot = {
      pageUrl: annual.page, canonicalUrl: annual.page, capturedAt: Date.now(),
      metadata: { ...emptyMetadata(), doi: annual.doi },
      links: [{ url: annual.pdf, kind: 'Article', label: '' }],
    };
    const saved = await updateState(s => {
      if (epoch === generation && s.settings.enabled && !s.snapshots.some(x => x.metadata.doi === annual.doi)) s.snapshots.push(snapshot);
    });
    const current = saved.snapshots.find(s => s.metadata.doi === annual.doi);
    if (current && epoch === generation) void warm(current, epoch).catch(console.error);
    return;
  }
  const target = copernicusTarget(url);
  if (!target) return;
  const epoch = generation;
  if (!await chrome.permissions.contains({ origins: ['https://acp.copernicus.org/*'] })) return;
  const state = await readState();
  if (epoch !== generation || !state.settings.enabled) return;
  const existing = state.snapshots.find(s => s.metadata.doi === target.doi && s.metadata.author && s.links.some(l => urlKey(l.url) === target.pdf));
  if (existing) {
    if (state.settings.crossref && !state.crossrefCache[target.doi]) void warm(existing, epoch).catch(console.error);
    return;
  }
  const pending = publisherLookups.get(target.page);
  if (pending) return pending;
  const task = (async () => {
    const response = await fetch(target.page, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`出版方元数据查询失败（${response.status}）`);
    const html = await response.text();
    if (html.length > 3_000_000) throw new Error('出版方页面过大');
    const snapshot = parsePublisherPage(html, url);
    if (epoch !== generation) return;
    await updateState(s => {
      if (epoch !== generation || !s.settings.enabled) return;
      s.snapshots = s.snapshots.filter(x => x.pageUrl !== snapshot.pageUrl); s.snapshots.push(snapshot);
    });
    if (epoch === generation) void warm(snapshot, epoch).catch(console.error);
  })();
  publisherLookups.set(target.page, task);
  try { await task; } finally { if (publisherLookups.get(target.page) === task) publisherLookups.delete(target.page); }
}
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  const url = change.url || tab.url;
  if (!tab.incognito && url && (change.url || change.status === 'complete')) void preparePdf(url).catch(() => {});
});
function excludedDownload(item: chrome.downloads.DownloadItem): boolean {
  return item.incognito || !!(item.byExtensionId && item.byExtensionId !== chrome.runtime.id);
}
chrome.downloads.onCreated.addListener(item => {
  if (!excludedDownload(item) && isPdf(item)) void preparePdf(item.finalUrl || item.url).catch(() => {});
});
async function badge() {
  const version = ++badgeVersion;
  const { records } = await readView();
  const count = records.filter(needsReview).length;
  if (version !== badgeVersion) return;
  await chrome.action.setBadgeBackgroundColor({ color: '#b05c25' });
  if (version === badgeVersion) await chrome.action.setBadgeText({ text: count ? String(count) : '' });
}
async function warm(snapshot: Snapshot, epoch: number) {
  const state = await readState(), doi = snapshot.metadata.doi;
  if (epoch !== generation || !state.settings.enabled) return;
  const setNote = async (note: string) => updateState(s => {
    if (epoch !== generation) return;
    const current = s.snapshots.find(x => x.pageUrl === snapshot.pageUrl && x.capturedAt === snapshot.capturedAt);
    if (current) current.lookupNote = note;
  });
  if (!doi || doiValue(doi) !== doi) { await setNote('页面未提取到可靠 DOI，无法进行 Crossref 补查'); return; }
  if (!state.settings.crossref) { await setNote('Crossref 补查未开启，请在设置中开启后刷新文章页'); return; }
  if (!await chrome.permissions.contains({ origins: [CROSSREF_ORIGIN] })) {
    await setNote('Crossref 尚未授权，请在设置中授权 DOI 补查后刷新文章页'); return;
  }
  if (epoch !== generation || !await chrome.permissions.contains({ origins: [new URL(snapshot.pageUrl).origin + '/*'] })) return;
  if (state.crossrefCache[doi]) {
    if (snapshot.lookupNote) await setNote('');
    return;
  }
  await setNote('Crossref 正在补查，请稍候再下载');
  if (epoch !== generation) return;
  let note = '', data: unknown;
  let lookup = lookups.get(doi);
  if (!lookup) {
    lookup = (async () => {
      const response = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(6000)
      });
      if (!response.ok) throw new Error(response.status === 429 ? 'Crossref 限流，稍后刷新文章页重试' : `Crossref 查询失败（${response.status}）`);
      const body = await response.json();
      if (!body.message || doiValue(body.message.DOI || '') !== doi) throw new Error('Crossref DOI 核对失败');
      // Persist only bibliographic fields; never the full API response or PDF links.
      const keys = ['DOI', 'type', 'title', 'author', 'container-title', 'short-container-title', 'ISSN', 'volume', 'issue', 'published-print', 'published-online'];
      const fields = Object.fromEntries(keys.filter(k => k in body.message).map(k => [k, body.message[k]]));
      // Only the family name of the first author is needed by mergeCrossref.
      if ('author' in fields) {
        const family = fields.author?.[0]?.family;
        fields.author = typeof family === 'string' ? [{ family }] : [];
      }
      return fields;
    })();
    lookups.set(doi, lookup);
    void lookup.finally(() => { if (lookups.get(doi) === lookup) lookups.delete(doi); }).catch(() => {});
  }
  try { data = await lookup; } catch (error) { note = (error as Error).name === 'TimeoutError' ? 'Crossref 查询超时，可刷新文章页重试' : (error as Error).message; }
  if (epoch !== generation) return;
  await updateState(s => {
    if (epoch !== generation || !s.settings.crossref || !s.settings.enabled) return;
    if (data && !s.crossrefCache[doi]) s.crossrefCache[doi] = { at: Date.now(), data };
    const current = s.snapshots.find(x => x.pageUrl === snapshot.pageUrl && x.capturedAt === snapshot.capturedAt);
    if (current) current.lookupNote = note;
  });
}
async function acceptSnapshot(raw: unknown, sender: chrome.runtime.MessageSender) {
  const epoch = generation;
  if (!sender.tab || sender.tab.incognito || sender.frameId !== 0 || !sender.url || !/^https?:/.test(sender.url)) return;
  if (JSON.stringify(raw).length > 160000) return;
  const snapshot = raw as Snapshot;
  if (!snapshot?.metadata || !Array.isArray(snapshot.links) || snapshot.links.length > 250 || urlKey(snapshot.pageUrl) !== urlKey(sender.url)) return;
  if (!await chrome.permissions.contains({ origins: [new URL(sender.url).origin + '/*'] })) return;
  if (epoch !== generation) return;
  const saved = await updateState(s => {
    if (epoch !== generation || !s.settings.enabled) return;
    snapshot.capturedAt = Date.now();
    s.snapshots = s.snapshots.filter(x => x.pageUrl !== snapshot.pageUrl);
    s.snapshots.push(snapshot);
  });
  if (epoch !== generation || !saved.snapshots.includes(snapshot)) return false;
  void warm(snapshot, epoch).catch(console.error);
  return true;
}
const updates = new Map<number, symbol>();
async function refreshRecord(id: number) {
  const revision = Symbol();
  updates.set(id, revision);
  try { await applyDownloadState(id, revision); }
  finally { if (updates.get(id) === revision) updates.delete(id); }
}
async function applyDownloadState(id: number, revision: symbol) {
  const record = (await readView()).records.find(r => r.id === id);
  if (!record) return;
  const [item] = await chrome.downloads.search({ id });
  if (!item || excludedDownload(item)) return;
  await updateState(s => {
    const r = s.records.find(x => x.id === id && x.createdAt === record.createdAt);
    if (!r || updates.get(id) !== revision) return;
    if (r.resolution === 'kept' && r.actual !== item.filename) delete r.resolution;
    r.actual = item.filename;
    r.state = item.state === 'in_progress' ? 'progress' : item.state;
    r.downloadError = item.error;
    if (r.state === 'complete' && r.proposed) {
      const actual = basename(item.filename);
      const expected = r.proposed.slice(0, -4);
      const withoutNumber = actual.replace(/ \(\d+\)(?=\.pdf$)/i, '');
      r.nameMismatch = actual !== r.proposed && withoutNumber !== expected + '.pdf';
    }
  });
  await badge();
}
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (excludedDownload(item) || !isPdf(item)) { suggest(); return; }
  const evidence = unmatchedEvidence(item);
  const fallback = (): RecordItem => ({ ...evidence, cause: evidence.cause === 'ordinary' ? 'ordinary' : 'timeout', id: item.id, createdAt: Date.now(), original: item.filename, state: 'progress', reason: copernicusTarget(item.finalUrl || item.url) ? '出版方元数据仍在准备中。请先打开文章页，或稍候重新下载；本次保留原名' : '命名处理超时或暂不可用，已保留原名', kind: 'Unknown', label: '' });
  const epoch = generation;
  const operation = (async () => {
    await preparePdf(item.finalUrl || item.url).catch(() => {});
    const state = await readState();
    const initial = await decide(item, state.settings, state.snapshots, state.crossrefCache);
    // A page lookup may still be running when the user clicks PDF. Reconcile only
    // the already-matched article, never an active tab or a guessed DOI.
    if (initial && !initial.proposed && initial.metadata?.doi) {
      const snapshot = state.snapshots.find(s => s.pageUrl === initial.pageUrl && s.metadata.doi === initial.metadata?.doi);
      if (snapshot) {
        // Leave room for storage/decision within the outer 1900 ms deadline.
        await bounded(warm(snapshot, epoch).catch(() => {}), () => undefined, 1200);
        const refreshed = await readState();
        return decide(item, refreshed.settings, refreshed.snapshots, refreshed.crossrefCache);
      }
    }
    if (initial?.cause === 'unmatched' && initial.site) {
      const granted = await chrome.permissions.contains({ origins: ['https://' + initial.site + '/*'] });
      if (!granted) {
        initial.cause = 'permission';
        initial.reason = initial.site + ' 尚未授权。授权后请刷新文章页，已下载的文件保持原名。';
      } else {
        initial.reason = '未获取到对应论文。请打开或刷新文章页，核对后可手动补全。';
      }
    }
    return initial;
  })().catch(() => fallback());
  void bounded(operation, fallback).then(record => {
    // Always release the browser before persisting history.
    if (epoch === generation && record?.proposed) suggest({ filename: record.proposed, conflictAction: 'uniquify' }); else suggest();
    if (!record || epoch !== generation) return;
    void updateState(s => { if (epoch === generation) s.records = [record, ...s.records.filter(r => r.id !== record.id)]; })
      .then(() => refreshRecord(record.id)).catch(console.error);
  });
  return true;
});
chrome.downloads.onChanged.addListener(delta => {
  if (delta.state || delta.filename || delta.error) void refreshRecord(delta.id).catch(console.error);
});
function validateSettings(patch: Partial<Settings>) {
  if (!patch || Object.keys(patch).some(k => !['enabled','crossref','abbreviations','namingTemplate'].includes(k)))
    throw new Error('未知设置');
  for (const key of ['enabled', 'crossref'] as const)
    if (key in patch && typeof patch[key] !== 'boolean') throw new Error('开关状态无效');
  if ('namingTemplate' in patch) validateTemplate(patch.namingTemplate);
  if ('abbreviations' in patch && (!patch.abbreviations || typeof patch.abbreviations !== 'object' ||
    Array.isArray(patch.abbreviations) || Object.entries(patch.abbreviations).some(([k,v]) =>
      !k.trim() || k.length > 300 || typeof v !== 'string' || !v.trim() || v.length > 150 || /[<>:"/\\|?*\x00-\x1f]/.test(v))))
    throw new Error('请检查期刊缩写格式');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'SNAPSHOT') {
    void acceptSnapshot(message.snapshot, sender).then(accepted => respond({ ok: !!accepted })).catch(() => respond({ ok: false })); return true;
  }
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  const run = async () => {
    switch (message.type) {
      case 'GET_STATE': return await readState();
      case 'GET_VIEW': return await readView();
      case 'SETTINGS': {
        const patch: Partial<Settings> = message.settings;
        validateSettings(patch);
        let resync = false;
        await updateState(s => {
          resync = (patch.enabled === true && !s.settings.enabled) ||
            (patch.crossref === true && !s.settings.crossref);
          s.settings = { ...s.settings, ...patch };
        });
        if (patch.enabled === false || patch.crossref === false) invalidatePending();
        if (patch.enabled === false) synchronize(false, true);
        else if (resync) synchronize(true);
        return { ok: true };
      }
      case 'KEEP_NAME':
      case 'SAVE_DRAFT': {
        const epoch = generation;
        if (message.type === 'SAVE_DRAFT') {
          if (!['Article','SI','PeerReview'].includes(message.draft?.kind)) throw new Error('请确认文件类型');
          const previous = (await readView()).records.find(r => r.id === message.id && r.createdAt === message.createdAt);
          if (!previous || previous.state !== 'complete') throw new Error('记录已失效，请刷新');
          const verified = await filename(message.draft, parentPath(previous.actual || previous.original), message.template);
          if (verified !== message.copiedName) throw new Error('名称已变化，请重新核对');
        }
        await updateState(s => {
          const record = s.records.find(r => r.id === message.id && r.createdAt === message.createdAt);
          if (epoch !== generation || !record || record.state !== 'complete') throw new Error('记录已失效，请刷新');
          if (message.type === 'KEEP_NAME') {
            if (!record.nameMismatch || message.actual !== record.actual) throw new Error('请重新核对实际名称');
            record.resolution = 'kept';
          } else {
            record.draft = message.draft;
            record.copiedName = message.copiedName;
            record.resolution = 'copied';
          }
        });
        await badge();
        return { ok: true };
      }
      case 'CLEAR':
        invalidatePending();
        await updateState(s => { s.snapshots = []; s.records = []; s.crossrefCache = {}; });
        await notifyOpenTabs('CLEAR_CAPTURE');
        await badge(); return { ok: true };
      case 'SYNC': synchronize(true); await permissionQueue; return { ok: true };
      default: throw new Error('未知操作');
    }
  };
  void run().then(respond).catch(error => respond({ error: (error as Error).message })); return true;
});
chrome.permissions.onAdded.addListener(() => synchronize(true));
function invalidatePending() {
  generation++;
  lookups.clear();
  publisherLookups.clear();
}
chrome.permissions.onRemoved.addListener(() => {
  invalidatePending();
  void updateState(s => { s.snapshots = []; s.crossrefCache = {}; }).catch(console.error);
  synchronize(true, true);
});
chrome.runtime.onInstalled.addListener(details => {
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  synchronize(true);
  if (details.reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => {
  synchronize();
  void readState().then(s => Promise.allSettled(s.records.filter(r => r.state === 'progress').map(r => refreshRecord(r.id))));
});
void updateState(() => {}).then(badge).catch(console.error);
