import type { DownloadLike } from '../types';
import { annualReviewsPdfTarget, doiFromUrl } from './urls';
import { copernicusTarget } from './publisher';

// Reminder evidence only. Never manufacture metadata or grant an automatic match.
export function paperSite(value: string): string | undefined {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return;
    if (copernicusTarget(value) || annualReviewsPdfTarget(value)) return u.hostname;
    if (u.hostname === 'journals.ametsoc.org' && !u.search &&
        /^\/(?:(?:downloadpdf\/)?view\/journals\/[\w-]+\/\d+\/[\w.-]+\/[\w.-]+\.pdf|downloadpdf\/journals\/[\w-]+\/\d+\/[\w.-]+\/[\w.-]+\.xml)$/.test(u.pathname)) return u.hostname;
    if (/^(?:www\.)?nature\.com$/.test(u.hostname) &&
        /^\/articles\/[a-z]\d[\w-]+\.pdf$/i.test(u.pathname)) return u.hostname;
    if (/(^|\.)(?:wiley\.com|pnas\.org)$/.test(u.hostname) && doiFromUrl(value)) return u.hostname;
  } catch { /* no recognized publisher */ }
}

export function unmatchedEvidence(item: DownloadLike) {
  for (const value of [item.url, item.finalUrl]) {
    const site = paperSite(value);
    if (site) return { cause: 'unmatched' as const, site };
  }
  const doiLink = [item.url, item.finalUrl].some(value =>
    /^https:\/\/(?:dx\.)?doi\.org\//i.test(value) && !!doiFromUrl(value));
  return { cause: doiLink ? 'unmatched' as const : 'ordinary' as const };
}
