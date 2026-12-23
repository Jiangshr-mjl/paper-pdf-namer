// Render store artwork with the bundled vector mark and actual test screenshots.
// Input must be a passing ui-test run with synthetic, non-personal demonstration data.
import { chromium } from 'playwright';
import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';

const dir = resolve(process.argv[2] || '');
const results = JSON.parse(await readFile(join(dir,'results.json'),'utf8'));
const {version} = JSON.parse(await readFile('public/manifest.json','utf8'));
assert.equal(results.version,version);
const out = resolve('store-release',version,'images');
await mkdir(out,{recursive:true});
const image = async name => 'data:image/png;base64,'+(await readFile(join(dir,name+'.png'))).toString('base64');
const logo = await readFile('public/icons/icon.svg','utf8');
const clouds = await readFile('public/clouds.svg','utf8');
const browser = await chromium.launch({executablePath:process.env.PAPER_TEST_EXECUTABLE,headless:true});
const written = {};
try {
  const page = await browser.newPage({deviceScaleFactor:1,colorScheme:'light',reducedMotion:'reduce'});
  async function output(name,w,h,body,styles='',alpha=false) {
    await page.setViewportSize({width:w,height:h});
    await page.setContent('<html lang="zh-CN"><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}svg,img{display:block}'+styles+'</style><body>'+body+'</body></html>');
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all(Array.from(document.images).map(img=>img.decode()));});
    await page.screenshot({path:join(out,name+'.png'),omitBackground:alpha});
    written[name]=[w,h];
  }
  await output('edge-logo',300,300,logo,'svg{width:100%;height:100%}',true);
  await copyFile('public/icons/icon-128.png',join(out,'chrome-icon.png'));
  written['chrome-icon']=[128,128];
  for (const [name,width,height] of [['promo-small',440,280],['promo-large',1400,560]]) {
    const large = width>500;
    const content = '<div class="mark">'+logo+'</div><div class="cloud">'+clouds+'</div>';
    await output(name,width,height,content,
      'body{position:relative;background:#c9e3eb}svg{width:100%;height:auto}.mark{position:absolute;left:'+(large?'11%':'9%')+';top:'+(large?'19%':'10%')+';width:'+(large?'19%':'27%')+'}.cloud{position:absolute;right:-2%;bottom:-1%;width:'+(large?'108%':'143%')+'}');
  }
  const css = `
    body {background:#e3ebe9; color:#112f49; font:18px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;padding:38px 78px 24px;}
    header { display:flex;align-items:baseline;justify-content:space-between;border-bottom:1px solid #36586c; padding-bottom:16px; }
    h1 { margin:0;font:600 36px/1.4 "SimSun",serif;letter-spacing:1px; }
    header b {font:italic bold 24px Georgia,serif;letter-spacing:-.8px}
    section {display:flex;justify-content:center;gap:86px;margin-top:25px;}
    figure{margin:0;width:400px}
    img{box-shadow:0 9px 25px #253e4d1c,0 0 0 1px #112f4920;border-radius:7px}
    figcaption{display:flex;align-items:center;gap:10px;margin-top:13px;font-weight:500;font-size:17px}
    figcaption span{color:#a33a1f;font:italic 20px Georgia,serif}
    small{margin-left:auto;color:#405962;font-size:14px}
  `;
  const figure = async (name,num,title) => '<figure><img width="400" src="'+await image(name)+'"><figcaption><span>'+num+'</span>'+title+'<small>示例记录</small></figcaption></figure>';
  const header = title => '<header><h1>'+title+'</h1><b>Name-paper-cloud</b></header>';
  await output('01-library',1280,800,header('下载论文时，自动生成规范文件名')+
    '<section>'+await figure('popup','01','按题名浏览下载记录')+await figure('detail','02','查看并复制实际保存名')+'</section>',css);
  for (const [source,name] of [['sites','02-sites'],['format','03-template']]) {
    await copyFile(join(dir,source+'.png'),join(out,name+'.png'));
    written[name]=[1280,800];
  }
  const review = '<section><aside><div>核对记录</div><h2>信息不足时，<br>先保留原名。</h2><p>核对期刊、年份、第一作者姓氏和标题，确认文件类型后复制规范名称。</p><p>复制后，记录从待核对中移出。已保存的 PDF 需要在文件管理器中手动改名。</p></aside>'+await figure('editor','03','补全并预览文件名')+'</section>';
  await output('04-review',1280,800,header('缺少的信息，由你核实')+review, css+`
    body{background:#f2efe4}section{align-items:center;gap:100px}aside{width:395px}
    aside div{color:#a33a1f;font-size:17px;font-weight:600;letter-spacing:3px}
    aside h2{font:650 47px/1.34 SimSun,serif;margin:15px 0 28px}
    aside p{margin:18px 0 0;color:#304e61;line-height:1.85;font-size:20px}
  `);
  for (const [name,[w,h]] of Object.entries(written)) {
    const png=await readFile(join(out,name+'.png'));
    assert.equal(png.readUInt32BE(16),w,name);
    assert.equal(png.readUInt32BE(20),h,name);
    if (name.startsWith('0')||name.startsWith('promo')) assert.equal(png[25],2,'Store screenshots must be RGB '+name);
  }
  await writeFile(join(out,'dimensions.json'),JSON.stringify(written,null,2));
  console.log(out);
} finally {await browser.close();}
