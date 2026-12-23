import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { cp, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

// A real unpacked MV3 extension in an isolated profile, never the user's browser profile.
// The test copy alone grants localhost up front to avoid automating a native permission dialog.
const runDir = resolve('test-results', `browser-${Date.now()}`);
const extension = join(runDir, 'extension');
const downloads = join(runDir, 'downloads');
await mkdir(downloads, { recursive: true });
await mkdir(join(runDir, 'profile', 'Default'), { recursive: true });
await writeFile(join(runDir, 'profile', 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true }, plugins: { always_open_pdf_externally: true } }));
await cp(resolve(process.env.PAPER_TEST_EXTENSION || 'dist'), extension, { recursive: true });
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*', 'https://www.annualreviews.org/*',
  'https://journals.ametsoc.org/*', 'https://acp.copernicus.org/*', 'https://api.crossref.org/*'];
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest, null, 2));
const fixtures = {};
for (const name of ['nature', 'pnas', 'ams', 'agu', 'copernicus']) fixtures[name] = await readFile(resolve('tests/fixtures', `${name}.html`), 'utf8');
function pdf() {
  let body = '%PDF-1.4\n'; const offsets = [0];
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] >>'];
  objects.forEach((content, i) => { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${content}\nendobj\n`; });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map(x => String(x).padStart(10, '0') + ' 00000 n ').join('\n')}\ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return body;
}
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/article/')) {
    const name = path.split('/').pop();
    let html = fixtures[name];
    if (name === 'doi-redirect') html = fixtures.pnas.replaceAll('test.pnas', 'redirect.pnas');
    if (name === 'different-author-doi') html = fixtures.nature.replaceAll('test-nature', 'citation-a')
      .replace('"ScholarlyArticle"', '"ScholarlyArticle","identifier":"10.1038/different-article"');
    if (name === 'unknown-journal') html = fixtures.nature.replaceAll('test-nature', 'test-unknown-journal')
      .replace('content="Nature"', 'content="Example Journal of Climate"').replace('content="0028-0836"', 'content=""')
      .replace(/<a id="(?:si|review)"[^>]*>.*?<\/a>/g, '');
    if (name === 'missing') html = fixtures.nature.replace(/<script type="application\/ld\+json">.*?<\/script>/s, '')
      .replaceAll('test-nature', 'test-missing').replace('test-peer-review.pdf', 'missing-peer-review.pdf');
    if (name === 'redirect') html = fixtures.ams.replaceAll('/view/journals/clim/39/1/test-ams.pdf', '/redirect.pdf');
    if (name === 'cancel') html = fixtures.nature.replaceAll('/articles/test-nature.pdf', '/slow.pdf');
    if (name === 'unrelated') html = '<html><body><a id="body" href="/manual.pdf">Download PDF</a></body></html>';
    if (html) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
  }
  if (path === '/doi/pdf/10.1073/redirect.pnas') { res.writeHead(302, { Location: '/doi/pdf/10.1073/another' }); res.end(); return; }
  if (path === '/redirect.pdf') { res.writeHead(302, { Location: '/cdn/download.pdf?token=local-test' }); res.end(); return; }
  if (path === '/fail.pdf') { res.writeHead(404); res.end(); return; }
  if (path === '/slow.pdf') {
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="paper.pdf"', 'Content-Length': '1000000' });
    res.write(pdf()); const timer = setTimeout(() => res.destroy(), 20000); res.on('close', () => clearTimeout(timer)); return;
  }
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="paper.pdf"' }); res.end(pdf());
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let context;
let diagnosticsPage;
const assertions = [];
const check = (label, fn) => { fn(); assertions.push(label); console.log(`PASS ${label}`); };
try {
  const executablePath = process.env.PAPER_TEST_EXECUTABLE;
  const launchOptions = {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }), headless: true,
    acceptDownloads: true, viewport: { width: 1100, height: 1000 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run']
  };
  context = await chromium.launchPersistentContext(join(runDir, 'profile'), launchOptions);
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: extension });
  // CDP allow/allowAndName bypass onDeterminingFilename. Restore the normal browser download flow.
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true });
  let ui = await context.newPage();
  await ui.goto(`chrome-extension://${id}/options.html`).catch(error => {
    if (!error.message.includes('interrupted by another navigation')) throw error;
  });
  diagnosticsPage = ui;
  await ui.getByRole('heading', { name: 'Name-paper-cloud', exact: true }).waitFor();
  await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'SETTINGS', settings: { crossref: false } }));
  await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'SYNC' }));
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const records = () => ui.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' })).then(s => s.records);
  async function waitFor(test, description) {
    for (let i = 0; i < 100; i++) { if (await test()) return; await new Promise(r => setTimeout(r, 100)); }
    throw new Error('Timed out: ' + description);
  }
  async function open(name) {
    const page = await context.newPage(); await page.goto(`${base}/article/${name}`);
    if (name !== 'unrelated') await waitFor(async () => {
      const state = await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
      return state.snapshots.some(s => s.pageUrl.endsWith(`/article/${name}`));
    }, `snapshot ${name}`);
    return page;
  }
  async function download(page, selector = '#body', initial) {
    const before = initial || new Set((await records()).map(r => r.id));
    const event = page.waitForEvent('download'); await page.locator(selector).click(); await event;
    await waitFor(async () => (await records()).some(r => !before.has(r.id) && r.state !== 'progress'), 'download completion');
    return (await records()).find(r => !before.has(r.id));
  }
  // Exact historical journal routes, with synthetic HTML and PDF bytes only.
  // Stub lookup in the isolated worker so no test DOI leaves this process.
  const worker = context.serviceWorkers().find(w=>w.url().includes(id));
  assert.ok(worker,'active extension service worker');
  const doi = '10.1175/1520-0450(2003)042<1273:pacoau>2.0.co;2';
  const dixonTitle = "Patterns and Causes of Atlanta's Urban Heat Island–Initiated Precipitation";
  const amsRoot = 'https://journals.ametsoc.org';
  const stem = '/view/journals/apme/42/9/1520-0450_2003_042_1273_pacoau_2.0.co_2';
  const dixonPdf = amsRoot+'/downloadpdf'+stem+'.pdf';
  await worker.evaluate(({doi,title})=>{
    globalThis.testLookups = [];
    globalThis.fetch = async (input,init)=>{
      globalThis.testLookups.push({url:String(input), credentials:init.credentials, referrerPolicy:init.referrerPolicy});
      if (String(input) !== 'https://api.crossref.org/works/'+encodeURIComponent(doi)) return new Response('',{status:404});
      return Response.json({message:{DOI:doi, type:'journal-article', title:[title], author:[{family:'Dixon'}],
        'container-title':['Journal of Applied Meteorology'],'short-container-title':['J. Appl. Meteor.'],'published-print':{'date-parts':[[2003]]}}});
    };
  },{doi,title:dixonTitle});
  await context.route(amsRoot+'/**',route=>route.request().url().endsWith('.xml')?
    route.fulfill({contentType:'text/html; charset=utf-8',body:'<meta name="citation_title" content="'+dixonTitle+'"><meta name="citation_journal_title" content="Journal of Applied Meteorology"><meta name="citation_volume" content="42"><meta name="citation_publication_date" content="2003/09/01"><meta name="citation_doi" content="'+doi.replace('<','&lt;').replace('>','&gt;')+'"><a id="body" href="'+dixonPdf+'">PDF</a>'}):
    route.fulfill({contentType:'application/pdf',headers:{'Content-Disposition':'attachment; filename="dixon.pdf"'},body:pdf()}));
  await ui.evaluate(()=>chrome.runtime.sendMessage({type:'SETTINGS',settings:{crossref:true}}));
  await ui.evaluate(()=>chrome.runtime.sendMessage({type:'SYNC'}));
  const ams = await context.newPage();
  await ams.goto(amsRoot+stem+'.xml');
  await waitFor(async()=>!!(await ui.evaluate(()=>chrome.runtime.sendMessage({type:'GET_STATE'}))).crossrefCache[doi],'exact Dixon lookup before download');
  const requests=await worker.evaluate(()=>globalThis.testLookups);
  const beforeDownload = await records();
  check('AMS opening prefetches one exact DOI before any download, without credentials',()=>{
    assert.deepEqual(requests,[{url:'https://api.crossref.org/works/'+encodeURIComponent(doi), credentials:'omit',referrerPolicy:'no-referrer'}]);
    assert.equal(beforeDownload.length,0);
  });
  const dixonResult = await download(ams);
  check('AMS 2003 Dixon uses the verified author and year on disk',()=>{
    assert.match(dixonResult.actual,/J Appl Meteor - 2003 - Dixon - Patterns/);
    assert.equal(dixonResult.metadata.sources.author,'Crossref author.family');
  });
  assert.ok((await readFile(dixonResult.actual,'utf8')).startsWith('%PDF-'));
  await ams.close();
  await ui.evaluate(()=>chrome.runtime.sendMessage({type:'SETTINGS',settings:{crossref:false}}));
  const acpTitle='Cloud vertical structure across China from a national Ka-band cloud radar network: thermodynamic, dynamical, and land-surface controls';
  const acpHTML = fixtures.copernicus.replaceAll('García-López','Xu').replace('Aerosol–cloud interactions and NOx',acpTitle)
    .replaceAll('/26/100/', '/26/14303/').replaceAll('acp-26-100-', 'acp-26-14303-').replace('10.5194/test-acp','10.5194/acp-26-14303-2026');
  await context.route('https://acp.copernicus.org/**',route=>route.request().url().endsWith('.pdf')?
    route.fulfill({contentType:'application/pdf',headers:{'Content-Disposition':'attachment; filename="acp.pdf"'},body:pdf()}):
    route.fulfill({contentType:'text/html; charset=utf-8',body:acpHTML}));
  const acp = await context.newPage();
  await acp.goto('https://acp.copernicus.org/articles/26/14303/2026/');
  // No manual delay or snapshot poll before the click.
  const acpResult = await download(acp,'#body',new Set([dixonResult.id]));
  check('early click on ACP long-title page names the article and preserves internal hyphens',()=>{
    assert.match(acpResult.actual,/Atmos Chem Phys - 2026 - Xu - Cloud vertical structure.*Ka-band/);
    assert.equal(acpResult.metadata.title,acpTitle);
    assert.match(acpResult.proposed,/network：/);
  });
  assert.ok((await readFile(acpResult.actual,'utf8')).startsWith('%PDF-'));
  await acp.close();
  await ui.getByRole('button', { name: '期刊缩写', exact: true }).click();
  await ui.getByRole('textbox', { name: '期刊缩写映射' }).fill('Example Journal = Ex J');
  await ui.getByRole('button', { name: '保存缩写表' }).click();
  await ui.getByRole('status').filter({ hasText: '缩写表已保存' }).waitFor();
  await ui.getByRole('button', { name: '网站与核验', exact: true }).click();
  await ui.getByText('添加其他网站', { exact:true }).click();
  assert.ok(await ui.getByRole('button', { name: '授权此网站', exact: true }).isVisible());
  await ui.getByRole('button', { name: '本地记录', exact: true }).click();
  assert.ok(await ui.getByRole('button', { name: '清除本地记录和缓存' }).isVisible());
  await ui.getByRole('button', { name: '网站与核验', exact: true }).click();
  await ui.getByLabel('自动命名').uncheck();
  await waitFor(async () => !(await ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_STATE'}))).settings.enabled, 'UI toggle saved');
  await ui.reload();
  assert.equal(await ui.getByLabel('自动命名').isChecked(), false);
  const nature = await context.newPage();
  await nature.goto(base + '/article/nature');
  assert.ok(!(await ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_STATE'}))).snapshots.some(s => s.pageUrl.endsWith('/article/nature')));
  await ui.getByLabel('自动命名').check();
  await waitFor(async () => (await ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_STATE'}))).settings.enabled, 'UI toggle restored');
  await waitFor(async () => (await ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_STATE'}))).snapshots.some(s => s.pageUrl.endsWith('/article/nature')), 'capture without reload after enabling');
  const enabled = await ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_STATE'}));
  check('re-enable captures unchanged Nature tab and preserves abbreviation mappings', () => {
    assert.equal(enabled.settings.abbreviations['Example Journal'], 'Ex J');
    assert.equal(enabled.snapshots.filter(s => s.pageUrl.endsWith('/article/nature')).length, 1);
  });
  let r = await download(nature);
  check('article is renamed on disk by the actual downloads API', () => { assert.match(r.actual, /Nature - 2026 - Zhu - Atmospheric CH4/); assert.equal(r.reason, ''); });
  check('downloaded PDF exists', () => assert.ok(r.actual.startsWith(downloads)));
  assert.ok((await readFile(r.actual, 'utf8')).startsWith('%PDF-'));
  r = await download(nature);
  check('same-name downloads use browser uniquify', () => assert.match(r.actual, / \(1\)\.pdf$/));
  const duplicate = r;
  const unknownJournal = await open('unknown-journal'); const unknownRecord = await download(unknownJournal);
  check('unknown journal uses word initials on disk with a generated-source label', () => {
    assert.match(unknownRecord.actual, /EJOC - 2026 - Zhu - Atmospheric CH4/);
    assert.equal(unknownRecord.reason, ''); assert.match(unknownRecord.metadata.sources.journal, /自动生成/);
  });
  // Synthetic page/PDF served at the real publisher origin via interception, not a live publisher download.
  const annualPage = 'https://www.annualreviews.org/content/journals/10.1146/annurev-fluid-010816-060231';
  const annualPdf = 'https://www.annualreviews.org/docserver/fulltext/fluid/49/1/annurev-fluid-010816-060231.pdf';
  await context.route('https://www.annualreviews.org/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/content/journals/')) {
      await route.fulfill({ contentType: 'text/html', body: `<meta name="citation_title" content="Cloud-Top Entrainment in Stratocumulus Clouds"><meta name="citation_journal_title" content="Annual Review of Fluid Mechanics"><meta name="citation_author_lastname" content="Mellado"><meta name="citation_publication_date" content="2017/01/03"><meta name="citation_volume" content="49"><meta name="citation_doi" content="10.1146/annurev-fluid-010816-060231"><a id="body" href="${annualPdf}?expires=1&id=test&accname=guest&checksum=old">PDF</a>` });
    } else {
      await route.fulfill({ contentType: 'application/pdf', headers: { 'Content-Disposition': 'attachment; filename="annual.pdf"' }, body: pdf() });
    }
  });
  const direct = await context.newPage();
  await direct.setContent(`<a id="body" href="${annualPdf}?checksum=temporary">PDF</a>`);
  const firstAnnual = await download(direct);
  check('direct Annual Reviews PDF without Crossref preserves original and stores only a DOI placeholder', () => {
    assert.equal(firstAnnual.proposed, undefined);
    assert.equal(firstAnnual.metadata?.doi, '10.1146/annurev-fluid-010816-060231');
    assert.equal(firstAnnual.metadata?.title, '');
    assert.match(firstAnnual.actual, /annual\.pdf$/);
  });
  const annual = await context.newPage(); await annual.goto(annualPage + '?view=full');
  await waitFor(async () => (await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }))).snapshots.some(s => s.pageUrl === annualPage + '?view=full'), 'Annual Reviews snapshot');
  const annualRecord = await download(annual);
  check('Annual Reviews signed URL names the downloaded PDF using the article DOI', () => {
    assert.match(annualRecord.actual, /AROFM - 2017 - Mellado - Cloud-Top Entrainment in Stratocumulus Clouds\.pdf$/);
    assert.equal(annualRecord.reason, '');
  });
  r = await download(nature, '#si');
  check('supplement is linked to its article', () => assert.match(r.actual, / - SI - 41586_MOESM1_ESM\.pdf$/));
  r = await download(nature, '#review');
  check('peer review uses the correct suffix', () => assert.match(r.actual, / - PeerReview - test-peer-review\.pdf$/));
  const agu = await open('agu'), pnas = await open('pnas');
  const beforeIds = new Set((await records()).map(r => r.id));
  await Promise.all([agu.locator('#body').click(), pnas.locator('#body').click()]);
  await waitFor(async () => (await records()).filter(r => !beforeIds.has(r.id) && r.state === 'complete').length === 2, 'concurrent downloads');
  const concurrent = (await records()).filter(r => !beforeIds.has(r.id));
  check('concurrent tabs do not exchange metadata', () => {
    assert.ok(concurrent.some(r => r.actual.includes('de Roode'))); assert.ok(concurrent.some(r => r.actual.includes('Schiro')));
  });
  const missing = await open('missing'); r = await download(missing);
  check('missing author preserves original filename', () => { assert.equal(r.proposed, undefined); assert.match(r.reason, /第一作者姓氏/); assert.match(r.actual, /paper(?: \(\d+\))?\.pdf$/); });
  const missingRecord = r;
  const unrelated = await open('unrelated'); r = await download(unrelated);
  const ordinary = r;
  check('ordinary PDF is quiet and unchanged', () => { assert.equal(r.proposed, undefined); assert.equal(r.cause, 'ordinary'); });
  const redirect = await open('redirect'); r = await download(redirect);
  check('redirect preserves correct article association', () => assert.match(r.actual, /J Clim - 2026 - Hong/));
  const copernicus = await open('copernicus'); r = await download(copernicus);
  check('Unicode surname survives disk naming', () => assert.match(r.actual, /García-López/));

  // Terminate the actual service worker, then wake it with a download event.
  const asleepBefore = new Set((await records()).map(r => r.id));
  const browserSession = await context.newCDPSession(ui);
  await browserSession.send('ServiceWorker.enable');
  await browserSession.send('ServiceWorker.stopAllWorkers');
  await waitFor(async () => !(await cdp.send('Target.getTargets')).targetInfos.some(t => t.type === 'service_worker' && t.url.includes(id)), 'worker stopped');
  r = await download(agu, '#body', asleepBefore);
  check('worker restart preserves article metadata', () => assert.match(r.actual, /de Roode/));

  const cancel = await open('cancel');
  const cancelBefore = new Set((await records()).map(r => r.id));
  await cancel.locator('#body').click();
  await waitFor(async () => (await records()).some(r => !cancelBefore.has(r.id)), 'slow download start');
  const cancelRecord = (await records()).find(r => !cancelBefore.has(r.id));
  await ui.evaluate(id => chrome.downloads.cancel(id), cancelRecord.id);
  await waitFor(async () => (await records()).find(r => r.id === cancelRecord.id)?.state === 'interrupted', 'cancelled download');
  const cancelled = (await records()).find(r => r.id === cancelRecord.id);
  check('cancelled download carries the user cancellation reason', () => assert.equal(cancelled.downloadError, 'USER_CANCELED'));

  await ui.screenshot({ path: join(runDir, 'settings.png'), fullPage: true });
  await ui.goto(`chrome-extension://${id}/popup.html`);
  await ui.setViewportSize({ width: 400, height: 560 });
  const filter = ui.getByRole('button', { name: /^待核对 / });
  const entry = id => ui.locator('[data-record-id="' + id + '"]');
  const badge = () => ui.evaluate(() => chrome.action.getBadgeText({}));
  await filter.waitFor();
  const snapshot = await records();
  const checkLabel = async (record, text) => {
    const status = await entry(record.id).locator('.status').innerText();
    check(text + ' for ' + record.id, () => assert.equal(status, text));
  };
  await checkLabel(duplicate, '已命名');
  await checkLabel(cancelRecord, '已取消');
  await checkLabel(ordinary, '保留原名');
  await checkLabel(missingRecord, '待补全');
  assert.equal(await ui.locator('form').count(), 0);
  assert.equal(await ui.locator('.entry').count(), snapshot.length);
  const pending = Number(await badge());
  assert.ok(pending >= 2);
  assert.equal(await filter.innerText(), '待核对 ' + pending);
  await filter.click();
  assert.equal(await ui.locator('.entry').count(), pending);
  assert.equal(await entry(cancelRecord.id).count(), 0);
  assert.equal(await entry(ordinary.id).count(), 0);
  await filter.click();
  const all = await ui.locator('.entry').count();
  check('pending count equals badge and switching back restores history', () => assert.equal(all, snapshot.length));
  assert.equal(await ui.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await ui.screenshot({ path: join(runDir, 'popup.png') });
  await entry(duplicate.id).click();
  assert.match(await ui.locator('.file-name').innerText(), / \(1\)\.pdf$/);
  await ui.keyboard.press('Escape');
  assert.equal(await entry(duplicate.id).evaluate(e => e === document.activeElement), true);
  await entry(missingRecord.id).click();
  assert.match(await ui.locator('.reason').innerText(), /第一作者姓氏/);
  await ui.getByText('查看识别依据').click();
  await ui.getByText('10.1038/test-missing', {exact:true}).waitFor();
  await ui.getByRole('button',{name:'补全信息'}).click();
  const editor = ui.locator('.editor');
  assert.equal(await ui.locator('form').count(), 1);
  await editor.locator('input[name="author"]').fill('Zhu');
  await waitFor(async () => (await editor.locator('output').textContent()).includes('Nature - 2026 - Zhu'), 'editable preview');
  const preview = await editor.locator('output').textContent();
  const beforeFiles = await readdir(downloads);
  await editor.locator('input[type="checkbox"]').check();
  await editor.getByRole('button', { name: '复制规范名称' }).click();
  await editor.getByRole('status').filter({ hasText: '已复制' }).waitFor();
  await waitFor(async () => (await badge()) === String(pending - 1), 'badge updated');
  const copied = (await records()).find(r => r.id === missingRecord.id);
  const afterFiles = await readdir(downloads);
  check('verified draft stores the preview and leaves disk unchanged', () => {
    assert.equal(copied.resolution,'copied'); assert.equal(copied.copiedName, preview);
    assert.equal(copied.actual, missingRecord.actual);
    assert.deepEqual(beforeFiles, afterFiles);
  });
  assert.ok((await readFile(missingRecord.actual,'utf8')).startsWith('%PDF-'));
  await filter.click();
  assert.equal(await entry(copied.id).count(),0);
  assert.equal(await ui.locator('.entry').count(),pending - 1);
  check('no UI JavaScript errors', () => assert.deepEqual(errors, []));
  await ui.goto(`chrome-extension://${id}/options.html`);
  const formatTab = () => ui.getByRole('button',{name:'命名格式',exact:true}).click();
  await formatTab();
  await ui.getByLabel('格式模板', {exact:true}).fill('{author}_{year}_{title}');
  await ui.getByRole('button', {name:'保存命名格式',exact:true}).click();
  await ui.getByRole('status').filter({hasText:'命名格式已保存'}).waitFor();
  await ui.getByLabel('格式模板', {exact:true}).fill('{doi}_{title}');
  await ui.getByRole('button', {name:'保存命名格式',exact:true}).click();
  await ui.locator('.panel .feedback').filter({hasText:'仅支持'}).waitFor();
  assert.equal((await ui.evaluate(()=>chrome.runtime.sendMessage({type:'GET_STATE'}))).settings.namingTemplate, '{author}_{year}_{title}');
  await ui.reload();
  await formatTab();
  assert.equal(await ui.getByLabel('格式模板',{exact:true}).inputValue(),'{author}_{year}_{title}');
  r=await download(nature);
  assert.match(r.actual,/Zhu_2026_Atmospheric/);
  assert.ok((await readFile(r.actual,'utf8')).startsWith('%PDF-'));
  r=await download(agu,'#si');
  assert.match(r.actual,/de Roode_2026_.* - SI - Supporting_Information_S1\.pdf$/);
  r=await download(nature,'#review');
  check('custom format names peer review in addition to article and SI downloads',()=>assert.match(r.actual,/Zhu_2026_.* - PeerReview - test-peer-review\.pdf$/));
  const shared = await download(nature, '#si');
  check('one SI URL attributed to different DOIs is not renamed', () => {
    assert.equal(shared.cause, 'conflict');
    assert.equal(shared.proposed, undefined);
    assert.match(shared.actual, /paper(?: \(\d+\))?\.pdf$/);
  });
  await ui.setViewportSize({width:1100,height:1100});
  await ui.screenshot({path:join(runDir,'custom-format-settings.png'),fullPage:true});
  await ui.goto(`chrome-extension://${id}/popup.html`);
  await entry(missingRecord.id).click();
  await ui.getByRole('button',{name:'核对并编辑'}).click();
  await waitFor(async()=>(await ui.locator('.editor output').textContent()).startsWith('Zhu_2026_'),'custom manual preview');
  const oldName = await ui.locator('.file-name').first().innerText();
  check('manual editor previews new template while preserving last copied name',()=>assert.equal(oldName,preview));
  const conflict = await download(await open('doi-redirect'));
  const [redirectItem] = await ui.evaluate(id => chrome.downloads.search({ id }), conflict.id);
  check('a redirect to another DOI keeps the original name on disk', () => {
    assert.ok(redirectItem.url.endsWith('10.1073/redirect.pnas'));
    assert.ok(redirectItem.finalUrl.endsWith('10.1073/another'));
    assert.match(conflict.reason, /DOI 冲突/);
    assert.equal(conflict.proposed, undefined);
    assert.match(conflict.actual, /paper(?: \(\d+\))?\.pdf$/);
  });
  assert.ok((await readFile(conflict.actual, 'utf8')).startsWith('%PDF-'));
  const mixed = await download(await open('different-author-doi'));
  check('different JSON-LD and citation DOIs block naming and author import', () => {
    assert.equal(mixed.proposed, undefined);
    assert.match(mixed.reason, /多个不同的文献 DOI/);
    assert.equal(mixed.metadata?.author, '');
    assert.match(mixed.actual, /paper(?: \(\d+\))?\.pdf$/);
  });
  assert.ok((await readFile(mixed.actual, 'utf8')).startsWith('%PDF-'));
  const recordCount = (await records()).length;
  await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'SETTINGS', settings: { enabled: false } }));
  await context.close();
  context = await chromium.launchPersistentContext(join(runDir, 'profile'), launchOptions);
  const restartCdp = await context.browser().newBrowserCDPSession();
  await restartCdp.send('Extensions.loadUnpacked', { path: extension });
  ui = await context.newPage(); await ui.goto(`chrome-extension://${id}/popup.html`);
  diagnosticsPage = ui;
  const restored = await ui.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
  check('browser restart preserves settings and download history', () => {
    assert.equal(restored.settings.enabled, false); assert.equal(restored.records.length, recordCount); assert.ok(restored.snapshots.length > 0);
    assert.equal(restored.settings.abbreviations['Example Journal'], 'Ex J');
    assert.ok(restored.records.some(r => r.draft?.author === 'Zhu'));
    assert.equal(restored.settings.namingTemplate,'{author}_{year}_{title}');
  });
  await ui.goto(`chrome-extension://${id}/options.html`);
  await formatTab();
  await ui.getByRole('button',{name:'恢复默认格式',exact:true}).click();
  await ui.getByRole('status').filter({hasText:'默认命名格式已恢复'}).waitFor();
  assert.equal((await ui.evaluate(()=>chrome.runtime.sendMessage({type:'GET_STATE'}))).settings.namingTemplate,'{journal} - {year} - {author} - {title}');
  const defaults = await ui.evaluate(()=>chrome.runtime.sendMessage({type:'GET_STATE'}));
  check('default format can be restored without clearing other settings',()=>assert.equal(defaults.settings.abbreviations['Example Journal'], 'Ex J'));
  await ui.goto(`chrome-extension://${id}/popup.html`);
  // Render the actual earlier ACP test record in the isolated test profile only.
  const realText = await readFile(resolve('test-results/real-acp-1792382330505/download-result.json'), 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (realText) {
    await ui.evaluate(record => chrome.storage.local.set({records:[record]}), JSON.parse(realText).record);
    await ui.reload();
    await ui.locator('.entry .ok').waitFor();
    await ui.setViewportSize({width:400,height:950});
    await ui.screenshot({path:join(runDir,'popup-real-acp.png'),fullPage:true});
    await ui.evaluate(records => chrome.storage.local.set({records}), restored.records);
  }
  const disk = await readdir(downloads);
  await writeFile(join(runDir, 'results.json'), JSON.stringify({ browser: context.browser()?.version() || 'persistent Chromium', assertions, files: disk }, null, 2));
  console.log(`Results: ${runDir}`);
} catch (error) {
  if (diagnosticsPage) {
    const diagnostics = await diagnosticsPage.evaluate(async () => ({
      state: await chrome.runtime.sendMessage({ type: 'GET_STATE' }),
      downloads: await chrome.downloads.search({}),
      storage: await chrome.storage.local.get(null)
    })).catch(e => ({ error: e.message }));
    await writeFile(join(runDir, 'failure.json'), JSON.stringify(diagnostics, null, 2));
    console.error('Diagnostics:', runDir);
    await diagnosticsPage.screenshot({path:join(runDir,'failure.png'),fullPage:true}).catch(()=>{});
  }
  throw error;
} finally {
  await context?.close(); await new Promise(resolve => server.close(resolve));
}
