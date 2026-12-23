import { build } from 'vite';
import { mkdir, copyFile, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
await build({ configFile: false, build: {
  outDir: 'dist', emptyOutDir: true, target: 'es2022', cssMinify: false,
  rollupOptions: { input: { popup: 'popup.html', options: 'options.html', background: 'src/background.ts' },
    output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' } }
}});
await build({ configFile: false, publicDir: false, build: {
  outDir: 'dist', emptyOutDir: false, target: 'es2022',
  lib: { entry: 'src/content.ts', name: 'PaperNamerContent', formats: ['iife'], fileName: () => 'content.js' }
}});
await mkdir('dist', { recursive: true });
await copyFile('public/manifest.json', 'dist/manifest.json');
await copyFile('README.md', 'dist/README.md');
await copyFile('TESTING.md', 'dist/TESTING.md');
await copyFile('PRIVACY.md', 'dist/PRIVACY.md');
await cp('docs', 'dist/docs', { recursive: true });
const notices = [];
const { packages } = JSON.parse(await readFile('package-lock.json', 'utf8'));
for (const [path, pkg] of Object.entries(packages)) {
  if (!path || pkg.dev || pkg.optional) continue;
  const files = await readdir(path);
  const license = files.find(f => /^licen[cs]e(\.txt|\.md)?$/i.test(f));
  if (!license) throw new Error('Missing license for ' + path);
  notices.push(path.split('node_modules/').at(-1) + ' ' + pkg.version + '\n' +
    (await readFile(join(path, license),'utf8')).trim());
}
await writeFile('dist/THIRD_PARTY_NOTICES.txt', notices.join('\n\n----------------------------------------\n\n') + '\n');
