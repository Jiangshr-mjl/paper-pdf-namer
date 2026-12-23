import './theme.css';
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.textContent = text;
  if (className) n.className = className;
  return n;
}
export async function request<T = unknown>(type: string, fields = {}): Promise<T> {
  const result = await chrome.runtime.sendMessage({ type, ...fields });
  if (result?.error) throw new Error(result.error);
  return result;
}
export function button(text: string, action: () => unknown | Promise<unknown>, className = '') {
  const b = el('button', text, className);
  b.type = 'button';
  b.addEventListener('click', async () => {
    if (b.hasAttribute('aria-busy')) return;
    b.setAttribute('aria-busy', 'true');
    try { await action(); }
    catch (error) { feedback(b, (error as Error).message, true); }
    finally { b.removeAttribute('aria-busy'); }
  });
  return b;
}
export function feedback(anchor: HTMLElement, message: string, error = false) {
  const container = anchor.closest<HTMLElement>('[data-feedback]') || anchor.parentElement || document.body;
  let note = container.querySelector<HTMLElement>(':scope > .feedback');
  if (!note) {
    note = el('div', '', 'feedback');
    note.setAttribute('role', 'status');
    container.append(note);
  }
  note.classList.toggle('error', error);
  note.textContent = message;
  note.hidden = !message;
}
const paths = {
  settings: 'M3 6h3m4 0h11M3 18h11m4 0h3M8 3v6M16 15v6M3 12h7m4 0h7M12 9v6',
  ok: 'M4 12l5 5L20 6',
  quiet: 'M5 12h14',
  warn: 'M12 7v6m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  back: 'M14 5l-7 7 7 7',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM16 4q0-1-2-1H5q-2 0-2 2v10',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
};
export function icon(name: keyof typeof paths, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:String(size),height:String(size),
    fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,value);
  const path = document.createElementNS(ns,'path');
  path.setAttribute('d',paths[name]); svg.append(path);
  return svg;
}
export function artwork(src = 'clouds.svg') {
  const image = el('img', '', 'engraving');
  image.src = chrome.runtime.getURL(src); image.alt = '';
  return image;
}
export function brand() {
  const h = el('h1', 'Name-paper-cloud');
  const image = artwork('icons/icon-48.png');
  image.className = 'logo'; h.prepend(image);
  return h;
}
export function settingSwitch(label: string, checked: boolean) {
  const wrap = el('label', '', 'switch-label');
  const box = el('input'); box.type = 'checkbox'; box.className = 'switch'; box.checked = checked;
  wrap.append(box, label);
  box.onchange = async () => {
    box.disabled = true;
    try {
      await request('SETTINGS', { settings: { enabled: box.checked } });
      feedback(box, box.checked ? '自动命名已开启' : '已暂停自动命名');
    } catch (e) { box.checked = !box.checked; feedback(box, (e as Error).message, true); }
    finally { box.disabled = false; }
  };
  return { wrap, box };
}
export function loadError(error: unknown) {
  const msg = el('p', '暂时无法读取设置。' + (error as Error).message, 'error');
  msg.setAttribute('role','alert');
  document.getElementById('app')!.replaceChildren(msg,button('重新加载', () => location.reload(), 'primary'));
}
