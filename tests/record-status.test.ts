import { describe, expect, it } from 'vitest';
import { needsReview, recordStatus } from '../src/core/record-status';
import { unmatchedEvidence } from '../src/core/evidence';
import { DEFAULT_SETTINGS, type RecordItem } from '../src/types';
import { decide } from '../src/core/decision';
import { doiValue } from '../src/core/urls';
import { copernicusTarget } from '../src/core/publisher';
import { isPdf } from '../src/core/match';

const item: RecordItem = { id:1, createdAt:100, kind:'Article', label:'', state:'complete', original:'paper.pdf', reason:'' };
const download = (url: string) => ({ id:1, url, finalUrl:url, referrer:'', filename:'paper.pdf', mime:'application/pdf' });
const draft = {journal:'Nature', year:'2026', author:'Zhu', title:'Title', kind:'Article' as const, label:''};

describe('review queue and badge', () => {
  it.each<[Partial<RecordItem>, string, boolean]>([
    [{state:'progress', nameMismatch:true}, '下载中',false],
    [{state:'interrupted',downloadError:'USER_CANCELED'},'已取消',false],
    [{state:'interrupted',downloadError:'NETWORK_FAILED'},'下载中断',false],
    [{proposed:'a.pdf',actual:'a (1).pdf'},'已命名',false],
    [{cause:'ordinary'},'保留原名',false],
    [{cause:'metadata'},'待补全',true],
    [{cause:'type'},'待核对',true],
    [{cause:'permission'},'待授权',true],
    [{cause:'conflict'},'来源冲突',true],
    [{cause:'timeout'},'待核对',true],
    [{cause:'metadata',draft},'已复制',false],
    [{nameMismatch:true,proposed:'a.pdf',actual:'b.pdf'},'核对名称',true],
    [{nameMismatch:true,resolution:'kept'},'已核对',false],
    [{reason:'未授权？这是旧版原因，无结构化分类'},'待核对',true]
  ])('classifies %j as %s', (patch,title,pending) => {
    const r = {...item,...patch};
    expect(recordStatus(r).title).toBe(title);
    expect(needsReview(r)).toBe(pending);
  });
});
describe('unmatched evidence only affects reminders', () => {
  it('does not send resolver parameters, fragments or control characters to Crossref', () => {
    expect(doiValue('https://doi.org/10.1000/Example?access=private#fragment')).toBe('10.1000/example');
    expect(doiValue('10.1000/example?access=private')).toBe('');
    expect(doiValue('10.1000/example%3Faccess=private')).toBe('');
    expect(doiValue('10.1000/example%00bad')).toBe('');
    expect(doiValue('10.1175/1520-0450(2003)042<1273:PACOAU>2.0.CO;2')).toBe('10.1175/1520-0450(2003)042<1273:pacoau>2.0.co;2');
  });
  it('rejects an alternative port for the ACP public lookup', () => {
    expect(copernicusTarget('https://acp.copernicus.org:4443/articles/26/14303/2026/acp-26-14303-2026.pdf')).toBeUndefined();
  });
  it('handles missing MIME types while preserving the explicit non-PDF exclusion', () => {
    expect(isPdf({...download(''),mime:''})).toBe(true);
    expect(isPdf({...download(''),mime:'text/html'})).toBe(false);
  });
  it.each([
    'https://files.example/meeting-paper-notice.pdf',
    'https://journals.ametsoc.org/meeting-notice.pdf',
    'https://www.nature.com/articles/brochure.pdf',
    'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf?other=private',
    'https://journals.ametsoc.org/downloadpdf/view/journals/apme/42/9/paper.pdf?unknown=private',
    'https://www.pnas.org.example.com/doi/pdf/10.1234/paper',
    'https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026-f01.pdf'
  ])('keeps %s quiet', async url => {
    const result = await decide(download(url), DEFAULT_SETTINGS, []);
    expect(result?.cause).toBe('ordinary');
    expect(result?.proposed).toBeUndefined();
    expect(result?.site).toBeUndefined();
  });
  it.each([
    'https://journals.ametsoc.org/downloadpdf/view/journals/apme/42/9/1520-0450_2003_042_1273_pacoau_2.0.co_2.pdf',
    'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf?checksum=private',
    'https://www.nature.com/articles/s41586-026-12345-9.pdf',
    'https://acp.copernicus.org/articles/26/14303/2026/acp-26-14303-2026.pdf',
    'https://www.pnas.org/doi/pdf/10.1073/test',
    'https://agupubs.onlinelibrary.wiley.com/doi/pdf/10.1002/test'
  ])('signals a specific site but creates no article association for %s', async url => {
    const result = await decide(download(url), DEFAULT_SETTINGS, []);
    expect(result?.cause).toBe('unmatched');
    expect(result?.site).toBe(new URL(url).hostname);
    expect(result?.proposed).toBeUndefined();
    expect(result?.pageUrl).toBeUndefined();
    expect(result?.metadata).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('private');
  });
  it('recognizes an exact DOI resolver without suggesting a site grant', () => {
    expect(unmatchedEvidence(download('https://doi.org/10.1038/example'))).toEqual({cause:'unmatched'});
  });
});
