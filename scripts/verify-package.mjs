import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { basename, join, resolve, posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const hash = data => createHash('sha256').update(data).digest('hex');
const json = async path => JSON.parse(await readFile(path,'utf8'));
const { version } = await json('package.json');
const lock = await json('package-lock.json');
assert.equal(lock.version, version);
assert.equal(lock.packages[''].version, version);
const dir = resolve('test-results','packages-'+Date.now());
const store = join('store-release',version);
const expected = new Map();
async function walk(path='') {
  for (const entry of await readdir(join('dist',path),{withFileTypes:true})) {
    const name = posix.join(path,entry.name);
    if (entry.isDirectory()) await walk(name);
    else expected.set(name,hash(await readFile(join('dist',name))));
  }
}
await walk();
const verified = {};
for (const [label,path] of [['local','release/paper-pdf-namer-'+version+'.zip'], ['store',join(store,'Name-paper-cloud-'+version+'.zip')]]) {
  const bytes = await readFile(path);
  const root = join(dir,label);
  const entries = new Map();
  const end = bytes.length-22;
  assert.equal(bytes.readUInt32LE(end),0x06054b50);
  let cursor = bytes.readUInt32LE(end+16);
  for (let n=0; n<bytes.readUInt16LE(end+10); n++) {
    assert.equal(bytes.readUInt32LE(cursor),0x02014b50);
    const nameLength=bytes.readUInt16LE(cursor+28);
    const name=bytes.toString('utf8',cursor+46,cursor+46+nameLength);
    assert.ok(!entries.has(name) && expected.has(name) && !/(^|\/)\.\.(\/|$)|[:\\]|^\//.test(name),name);
    const offset=bytes.readUInt32LE(cursor+42);
    assert.equal(bytes.readUInt32LE(offset),0x04034b50);
    assert.equal(bytes.readUInt16LE(offset+8),8);
    const start=offset+30+bytes.readUInt16LE(offset+26)+bytes.readUInt16LE(offset+28);
    const file=inflateRawSync(bytes.subarray(start,start+bytes.readUInt32LE(cursor+20)));
    assert.equal(hash(file),expected.get(name),name);
    assert.equal(file.length,bytes.readUInt32LE(cursor+24));
    assert.equal(bytes.toString('utf8',offset+30,offset+30+nameLength),name);
    entries.set(name,file);
    await mkdir(join(root,posix.dirname(name)),{recursive:true});
    await writeFile(join(root,name),file);
    cursor+=46+nameLength+bytes.readUInt16LE(cursor+30)+bytes.readUInt16LE(cursor+32);
  }
  assert.equal(cursor,end);
  const manifest=await json(join(root,'manifest.json'));
  assert.equal(manifest.version,version);
  assert.deepEqual(manifest.permissions,['downloads','storage','scripting']);
  assert.equal(manifest.host_permissions,undefined);
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.default_locale,'zh_CN');
  const catalog=await json(join(root,'_locales/zh_CN/messages.json'));
  assert.equal(catalog.extensionName.message,'Name-paper-cloud');
  assert.ok(catalog.extensionDescription.message.length<=132);
  for (const required of [manifest.action.default_popup,manifest.options_page,manifest.background.service_worker,
    'content.js','clouds.svg','popup.js','options.js','THIRD_PARTY_NOTICES.txt',...Object.values(manifest.icons)]) {
    assert.ok(entries.has(required),required);
  }
  for (const [name,file] of entries) {
    if (label==='store') assert.match(name,/^(?:(?:assets|chunks|icons)\/[\w.-]+\.(?:js|css|png)|(?:popup|options)\.html|(?:popup|background|content|options)\.js|manifest\.json|_locales\/zh_CN\/messages\.json|clouds\.svg|THIRD_PARTY_NOTICES\.txt)$/);
    const sources = name.endsWith('.html') ? /(?:src|href)="([^"]+)"/g :
      name.endsWith('.md') ? /(?:src="|\]\()([^")]+)["\)]/g : name.endsWith('.js') ? /(?:from|import)\s*["'](\.[^"']+\.js)["']/g : null;
    if (!sources) continue;
    for (const [,link] of file.toString().matchAll(sources)) {
      if (/^(?:https?:|#|mailto:)/.test(link)) continue;
      const target = posix.join(posix.dirname(name),link.split('#')[0]);
      assert.ok(entries.has(target),name+' links to missing '+target);
    }
  }
  if (label==='local') {
    assert.equal(entries.size,expected.size);
    for (const doc of ['README.md','PRIVACY.md','TESTING.md','docs/DEVELOPMENT.md']) assert.ok(entries.has(doc),doc);
    const readme = entries.get('README.md').toString('utf8');
    const releases = 'https://github.com/Jiangshr-mjl/paper-pdf-namer/releases';
    const download = releases + '/download/v' + version + '/' + basename(path);
    const links = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(m => m[1]);
    const downloads = links.filter(link => link.startsWith(releases + '/download/'));
    assert.ok(downloads.length && downloads.every(link => link === download), 'README must link to ' + download);
    assert.ok(links.includes(releases + '/tag/v' + version), 'README release notes must use the current tag');
  }
  for (const name of expected.keys()) {
    if (!name.startsWith('docs/') && !name.endsWith('.md') && name!=='icons/icon.svg') assert.ok(entries.has(name),name);
  }
  verified[label] = {path, bytes:bytes.length, sha256:hash(bytes), files:Object.fromEntries([...entries.keys()].map(name=>[name,expected.get(name)]))};
}
await writeFile(join(dir,'results.json'),JSON.stringify(verified,null,2));
await writeFile(join(store,'SHA256.txt'),verified.store.sha256+'  Name-paper-cloud-'+version+'.zip\n');
console.log('Verified local and store ZIP contents:',dir);
console.log('GitHub ZIP SHA-256',verified.local.sha256);
console.log('Store SHA-256',verified.store.sha256);
