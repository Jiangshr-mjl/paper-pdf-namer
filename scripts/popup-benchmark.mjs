// Local synthetic records only. Use the same machine and browser for before / after.
import { chromium } from 'playwright';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, cp } from 'node:fs/promises';
const dest = resolve('test-results', 'popup-' + Date.now());
await mkdir(dest, { recursive: true });
const ext = join(dest, 'extension');
await cp(resolve(process.argv[2] || 'dist'), ext, {recursive:true, filter: path => !path.endsWith('.zip')});
const ctx = await chromium.launchPersistentContext(join(dest, 'profile'), {
  executablePath: process.env.PAPER_TEST_EXECUTABLE, headless: true,
  ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging','--no-first-run'],
  viewport: {width:400,height:560}
});
try {
  const cdp = await ctx.browser().newBrowserCDPSession();
  const {id} = await cdp.send('Extensions.loadUnpacked', {path:ext});
  const p = await ctx.newPage();
  const url = 'chrome-extension://' + id + '/popup.html';
  await p.goto(url);
  await p.waitForSelector('main button');
  const report = {browser:ctx.browser().version(), version: await p.evaluate(()=>chrome.runtime.getManifest().version), results:[]};
  for (const count of [0,10,100]) {
    await p.evaluate(async size=>{
      const title='Cloud vertical structure across China from a national Ka-band cloud radar network: thermodynamic, dynamical, and land-surface controls';
      const records=Array.from({length:size},(_,i)=>{
        const proposed='Atmos Chem Phys - 2026 - Xu - '+title.replace(':','：')+' ('+i+').pdf';
        return {id:i+1,createdAt:Date.now()-60000*i,kind:'Article',label:'',state:'complete',reason:'',original:'paper.pdf',actual:proposed,proposed,
        metadata:{journal:'Atmos Chem Phys',journalFull:'Atmospheric Chemistry and Physics',author:'Xu',year:'2026',title,doi:'10.5194/acp-26-14303-2026',volume:'26',sources:{},issues:[],issn:[]}};
      });
      await chrome.storage.local.set({records});
    },count);
    const times=[];
    for(let i=0;i<=30;i++){
      await p.reload({waitUntil:'domcontentloaded'});
      const result=await p.evaluate(size=>new Promise((done,reject)=>{
        const ready=()=>{
          const btn=document.querySelector('main button');
          if(btn && (!size || document.body.textContent.includes('Cloud vertical')) && btn.getBoundingClientRect().height){
            done({ms:performance.now(),forms:document.forms.length,controls:document.querySelectorAll('input,select,textarea').length,elements:document.querySelectorAll('*').length});return;
          }
          if(performance.now()>5000)reject(Error('No interactive UI'));else requestAnimationFrame(ready);
        };ready();
      }),count);
      times.push(result);
    }
    const cold=times.shift(),sorted=times.map(t=>t.ms).sort((a,b)=>a-b);
    report.results.push({count,firstReload:cold,median:(sorted[14]+sorted[15])/2,p95:sorted[28],times:sorted});
    console.log(count,cold,sorted[14],sorted[28]);
  }
  await writeFile(join(dest,'results.json'),JSON.stringify(report,null,2));
  console.log(dest);
} finally { await ctx.close(); }
