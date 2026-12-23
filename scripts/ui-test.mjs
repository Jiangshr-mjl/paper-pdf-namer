// Run against an unchanged package in a fresh isolated browser profile.
// Native prompt outcomes are simulated in the settings document only. No real sites are contacted.
import { chromium } from 'playwright';
import { resolve, join } from 'node:path';
import { mkdir, cp, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const dest = resolve('test-results', 'ui-' + Date.now());
await mkdir(dest, {recursive:true});
const extension = join(dest, 'extension');
await cp(resolve(process.env.PAPER_TEST_EXTENSION || 'dist'), extension, {recursive:true});
const context = await chromium.launchPersistentContext(join(dest, 'profile'), {
  executablePath: process.env.PAPER_TEST_EXECUTABLE, headless:true, colorScheme:'light',
  ignoreDefaultArgs:['--disable-extensions'], args:['--enable-unsafe-extension-debugging','--no-first-run'],
  viewport: {width:1280,height:800}, reducedMotion:'reduce'
});
const results = {browser:context.browser().version(), tests:[], viewport:[]};
const pass = title => { results.tests.push(title); console.log('PASS', title); };
const ui = await context.newPage();
const errors = [];
ui.on('pageerror', e => errors.push(e.message));
ui.setDefaultTimeout(5500);
const get = (name,role='button') => ui.getByRole(role,{name, exact:typeof name==='string'});
const shot = async (name, fullPage = false) => {
  await ui.evaluate(async() => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(i=>i.decode()));
  });
  await ui.mouse.move(0,0);
  await ui.screenshot({path:join(dest,name+'.png'),fullPage,animations:'disabled'});
};
const state = () => ui.evaluate(() => chrome.runtime.sendMessage({type:'GET_VIEW'}));
const seed = records => ui.evaluate(records => chrome.storage.local.set({records}),records);
const badge = text => ui.waitForFunction(async t => (await chrome.action.getBadgeText({}))===t,text);
async function fits(label) {
  const overflow = await ui.evaluate(() => {
    return [document.documentElement,...document.querySelectorAll('#app, .sheet,.directory,.panel,.actions,.fields,.feedback')].filter(
      el => el.clientWidth && el.scrollWidth > el.clientWidth+1
    ).map(el=>[el.className || el.tagName, el.scrollWidth,el.clientWidth]);
  });
  assert.deepEqual(overflow,[],label);
  results.viewport.push(label);
}
function paper(id, journal, year, author, title, doi, changes={}) {
  const proposed = [journal,year,author,title.replace(':','：')].join(' - ')+'.pdf';
  return { id, createdAt:Date.now()-60000*id, original:'paper.pdf', actual:proposed, proposed, state:'complete', reason:'',
    kind:'Article',label:'',metadata:{journal,journalFull:journal,year,author,title,doi,issn:[],issues:[],volume:'',
    sources:{journal:'已核实期刊缩写',title:'citation_title',author:'JSON-LD familyName',year:'正式卷期年份'}},...changes };
}
const xu = paper(1,'Atmos Chem Phys','2026','Xu','Cloud vertical structure across China from a national Ka-band cloud radar network: thermodynamic, dynamical, and land-surface controls','10.5194/acp-26-14303-2026');
const dixon = paper(2,'J Appl Meteor','2003','',"Patterns and Causes of Atlanta's Urban Heat Island–Initiated Precipitation",'10.1175/1520-0450(2003)042<1273:pacoau>2.0.co;2',
  {proposed:undefined,actual:'pacoau.pdf',reason:'缺少已核实的第一作者姓氏。请核对论文后补全。',cause:'metadata'});
delete dixon.metadata.sources.author;
const annual = paper(3,'Annu Rev Fluid Mech','2017','Mellado','Cloud-Top Entrainment in Stratocumulus Clouds','10.1146/annurev-fluid-010816-060231');
const cancelled = paper(4,'Nature','2026','Zhu','Atmospheric CH4 plateau sustained by NOx emission rise','10.1038/test-nature',
  {state:'interrupted',downloadError:'USER_CANCELED',actual:'paper.pdf'});
const sample = [xu,dixon,annual,cancelled];
try {
  const cdp = await context.browser().newBrowserCDPSession();
  const {id} = await cdp.send('Extensions.loadUnpacked',{path:extension});
  const root = 'chrome-extension://' + id + '/';
  const options = root+'options.html', popup = root+'popup.html';
  await ui.goto(options);
  await get('Name-paper-cloud','heading').waitFor();
  const initial = await ui.evaluate(async()=>({
    granted:(await chrome.permissions.getAll()).origins, manifest:chrome.runtime.getManifest(),
    scripts: await chrome.scripting.getRegisteredContentScripts()
  }));
  assert.deepEqual(initial.granted,[]);
  assert.deepEqual(initial.scripts,[]);
  assert.equal(initial.manifest.name,'Name-paper-cloud');
  assert.equal(initial.manifest.default_locale,'zh_CN');
  assert.match(initial.manifest.description,/论文/);
  results.version = initial.manifest.version;
  await get('全选 6 个平台').waitFor();
  await shot('sites');
  assert.equal(await get('授权所选平台').isDisabled(),true);
  pass('unmodified package starts without optional origins or injected scripts');
  // Test the browser action separately. A headless browser may not expose a toolbar.
  results.action = await ui.evaluate(async () => {
    try {
      await chrome.action.openPopup();
      return {opened:true};
    } catch (error) { return {opened:false,reason:error.message}; }
  });
  if (results.action.opened) {
    results.action.view = await ui.evaluate(async () => {
      for (let i=0; i<30; i++) {
        const popup = chrome.extension.getViews({type:'popup'})[0];
        if (popup?.document.querySelector('.notice h3') && popup.innerHeight>100 && i>=6) {
          return {width:popup.innerWidth,height:popup.innerHeight,scroll:popup.document.body.scrollWidth,
            footer:popup.document.querySelector('footer').getBoundingClientRect().bottom,
            brand:popup.document.querySelector('h1')?.innerText};
        }
        await new Promise(resolve=>setTimeout(resolve,40));
      }
      return null;
    });
    const action = context.pages().find(p=>p.url()===popup);
    if (action) {
      await action.locator('h1').waitFor({timeout:3000});
      results.action.size=await action.evaluate(()=>[innerWidth,innerHeight]);
      await action.screenshot({path:join(dest,'action.png')});
      await action.close();
    }
    await ui.bringToFront();
  }
  console.log('Toolbar API',results.action);
  if (results.action.view) {
    assert.equal(results.action.view.width,400);
    assert.equal(results.action.view.scroll,400);
    assert.ok(results.action.view.footer<=results.action.view.height+1);
    pass('native action popup opens 400px wide with reachable footer');
  }
  // Simulate native consent outcomes and check every exact request, including revocation.
  await ui.evaluate(()=>{
    const granted = new Set();
    window.events = [];
    window.consent = true;
    chrome.permissions.getAll = async()=>({origins:[...granted]});
    chrome.permissions.contains = async({origins})=>origins.every(origin=>granted.has(origin));
    chrome.permissions.request = async({origins})=>{
      window.events.push(origins);
      if (window.consent) origins.forEach(o=>granted.add(o));
      return window.consent;
    };
    chrome.permissions.remove = async({origins})=>{ origins.forEach(o=>granted.delete(o)); return true; };
  });
  await get('全选 6 个平台').click();
  assert.equal(await ui.locator('.platform input:checked').count(),6);
  await get('取消全选').click();
  await get('AMS','checkbox').focus();
  await ui.keyboard.press('Space');
  await get('授权所选平台').click();
  await ui.getByText('已授权 1 个网站范围',{exact:true}).waitFor();
  await ui.evaluate(()=>{window.consent = false;});
  await get('授权并开启').click();
  await ui.getByText(/未授权 Crossref/).waitFor();
  assert.deepEqual(await ui.evaluate(()=>window.events),[['https://journals.ametsoc.org/*'],['https://api.crossref.org/*']]);
  await ui.evaluate(()=>{window.consent = true;});
  await get('授权并开启').click();
  await get('关闭核验').click();
  await get('开启核验').waitFor();
  assert.equal((await state()).settings.crossref,false);
  pass('only AMS requested, Crossref denied then granted and independently disabled');
  await get('期刊缩写').click();
  await ui.getByLabel('期刊缩写映射').fill('Example Journal = E. J.');
  await get('命名格式').click();
  await get('文件类型','combobox').selectOption('SI');
  await get('常用格式','combobox').selectOption('{author} - {year} - {title}');
  await ui.getByText(/Xu - 2026 - Cloud vertical .* - SI - supplement-01.pdf/).waitFor();
  await shot('format');
  await get('文件类型','combobox').selectOption('PeerReview');
  await ui.getByText(/PeerReview - review-01.pdf/).waitFor();
  await get('网站与核验').click();
  await ui.getByText('添加其他网站',{exact:true}).click();
  const address = ui.getByLabel('其他网站地址');
  await address.fill('https://api.crossref.org/works/1');
  await get('授权此网站').click();
  await ui.getByText(/请在 Crossref 提前核验/).waitFor();
  await address.fill('https://acp.copernicus.org/articles/');
  await get('授权此网站').click();
  await ui.getByText('已授权 2 个网站范围').waitFor();
  assert.equal(await get('Copernicus · ACP','checkbox').isChecked(),false);
  assert.equal((await state()).settings.crossref,false);
  await ui.getByText(/管理已授权网站/).click();
  await get('撤销 https://acp.copernicus.org/* 授权').click();
  await ui.getByText('已授权 1 个网站范围').waitFor();
  await get('撤销 Crossref 授权').click();
  await get('授权并开启').waitFor();
  await ui.evaluate(()=>{
    const send=chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async msg=> msg.type==='SETTINGS' ? {error:'设置写入失败'} : send(msg);
  });
  await get('自动命名','checkbox').click();
  await ui.getByText('设置写入失败').waitFor();
  assert.equal(await get('自动命名','checkbox').isChecked(),true);
  assert.equal((await state()).settings.enabled,true);
  pass('failed switch write restores persisted value');
  await get('期刊缩写').click();
  assert.equal(await ui.getByLabel('期刊缩写映射').inputValue(),'Example Journal = E. J.');
  await get('命名格式').click();
  assert.equal(await ui.getByLabel('格式模板').inputValue(),'{author} - {year} - {title}');
  pass('narrow ACP consent, independent revocation, preserved unsaved mapping and template');
  await ui.reload();
  await get('全选 6 个平台').waitFor();
  for (const width of [1100,740,560,320]) {
    await ui.setViewportSize({width,height:800});
    for (const title of ['网站与核验','命名格式','期刊缩写','本地记录']) {
      await get(title).click();
      await fits(title+' '+width);
      if (title==='网站与核验') await shot('sites-'+width,true);
    }
  }
  pass('all settings panels fit at 1100, 740, 560 and 320px');
  await ui.setViewportSize({width:400,height:560});
  await ui.goto(popup);
  await ui.getByText('选择你常用的出版平台').waitFor();
  await shot('first');
  await get('待核对 0').click();
  await ui.getByText('已全部核对').waitFor();
  await get('返回全部记录').click();
  await ui.evaluate(()=>{
    chrome.permissions.getAll = async()=>({origins:['https://acp.copernicus.org/*']});
    window.writes = [];
    Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async name=>{
      window.writes.push(name);
      if (window.denied) throw new Error('Clipboard blocked');
    }});
  });
  await get('刷新记录').click();
  await ui.getByText('还没有下载记录').waitFor();
  await seed(sample);
  const entry = id => ui.locator('[data-record-id="'+id+'"]');
  const filter = () => get(/^待核对 /);
  await get('待核对 1').waitFor();
  await get('自动命名','checkbox').focus();
  await ui.evaluate(()=>document.activeElement.blur());
  assert.equal(await ui.locator('form').count(),0);
  // Remove the refresh message by opening and returning from an actual record.
  await entry(1).click();
  await get('复制保存名').waitFor();
  await shot('detail');
  await ui.keyboard.press('Escape');
  assert.equal(await entry(1).evaluate(el=>document.activeElement===el),true);
  await ui.evaluate(()=>document.activeElement.blur());
  await shot('popup');
  await fits('popup 400x560');
  await ui.setViewportSize({width:400,height:600});
  await fits('popup 400x600');
  await ui.emulateMedia({ colorScheme:'dark' });
  await shot('popup-dark');
  await ui.emulateMedia({ colorScheme:'light' });
  await ui.setViewportSize({width:400,height:560});
  await entry(4).click();
  assert.equal(await ui.locator('form').count(),0);
  await ui.getByText(/下载已取消/).waitFor();
  await ui.keyboard.press('Escape');
  pass('zero-grant onboarding, empty, complete, cancelled, dark mode and keyboard return');
  // A controlled five-row status mix. Real storage and worker, mocked clipboard.
  const mismatch = {...annual,nameMismatch:true,actual:'different.pdf'};
  const ordinary = {id:5,createdAt:Date.now(),state:'complete',original:'notice.pdf',kind:'Unknown',label:'',reason:'已保留原名',cause:'ordinary'};
  const inProgress = {...xu,state:'progress'};
  await seed([inProgress,dixon,mismatch,cancelled,ordinary]);
  await get('待核对 2').click();
  assert.equal(await ui.locator('.entry').count(),2);
  await entry(2).focus();
  await ui.keyboard.press('Enter');
  await get('补全信息').focus();
  await ui.keyboard.press('Enter');
  const author = ui.getByLabel('第一作者姓氏',{exact:true});
  const check = ui.getByLabel('我已核对论文信息和文件类型');
  const copy = get('复制规范名称');
  await author.fill('Dixon');
  await ui.locator('.editor output').filter({hasText:'Dixon'}).waitFor();
  await seed([xu,dixon,mismatch,cancelled,ordinary]);
  assert.equal(await author.evaluate(el=>document.activeElement===el),true);
  await check.check();
  await author.fill('Dixon ');
  assert.equal(await check.isChecked(),false);
  await author.fill('Dixon');
  await filter().click();
  await entry(2).click();
  assert.equal(await author.inputValue(),'Dixon');
  await check.check();
  await ui.evaluate(()=>document.querySelector('.edit-area').scrollIntoView({block:'start'}));
  await shot('editor');
  pass('single lazy editor retains typed text across filtering and other downloads, confirmation resets on edits');
  await ui.evaluate(()=>{window.denied=true;});
  await copy.click();
  await ui.getByText(/无法写入剪贴板/).waitFor();
  assert.equal(await filter().innerText(),'待核对 2');
  await ui.evaluate(()=>{
    window.denied=false;
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.failSave = true;
    chrome.runtime.sendMessage = async msg=>{
      if (msg.type==='SAVE_DRAFT' && window.failSave) {
        window.failSave = false;
        return {error:'模拟存储错误'};
      }
      return send(msg);
    };
  });
  await copy.evaluate(el=>{el.click();el.click();});
  await get('重试保存核对结果').waitFor();
  assert.equal(await filter().innerText(),'待核对 2');
  await get('重试保存核对结果').click();
  await get('待核对 1').waitFor();
  await badge('1');
  assert.equal((await ui.evaluate(()=>window.writes)).length,2);
  assert.equal((await state()).records.find(r=>r.id===2).draft.author,'Dixon');
  await filter().click();
  await entry(3).click();
  assert.equal(await ui.locator('.file-name').count(),2);
  await get('保留实际名称').click();
  await get('待核对 0').waitFor();
  await badge('');
  await ui.keyboard.press('Escape');
  await ui.getByText('已全部核对').waitFor();
  assert.equal((await state()).records.length,5);
  pass('copy failures, double click, retry without second write, mismatch acknowledgement and badge 2 to 1 to 0');
  await ui.reload();
  await get('待核对 0').waitFor();
  const longer = {...xu,kind:'SI',label:'supplement-long-'.repeat(15),actual:'VeryLong'.repeat(28)+'.pdf',
    metadata:{...xu.metadata,author:'García-López',doi:'10.5194/'+('large'.repeat(50))}};
  await seed([longer,...Array.from({length:99},(_,i)=>({...annual,id:100+i}))]);
  await ui.waitForFunction(()=>document.querySelectorAll('.entry').length===100);
  assert.equal(await ui.locator('form').count(),0);
  await entry(1).click();
  await ui.getByText('查看识别依据').click();
  await get('核对并编辑').click();
  assert.equal(await ui.locator('form').count(),1);
  for (const zoom of [1.25,1.5]) {
    await ui.setViewportSize({width:Math.floor(400/zoom),height:Math.floor(560/zoom)});
    await fits('popup ' + zoom);
    await ui.locator('input[name="label"]').scrollIntoViewIfNeeded();
    assert.ok(await ui.locator('input[name="label"]').isVisible());
    await shot('editor-'+zoom,true);
  }
  pass('100 rows use zero forms until editing, long names and DOI fit at 125% and 150% equivalent CSS widths');
  await ui.setViewportSize({width:400,height:560});
  await ui.keyboard.press('Escape');
  await seed([dixon]);
  await entry(2).click();
  await get('补全信息').click();
  await author.fill('Dixon');
  await check.check();
  await ui.evaluate(()=>{
    Object.defineProperty(navigator.clipboard, 'writeText', {value:() => new Promise(resolve=>{ window.finishCopy=resolve; })});
  });
  await copy.click();
  await ui.waitForFunction(()=>typeof window.finishCopy==='function');
  await ui.evaluate(()=>chrome.runtime.sendMessage({type:'CLEAR'}));
  await ui.evaluate(()=>window.finishCopy());
  await ui.getByText('这条记录已清除').waitFor();
  assert.equal((await state()).records.length,0);
  assert.equal(await ui.locator('form').count(),0);
  pass('clearing during copy cannot resurrect an expired entry');
  assert.deepEqual(errors,[]);
  await writeFile(join(dest,'results.json'),JSON.stringify(results,null,2));
  console.log('Results:',dest);
} catch(e) {
  await shot('failure',true).catch(()=>{});
  console.error(dest);
  throw e;
} finally {await context.close();}
