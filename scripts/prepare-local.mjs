// Create a relocatable marketplace directory with this machine's Node executable.
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv[2] || Number(process.versions.node.split('.')[0]) < 22)
  throw Error('Use Node.js 22+ and run node scripts/prepare-local.mjs <new-directory>');
const root=fileURLToPath(new URL('../',import.meta.url));
const target=resolve(process.argv[2]);
await mkdir(target); // Refuse to overwrite an existing installation.
for (const name of ['LICENSE','NOTICE.md','.agents/plugins/marketplace.json',
  'plugin/.codex-plugin/plugin.json','plugin/dist/server.mjs','plugin/dist/viewer.html',
  'plugin/dist/kernel.py','plugin/dist/THIRD_PARTY_NOTICES.txt']) {
  await mkdir(dirname(join(target,name)),{recursive:true});
  await copyFile(join(root,name),join(target,name));
}
const server={type:'stdio',command:process.execPath,args:['./dist/server.mjs'],cwd:'.'};
await writeFile(join(target,'plugin/.mcp.json'),
  JSON.stringify({mcpServers:{'codex-jupyter-viewer':server}},null,2)+'\n');
console.log(target);
