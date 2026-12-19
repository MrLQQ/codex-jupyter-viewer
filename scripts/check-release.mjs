import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

export function verifyArchive(archive,tag) {
  const file=basename(archive);
  const match=/^codex-jupyter-viewer-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-([a-f0-9]{12})\.zip$/.exec(file);
  if (!isAbsolute(archive) || !match || tag!=='v'+match[1])
    throw Error('Expected a versioned Jupyter Viewer release ZIP matching the stable tag.');
  if (!lstatSync(archive).isFile() || !lstatSync(archive+'.sha256').isFile())
    throw Error('Expected regular ZIP and SHA-256 files.');
  const sha256=createHash('sha256').update(readFileSync(archive)).digest('hex');
  const record=readFileSync(archive+'.sha256','utf8').replace(/\r?\n$/,'');
  if (record!==sha256+'  '+file) throw Error('ZIP SHA-256 or filename mismatch. Download both release files again.');
  return {version:match[1],commit:match[2],sha256};
}

// Compare directly with the verified ZIP, without extracting over any existing files.
export function readEntry(archive,path) {
  const windows=process.platform==='win32';
  const tool=windows?join(process.env.SystemRoot,'System32','tar.exe'):'/usr/bin/unzip';
  const entry=basename(archive,'.zip')+'/'+path;
  return execFileSync(tool,[windows?'-xOf':'-p',basename(archive),entry],
    {cwd:dirname(archive),stdio:'pipe',windowsHide:true,timeout:10000,maxBuffer:16*1024*1024});
}

export function checkRelease(root,archive,tag) {
  const release=verifyArchive(archive,tag);
  const {version}=release;
  const dir=realpathSync(root);
  function read(path) {
    const file=join(dir,path);
    if (realpathSync(file)!==file || !lstatSync(file).isFile())
      throw Error('Unexpected release file or link: '+path);
    const bytes=readEntry(archive,path);
    if (!bytes.length || !bytes.equals(readFileSync(file))) throw Error('Release file mismatch: '+path);
    return bytes;
  }
  const name='codex-jupyter-viewer';
  const market=JSON.parse(read('.agents/plugins/marketplace.json'));
  const plugin=market.plugins?.[0];
  if (market.name!=='mrlqq-notebooks' || !Array.isArray(market.plugins) || market.plugins.length!==1 ||
      plugin?.name!==name || plugin.source?.source!=='local' || plugin.source.path!=='./plugin')
    throw Error('Unexpected release marketplace or plugin source.');
  for (const path of ['package.json','package-lock.json','plugin/.codex-plugin/plugin.json']) {
    const manifest=JSON.parse(read(path));
    if (manifest.name!==name || manifest.version!==version ||
        (path.startsWith('plugin/') && (manifest.mcpServers!=='./.mcp.json' || manifest.requires_local_executor!==true)))
      throw Error('Unexpected release manifest: '+path);
  }
  for (const path of ['plugin/dist/server.mjs','plugin/dist/viewer.html']) {
    if (!read(path).includes('version:"'+version+'"')) throw Error('Release version mismatch: '+path);
  }
  for (const path of ['LICENSE','NOTICE.md','plugin/.mcp.json','plugin/bin/launch.sh',
    'plugin/dist/kernel.py','plugin/dist/THIRD_PARTY_NOTICES.txt','docs/install.md',
    'scripts/install.mjs','scripts/check-release.mjs','scripts/verify-install.mjs',
    'scripts/prepare-local.mjs','examples/weekly-orders.ipynb']) read(path);
  return release;
}
