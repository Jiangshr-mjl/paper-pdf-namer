import { basename } from './core/naming';
import { needsReview, recordStatus } from './core/record-status';
import { createEditor, kinds, recordKey, type Edits } from './editor';
import { CROSSREF_ORIGIN } from './permissions';
import type { State } from './store';
import type { RecordItem } from './types';
import { artwork, brand, button, el, feedback, icon, loadError, request, settingSwitch } from './ui';

type View = Pick<State, 'records' | 'settings'>;
const app = document.getElementById('app')!;
// The native popup measures its content in a provisional viewport (as narrow as
// 100px). A viewport-relative width here would pin the popup to its initial size.
if (chrome.extension.getViews({type:'popup'}).includes(window)) document.body.classList.add('action-popup');
const options = () => chrome.runtime.openOptionsPage();
const two = (n: number) => String(n).padStart(2, '0');
const titleOf = (r: RecordItem) => r.draft?.title || r.metadata?.title || basename(r.actual || r.original);
function status(r: RecordItem) {
  const { title, tone } = recordStatus(r);
  const tag = el('span', title, 'status ' + tone);
  tag.prepend(icon(tone, 14));
  return tag;
}
function byline(r: RecordItem) {
  const data = r.draft || r.metadata;
  const type = r.draft?.kind || r.kind;
  const journal = data?.journal || r.metadata?.journalFull || r.site || 'PDF';
  const line = el('span', '', 'byline');
  line.append(el('strong', journal), el('span', [data?.year, data?.author,
    type === 'SI' || type === 'PeerReview' ? kinds[type] : ''].filter(Boolean).join(' · ')));
  return line;
}
function showSource(r: RecordItem) {
  const source = el('details', '', 'sources');
  source.append(el('summary', '查看识别依据'));
  const fields = el('dl');
  const add = (name: string, value: string) => fields.append(el('dt', name), el('dd', value));
  add('文件类型', [kinds[r.kind], r.label].filter(Boolean).join(' · '));
  if (r.metadata) {
    if (r.metadata.doi) add('DOI', r.metadata.doi);
    for (const [k, label] of [['journal', '期刊'], ['year', '年份'], ['author', '姓氏'], ['title', '题名']] as const) {
      const m = r.metadata;
      add(label, [m[k], m.sources[k] || '未核实'].filter(Boolean).join(' · '));
    }
  }
  if (r.site) add('来源网站', r.site);
  add('记录时间', new Date(r.createdAt).toLocaleString('zh-CN', {hour12:false}));
  source.append(fields, el('p', '依据网页和书目信息判断，未检查 PDF 内容。', 'hint'));
  return source;
}
function fileBlock(label: string, value: string) {
  const block = el('div', '', 'file-block');
  block.append(el('span', label, 'hint'), el('p', value, 'file-name'));
  return block;
}
function result(r: RecordItem, openEditor: () => void) {
  const box = el('div', '', 'result');
  box.dataset.feedback = '';
  const saved = basename(r.actual || r.original);
  const actions = el('div', '', 'actions');
  const copyName = (label: string, value: string) => {
    const b = button(label, async () => {
      try { await navigator.clipboard.writeText(value); }
      catch { feedback(b, '复制失败，请保持弹窗在前台后重试。', true); return; }
      feedback(b, r.copiedName ? '已复制，请在文件管理器中手动改名。' : '已复制保存文件名');
    }, 'primary');
    b.prepend(icon('copy'));
    return b;
  };
  if (r.state === 'interrupted') {
    box.append(el('p', r.downloadError === 'USER_CANCELED' ? '下载已取消，没有保存新文件。' :
      '下载中断，请从浏览器的下载列表中恢复或重试。', 'reason'));
    if (r.downloadError && r.downloadError !== 'USER_CANCELED') box.append(el('p', r.downloadError, 'hint'));
    return box;
  }
  if (r.state === 'progress') {
    box.append(fileBlock(r.proposed ? '建议名称' : '当前名称', r.proposed || saved),
      el('p', '下载完成后，这里会显示实际保存名。', 'hint'));
    return box;
  }
  if (r.copiedName) box.append(fileBlock('已复制的规范名称', r.copiedName));
  if (r.draft) box.append(el('p', '核对结果已保存。请在文件管理器中手动改名。', 'hint'));
  if (r.nameMismatch) {
    box.append(el('p', r.resolution === 'kept' ? '已确认保留实际保存名。' : '保存名与下载时的建议不同。', 'reason'));
    if (r.proposed && r.proposed !== r.copiedName) box.append(fileBlock('下载时建议名称', r.proposed));
  } else if (r.reason && !r.draft) box.append(el('p', r.reason, needsReview(r) ? 'reason' : 'hint'));
  box.append(fileBlock('实际保存名', saved));
  if (r.cause === 'permission' && !r.draft) actions.append(button('管理网站授权', options, 'primary'));
  if (r.copiedName) actions.append(copyName('再次复制规范名称', r.copiedName));
  else if (r.proposed && !needsReview(r)) actions.append(copyName('复制保存名', saved));
  actions.append(button(r.proposed || r.draft ? '核对并编辑' : '补全信息', openEditor, actions.childElementCount ? 'secondary' : 'primary'));
  if (r.nameMismatch && needsReview(r)) {
    actions.append(button('保留实际名称', async () => {
      await request('KEEP_NAME', { id:r.id, createdAt:r.createdAt, actual:r.actual });
    }, 'secondary'));
  }
  box.append(actions);
  return box;
}

async function start() {
  const view = await request<View>('GET_VIEW');
  let pending = false, selected = '', shownSignature = '', lastTop = 0;
  let editor: ReturnType<typeof createEditor> | undefined;
  const edits = new Map<string, Edits>();
  const entries = new Map<string, { row: HTMLButtonElement; signature: string }>();
  const header = el('header', '', 'masthead');
  const filter = button('', () => {
    pending = !pending;
    directory(false);
    list.scrollTop = 0;
    filter.focus();
  }, 'filter');
  const settings = button('', options, 'icon-button');
  settings.append(icon('settings', 20));
  settings.setAttribute('aria-label', '设置与网站授权');
  header.append(brand(), filter, settings);
  const index = el('div', '', 'index');
  const cover = el('div', '', 'cover');
  const section = el('h2'), issue = el('span', '', 'issue');
  cover.append(artwork(), section, issue);
  const list = el('div', '', 'directory');
  const notice = el('section', '', 'notice');
  notice.hidden = true;
  const rows = el('div', '', 'rows');
  const empty = el('div', '', 'empty');
  list.append(notice, rows, empty);
  index.append(cover, list);

  const detail = el('section', '', 'detail');
  detail.hidden = true;
  const bar = el('div', '', 'detail-bar');
  const back = button('返回目录', () => directory(true), 'link');
  back.prepend(icon('back'));
  bar.append(back);
  const scroller = el('div', '', 'sheet');
  const summary = el('div');
  const editArea = el('div', '', 'edit-area');
  const sourceArea = el('div');
  scroller.append(summary, editArea, sourceArea);
  detail.append(bar, scroller);
  const footer = el('footer');
  footer.dataset.feedback = '';
  const { wrap, box } = settingSwitch('自动命名', view.settings.enabled);
  const refresh = button('刷新记录', async () => {
    Object.assign(view, await request<View>('GET_VIEW'));
    update();
    await authorization();
    feedback(refresh, '记录已更新');
  }, 'link');
  refresh.prepend(icon('refresh', 14));
  footer.append(wrap, refresh);
  const live = el('div', '', 'sr-only');
  live.setAttribute('role', 'status');
  app.replaceChildren(header, index, detail, footer, live);

  function directory(restore: boolean) {
    const previous = selected;
    selected = shownSignature = '';
    editor = undefined;
    editArea.replaceChildren();
    detail.hidden = true;
    index.hidden = false;
    update();
    list.scrollTop = lastTop;
    if (restore) (entries.get(previous)?.row || filter).focus({preventScroll: true});
    feedback(refresh, edits.has(previous) ? '未保存的输入仅在本次弹窗内保留' : '');
  }
  function open(key: string) {
    lastTop = list.scrollTop;
    selected = key;
    detail.hidden = false;
    index.hidden = true;
    feedback(refresh, '');
    update();
    scroller.scrollTop = 0;
    back.focus({preventScroll:true});
  }
  function renderDetail(r: RecordItem) {
    if (r.state !== 'complete' && editor) {
      editor = undefined;
      editArea.replaceChildren();
    }
    editor?.refresh(r, view.settings.namingTemplate);
    const signature = JSON.stringify(r);
    if (shownSignature === signature) return;
    shownSignature = signature;
    bar.replaceChildren(back, status(r));
    const startEditing = () => {
      if (!editor) {
        const key = recordKey(r);
        editor = createEditor(r, view.settings.namingTemplate, edits, () => view.records.some(x => recordKey(x) === key));
        editArea.replaceChildren(editor.form);
      }
      editor.focus();
      editArea.scrollIntoView({ block:'start' });
    };
    const oldSource = sourceArea.querySelector('details')?.open;
    const source = showSource(r);
    source.open = !!oldSource && sourceArea.dataset.key === selected;
    sourceArea.dataset.key = selected;
    sourceArea.replaceChildren(source);
    summary.replaceChildren(byline(r), el('h2', titleOf(r), 'paper-title'), result(r, startEditing));
    if (edits.has(selected) && r.state === 'complete' && !editor) startEditing();
  }
  function update() {
    if (!box.disabled) box.checked = view.settings.enabled;
    const review = view.records.filter(needsReview);
    const visible = pending ? review : view.records;
    filter.textContent = '待核对 ' + review.length;
    filter.classList.toggle('clear', !review.length);
    filter.setAttribute('aria-pressed', String(pending));
    live.textContent = '共 ' + view.records.length + ' 条，待核对 ' + review.length + ' 条';
    const keys = new Set(view.records.map(recordKey));
    for (const key of edits.keys()) if (!keys.has(key)) edits.delete(key);
    if (selected) {
      const r = view.records.find(r => recordKey(r) === selected);
      if (r) { renderDetail(r); return; }
      directory(true);
      feedback(refresh, '这条记录已清除');
      return;
    }
    section.textContent = pending ? '待核对' : '文献目录';
    const today = new Date();
    issue.textContent = two(today.getMonth() + 1) + ' / ' + two(today.getDate()) + '　·　' + visible.length + ' 条';
    notice.hidden = pending || notice.childElementCount === 0;
    const sample = notice.querySelector<HTMLElement>('.sample');
    if (sample) sample.hidden = view.records.length > 0;
    empty.hidden = visible.length > 0 || !notice.hidden;
    if (visible.length === 0) {
      empty.replaceChildren(el('h3', pending ? '已全部核对' : '还没有下载记录'),
        el('p', pending ? '需要补充或确认的论文会显示在这里。' :
          view.settings.enabled ? '从已授权的文章页下载 PDF，这里会显示实际保存名。' : '自动命名已暂停。开启后，新下载的 PDF 会显示在这里。'));
      if (pending) empty.append(button('返回全部记录', () => filter.click(), 'link'));
    }
    const included = new Set(visible.map(recordKey));
    for (const [key, {row}] of entries) if (!included.has(key)) {
      row.remove();
      entries.delete(key);
    }
    visible.forEach((r, i) => {
      const key = recordKey(r);
      let entry = entries.get(key);
      if (!entry) {
        const row = button('', () => open(key), 'entry');
        row.dataset.recordId = String(r.id);
        entry = { row, signature: '' };
        entries.set(key, entry);
      }
      const { row } = entry;
      const signature = JSON.stringify(r);
      if (signature !== entry.signature) {
        const number = el('span', two(i + 1), 'index-number');
        number.setAttribute('aria-hidden', 'true');
        const line = el('span', '', 'entry-line');
        line.append(byline(r), status(r));
        row.replaceChildren(number, line, el('span', titleOf(r), 'paper-title'));
        entry.signature = signature;
      } else row.firstElementChild!.textContent = two(i + 1);
      if (row !== rows.children[i]) rows.insertBefore(row, rows.children[i] || null);
    });
  }
  async function authorization() {
    const {origins = []} = await chrome.permissions.getAll();
    notice.replaceChildren();
    if (!origins.some(o => o !== CROSSREF_ORIGIN)) {
      const acp = button('仅授权 ACP', async () => {
        const granted = await chrome.permissions.request({origins:['https://acp.copernicus.org/*']});
        if (!granted) { feedback(acp, '未授权，下载将保留原名'); return; }
        await request('SYNC');
        await authorization();
      }, 'link');
      notice.dataset.feedback = '';
      notice.append(el('h3', '选择你常用的出版平台'),
        el('p', '尚未授权网站。授权后可读取论文信息和下载链接，自动生成文件名。'),
        button('选择平台', options, 'primary'), acp);
      if (!view.records.length) {
        const example = el('div', '', 'sample');
        example.append(el('span', '命名示例　·　paper.pdf', 'hint'),
          el('p', 'Atmos Chem Phys - 2026 - Xu - Cloud vertical structure across China.pdf'));
        notice.append(example);
      }
    }
    if (!selected) update();
  }
  chrome.permissions.onAdded.addListener(authorization);
  chrome.permissions.onRemoved.addListener(authorization);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || (!changes.records && !changes.settings)) return;
    if (changes.records) view.records = Array.isArray(changes.records.newValue) ? changes.records.newValue : [];
    if (changes.settings) Object.assign(view.settings, changes.settings.newValue);
    update();
  });
  document.addEventListener('keydown', event => {
    if (selected && event.key === 'Escape') { event.preventDefault(); directory(true); }
  });
  update();
  await authorization();
}
void start().catch(loadError);
