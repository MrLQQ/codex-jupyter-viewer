import { existsSync } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

export type Entry = {path:string; kind:'dir'|'file'|'link'};
export type Tree = {root:string; active:string; entries:Entry[]; expanded:string[]; partial:boolean};

function projectRoot(folder:string) {
  for(let dir=folder; dir!==homedir() && dir!==dirname(dir); dir=dirname(dir)) {
    if (existsSync(join(dir,'.git'))) return dir;
  }
  return folder;
}

const order = new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const skipSearch = new Set(['.git','node_modules','.venv','__pycache__','.ipynb_checkpoints']);

// Only traverse names returned by readdir. No path supplied by the iframe is resolved.
export async function listProject(path:string|undefined, expanded?:string[], query=''):Promise<Tree> {
  if (!path || !isAbsolute(path) || !/\.ipynb$/i.test(path)) throw Error();
  const file=await realpath(path);
  if (file!==path && await realpath(dirname(path))!==dirname(file)) throw Error();
  if (!(await stat(file)).isFile()) throw Error();
  const root=projectRoot(dirname(file));
  if (root===homedir() || root===dirname(root)) throw Error();
  const active=relative(root,file).split(sep).join('/');
  const folders=active.split('/').slice(0,-1);
  const opened=new Set(expanded ?? folders.map((_,i)=>folders.slice(0,i+1).join('/')));
  const needle=query.trim().normalize().toLowerCase();
  const entries:Entry[]=[];
  let partial=false, scanned=0;
  async function visit(dir:string) {
    const abs=join(root,dir);
    if (await realpath(abs)!==abs) throw Error();
    const names=await readdir(abs,{withFileTypes:true});
    names.sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory()) || order.compare(a.name,b.name));
    for (const name of names) {
      if (entries.length>=(needle?300:5000) || ++scanned>30000) {partial=true;return;}
      const path=dir?dir+'/'+name.name:name.name;
      const kind=name.isDirectory()?'dir':name.isFile()?'file':'link';
      if (!needle || name.name.normalize().toLowerCase().includes(needle)) entries.push({path,kind});
      if (kind==='dir' && (needle ? !skipSearch.has(name.name) || opened.has(path) : opened.has(path))) {
        try { await visit(path); } catch { partial=true; }
      }
    }
  }
  await visit('');
  return {root,active,entries,expanded:[...opened],partial};
}
