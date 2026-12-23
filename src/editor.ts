import type { Kind, RecordItem } from './types';
import { filename, parentPath } from './core/naming';
import { button, el, feedback, icon, request } from './ui';

type Draft = NonNullable<RecordItem['draft']>;
export const kinds = { Article: '论文正文', SI: '补充材料', PeerReview: '审稿文件', Unknown: '待确认类型' };
export const recordKey = (r: RecordItem) => r.id + '-' + r.createdAt;
export type Edits = { values: Draft; retry?: { draft: Draft; copiedName: string; template?: string } };

export function startDraft(r: RecordItem): Draft {
  const { journal = '', year = '', author = '', title = '' } = r.metadata || {};
  return r.draft || { journal, year, author, title, kind: r.kind, label: r.label };
}

export function createEditor(record: RecordItem, template: string | undefined, edits: Map<string, Edits>, valid: () => boolean) {
  const key = recordKey(record);
  const memory = edits.get(key) || { values: startDraft(record) };
  const form = el('form', '', 'editor');
  form.onsubmit = event => event.preventDefault();
  form.dataset.feedback = '';
  const fields = el('div', '', 'fields');
  const inputs = {} as Record<Exclude<keyof Draft, 'kind'>, HTMLInputElement | HTMLTextAreaElement>;
  for (const [field, title] of [['journal', '期刊缩写'], ['year', '引用年份'], ['author', '第一作者姓氏'], ['title', '原文标题'], ['label', '原附件标识']] as const) {
    const label = el('label', title, 'field ' + field);
    const control = field === 'title' ? el('textarea') : el('input');
    if (control instanceof HTMLTextAreaElement) control.rows = 2;
    if (field === 'year') control.inputMode = 'numeric';
    control.autocomplete = 'off';
    control.name = field;
    control.required = true;
    control.maxLength = field === 'title' ? 4000 : 300;
    control.value = memory.values[field];
    inputs[field] = control;
    label.append(control);
    fields.append(label);
  }
  const kind = el('select');
  kind.name = 'kind';
  for (const [value, label] of Object.entries(kinds)) {
    const option = el('option', value === 'Unknown' ? '请选择类型' : label);
    option.value = value;
    kind.append(option);
  }
  kind.value = memory.values.kind;
  const kindLabel = el('label', '文件类型', 'field kind');
  kindLabel.append(kind);
  fields.insertBefore(kindLabel, inputs.title.parentElement);
  const preview = el('output', '', 'preview');
  preview.setAttribute('aria-label', '规范名称预览');
  const check = el('label', '', 'check');
  const confirmed = el('input');
  confirmed.type = 'checkbox';
  check.append(confirmed, '我已核对论文信息和文件类型');
  const copy = button('复制规范名称', async () => {
    if (!confirmed.checked || !currentName || !valid()) return;
    const copied = { draft: memory.values, copiedName: currentName, template };
    const revision = version;
    try {
      await navigator.clipboard.writeText(copied.copiedName);
    } catch {
      feedback(copy, '无法写入剪贴板。请保持弹窗在前台，再试一次。', true);
      return;
    }
    if (!valid()) return;
    if (version !== revision || edits.has(key) && edits.get(key) !== memory) {
      feedback(copy, '复制期间预览已变更。请重新核对当前名称。', true);
      return;
    }
    memory.retry = copied;
    edits.set(key, memory);
    await save();
  }, 'primary');
  copy.prepend(icon('copy'));
  const retry = button('重试保存核对结果', () => save(), 'secondary');
  const actions = el('div', '', 'actions');
  actions.append(copy, retry);
  let currentName = '', version = 0, saving = false;
  function syncButtons() {
    retry.hidden = !memory.retry;
    retry.disabled = saving;
    copy.disabled = !currentName || !confirmed.checked || saving || !!memory.retry;
  }
  async function save() {
    if (!memory.retry || saving || !valid()) return;
    const savedDraft = memory.retry.draft;
    saving = true;
    syncButtons();
    try {
      await request('SAVE_DRAFT', { id: record.id, createdAt: record.createdAt, ...memory.retry });
      memory.retry = undefined;
      if (valid() && memory.values === savedDraft && edits.get(key) === memory) {
        edits.delete(key);
        confirmed.checked = false;
        feedback(copy, '已复制并保存核对结果。请在文件管理器中手动改名。');
      }
    } catch (e) {
      feedback(copy, '名称已复制，核对结果未保存。' + (e as Error).message, true);
    } finally {
      saving = false;
      syncButtons();
    }
  }
  function draft(): Draft {
    return { journal: inputs.journal.value, year: inputs.year.value, author: inputs.author.value,
      title: inputs.title.value, kind: kind.value as Kind, label: kind.value === 'Article' ? '' : inputs.label.value };
  }
  async function renderPreview() {
    const revision = ++version;
    const attachment = kind.value === 'SI' || kind.value === 'PeerReview';
    inputs.label.parentElement!.hidden = inputs.label.disabled = !attachment;
    confirmed.checked = false;
    currentName = '';
    syncButtons();
    try {
      const name = await filename(memory.values, parentPath(record.actual || record.original), template);
      if (revision !== version) return;
      currentName = name;
      preview.textContent = name;
      preview.classList.remove('error');
    } catch (e) {
      if (revision !== version) return;
      preview.textContent = (e as Error).message;
      preview.classList.add('error');
    }
    confirmed.disabled = !currentName;
    syncButtons();
  }
  fields.oninput = () => {
    memory.values = draft();
    memory.retry = undefined;
    edits.set(key, memory);
    feedback(copy, '');
    void renderPreview();
  };
  confirmed.onchange = syncButtons;
  form.append(fields, preview, check, actions, el('p', '复制后保存核对信息，原文件需手动改名。', 'hint'));
  if (memory.retry) feedback(copy, '名称已复制，可重试保存核对结果。', true);
  void renderPreview();
  return {
    form,
    refresh(updated: RecordItem, nextTemplate?: string) {
      if (template === nextTemplate && record.actual === updated.actual) return;
      record = updated;
      template = nextTemplate;
      void renderPreview();
      feedback(copy, '命名格式或下载路径已更新，请重新核对预览。');
    },
    focus() {
      const target = Object.values(inputs).find(input => !input.disabled && !input.value.trim());
      (target || (kind.value === 'Unknown' ? kind : inputs.journal)).focus();
    }
  };
}
