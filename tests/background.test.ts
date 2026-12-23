import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as pathResolve } from 'node:path';
import { DEFAULT_SETTINGS, emptyMetadata, TTL, type RecordItem, type Snapshot } from '../src/types';
let data: Record<string, any>;
let listeners: Record<string, (...args: any[]) => any>;
let downloads: Record<number, any>;
const event = (name: string) => ({ addListener: (fn: (...args: any[]) => any) => listeners[name] = fn });
async function settle() { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0)); }
async function message(type: string, fields = {}) {
  return new Promise<any>(resolve => listeners.message({ type, ...fields }, { id: 'test', url: 'chrome-extension://test/options.html' }, resolve));
}
function sendSnapshot(s: Snapshot) {
  return new Promise(resolve => listeners.message({ type: 'SNAPSHOT', snapshot: s },
    { id: 'test', frameId: 0, tab: { id: 1 }, url: s.pageUrl }, resolve));
}
function snapshot(): Snapshot {
  return { pageUrl: 'https://www.nature.com/articles/test', canonicalUrl: 'https://www.nature.com/articles/test', capturedAt: Date.now(), links: [{ url: 'https://www.nature.com/articles/test.pdf', kind: 'Article', label: '' }], metadata: { ...emptyMetadata(), journal: 'Nature', journalFull: 'Nature', year: '2026', title: 'Test paper', author: 'Zhu' } };
}
function download(id: number) {
  downloads[id] = { id, url: snapshot().links[0].url, finalUrl: snapshot().links[0].url, filename: 'C:\\Downloads\\paper.pdf', mime: 'application/pdf', referrer: snapshot().pageUrl, state: 'in_progress' };
  return downloads[id];
}
beforeEach(async () => {
  vi.resetModules(); data = { settings: { ...DEFAULT_SETTINGS, crossref: false }, snapshots: [snapshot()], records: [] }; downloads = {}; listeners = {};
  vi.stubGlobal('chrome', {
    storage: { local: { get: async () => structuredClone(data), set: async (next: unknown) => { Object.assign(data, structuredClone(next)); }, setAccessLevel: vi.fn(async () => {}) } },
    runtime: { id: 'test', getURL: (s: string) => 'chrome-extension://test/' + s, onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed'), openOptionsPage: vi.fn() },
    downloads: { onCreated: event('created'), onDeterminingFilename: event('determine'), onChanged: event('changed'), search: async ({ id }: { id: number }) => downloads[id] ? [structuredClone(downloads[id])] : [] },
    permissions: { getAll: async () => ({ origins: ['https://www.nature.com/*'] }), contains: vi.fn(async () => true), onAdded: event('grant'), onRemoved: event('revoke') },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: vi.fn(), registerContentScripts: vi.fn(), executeScript: vi.fn() },
    tabs: { query: async () => [], onUpdated: event('tabUpdated') }, action: { setBadgeBackgroundColor: vi.fn(), setBadgeText: vi.fn() }
  });
  await import('../src/background'); await settle();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('MV3 download and storage lifecycle', () => {
  it('requests exact DOI on open, shares in-flight work and rechecks only after expiration', async () => {
    data.settings.crossref = true;
    const s = snapshot(), doi = '10.1038/test';
    s.metadata.doi = doi;
    const fetches: ((result: unknown) => void)[] = [];
    const lookup = vi.fn(() => new Promise(resolve => fetches.push(resolve)));
    vi.stubGlobal('fetch', lookup);
    const result = { ok:true, json:async()=>({message:{DOI:doi,title:['Test paper'],URL:'discard',abstract:'discard'}}) };
    await Promise.all([sendSnapshot(s),sendSnapshot(structuredClone(s))]);
    await settle();
    expect(fetches).toHaveLength(1);
    expect(lookup).toHaveBeenCalledWith('https://api.crossref.org/works/10.1038%2Ftest',
      expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'}));
    expect(data.records).toHaveLength(0);
    fetches[0](result);
    await settle();
    expect(data.crossrefCache[doi].data).toEqual({DOI:doi,title:['Test paper']});
    const at = data.crossrefCache[doi].at;
    await sendSnapshot(structuredClone(s));
    await settle();
    expect(data.crossrefCache[doi].at).toBe(at);
    expect(fetches).toHaveLength(1);
    data.crossrefCache[doi].at = Date.now() - TTL - 1;
    await sendSnapshot(structuredClone(s));
    await settle();
    expect(fetches).toHaveLength(2);
    fetches[1](result);
    await settle();
    expect(data.crossrefCache[doi].at).toBeGreaterThan(at);
  });
  it.each(['enabled','crossref'] as const)('discards a late response when disabling %s', async flag => {
    data.settings.crossref = true;
    const s = snapshot();
    s.metadata.doi = '10.1038/test';
    let release!: (result:unknown)=>void;
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(r=>{release=r;})));
    expect(await sendSnapshot(s)).toEqual({ok:true});
    await settle();
    await message('SETTINGS',{settings:{[flag]:false}});
    release({ok:true,json:async()=>({message:{DOI:s.metadata.doi}})});
    await settle();
    expect(data.crossrefCache).toEqual({});
    if (flag==='enabled') expect(await sendSnapshot(s)).toEqual({ok:false});
  });
  it.each(['429','mismatched DOI'] as const)('rejects %s without saving remote data', async failure => {
    data.settings.crossref = true;
    const s = snapshot();
    s.metadata.doi = '10.1038/test';
    vi.stubGlobal('fetch',vi.fn(async()=>failure==='429'?{ok:false,status:429}:
      {ok:true,json:async()=>({message:{DOI:'10.1038/other',author:[{family:'Wrong'}]}})}));
    await sendSnapshot(s); await settle();
    expect(data.crossrefCache).toEqual({});
    expect(data.snapshots[0].lookupNote).toContain(failure==='429'?'限流':'DOI 核对失败');
    expect(data.snapshots[0].metadata.author).toBe('Zhu');
  });
  it('reinjects still-authorized sites after revocation without broadening website access', async () => {
    const nature = snapshot();
    const call = vi.fn(async()=>{});
    Object.assign(chrome.tabs,{query:async (options:{url?:string[]})=>options.url?.includes('https://www.nature.com/*')?[{id:3,url:nature.pageUrl}]:[],sendMessage:call});
    Object.assign(chrome.permissions,{contains:async (p:{origins:string[]})=>p.origins.every(x=>x==='https://www.nature.com/*')});
    listeners.revoke({origins:['https://acp.copernicus.org/*']});
    await settle();
    expect(chrome.scripting.registerContentScripts).toHaveBeenCalledWith([expect.objectContaining({matches:['https://www.nature.com/*']})]);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({target:{tabId:3},files:['content.js']});
    expect(await sendSnapshot(nature)).toEqual({ok:true});
    const unauthorized = {...nature,pageUrl:'https://acp.copernicus.org/articles/26/14303/2026/'};
    expect(await sendSnapshot(unauthorized)).toEqual({ok:false});
    expect(data.snapshots).toHaveLength(1);
    const callback = vi.fn(); listeners.determine(download(10),callback); await settle();
    expect(callback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({filename:'Nature - 2026 - Zhu - Test paper.pdf'}));
  });
  it('distinguishes inaccessible AMS paper routes from arbitrary ordinary PDF downloads', async () => {
    data.snapshots = [];
    Object.assign(chrome.permissions,{contains:async()=>false});
    const url = 'https://journals.ametsoc.org/downloadpdf/view/journals/apme/42/9/1520-0450_2003_042_1273_pacoau_2.0.co_2.pdf';
    const cb = vi.fn(), d = Object.assign(download(1),{url,finalUrl:url,referrer:'',state:'complete'});
    listeners.determine(d,cb); await settle();
    expect(data.records[0].cause).toBe('permission');
    expect(data.records[0].site).toBe('journals.ametsoc.org');
    expect(data.records[0].pageUrl).toBeUndefined();
    expect(cb).toHaveBeenCalledExactlyOnceWith();
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({text:'1'});
    Object.assign(chrome.permissions,{contains:async()=>true});
    listeners.determine(Object.assign(download(2),{url,finalUrl:url,referrer:'',state:'complete'}),cb);
    await settle();
    expect(data.records[0].cause).toBe('unmatched');
    expect(data.records[0].reason).not.toContain('尚未授权');
  });
  it('releases exactly at 1900 ms with storage blocked, and ignores completion afterwards', async () => {
    vi.useFakeTimers();
    try {
      let release!: (value:unknown)=>void;
      const original = chrome.storage.local.get;
      Object.assign(chrome.storage.local,{get:()=>new Promise(resolve=>{release=resolve;})});
      const suggest = vi.fn();
      listeners.determine(download(1),suggest);
      await vi.advanceTimersByTimeAsync(1899);
      expect(suggest).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(suggest).toHaveBeenCalledExactlyOnceWith();
      Object.assign(chrome.storage.local,{get:original});
      release(structuredClone(data));
      await vi.advanceTimersByTimeAsync(7000);
      expect(suggest).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it('releases after 1200 ms on a matched DOI, never revises the completed suggestion', async () => {
    vi.useFakeTimers();
    try {
      data.settings.crossref = true;
      const s = snapshot(); s.metadata.doi = '10.1038/test'; s.metadata.author = ''; data.snapshots = [s];
      let release!: (result: unknown)=>void;
      vi.stubGlobal('fetch',vi.fn(()=>new Promise(resolve=>{release=resolve;})));
      const cb = vi.fn(); listeners.determine(download(1),cb);
      await vi.advanceTimersByTimeAsync(1199);
      expect(cb).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(cb).toHaveBeenCalledExactlyOnceWith();
      release({ok:true,json:async()=>({message:{DOI:s.metadata.doi,author:[{family:'Late'}]}})});
      await vi.advanceTimersByTimeAsync(7000);
      expect(cb).toHaveBeenCalledTimes(1);
      expect(data.records[0].proposed).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });
  it('rejects stale confirmations, even for a recycled download ID, and never recreates cleared history', async () => {
    const r:RecordItem = {id:9,createdAt:9,original:'a.pdf',actual:'a.pdf',state:'complete',kind:'Article',label:'',reason:'',nameMismatch:true};
    data.records=[r];
    const draft = {...snapshot().metadata,kind:'Article',label:''};
    expect((await message('KEEP_NAME',{id:r.id,createdAt:9,actual:'wrong.pdf'})).error).toBeDefined();
    expect((await message('SAVE_DRAFT',{id:r.id,createdAt:8,draft})).error).toBeDefined();
    expect((await message('KEEP_NAME',{id:r.id,createdAt:9,actual:'a.pdf'})).ok).toBe(true);
    expect(data.records[0].resolution).toBe('kept');
    await message('CLEAR');
    expect((await message('SAVE_DRAFT',{id:r.id,createdAt:9,draft})).error).toBeDefined();
    expect(data.records).toHaveLength(0);
  });
  it('keeps 0.1.10 fields on repeated reads and omits page/DOI caches in the popup', async () => {
    const draft = {journal:'Nature',year:'2026',author:'Zhu',title:'Test paper',kind:'Article',label:''};
    data.settings = {enabled:false,crossref:false,abbreviations:{Nature:'Nat'}};
    data.records = [{id:50,state:'complete',actual:'original.pdf',draft}];
    const a = await message('GET_VIEW'), b = await message('GET_VIEW');
    expect(a).toEqual(b);
    expect(a).toEqual({settings:{...DEFAULT_SETTINGS,...data.settings},records:data.records});
  });
  it.each(['clear', 'revoke'])('discards a page waiting for permission during %s', async action => {
    data.settings.crossref = true;
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const s = snapshot(); s.metadata.doi = '10.1038/test';
    let release!: (ok: boolean) => void;
    vi.mocked(chrome.permissions.contains as (p: chrome.permissions.Permissions) => Promise<boolean>)
      .mockImplementationOnce(() => new Promise<boolean>(resolve => { release = resolve; }));
    const pending = sendSnapshot(s);
    if (action === 'clear') await message('CLEAR'); else listeners.revoke();
    release(true); await pending; await settle();
    expect(data.snapshots).toEqual([]); expect(data.crossrefCache).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('isolates same-DOI requests made before and after CLEAR', async () => {
    data.settings.crossref = true;
    const s = snapshot(); s.metadata.doi = '10.1038/test';
    const releases: ((result: unknown) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => releases.push(r))));
    await sendSnapshot(s); await settle(); await message('CLEAR');
    await sendSnapshot(structuredClone(s)); await settle();
    expect(releases).toHaveLength(2);
    const result = (title: string) => ({ ok: true, json: async () => ({ message: { DOI: s.metadata.doi, title: [title] } }) });
    releases[0](result('old')); await settle();
    expect(data.crossrefCache).toEqual({});
    releases[1](result('fresh')); await settle();
    expect(data.crossrefCache[s.metadata.doi].data.title).toEqual(['fresh']);
  });
  it.each([{ byExtensionId: 'other' }, { incognito: true }, { mime: 'text/html' }])('skips prefetch for excluded downloads %j', async override => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    data.settings.crossref = true; data.snapshots = [];
    for (const url of ['https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026.pdf',
      'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf']) {
      listeners.created({ ...download(1), url, finalUrl: url, ...override });
    }
    await settle(); expect(fetchMock).not.toHaveBeenCalled(); expect(data.snapshots).toEqual([]);
  });
  it.each(['empty', 'legacy'])('uses the full Annual Reviews page after a %s direct PDF placeholder, without Crossref', async variant => {
    const doi = '10.1146/annurev-fluid-010816-060231';
    const url = 'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf';
    data.snapshots = []; listeners.created({ ...download(1), url, finalUrl: url }); await settle();
    expect(data.snapshots[0].metadata.title).toBe('');
    if (variant === 'legacy') {
      Object.assign(data.snapshots[0].metadata, { title: 'Earlier title', journalFull: 'Annual Review of Fluid Mechanics',
        volume: '49', author: 'Mellado', sources: { title: 'Crossref', author: 'Crossref author.family' } });
    }
    const s = snapshot();
    s.canonicalUrl = 'https://www.annualreviews.org/content/journals/' + doi;
    s.pageUrl = s.canonicalUrl + '?view=full'; s.links[0].url = url;
    Object.assign(s.metadata, { doi, journal: '', journalFull: 'Annual Review of Fluid Mechanics', year: '2017',
      author: 'Mellado', title: 'Cloud-Top Entrainment in Stratocumulus Clouds' });
    await sendSnapshot(s); await settle();
    const cb = vi.fn();
    listeners.determine({ ...download(1), url, finalUrl: url, referrer: s.pageUrl }, cb); await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ filename: expect.stringContaining('AROFM - 2017 - Mellado') }));
  });
  it('recovers the source abbreviation from a 0.1.9 merged snapshot without rewriting history', async () => {
    const s = snapshot(), doi = '10.1000/test';
    Object.assign(s.metadata, { doi, journal: 'Old', journalFull: 'Example Journal', sources: { journal: 'Crossref 期刊缩写' } });
    data.settings.crossref = true; data.settings.abbreviations = { 'Example Journal': 'Old' };
    data.snapshots = [s];
    data.records = [{ id: 77, metadata: structuredClone(s.metadata), draft: { journal: 'My draft' } }];
    data.crossrefCache = { [doi]: { at: Date.now(), data: { DOI: doi, 'short-container-title': ['Ex. J.'] } } };
    await message('SETTINGS', { settings: { abbreviations: {} } });
    listeners.determine(download(1), vi.fn()); await settle();
    expect(data.records[0].proposed).toMatch(/^Ex J - /);
    expect(data.records[1].metadata.journal).toBe('Old');
    expect(data.records[1].draft.journal).toBe('My draft');
  });
  it('applies the current override only to new records and never extends a Crossref hit', async () => {
    const s = snapshot(), doi = '10.1038/test', at = Date.now() - TTL + 60000;
    Object.assign(s.metadata, { doi, journal: '', journalFull: 'Example Journal', author: '' });
    data.settings.crossref = true; data.settings.abbreviations = { 'Example Journal': 'Old' };
    data.crossrefCache = { [doi]: { at, data: { DOI: doi, 'short-container-title': ['Ex. J.'], author: [{ family: 'Zhu' }] } } };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ message: {
      DOI: doi, 'short-container-title': ['New J'], author: [{ family: 'Li' }]
    } }) });
    vi.stubGlobal('fetch', fetchMock);
    await sendSnapshot(s); await settle();
    listeners.determine(download(1), vi.fn()); await settle();
    expect(data.records[0].metadata.sources.journal).toContain('用户设置');
    await message('SETTINGS', { settings: { abbreviations: {} } });
    listeners.determine(download(2), vi.fn()); await settle();
    expect(data.records[1].proposed).toMatch(/^Old - 2026 - Zhu/);
    expect(data.records[0].proposed).toMatch(/^Ex J - 2026 - Zhu/);
    expect(data.snapshots[0].metadata.author).toBe('');
    expect(data.crossrefCache[doi].at).toBe(at); expect(fetchMock).not.toHaveBeenCalled();
    data.crossrefCache[doi].at = Date.now() - TTL;
    listeners.determine(download(3), vi.fn()); await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.records[0].proposed).toMatch(/^New J - 2026 - Li/);
    expect(data.crossrefCache[doi].at).toBeGreaterThan(at);
  });
  it('names an authorized direct Annual Reviews PDF using only its exact DOI query', async () => {
    data.snapshots = []; data.settings.crossref = true;
    const doi = '10.1146/annurev-fluid-010816-060231';
    const url = 'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf?expires=1&id=test&accname=guest&checksum=private-test-token';
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ message: {
      DOI: doi, type: 'journal-article', title: ['Cloud-Top Entrainment in Stratocumulus Clouds'],
      author: [{ family: 'Mellado' }], 'container-title': ['Annual Review of Fluid Mechanics'],
      'short-container-title': ['Annu. Rev. Fluid Mech.'], volume: '49', 'published-print': { 'date-parts': [[2017, 1]] },
    } }) }); vi.stubGlobal('fetch', fetchMock);
    const d = Object.assign(download(1), { url, finalUrl: url, referrer: '' });
    const cb = vi.fn(); listeners.determine(d, cb); await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith({ filename: 'Annu Rev Fluid Mech - 2017 - Mellado - Cloud-Top Entrainment in Stratocumulus Clouds.pdf', conflictAction: 'uniquify' });
    expect(fetchMock).toHaveBeenCalledWith('https://api.crossref.org/works/10.1146%2Fannurev-fluid-010816-060231', expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
    expect(JSON.stringify(data)).not.toContain('private-test-token');
  });
  it.each(['site', 'crossref'] as const)('does not fetch Annual Reviews metadata without %s authorization', async missing => {
    data.snapshots = []; data.settings.crossref = true;
    vi.mocked(chrome.permissions.contains as (permissions: chrome.permissions.Permissions) => Promise<boolean>)
      .mockImplementation(async p => !p.origins?.includes(missing === 'site' ? 'https://www.annualreviews.org/*' : 'https://api.crossref.org/*'));
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const url = 'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf';
    const d = Object.assign(download(1), { url, finalUrl: url, referrer: '' });
    const cb = vi.fn(); listeners.determine(d, cb); await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith(); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('waits briefly for exact DOI metadata when download races the page lookup', async () => {
    data.settings.crossref = true;
    const s = snapshot();
    const stem = 'apme/42/9/1520-0450_2003_042_1273_pacoau_2.0.co_2';
    s.pageUrl = s.canonicalUrl = `https://journals.ametsoc.org/view/journals/${stem}.xml`;
    s.links = [{ url: `https://journals.ametsoc.org/downloadpdf/view/journals/${stem}.pdf`, kind: 'Article', label: '' }];
    Object.assign(s.metadata, { doi: '10.1175/1520-0450(2003)042<1273:pacoau>2.0.co;2', journal: '', journalFull: 'Journal of Applied Meteorology', author: '', year: '2003', title: "Patterns and Causes of Atlanta's Urban Heat Island–Initiated Precipitation" });
    data.snapshots = [s];
    let complete!: (value: unknown) => void;
    const fetchMock = vi.fn(() => new Promise(resolve => { complete = resolve; })); vi.stubGlobal('fetch', fetchMock);
    const item = Object.assign(download(1), { url: s.links[0].url, finalUrl: s.links[0].url, referrer: s.pageUrl });
    const cb = vi.fn(); listeners.determine(item, cb); await settle();
    expect(cb).not.toHaveBeenCalled();
    complete({ ok: true, json: async () => ({ message: { DOI: s.metadata.doi, type: 'journal-article', title: [s.metadata.title], author: [{ family: 'Dixon' }], 'container-title': ['Journal of Applied Meteorology'], 'short-container-title': ['J. Appl. Meteor.'] } }) });
    await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith({ filename: `J Appl Meteor - 2003 - Dixon - ${s.metadata.title}.pdf`, conflictAction: 'uniquify' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('releases a download once when DOI lookup remains pending', async () => {
    data.settings.crossref = true;
    const s = snapshot(); s.metadata.doi = '10.1038/test'; s.metadata.author = ''; data.snapshots = [s];
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const cb = vi.fn(); listeners.determine(download(1), cb);
    await new Promise(r => setTimeout(r, 1400)); await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith();
    expect(data.records[0].reason).toContain('Crossref 正在补查');
  });
  it.each(['doi', 'disabled', 'permission'] as const)('explains why Crossref cannot run: %s', async cause => {
    data.settings.crossref = cause !== 'disabled';
    const s = snapshot(); s.metadata.author = ''; s.metadata.doi = cause === 'doi' ? '' : '10.1038/test';
    vi.mocked(chrome.permissions.contains as (permissions: chrome.permissions.Permissions) => Promise<boolean>)
      .mockImplementation(async p => cause !== 'permission' || !p.origins?.includes('https://api.crossref.org/*'));
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await new Promise(resolve => listeners.message({ type: 'SNAPSHOT', snapshot: s }, { id: 'test', frameId: 0, tab: { id: 1 }, url: s.pageUrl }, resolve));
    await settle();
    const expected = { doi: '未提取到可靠 DOI', disabled: '补查未开启', permission: '尚未授权' }[cause];
    expect(data.snapshots[0].lookupNote).toContain(expected);
    listeners.determine(download(1), vi.fn()); await settle();
    expect(data.records[0].reason).toContain(expected); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('supplies a default format for old settings and rejects invalid updates atomically', async () => {
    delete data.settings.namingTemplate;
    expect((await message('GET_STATE')).settings.namingTemplate).toBe('{journal} - {year} - {author} - {title}');
    await message('SETTINGS', { settings: { namingTemplate: '{author}_{title}' } });
    expect(data.settings.namingTemplate).toBe('{author}_{title}');
    expect((await message('SETTINGS', { settings: { namingTemplate: '{unknown}', enabled: false } })).error).toBeTruthy();
    expect(data.settings.namingTemplate).toBe('{author}_{title}'); expect(data.settings.enabled).toBe(true);
    await message('CLEAR'); expect(data.settings.namingTemplate).toBe('{author}_{title}');
  });
  it('warms a direct ACP PDF tab from its publisher without a content script or Crossref', async () => {
    data.snapshots = [];
    const html = readFileSync(pathResolve('tests/fixtures/acp-real-2026.html'), 'utf8');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => html }); vi.stubGlobal('fetch', fetchMock);
    const url = 'https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026.pdf';
    listeners.tabUpdated(2, { url }, { url }); await settle();
    expect(data.snapshots[0].metadata.author).toBe('Xu');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://acp.copernicus.org/articles/26/14303/2026/', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });
  it('never fetches a publisher page without granted host permission', async () => {
    data.snapshots = [];
    vi.mocked(chrome.permissions.contains as (permissions: chrome.permissions.Permissions) => Promise<boolean>).mockResolvedValue(false);
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const url = 'https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026.pdf';
    listeners.tabUpdated(2, { url }, { url }); await settle();
    expect(fetchMock).not.toHaveBeenCalled(); expect(data.snapshots).toHaveLength(0);
  });
  it('does not repopulate cleared data when an old publisher request completes', async () => {
    data.snapshots = [];
    let complete: (value: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => complete = r)));
    const url = 'https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026.pdf';
    listeners.tabUpdated(2, { url }, { url }); await settle(); await message('CLEAR');
    complete({ ok: true, text: async () => readFileSync(pathResolve('tests/fixtures/acp-real-2026.html'), 'utf8') }); await settle();
    expect(data.snapshots).toHaveLength(0);
  });
  it('suggests once per download and keeps concurrent records', async () => {
    const one = vi.fn(), two = vi.fn();
    expect(listeners.determine(download(1), one)).toBe(true); listeners.determine(download(2), two);
    await settle();
    expect(one).toHaveBeenCalledExactlyOnceWith({ filename: 'Nature - 2026 - Zhu - Test paper.pdf', conflictAction: 'uniquify' });
    expect(two).toHaveBeenCalledTimes(1); expect(data.records).toHaveLength(2);
  });
  it('tracks actual paths and failures without claiming PDF verification', async () => {
    listeners.determine(download(1), vi.fn()); await settle();
    downloads[1].state = 'complete'; downloads[1].filename = 'C:\\Downloads\\Nature - 2026 - Zhu - Test paper (1).pdf';
    listeners.changed({ id: 1, state: { current: 'complete' } }); await settle();
    expect(data.records[0].actual).toContain('(1).pdf'); expect(data.records[0].reason).toBe('');
    downloads[1].state = 'interrupted'; downloads[1].error = 'NETWORK_FAILED';
    listeners.changed({ id: 1, error: { current: 'NETWORK_FAILED' } }); await settle();
    expect(data.records[0].state).toBe('interrupted'); expect(data.records[0].downloadError).toBe('NETWORK_FAILED');
    downloads[1].state = 'complete'; delete downloads[1].error;
    listeners.changed({ id: 1, state: { current: 'complete' } }); await settle();
    expect(data.records[0].downloadError).toBeUndefined(); expect(data.records[0].reason).toBe('');
  });
  it('shows a mismatch after an external filename override', async () => {
    listeners.determine(download(1), vi.fn()); await settle();
    downloads[1].state = 'complete'; downloads[1].filename = 'C:\\Downloads\\my-name.pdf';
    listeners.changed({ id: 1, state: { current: 'complete' } }); await settle();
    expect(data.records[0].nameMismatch).toBe(true);
  });
  it('does not interfere with disabled mode, non-PDF, incognito or another extension', async () => {
    data.settings.enabled = false; const callback = vi.fn(); listeners.determine(download(1), callback); await settle();
    expect(callback).toHaveBeenCalledExactlyOnceWith(); expect(data.records).toHaveLength(0);
    for (const override of [{ mime: 'text/csv', filename: 'data.csv' }, { incognito: true }, { byExtensionId: 'other' }]) {
      const cb = vi.fn(); listeners.determine({ ...download(2), ...override }, cb); expect(cb).toHaveBeenCalledExactlyOnceWith();
    }
  });
  it('caps local history, prunes expired metadata and preserves settings on clear', async () => {
    data.records = Array.from({ length: 105 }, (_, id) => ({ id, createdAt: Date.now(), state: 'complete', original: 'p.pdf', kind: 'Unknown', label: '', reason: 'unknown' } as RecordItem));
    data.snapshots = [{ ...snapshot(), capturedAt: Date.now() - TTL - 100 }];
    const state = await message('GET_STATE'); expect(state.records).toHaveLength(100); expect(state.snapshots).toHaveLength(0);
    data.settings.abbreviations = { Test: 'Tst' }; await message('CLEAR');
    expect(data.records).toHaveLength(0); expect(data.snapshots).toHaveLength(0); expect(data.settings.abbreviations).toEqual({ Test: 'Tst' });
  });
  it('revocation clears metadata so old content scripts cannot keep naming', async () => {
    listeners.revoke(); await settle(); expect(data.snapshots).toHaveLength(0);
    const cb = vi.fn(); listeners.determine(download(1), cb); await settle(); expect(cb).toHaveBeenCalledExactlyOnceWith();
  });
  it('survives API lookup failure and only sends the DOI without credentials', async () => {
    data.settings.crossref = true;
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 429 }); vi.stubGlobal('fetch', fetchMock);
    const s = snapshot(); s.metadata.doi = '10.1038/test'; s.metadata.author = '';
    await new Promise(resolve => listeners.message({ type: 'SNAPSHOT', snapshot: s }, { id: 'test', frameId: 0, tab: { id: 1 }, url: s.pageUrl }, resolve));
    await settle();
    expect(fetchMock).toHaveBeenCalledWith('https://api.crossref.org/works/10.1038%2Ftest', expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
    expect(data.snapshots[0].lookupNote).toContain('限流');
    const cb = vi.fn(); listeners.determine(download(1), cb); await settle();
    expect(cb).toHaveBeenCalledExactlyOnceWith(); expect(data.records[0].reason).toContain('第一作者姓氏');
  });
});
