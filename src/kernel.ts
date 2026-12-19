import { promisify } from 'node:util';
import type { Cell } from './notebook';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getResourcePath } from '@openai/mcp-extensions/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const helper=fileURLToPath(new URL('./kernel.py',import.meta.url));
const windows=process.platform==='win32';
const python=windows?'python.exe':'bin/python';
const venvPython=windows?'Scripts/python.exe':python;
// Discovery reads names only. Never run a probe or search the notebook's directory.
async function pythonCandidates() {
  const home=homedir();
  const config=join(home,'.codex-jupyter-viewer');
  const paths=await readFile(join(config,'python-paths'),'utf8').catch(()=>'');
  const candidates=new Map<string,string>();
  const add=(path:string,source:string)=>{
    if (isAbsolute(path) && !candidates.has(path)) candidates.set(path,source);
  };
  for (const line of paths.split(/\r?\n/)) add(line.trim(),'用户配置');
  add(join(config,'venv',venvPython),'旧版专用环境');
  const versions=await readFile(join(home,'.pyenv/version'),'utf8').catch(()=>'');
  for (const version of versions.trim().split(/\s+/)) {
    if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version))
      add(join(home,'.pyenv/versions',version,python),'pyenv');
  }
  const {VIRTUAL_ENV,CONDA_PREFIX,UV_PYTHON_INSTALL_DIR,APPDATA}=process.env;
  if (VIRTUAL_ENV && isAbsolute(VIRTUAL_ENV)) add(join(VIRTUAL_ENV,venvPython),'VIRTUAL_ENV');
  if (CONDA_PREFIX && isAbsolute(CONDA_PREFIX)) add(join(CONDA_PREFIX,python),'CONDA_PREFIX');
  const conda=await readFile(join(home,'.conda/environments.txt'),'utf8').catch(()=>'');
  for (const dir of conda.split(/\r?\n/).map(line=>line.trim()).filter(isAbsolute))
    add(join(dir,python),'Conda');
  const uv=UV_PYTHON_INSTALL_DIR || (windows?join(APPDATA||join(home,'AppData/Roaming'),'uv/python'):join(home,'.local/share/uv/python'));
  if (isAbsolute(uv)) {
    const versions=await readdir(uv,{withFileTypes:true}).catch(()=>[]);
    for (const item of versions) if (item.isDirectory() && item.name.startsWith('cpython-'))
      add(join(uv,item.name,python),'uv');
  }
  return candidates;
}

type Candidate={id:string;path:string;target:string;source:string;identity:string};
const describe=({id,path,target,source}:Candidate)=>({id,path,target,source});
const changed='解释器或链接目标已改变，请重新核对路径并确认信任。';
const unavailable='该路径不是可执行的本机 Python 文件。';

// Different venv entries can point to one binary. Bind the entry directory and
// venv configuration as well as the binary, but always launch via the entry.
async function inspect(path:string,source:string) {
  if (!isAbsolute(path) || /[\x00-\x1f]/.test(path) ||
      (windows && (!/^[a-z]:[\\/]/i.test(path) || !/\.exe$/i.test(path)))) throw Error();
  const target=await realpath(path);
  if (windows && (!/^[a-z]:[\\/]/i.test(target) || !/\.exe$/i.test(target))) throw Error();
  await access(path,constants.X_OK);
  const stamp=async (file:string)=>{
    const info=await stat(file,{bigint:true});
    if (!info.isFile()) throw Error();
    return [info.dev,info.ino,info.ctimeNs,info.mtimeNs,info.size].join(':');
  };
  const bin=await realpath(dirname(path));
  const cfg=await stamp(join(bin,'..','pyvenv.cfg')).catch(e=>{
    if (e.code!=='ENOENT') throw e;
    return '';
  });
  const identity=JSON.stringify([target,bin,await stamp(target),cfg]);
  return {id:randomUUID(),path,target,source,identity};
}
async function unchanged(candidate:Candidate) {
  try {return (await inspect(candidate.path,candidate.source)).identity===candidate.identity;}
  catch {return false;}
}

type Session={
  path:string; expires:number; choices:Candidate[]; preview?:Candidate; ready?:Candidate;
  checking?:AbortController;
  outputs:NonNullable<Cell["outputs"]>; revision:number;
  child?:ChildProcessWithoutNullStreams; job?:string; result?:object; error?:string;
};
const sessions=new Map<string,Session>();
const idle=15*60_000;
const ok=(structuredContent:Record<string,unknown>)=>({content:[],structuredContent});
const fail=(text:string)=>({isError:true,content:[{type:'text' as const,text}]});
const appOnly={ui:{visibility:['app']}};
const session=z.string().uuid();

async function hostFile(meta:unknown) {
  const path=getResourcePath(meta);
  if (!path || !isAbsolute(path) || !/\.ipynb$/i.test(path)) throw Error();
  const file=await realpath(path);
  if (!/\.ipynb$/i.test(file) || !(await stat(file)).isFile()) throw Error();
  return file;
}

async function lookup(id:string,meta:unknown) {
  const path=await hostFile(meta);
  const s=sessions.get(id);
  if (!s || s.path!==path || s.expires<=Date.now()) throw Error();
  return s;
}

async function stillReady(id:string,s:Session,entry:Candidate) {
  const valid=await unchanged(entry);
  if (!valid && s.ready===entry) s.ready=undefined;
  return valid && s.ready===entry && sessions.get(id)===s;
}

function close(id:string) {
  const s=sessions.get(id);
  sessions.delete(id);
  s?.checking?.abort();
  s?.child?.stdin.end();
}

function environment(python:string) {
  // Keep credentials and plugin environment out of the kernel's inherited env.
  const bin=dirname(python);
  const {SystemRoot,APPDATA,LOCALAPPDATA,TEMP,TMP}=process.env;
  return windows ? {
    SystemRoot,APPDATA,LOCALAPPDATA,USERPROFILE:homedir(),TEMP,TMP,
    PATH:[bin,join(bin,'Library/bin'),join(SystemRoot||'C:\\Windows','System32')].join(delimiter)
  } : {HOME:homedir(),PATH:[bin,'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'].join(delimiter),
    LANG:'en_US.UTF-8',TMPDIR:process.env.TMPDIR};
}

const probe=`import importlib.util, json, sys
names = list(dict.fromkeys(["jupyter_client","ipykernel",*sys.argv[1:]]))
missing = [name for name in names if importlib.util.find_spec(name) is None]
venv = all(importlib.util.find_spec(name) is not None for name in ("venv","ensurepip"))
print(json.dumps(dict(version=sys.version.split()[0],executable=sys.executable,venv=venv,checked=names,missing=missing)))`;

function launch(s:Session,python:string) {
  const env=environment(python);
  const child=spawn(python,['-I','-X','utf8','-B','-u',helper,dirname(s.path)],{env,windowsHide:true});
  s.child=child;
  const failed=()=>{s.error??='内核已退出或启动失败，请检查所选环境的 jupyter_client 和 ipykernel。';};
  child.on('error',failed);
  child.stdin.on('error',failed);
  child.stderr.resume();
  child.on('close',failed);
  createInterface({input:child.stdout}).on('line',line=>{
    try {
      const response=JSON.parse(line);
      if (s.job!==response.job) return;
      if (response.timeout) s.error='运行超时，已关闭内核。请重新运行。';
      if (response.clear) {s.outputs=[];s.revision++;}
      if (response.output) {
        s.outputs.push(response.output);
        s.revision++;
      }
      if (response.result) {
        s.result=response.result;
        s.expires=Date.now()+idle;
      }
    } catch { failed();child.stdin.end(); }
  });
  return child;
}

export function registerKernels(server:McpServer) {
  const expire=setInterval(()=>{
    for (const [id,s] of sessions) if (s.expires<=Date.now()) close(id);
  },10_000);
  expire.unref();
  const cleanup=()=>{for (const id of sessions.keys()) close(id);};
  process.stdin.once('end',cleanup);
  process.once('SIGTERM',()=>{cleanup();process.exit(0);});
  server.registerTool('prepare_kernel',{
    title:'选择本机 Python',inputSchema:{active:session.optional()},_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false}
  },async ({active},extra)=>{
    try {
      const path=await hostFile(extra._meta);
      const choices:Candidate[]=[];
      let unavailable=false;
      const paths=await pythonCandidates();
      if (active) {
        const current=await lookup(active,extra._meta);
        if (current.job && !current.result) return fail('当前内核正在运行。');
        // One renewal per explicit preparation. No background keep-alive.
        current.expires=Date.now()+idle;
        if (current.ready && !paths.has(current.ready.path)) paths.set(current.ready.path,current.ready.source);
      }
      for (const [file,source] of paths) {
        try {choices.push(await inspect(file,source));}
        catch (e) {if ((e as NodeJS.ErrnoException).code!=='ENOENT') unavailable=true;}
      }
      const id=randomUUID();
      sessions.set(id,{path,choices,outputs:[],revision:0,expires:Date.now()+idle});
      return ok({session:id,choices:choices.map(describe),unavailable,cwd:dirname(path)});
    } catch {return fail('无法验证当前 Notebook 路径，未启动 Python。');}
  });
  server.registerTool('inspect_python',{
    title:'核对本机解释器路径',_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:{session,path:z.string().min(1).max(4096)}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.child || s.checking) return fail('当前内核正在运行。');
      s.ready=undefined;
      s.preview=undefined;
      if (!isAbsolute(args.path)) return fail('请输入解释器的绝对路径。');
      const candidate=await inspect(args.path,'手动指定').catch(()=>undefined);
      if (!candidate) return fail(unavailable);
      s.preview=candidate;
      return ok({candidate:describe(candidate)});
    } catch {return fail('会话已失效，请重新确认运行环境。');}
  });
  server.registerTool('check_python',{
    title:'检查所选 Python 环境',_meta:appOnly,
    annotations:{readOnlyHint:false,openWorldHint:false},
    inputSchema:{session,candidate:z.string().uuid(),modules:z.array(z.string().max(100).regex(/^[a-zA-Z_]\w*$/)).max(128)}
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.child || s.checking) return fail('当前内核正在运行。');
      s.ready=undefined;
      const entry=s.preview?.id===args.candidate?s.preview:s.choices.find(p=>p.id===args.candidate);
      if (!entry) return fail('解释器与会话不匹配。');
      const controller=s.checking=new AbortController();
      try {
        if (!await unchanged(entry) || controller.signal.aborted) return fail(changed);
        if (entry===s.preview) {
          s.choices.push(entry);
          s.preview=undefined;
        }
        const {stdout}=await promisify(execFile)(entry.path,['-I','-B','-X','utf8','-c',probe,...args.modules],
          {env:environment(entry.path),cwd:tmpdir(),timeout:8000,killSignal:'SIGKILL',signal:controller.signal,
            windowsHide:true,maxBuffer:65536,encoding:'utf8'});
        const result=z.object({version:z.string(),executable:z.string(),venv:z.boolean(),checked:z.array(z.string()),missing:z.array(z.string())});
        const report=result.parse(JSON.parse(stdout));
        if (controller.signal.aborted || !await unchanged(entry)) return fail(changed);
        if (report.executable!==entry.path && (await inspect(report.executable,entry.source)).identity!==entry.identity)
          return fail('实际解释器与所选路径不同，请直接指定实际解释器。');
        if (!report.missing.some(name=>name==='jupyter_client'||name==='ipykernel')) s.ready=entry;
        s.expires=Date.now()+idle;
        return ok(report);
      } catch (e) {
        if ((e as {killed?:boolean}).killed) return fail('启动 Python 超时，请重试或更换解释器。');
        return fail('环境检查失败，请核对解释器路径或重新选择环境。');
      } finally {s.checking=undefined;}
    } catch {return fail('会话已失效，请重新确认运行环境。');}
  });
  server.registerTool('run_cell',{
    title:'在本机执行当前 Python 单元格',_meta:appOnly,
    description:'Execute only the cell explicitly requested in this viewer. Code has local user permissions.',
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true,idempotentHint:false},
    inputSchema:{session,candidate:z.string().uuid(),code:z.string().max(512*1024)}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      const entry=s.ready;
      if (!entry || entry.id!==args.candidate || s.checking) return fail('请先信任并检查所选解释器。');
      if (!await stillReady(args.session,s,entry)) return fail(changed);
      if (s.error) return fail(s.error);
      if (s.job && !s.result) return fail('当前内核正在运行。');
      const child=s.child??launch(s,entry.path);
      s.outputs=[];s.revision=0;
      s.job=randomUUID();s.result=undefined;s.expires=Date.now()+155_000;
      child.stdin.write(JSON.stringify({job:s.job,code:args.code})+'\n');
      return ok({job:s.job});
    } catch {return fail('会话已失效，请重新确认运行环境。');}
  });
  server.registerTool('kernel_result',{
    title:'读取本次执行结果',inputSchema:{session,job:z.string().uuid(),revision:z.number().optional()},_meta:appOnly,
    annotations:{readOnlyHint:true,openWorldHint:false}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.job!==args.job) return fail('执行任务不匹配。');
      if (s.error) return fail(s.error);
      if (!s.result && args.revision===s.revision) return ok({done:false});
      return ok({done:!!s.result,revision:s.revision,outputs:s.outputs,...s.result});
    } catch {return fail('执行会话已失效。');}
  });
  server.registerTool('interrupt_kernel',{
    title:'中断当前任务',inputSchema:{session,job:z.string().uuid()},_meta:appOnly,
    annotations:{readOnlyHint:false,openWorldHint:false}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.job!==args.job || !s.child) return fail('执行任务不匹配。');
      if (!s.result) s.child.stdin.write(JSON.stringify({job:s.job,interrupt:true})+'\n');
      return ok({requested:true});
    } catch {return fail('执行会话已失效。');}
  });
  server.registerTool('restart_kernel',{
    title:'清空变量并重启内核',inputSchema:{session},_meta:appOnly,
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (!s.ready || !await stillReady(args.session,s,s.ready)) return fail(changed);
      if (!s.child || !s.result || s.error) return fail('请先停止运行或重新连接内核。');
      s.outputs=[];s.revision=0;
      s.job=randomUUID();s.result=undefined;s.expires=Date.now()+45_000;
      s.child.stdin.write(JSON.stringify({job:s.job,restart:true})+'\n');
      return ok({job:s.job});
    } catch {return fail('执行会话已失效。');}
  });
  server.registerTool('close_kernel',{
    title:'关闭当前内核',inputSchema:{session},_meta:appOnly,
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}
  },async (args,extra)=>{
    try {await lookup(args.session,extra._meta); close(args.session);return ok({closed:true});}
    catch {return fail('会话不存在或与当前文件不匹配。');}
  });
}
