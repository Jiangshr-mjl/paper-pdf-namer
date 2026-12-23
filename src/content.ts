import { extract } from './core/extract';
import { TTL } from './types';

// Re-injection can follow a permission change or a new active session.
// Reuse the observer, but get a fresh acknowledgement from the worker.
const scope = globalThis as typeof globalThis & { __paperNamerRefresh?: () => void };
if (scope.__paperNamerRefresh) scope.__paperNamerRefresh();
else {
  let accepted = '', sending = '', expires = 0, revision = 0, paused = false, cleared = '';
  let pending: ReturnType<typeof setTimeout>;
  function send() {
    if (paused || !chrome.runtime?.id) return;
    const snapshot = extract(document, location.href);
    if (!snapshot) return;
    const key = JSON.stringify({ ...snapshot, capturedAt: 0 });
    if (key === sending || (!sending && key === accepted && Date.now() < expires)) return;
    const current = ++revision;
    sending = key;
    chrome.runtime.sendMessage({ type: 'SNAPSHOT', snapshot }).then(reply => {
      if (revision !== current) return;
      sending = '';
      accepted = reply?.ok ? key : '';
      expires = snapshot.capturedAt + TTL;
    }).catch(() => { if (revision === current) sending = accepted = ''; });
  }
  scope.__paperNamerRefresh = () => {
    ++revision;
    paused = false;
    cleared = '';
    sending = accepted = '';
    send();
  };
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || !['PAUSE_CAPTURE', 'CLEAR_CAPTURE'].includes(message?.type)) return;
    clearTimeout(pending);
    ++revision;
    if (message.type === 'PAUSE_CAPTURE') paused = true;
    cleared = location.href;
    sending = accepted = '';
  });
  const schedule = () => {
    if (paused || cleared === location.href) return;
    clearTimeout(pending);
    pending = setTimeout(send, 300);
  };
  function interact() { cleared = ''; send(); }
  send();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['content', 'href'] });
  document.addEventListener('pointerdown', interact, true);
  document.addEventListener('contextmenu', interact, true);
  window.addEventListener('popstate', schedule);
}
