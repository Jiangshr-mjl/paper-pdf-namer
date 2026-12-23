import { artwork, brand, button, el, feedback, loadError, request, settingSwitch } from './ui';
import { CROSSREF_ORIGIN, PRIORITY_ORIGINS } from './permissions';
import { DEFAULT_TEMPLATE, type Kind, type Settings } from './types';
import { filename } from './core/naming';
import type { State } from './store';

const app = document.getElementById('app')!;
const names = ['AGU / Wiley', 'AMS', 'Copernicus · ACP', 'Nature', 'PNAS', 'Annual Reviews'];
const save = (settings: Partial<Settings>) => request('SETTINGS', { settings });
const siteName = (origin: string) => origin.replace(/^https?:\/\//, '').replace(/\/\*$/, '');
const actions = (...children: HTMLElement[]) => {
  const row = el('div', '', 'actions');
  row.dataset.feedback = '';
  row.append(...children);
  return row;
};
function group(title: string, description: string) {
  const panel = el('section', '', 'panel');
  const heading = el('div', '', 'between');
  heading.append(el('h2', title));
  panel.append(heading, el('p', description, 'lead'));
  return { panel, heading };
}
function platforms(settings: Settings) {
  const {panel, heading} = group('选择出版平台', '授权后可读取网页中的论文信息和下载链接。自动命名开启时，最近的 PDF 下载记录会保存在本机。');
  const count = el('span', '', 'hint');
  heading.append(count);
  const title = el('div', '', 'between');
  const grid = el('div', '', 'platforms');
  const choices = PRIORITY_ORIGINS.map((origin, i) => {
    const label = el('label', '', 'platform');
    const box = el('input');
    box.type = 'checkbox';
    box.value = origin;
    box.setAttribute('aria-label', names[i]);
    const info = el('span');
    info.append(el('b', names[i]), el('small', siteName(origin)));
    const state = el('span', '', 'hint');
    label.append(box, info, state);
    grid.append(label);
    box.onchange = () => { feedback(grant, ''); reflect(); };
    return { box, origin, state };
  });
  const available = () => choices.filter(c => !c.box.disabled);
  const chosen = () => available().filter(c => c.box.checked);
  const all = button('', () => {
    const check = chosen().length !== available().length;
    for (const {box} of available()) box.checked = check;
    feedback(grant, '');
    reflect();
  }, 'link');
  title.append(el('h3', '常用平台'), all);
  const selection = el('span', '', 'hint');
  const grant = button('授权所选平台', async () => {
    const origins = chosen().map(c => c.origin);
    if (!origins.length) return;
    const granted = await chrome.permissions.request({ origins });
    await refresh();
    feedback(grant, granted ? '已授权。若文章未识别，请刷新文章页。' : '未授权，仍可照常下载。可重新选择网站。', !granted);
  }, 'primary');
  const grantActions = actions(grant, selection);
  function reflect() {
    const total = available().length, n = chosen().length;
    all.hidden = !total;
    all.textContent = n === total ? '取消全选' : '全选 ' + total + ' 个平台';
    grant.disabled = !n;
    grant.hidden = !total;
    selection.textContent = !total ? '常用平台均已授权' : n ? '已选 ' + n + ' 个平台' : '请先勾选网站';
    selection.hidden = grantActions.querySelector('.feedback:not([hidden])') !== null && !n;
  }
  panel.append(title, grid, grantActions);
  let authorized = false;
  const cross = el('section', '', 'cross');
  cross.dataset.feedback = '';
  const crossState = el('span', '', 'hint');
  const crossTitle = el('h3', 'Crossref 提前核验');
  crossTitle.append(crossState);
  const text = el('div');
  text.append(crossTitle, el('p', '开启后，打开已授权网站的论文时就可能向 Crossref 发送 DOI，即使你没有下载。不会发送 PDF、全文或登录凭据。'));
  const controls = el('div', '', 'actions');
  const toggle = button('', async () => {
    const enable = !(authorized && settings.crossref);
    if (enable && !authorized && !await chrome.permissions.request({ origins: [CROSSREF_ORIGIN] })) {
      await refresh();
      feedback(toggle, '未授权 Crossref，仅使用已授权的网页信息。');
      return;
    }
    try {
      await save({ crossref: enable });
      settings.crossref = enable;
      feedback(toggle, enable ? '已开启 DOI 核验' : '已关闭核验。保留网站访问授权，方便再次开启。');
    } finally { await refresh(); }
  }, 'secondary');
  const revokeCross = button('撤销授权', () => revoke(CROSSREF_ORIGIN, revokeCross), 'link');
  revokeCross.setAttribute('aria-label', '撤销 Crossref 授权');
  controls.append(toggle, revokeCross);
  cross.append(text, controls);
  panel.append(cross);
  function updateCross() {
    crossState.textContent = !authorized ? '未授权' : settings.crossref ? (settings.enabled ? '已开启' : '随自动命名暂停') : '已关闭';
    toggle.textContent = !authorized ? '授权并开启' : settings.crossref ? '关闭核验' : '开启核验';
    revokeCross.hidden = !authorized;
  }
  const other = el('details', '', 'other-sites');
  other.append(el('summary', '添加其他网站'), el('p', '按域名授权。通用规则可能无法识别个别网站。', 'hint'));
  const address = el('input');
  address.type = 'url';
  address.placeholder = 'https://example.org';
  address.setAttribute('aria-label', '其他网站地址');
  const custom = button('授权此网站', async () => {
    const value = address.value.trim();
    if (!URL.canParse(value)) throw new Error('请填写以 https:// 或 http:// 开头的完整网站地址。');
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.hostname.includes('*'))
      throw new Error('请填写具体网站地址，不能包含账号、密码或通配符。');
    if (u.hostname.replace(/\.$/, '') === 'api.crossref.org') throw new Error('请在 Crossref 提前核验中单独授权。');
    const granted = await chrome.permissions.request({ origins:[u.protocol + '//' + u.hostname + '/*'] });
    if (granted) address.value = '';
    await refresh();
    feedback(custom, granted ? '已授权 ' + u.hostname : '未授权，仍可照常下载。', !granted);
  }, 'secondary');
  address.onkeydown = e => { if (e.key === 'Enter') custom.click(); };
  other.append(actions(address, custom));
  const grants = el('details', '', 'grants');
  grants.dataset.feedback = '';
  const grantedHeading = el('summary');
  const domains = el('div');
  grants.append(grantedHeading, domains);
  panel.append(other, grants);

  async function revoke(origin: string, anchor: HTMLElement) {
    const removed = await chrome.permissions.remove({ origins:[origin] });
    await refresh();
    feedback(anchor === revokeCross ? anchor : grantedHeading, removed ? '已撤销 ' + siteName(origin) + ' 的授权' : '未能撤销，请检查浏览器的网站权限。', !removed);
    if (removed) (anchor === revokeCross ? toggle : grantedHeading).focus();
  }
  let revision = 0;
  async function refresh() {
    const id = ++revision;
    const [perms, crossAllowed, ...allowed] = await Promise.all([
      chrome.permissions.getAll(),
      chrome.permissions.contains({origins:[CROSSREF_ORIGIN]}),
      ...PRIORITY_ORIGINS.map(origin => chrome.permissions.contains({origins:[origin]}))
    ]);
    if (revision !== id) return;
    const origins = (perms.origins || []).filter(o => o !== CROSSREF_ORIGIN);
    choices.forEach(({box, state}, i) => {
      if (allowed[i] || box.disabled) box.checked = allowed[i];
      box.disabled = allowed[i];
      state.textContent = allowed[i] ? '已授权' : '';
    });
    count.textContent = origins.length ? '已授权 ' + origins.length + ' 个网站范围' : '尚未授权';
    authorized = crossAllowed;
    updateCross();
    reflect();
    grants.hidden = !origins.length;
    grantedHeading.textContent = '管理已授权网站（' + origins.length + '）';
    domains.replaceChildren();
    for (const origin of origins) {
      const row = el('div', '', 'between');
      const remove = button('撤销', () => revoke(origin, remove), 'link');
      remove.setAttribute('aria-label', '撤销 ' + origin + ' 授权');
      row.append(el('span', origin), remove);
      domains.append(row);
    }
  }
  const changed = () => void refresh().catch(e => feedback(grant, e.message, true));
  chrome.permissions.onAdded.addListener(changed);
  chrome.permissions.onRemoved.addListener(changed);
  changed();
  return { panel, updateCross };
}
function formatPanel(settings: Settings) {
  const { panel } = group('命名格式', '预览下一次下载的名称。已下载文件保持不变。');
  const presetLabel = el('label', '常用格式', 'field');
  const presets = el('select');
  for (const [value, label] of [['', '自定义'], [DEFAULT_TEMPLATE, '期刊 - 年份 - 姓氏 - 标题（默认）'],
    ['{author} - {year} - {title}', '姓氏 - 年份 - 标题'], ['{year} - {title} - {journal}', '年份 - 标题 - 期刊'], ['{title}', '仅标题']]) {
    const option = el('option', label);
    option.value = value;
    presets.append(option);
  }
  presetLabel.append(presets);
  const label = el('label', '格式模板', 'field');
  const format = el('input');
  format.type = 'text';
  format.maxLength = 300;
  format.value = settings.namingTemplate || DEFAULT_TEMPLATE;
  label.append(format);
  const insert = el('div', '', 'tokens');
  for (const [key, title] of [['journal', '期刊'], ['year', '年份'], ['author', '姓氏'], ['title', '标题']]) {
    const token = '{' + key + '}';
    insert.append(button(title + ' ' + token, () => {
      const start = format.selectionStart ?? format.value.length;
      const end = format.selectionEnd ?? start;
      format.setRangeText(token, start, end, 'end');
      format.focus();
      void preview();
    }, 'link'));
  }
  const kindLabel = el('label', '文件类型', 'field');
  const kind = el('select');
  for (const [value, title] of [['Article', '论文正文'], ['SI', '补充材料'], ['PeerReview', '审稿文件']]) {
    const option = el('option', title);
    option.value = value;
    kind.append(option);
  }
  kindLabel.append(kind);
  const sample = el('div', '', 'sample');
  const output = el('output', '', 'preview');
  output.setAttribute('aria-label', '命名格式预览');
  sample.append(el('span', '文件名预览　·　示例论文 Xu，2026', 'hint'), output);
  const unsaved = el('span', '有未保存的修改', 'unsaved');
  const apply = button('保存命名格式', async () => {
    const value = format.value;
    await save({ namingTemplate:value });
    settings.namingTemplate = value;
    await preview();
    feedback(apply, '命名格式已保存，下次下载生效');
  }, 'primary');
  const reset = button('恢复默认格式', async () => {
    await save({ namingTemplate:DEFAULT_TEMPLATE });
    format.value = settings.namingTemplate = DEFAULT_TEMPLATE;
    await preview();
    feedback(reset, '默认命名格式已恢复');
  }, 'secondary');
  let sequence = 0;
  async function preview() {
    const version = ++sequence;
    presets.value = [...presets.options].some(o => o.value === format.value) ? format.value : '';
    unsaved.hidden = format.value === settings.namingTemplate;
    feedback(apply, '');
    try {
      const name = await filename({ journal:'Atmos Chem Phys', year:'2026', author:'Xu', title:'Cloud vertical structure across China',
        kind:kind.value as Kind, label:kind.value === 'PeerReview' ? 'review-01' : 'supplement-01' }, '', format.value);
      if (version !== sequence) return;
      output.textContent = name;
      output.classList.remove('error');
      format.removeAttribute('aria-invalid');
    } catch (e) {
      if (version !== sequence) return;
      output.textContent = (e as Error).message;
      output.classList.add('error');
      format.setAttribute('aria-invalid', 'true');
    }
  }
  presets.onchange = () => {
    if (!presets.value) { format.focus(); format.select(); return; }
    format.value = presets.value;
    void preview();
  };
  kind.onchange = format.oninput = () => void preview();
  panel.append(presetLabel, label, insert, el('p', '点击字段插入。标题必须出现一次，其他字段最多一次。无需填写 .pdf。', 'hint'),
    kindLabel, sample, el('p', '自动命名前仍会核实期刊、年份、第一作者姓氏和标题。附件会保留原标识。', 'hint'),
    actions(apply, reset, unsaved));
  void preview();
  return panel;
}

function journalPanel(settings: Settings) {
  const {panel} = group('期刊缩写', '优先使用你核实的缩写，其次采用已有标准缩写。');
  const field = el('label', '期刊缩写映射', 'field');
  const custom = el('textarea');
  custom.rows = 7;
  custom.spellcheck = false;
  custom.placeholder = 'Nature Communications = Nat Commun';
  const asText = (mapping: Settings['abbreviations']) =>
    Object.entries(mapping).map(([key, value]) => key + ' = ' + value).join('\n');
  custom.value = asText(settings.abbreviations);
  field.append(custom);
  const unsaved = el('span', '有未保存的修改', 'unsaved');
  unsaved.hidden = true;
  const apply = button('保存缩写表', async () => {
    const mapping: Record<string,string> = Object.create(null);
    const input = custom.value;
    for (const [i, line] of input.split('\n').entries()) {
      if (!line.trim()) continue;
      const [key, raw, ...extra] = line.split('=').map(s => s.trim());
      const value = raw?.replace(/\./g, '').trim();
      if (!key || !value || extra.length) throw new Error('第 ' + (i+1) + ' 行请按“期刊全名或 ISSN = 缩写”填写。');
      if (Object.hasOwn(mapping, key)) throw new Error('第 ' + (i+1) + ' 行期刊重复，请合并后保存。');
      if (key.length > 300 || value.length > 150 || /[<>:"/\\|?*\x00-\x1f]/.test(value)) throw new Error('第 ' + (i+1) + ' 行包含非法字符或内容过长。');
      mapping[key] = value;
    }
    await save({abbreviations:mapping});
    settings.abbreviations = mapping;
    if (custom.value === input) custom.value = asText(mapping);
    unsaved.hidden = custom.value === asText(mapping);
    feedback(apply, '缩写表已保存');
  }, 'primary');
  custom.oninput = () => {
    feedback(apply, '');
    unsaved.hidden = custom.value === asText(settings.abbreviations);
  };
  panel.append(field, el('p', '每行一条，格式为“期刊全名或 ISSN = 缩写”。缩写中的句点会自动移除。', 'hint'),
    actions(apply, unsaved), el('h3', '未知期刊如何命名'), el('p', '有期刊全名时，取所有单词的大写首字母，包括 of、and 和 the。', 'lead'),
    el('p', 'Example Journal of Climate → EJOC', 'sample'));
  return panel;
}
function localPanel(count: number) {
  const {panel, heading} = group('本地记录', '下载记录、文章缓存和设置保存在当前浏览器，不跨设备同步。');
  const total = el('span', count + ' 条记录', 'hint');
  heading.append(total);
  const confirm = el('div', '', 'confirm');
  const clear = button('清除本地记录和缓存', () => {
    confirm.hidden = false;
    clear.hidden = true;
    feedback(clear, '');
    cancel.focus();
  }, 'secondary');
  const reset = () => {
    confirm.hidden = true;
    clear.hidden = false;
    clear.focus();
  };
  const cancel = button('取消', reset, 'secondary');
  const accept = button('确认清除', async () => {
    await request('CLEAR');
    reset();
    feedback(clear, '本地记录和缓存已清除');
  }, 'danger');
  confirm.hidden = true;
  confirm.append(el('h3', '清除所有记录和缓存？'), el('p', '包括已核对的名称、文章信息和 Crossref 缓存。无法撤销。下载文件、授权和设置都会保留。'),
    actions(cancel, accept));
  panel.append(el('h3', '保留范围'), el('p', '最多保留 100 条下载记录。网页信息和 Crossref 缓存分别保留最多 150 项，7 天后过期。', 'lead'),
    actions(clear), confirm, el('h3', '文件处理范围'), el('p', '仅在下载时建议文件名。重名由浏览器加编号。扩展不会读取 PDF 正文、去重或修改已有文件。', 'lead'));
  return {panel, total};
}

async function start() {
  const {settings, records} = await request<Pick<State,'settings'|'records'>>('GET_VIEW');
  const header = el('header', '', 'masthead');
  header.append(brand(), artwork());
  const body = el('div', '', 'settings-body');
  const nav = el('nav');
  nav.setAttribute('aria-label','设置分类');
  nav.append(el('p', '扩展设置', 'nav-title'));
  const content = el('div', '', 'sections');
  const websites = platforms(settings);
  const local = localPanel(records.length);
  const tabs = [
    ['网站与核验', websites.panel], ['命名格式', formatPanel(settings)], ['期刊缩写', journalPanel(settings)], ['本地记录', local.panel]
  ] as const;
  const buttons = tabs.map(([name, panel], i) => {
    const b = button(name, () => select(i));
    const order = el('span', '0' + (i+1), 'index-number');
    order.setAttribute('aria-hidden', 'true');
    b.prepend(order);
    panel.id = 'section-' + i;
    b.setAttribute('aria-controls', panel.id);
    nav.append(b);
    content.append(panel);
    return b;
  });
  function select(index: number) {
    tabs.forEach(([, panel], i) => {
      panel.hidden = index !== i;
      if (i === index) buttons[i].setAttribute('aria-current', 'page');
      else buttons[i].removeAttribute('aria-current');
    });
  }
  const footer = el('footer');
  footer.dataset.feedback = '';
  const {wrap, box} = settingSwitch('自动命名', settings.enabled);
  const policy = el('a','隐私政策');
  policy.href = 'https://github.com/Jiangshr-mjl/paper-pdf-namer/blob/main/PRIVACY.md';
  policy.target = '_blank';
  policy.rel = 'noopener noreferrer';
  footer.append(wrap, policy, el('span', 'v' + chrome.runtime.getManifest().version));
  body.append(nav, content);
  app.replaceChildren(header, body, footer);
  select(0);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      Object.assign(settings, changes.settings.newValue);
      if (!box.disabled) box.checked = settings.enabled;
      websites.updateCross();
    }
    if (changes.records) local.total.textContent = (Array.isArray(changes.records.newValue) ? changes.records.newValue.length : 0) + ' 条记录';
  });
}
void start().catch(loadError);
