export const PRIORITY_ORIGINS = [
  'https://*.wiley.com/*', 'https://journals.ametsoc.org/*', 'https://*.copernicus.org/*',
  'https://*.nature.com/*', 'https://*.pnas.org/*', 'https://www.annualreviews.org/*'
];
export const CROSSREF_ORIGIN = 'https://api.crossref.org/*';
export async function notifyOpenTabs(type: 'PAUSE_CAPTURE' | 'CLEAR_CAPTURE') {
  // No tabs permission is needed. Use tab IDs only, without collecting browsing URLs.
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.filter(t => !t.incognito && t.id !== undefined)
    .map(t => chrome.tabs.sendMessage(t.id!, {type}, { frameId: 0 })));
}
export async function syncScripts(inject = false, current = () => true, enabled = true): Promise<void> {
  const permissions = await chrome.permissions.getAll();
  const matches = (permissions.origins || []).filter(o => o !== CROSSREF_ORIGIN);
  const registered = await chrome.scripting.getRegisteredContentScripts();
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map(s => s.id) });
  if (!enabled || !matches.length) return;
  await chrome.scripting.registerContentScripts([{ id: 'paper-metadata', js: ['content.js'], matches, runAt: 'document_idle', persistAcrossSessions: true }]);
  if (!inject || !current()) return;
  const tabs = await chrome.tabs.query({ url: matches });
  if (!current()) return;
  await Promise.allSettled(tabs.filter(t => !t.incognito && t.id !== undefined).map(t => chrome.scripting.executeScript({ target: { tabId: t.id! }, files: ['content.js'] })));
}
