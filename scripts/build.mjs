import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = 'plugin/dist';
await mkdir(out, { recursive: true });
await copyFile('src/kernel.py',join(out,'kernel.py'));
const options = { bundle:true, minify:true, legalComments:'inline', metafile:true };
const server = await build({
  ...options, entryPoints:['src/server.ts'], platform:'node', target:'node22',
  format:'esm', outfile:out + '/server.mjs',
  banner:{js:"import {createRequire} from 'node:module';const require=createRequire(import.meta.url);"}
});
const viewer = await build({
  ...options, entryPoints:['src/viewer.tsx'], write:false, outdir:out,
  platform:'browser', target:'es2022', format:'iife', jsx:'automatic',
  loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl'}
});
const content = ext => viewer.outputFiles.find(f => f.path.endsWith(ext)).text;
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:">
<title>Jupyter Viewer</title><style>${content('.css')}</style></head>
<body><div id="root"></div><script>${content('.js').replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await writeFile(out + '/viewer.html',page);

// Distribute license notices with the exact dependencies included in the bundles.
const dirs = new Set();
for (const result of [server,viewer]) {
  for (const file of Object.keys(result.metafile.inputs)) {
    const pkg = file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/);
    if (pkg) dirs.add(pkg[0]);
  }
}
const notices = [];
const sources = JSON.parse(await readFile('docs/third-party/sources.json','utf8'));
const lock = JSON.parse(await readFile('package-lock.json','utf8')).packages;
for (const dir of [...dirs].sort()) {
  const pkg = JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  let license;
  for (const name of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE-MIT','license','license.md','COPYING']) {
    try { license=await readFile(join(dir,name),'utf8'); break; } catch (err) { if (err.code!=='ENOENT') throw err; }
  }
  // Some npm archives omit the repository license. Only use a reviewed, exact match.
  if (!license?.trim()) {
    const source = sources[pkg.name];
    const entry = lock[dir];
    if (!source || !entry || source.version!==pkg.version || entry.version!==pkg.version ||
        source.spdx!==pkg.license || source.spdx!==entry.license ||
        source.archive!==entry.resolved || source.integrity!==entry.integrity)
      throw Error('Review missing license for '+pkg.name+' '+pkg.version);
    const bytes = await readFile(join('docs/third-party',source.supplement));
    if (createHash('sha256').update(bytes).digest('hex')!==source.license_sha256)
      throw Error('License checksum mismatch for '+pkg.name);
    license = bytes.toString('utf8');
  }
  notices.push([pkg.name+' '+pkg.version,license].join('\n'));
}
await writeFile(out+'/THIRD_PARTY_NOTICES.txt',notices.join('\n\n'));
console.log('Viewer HTML:', Buffer.byteLength(page),'bytes');
