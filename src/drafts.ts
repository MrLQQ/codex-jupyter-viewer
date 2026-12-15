import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { getResourcePath } from '@openai/mcp-extensions/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const maxBytes=8*1024*1024;
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const record=z.object({binding:hash,base:hash,etag:z.string().min(1).max(4096),text:z.string().max(maxBytes)});
const reference={binding:hash,id:z.string().uuid()};
const appOnly={ui:{visibility:['app']}};
const readOnly={readOnlyHint:true,openWorldHint:false};
const failure={isError:true,content:[{type:'text' as const,text:'Draft storage unavailable.'}]};
const ok=(structuredContent:Record<string,unknown>)=>({content:[],structuredContent});

// Only the host selects the file. Recheck the binding on every call, including delayed writes.
async function location(meta:unknown,expected?:string) {
  const path=getResourcePath(meta);
  if (!path || !isAbsolute(path) || !/\.ipynb$/i.test(path)) throw Error();
  const file=await realpath(path);
  if (!/\.ipynb$/i.test(file) || !(await stat(file)).isFile()) throw Error();
  const binding=createHash('sha256').update(file).digest('hex');
  if (expected && expected!==binding) throw Error();
  const dir=join(homedir(),'.codex-jupyter-viewer','drafts',binding);
  return {binding,dir};
}

export function registerDrafts(server:McpServer) {
  server.registerTool('list_drafts',{inputSchema:{},_meta:appOnly,annotations:readOnly},async(_,extra)=>{
    try {
      const {dir,binding}=await location(extra._meta);
      const names=await readdir(dir).catch(err=>{if (err.code==='ENOENT') return [];throw err;});
      const entries=[];
      for (const name of names) {
        const id=name.slice(0,-5);
        if (!name.endsWith('.json') || !reference.id.safeParse(id).success) continue;
        const info=await lstat(join(dir,name)).catch(()=>null);
        if (info?.isFile()) entries.push({id,time:info.mtimeMs});
      }
      return ok({binding,entries:entries.sort((a,b)=>b.time-a.time)});
    } catch {return failure;}
  });
  server.registerTool('read_draft',{inputSchema:reference,_meta:appOnly,annotations:readOnly},async(args,extra)=>{
    try {
      const {dir}=await location(extra._meta,args.binding);
      const path=join(dir,args.id+'.json');
      const info=await lstat(path);
      if (!info.isFile() || info.size>maxBytes) return failure;
      const data=record.parse(JSON.parse(await readFile(path,'utf8')));
      return data.binding===args.binding?ok(data):failure;
    } catch {return failure;}
  });
  server.registerTool('store_draft',{inputSchema:record.shape,_meta:appOnly,
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},async(args,extra)=>{
    try {
      const {dir}=await location(extra._meta,args.binding);
      const data=JSON.stringify(args);
      if (Buffer.byteLength(data)>maxBytes) return failure;
      await mkdir(dir,{recursive:true,mode:0o700});
      if (!(await lstat(dir)).isDirectory()) return failure;
      // Immutable IDs let one tab retire its snapshot without deleting a newer one in another tab.
      const id=randomUUID();
      const tmp=join(dir,id+'.tmp');
      try {
        await writeFile(tmp,data,{flag:'wx',mode:0o600});
        await rename(tmp,join(dir,id+'.json'));
      } catch (error) {
        await unlink(tmp).catch(()=>{});
        throw error;
      }
      return ok({id});
    } catch {return failure;}
  });
  server.registerTool('delete_draft',{inputSchema:reference,_meta:appOnly,
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}},async(args,extra)=>{
    try {
      const {dir}=await location(extra._meta,args.binding);
      await unlink(join(dir,args.id+'.json')).catch(err=>{if (err.code!=='ENOENT') throw err;});
      return ok({deleted:true});
    } catch {return failure;}
  });
}
