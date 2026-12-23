import { TTL, type DownloadLike, type Kind, type Metadata, type Snapshot } from '../types';
import { annualReviewsPdfTarget, doiFromUrl, urlKey, isAmsArticlePdf } from './urls';
import { abbreviation, journalInitials, journalOverride, journalsConflict } from './journals';
export function isPdf(item: DownloadLike): boolean {
  const mime = (item.mime || '').toLowerCase().split(';')[0].trim();
  if (!['application/pdf', 'application/octet-stream', 'binary/octet-stream', ''].includes(mime)) return false;
  return mime === 'application/pdf' || /\.pdf$/i.test(item.filename);
}
export interface Match { metadata: Metadata; kind: Kind; label: string; pageUrl: string; note?: string }
interface Candidate extends Match { explicit: boolean; placeholder: boolean }

// Recognize the exact DOI-only snapshot created by preparePdf, including older installs.
function annualPlaceholder(s: Snapshot): boolean {
  const m = s.metadata;
  if (!m.doi || m.title || m.author || m.year || m.journal || m.journalFull || m.issn.length || m.volume ||
      m.issues.length || s.links.length !== 1 || s.links[0].kind !== 'Article') return false;
  const target = annualReviewsPdfTarget(s.links[0].url);
  return target?.doi === m.doi && target.page === s.pageUrl && target.page === s.canonicalUrl;
}

export function matchDownload(item: DownloadLike, snapshots: Snapshot[], now = Date.now()): { match?: Match; reason?: string; unmatched?: true } {
  const urls = [urlKey(item.url), urlKey(item.finalUrl)].filter(Boolean);
  const dois = [doiFromUrl(item.url), doiFromUrl(item.finalUrl)].filter(Boolean);
  if (new Set(dois).size > 1) return { reason: '下载链接与最终地址的 DOI 冲突，已保留原名' };
  const candidates: Candidate[] = [];
  const ref = urlKey(item.referrer);
  for (const s of snapshots) {
    if (now - s.capturedAt >= TTL) continue;
    const links = s.links.filter(l => urls.includes(urlKey(l.url)));
    const referenceMatches = !!ref && [urlKey(s.pageUrl), urlKey(s.canonicalUrl)].includes(ref);
    const doiMatches = !!s.metadata.doi && dois.includes(s.metadata.doi);
    // Handles snapshots without PDF links and downloads begun in a PDF viewer.
    // Explicit Unknown links remain conservative until the article page has been refreshed.
    const amsBody = urls.some(url => isAmsArticlePdf(url, s.canonicalUrl) || isAmsArticlePdf(url, s.pageUrl));
    if (!links.length && !referenceMatches && !doiMatches && !amsBody) continue;
    for (const l of links.length ? links : [{ kind: doiMatches || amsBody ? 'Article' as const : 'Unknown' as const, label: '' }]) {
      candidates.push({ metadata: s.metadata, kind: l.kind, label: l.label, pageUrl: s.pageUrl, note: s.lookupNote,
        explicit: links.length > 0, placeholder: annualPlaceholder(s) });
    }
  }
  if (!candidates.length) return { unmatched: true, reason: '未找到可可靠关联的文章信息' };
  const identity = (m: Match) => m.metadata.doi || `${m.metadata.journalFull}|${m.metadata.title}`;
  if (new Set(candidates.map(identity)).size > 1) return { reason: '下载来源对应多篇文献，已保留原名' };
  if (dois.length && candidates.some(c => c.metadata.doi && c.metadata.doi !== dois[0])) {
    return { reason: '下载地址与文章 DOI 冲突，已保留原名' };
  }
  const articles = candidates.filter(c => !c.placeholder);
  const pool = articles.length ? articles : candidates;
  const journals = pool.map(c => c.metadata).filter(m => m.journalFull);
  if (journals.some((a, i) => journals.slice(i + 1).some(b => journalsConflict(a.journalFull, a.issn, b.journalFull, b.issn)))) {
    return { reason: '同一论文的期刊信息冲突，已保留原名' };
  }
  // A direct link's classification takes precedence over a DOI/route inference.
  const explicit = pool.filter(c => c.explicit);
  const classified = explicit.length ? explicit : pool.filter(c => c.kind !== 'Unknown');
  const matches = classified.length ? classified : pool;
  if (new Set(matches.map(c => JSON.stringify([c.kind, c.label]))).size > 1 ||
      (['year', 'author', 'title'] as const).some(field => new Set(pool.map(c => c.metadata[field]).filter(Boolean)).size > 1)) {
    return { reason: '文章或附件信息冲突，已保留原名' };
  }
  // Do not discard a conflicting snapshot of the same DOI.
  const problems = [...new Set(candidates.flatMap(c => c.metadata.issues))];
  const { kind, label, pageUrl, note, metadata } = matches[0];
  return { match: { kind, label, pageUrl, note, metadata: { ...metadata, issues: problems } } };
}
export function readyMetadata(m: Metadata, custom: Record<string, string>): { metadata: Metadata; reasons: string[] } {
  const override = journalOverride(m.journalFull, m.issn, custom);
  const result = { ...m, sources: { ...m.sources }, journal: override || abbreviation(m.journalFull, m.issn, {}, m.journal) };
  if (override) result.sources.journal = '用户设置的期刊缩写';
  if (!result.journal) {
    result.journal = journalInitials(m.journalFull);
    if (result.journal) result.sources.journal = '期刊全名各单词首字母（自动生成，非已核实缩写）';
  }
  const reasons = [...m.issues];
  for (const [key, label] of [['journal', '期刊缩写'], ['year', '引用年份'], ['author', '第一作者姓氏'], ['title', '标题']] as const) {
    if (!result[key]) reasons.push(key === 'journal' ? '缺少期刊名称及缩写，无法生成首字母缩写' : `缺少已核实的${label}`);
  }
  return { metadata: result, reasons };
}
