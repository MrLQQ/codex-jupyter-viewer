import { promisify, isDeepStrictEqual } from 'node:util';
import type { Cell } from './notebook';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getResourcePath } from '@openai/mcp-extensions/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const helper=fileURLToPath(new URL('./kernel.py',import.meta.url));
const windows=process.platform==='win32';
const python=windows?'python.exe':'bin/python';
const venvPython=windows?'Scripts/python.exe':python;
const root=join(homedir(),'.codex-jupyter-viewer','environments');
const record=join(root,'ready.json');
const planSchema=z.object({token:z.string().uuid(),source:z.string(),base:z.string(),target:z.string(),packages:z.array(z.string())}).strict();
type Plan=z.infer<typeof planSchema>;
type Task={token:string;phase:string;done:boolean;child?:ChildProcessWithoutNullStreams;error?:string;entry?:ReturnType<typeof describe>};

async function location() {
  const stamps=[];
  for (const path of [dirname(root),root,record]) {
    try {
      const info=await lstat(path,{bigint:true});
      if (path===record || !info.isDirectory() || await realpath(path)!==path) return;
      stamps.push([info.dev,info.ino].join(':'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code!=='ENOENT') return;
      stamps.push('-');
    }
  }
  return stamps.join('/');
}

async function managedPython() {
  try {
    const info=await lstat(record,{bigint:true});
    if (!info.isFile() || info.size>128n || await realpath(record)!==record) return;
    const {id}=z.object({id:z.string().uuid()}).parse(JSON.parse(await readFile(record,'utf8')));
    const marker=await lstat(join(root,id,'.viewer-ready'),{bigint:true});
    if (!marker.isFile() || marker.dev!==info.dev || marker.ino!==info.ino) return;
    const path=join(root,id,venvPython);
    const cfg=join(root,id,'pyvenv.cfg');
    if (!(await lstat(cfg)).isFile() || await realpath(cfg)!==cfg) return;
    if (await realpath(path)===path) return path;
  } catch { /* A partial or missing environment is never a candidate. */ }
}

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
  const managed=await managedPython();
  if (managed) add(managed,'专用环境');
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

type Candidate={id:string;path:string;target:string;source:string;identity:string;runtime:string};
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
  // A raw manual path or a user-configured alias must not expose an unfinished environment.
  if ([path,bin,target].some(file=>file.startsWith(root+sep)) && path!==await managedPython()) throw Error();
  const cfg=await stamp(join(bin,'..','pyvenv.cfg')).catch(e=>{
    if (e.code!=='ENOENT') throw e;
    return '';
  });
  // Homebrew may report its opt link instead of the user's bin link.
  // Keep the venv directory in the comparison whenever a venv is present.
  const runtime=JSON.stringify([target,await stamp(target),cfg,cfg?bin:null]);
  return {id:randomUUID(),path,target,source,identity:JSON.stringify([runtime,bin]),runtime};
}
async function unchanged(candidate:Candidate) {
  try {return (await inspect(candidate.path,candidate.source)).identity===candidate.identity;}
  catch {return false;}
}

type Session={
  path:string; expires:number; choices:Candidate[]; preview?:Candidate; ready?:Candidate;
  mount?:string; batch?:number; query?:{id:string;finish:(value?:unknown)=>void};
  listing?:{id:string;refs:string[];request?:number};
  checking?:AbortController; active?:string; activeJob?:string;
  plan?:{plan:Plan;entry:Candidate;location:string}; task?:Task;
  outputs:NonNullable<Cell["outputs"]>; revision:number;
  child?:ChildProcessWithoutNullStreams; job?:string; result?:object; error?:string;
  request?:number; cancelledThrough?:number;
};
const sessions=new Map<string,Session>();
const idle=15*60_000;
const ok=(structuredContent:Record<string,unknown>)=>({content:[],structuredContent});
const fail=(text:string)=>({isError:true,content:[{type:'text' as const,text}]});
const appOnly={ui:{visibility:['app']}};
const session=z.string().uuid();
const sequence=z.number().int().positive();
const mount=z.string().regex(/^[a-f0-9]{32}$/);
const scope={session,mount,job:session,batch:z.number().int().positive()};
const label=z.string().max(400).refine(s=>[...s].length<=200);
const variables=z.object({
  items:z.array(z.object({name:label,type:label}).strict()).max(100),truncated:z.boolean()
}).strict();
const field=z.union([label,z.null(),z.literal(false)]);
const preview=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('capacity')}).strict(),
  z.object({kind:z.literal('scalar'),value:field,truncated:z.boolean()}).strict(),
  z.object({kind:z.literal('table'),rows:z.number().int().nonnegative(),columns:z.number().int().nonnegative(),
    head:z.array(field).max(10),data:z.array(z.array(field).max(10)).max(20),truncated:z.boolean()}).strict()
]);

function releaseListing(s:Session) {
  s.query?.finish();
  if (s.listing) s.child?.stdin.write(JSON.stringify({release:s.listing.id})+'\n');
  s.listing=undefined;
}

function queryKernel(s:Session,id:string,selection?:{listing:string;index:number}) {
  s.query?.finish();
  return new Promise<unknown>(resolve=>{
    const finish=(value?:unknown)=>{
      clearTimeout(timer);
      if (s.query?.id===id) s.query=undefined;
      resolve(value);
    };
    const timer=setTimeout(finish,3000);
    s.query={id,finish};
    s.child!.stdin.write(JSON.stringify({query:id,selection})+'\n');
  });
}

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

// A stop can arrive before the first run_cell, leaving a checked session with
// no process or result. Once a job exists, only its terminal reply permits a switch.
function canSwitchFrom(s:Session,job:string|undefined) {
  if (s.job!==job || s.error || s.checking || (s.task && !s.task.done)) return false;
  return s.child ? !!job && !!s.result : !job && !!s.ready;
}

function close(id:string) {
  const s=sessions.get(id);
  sessions.delete(id);
  s?.query?.finish();
  s?.checking?.abort();
  s?.task?.child?.stdin.end();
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
core = ("jupyter_client", "ipykernel")
names = list(dict.fromkeys([*core, *sys.argv[1:]]))
missing = [name for name in core if importlib.util.find_spec(name) is None]
unverified = []
for name in names[len(core):]:
    # Loaded modules such as __main__ can legitimately have no spec.
    if sys.modules.get(name) is not None:
        continue
    try:
        if importlib.util.find_spec(name) is None:
            missing.append(name)
    except Exception:
        unverified.append(name)
try:
    venv = all(importlib.util.find_spec(name) is not None for name in ("venv","ensurepip"))
except Exception:
    venv = False
print(json.dumps(dict(version=sys.version.split()[0],executable=sys.executable,venv=venv,
                      checked=names,missing=missing,unverified=unverified)))`;

function launch(s:Session,python:string) {
  const env=environment(python);
  const child=spawn(python,['-I','-X','utf8','-B','-u',helper,dirname(s.path)],{env,windowsHide:true});
  s.child=child;
  const failed=()=>{
    s.query?.finish();
    s.error??='内核已退出或启动失败，请检查所选环境的 jupyter_client 和 ipykernel。';
  };
  child.on('error',failed);
  child.stdin.on('error',failed);
  child.stderr.resume();
  child.on('close',failed);
  createInterface({input:child.stdout}).on('line',line=>{
    try {
      const response=JSON.parse(line);
      if (response.query) {
        if (s.query?.id===response.query) s.query?.finish(response.variables);
        return;
      }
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
    title:'选择本机 Python',inputSchema:{active:session.optional(),mount:mount.optional()},_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false}
  },async ({active,mount},extra)=>{
    try {
      const path=await hostFile(extra._meta);
      const choices:Candidate[]=[];
      let unavailable=false;
      let activeJob:string|undefined;
      if (active) {
        const current=await lookup(active,extra._meta).catch(()=>undefined);
        if (!current || current.mount!==mount) return fail('会话已失效，请重新确认运行环境。');
        if (current.job && !current.result) return fail('当前内核正在运行。');
        activeJob=current.job;
        // One renewal per explicit preparation. No background keep-alive.
        current.expires=Date.now()+idle;
      }
      const paths=await pythonCandidates();
      const current=active?sessions.get(active)?.ready:undefined;
      if (current && !paths.has(current.path)) paths.set(current.path,current.source);
      for (const [file,source] of paths) {
        try {choices.push(await inspect(file,source));}
        catch (e) {if ((e as NodeJS.ErrnoException).code!=='ENOENT') unavailable=true;}
      }
      const id=randomUUID();
      sessions.set(id,{path,choices,active,activeJob,mount,outputs:[],revision:0,expires:Date.now()+idle});
      return ok({session:id,choices:choices.map(describe),unavailable,cwd:dirname(path)});
    } catch {return fail('无法验证当前 Notebook 路径，未启动 Python。');}
  });
  server.registerTool('inspect_python',{
    title:'核对本机解释器路径',_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:{session,path:z.string().min(1).max(4096)}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.child || s.checking || (s.task && !s.task.done)) return fail('当前内核正在运行。');
      s.ready=undefined;s.plan=undefined;s.task=undefined;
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
    inputSchema:{session,candidate:z.string().uuid(),verifySwitch:z.boolean().optional(),modules:z.array(z.string().max(100).regex(/^[a-zA-Z_]\w*$/)).max(128)}
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.child || s.checking || (s.task && !s.task.done)) return fail('当前内核正在运行。');
      s.ready=undefined;s.plan=undefined;s.task=undefined;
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
        const result=z.object({version:z.string(),executable:z.string(),venv:z.boolean(),
          checked:z.array(z.string()),missing:z.array(z.string()),unverified:z.array(z.string())});
        const report=result.parse(JSON.parse(stdout));
        if (controller.signal.aborted || !await unchanged(entry)) return fail(changed);
        if (report.executable!==entry.path && (await inspect(report.executable,entry.source)).runtime!==entry.runtime)
          return fail('实际解释器与所选路径不同，请直接指定实际解释器。');
        const missing=report.missing.some(name=>name==='jupyter_client'||name==='ipykernel');
        if (!missing) {
          if (args.verifySwitch) {
            if (!s.active) return fail('请先停止运行或重新连接内核。');
            const old=await lookup(s.active,extra._meta);
            if (!canSwitchFrom(old,s.activeJob)) return fail('请先停止运行或重新连接内核。');
            try {
              await promisify(execFile)(entry.path,['-I','-B','-X','utf8',helper,'--verify'],
                {cwd:tmpdir(),env:environment(entry.path),signal:controller.signal,timeout:40000,windowsHide:true});
            } catch {return fail('临时内核验证失败，未切换环境。');}
            if (!await unchanged(entry) || controller.signal.aborted || !canSwitchFrom(old,s.activeJob) ||
                sessions.get(s.active)!==old || old.expires<=Date.now()) return fail('临时内核验证失败，未切换环境。');
          }
          s.ready=entry;
        } else if (report.venv) {
          const stamp=await location();
          if (stamp) {
            const token=randomUUID();
            const plan={token,base:entry.path,target:join(root,token),source:'https://pypi.org/simple',
              packages:['jupyter_client','ipykernel']};
            s.plan={plan,entry,location:stamp};
          }
        }
        s.expires=Date.now()+idle;
        return ok({...report,plan:s.plan?.plan});
      } catch (e) {
        if ((e as {killed?:boolean}).killed) return fail('启动 Python 超时，请重试或更换解释器。');
        return fail('环境检查失败，请核对解释器路径或重新选择环境。');
      } finally {s.checking=undefined;}
    } catch {return fail('会话已失效，请重新确认运行环境。');}
  });
  server.registerTool('create_python',{
    title:'确认下载并创建专用 Python 环境',_meta:appOnly,
    annotations:{readOnlyHint:false,openWorldHint:true,destructiveHint:false,idempotentHint:false},
    inputSchema:{session,plan:planSchema,approved:z.boolean()}
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      const pending=s.plan;
      s.plan=undefined;
      if (!args.approved || !pending || s.child || s.checking || s.task ||
          !isDeepStrictEqual(args.plan,pending.plan)) return fail('创建授权已失效，请重新检查。');
      const task:Task={token:pending.plan.token,phase:'create',done:false};
      s.task=task;
      const {base,target}=pending.plan;
      if (await location()!==pending.location || !await unchanged(pending.entry) ||
          !sessions.has(args.session) || s.task!==task || s.expires<=Date.now()) {
        s.task=undefined;
        return fail('创建授权已失效，请重新检查。');
      }
      // The worker has no notebook arguments, inherited pip settings or project cwd.
      const child=spawn(base,['-I','-B','-X','utf8','-u',helper,'--create',target],
        {cwd:tmpdir(),env:environment(base),windowsHide:true});
      task.child=child;
      s.expires=Date.now()+idle;
      const active=s.active && sessions.get(s.active);
      if (active && active.expires>Date.now() && active.result) active.expires=s.expires;
      let success=false;
      child.stdin.on('error',()=>{});
      child.stderr.resume();
      createInterface({input:child.stdout}).on('line',line=>{
        try {
          const info=JSON.parse(line);
          if (['create','install','verify'].includes(info.phase)) task.phase=info.phase;
          if (['busy','occupied','protection','timeout','create','install','verify','cancel'].includes(info.error)) task.error=info.error;
          if (info.done===true) success=true;
        } catch { /* Ignore interpreter diagnostics. */ }
      });
      child.once('error',()=>{task.error='create';});
      child.once('close',async code=>{
        task.child=undefined;
        if (!sessions.has(args.session) || s.task!==task) return;
        try {
          const path=join(target,venvPython);
          if (code!==0 || !success || task.error || await managedPython()!==path) throw Error();
          const candidate=await inspect(path,'专用环境');
          s.choices.push(candidate);
          task.entry=describe(candidate);
        } catch {task.error??=task.phase;}
        task.done=true;
      });
      return ok({started:true});
    } catch {return fail('创建授权已失效，请重新检查。');}
  });
  server.registerTool('environment_status',{
    title:'查看专用环境准备进度',_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:{session,token:session}
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      const task=s.task;
      if (!task || task.token!==args.token) return fail('创建授权已失效，请重新检查。');
      return ok({done:task.done,phase:task.phase,error:task.error,entry:task.entry});
    } catch {return fail('会话已失效，请重新确认运行环境。');}
  });
  server.registerTool('run_cell',{
    title:'在本机执行当前 Python 单元格',_meta:appOnly,
    description:'Execute only the cell explicitly requested in this viewer. Code has local user permissions.',
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true,idempotentHint:false},
    inputSchema:{session,candidate:z.string().uuid(),code:z.string().max(512*1024),request:sequence.optional()}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      const entry=s.ready;
      if (!entry || entry.id!==args.candidate || s.checking) return fail('请先信任并检查所选解释器。');
      if (!await stillReady(args.session,s,entry)) return fail(changed);
      if (s.error) return fail(s.error);
      if (s.job && !s.result) return fail('当前内核正在运行。');
      if (args.request!==undefined && args.request<=(s.cancelledThrough??0)) return ok({cancelled:true});
      s.request=args.request;
      const child=s.child??launch(s,entry.path);
      releaseListing(s);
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
  const unavailable='无法读取变量。请确认内核空闲且支持查询，再刷新。';
  server.registerTool('list_variables',{
    title:'查看当前内核的变量名称和类型',_meta:appOnly,
    annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:z.object(scope).strict()
  },async(args,extra)=>{
    try {
      // The host identifies a file, not a tab. Require both mount and session
      // credentials, the last run/restart ID and a fresh batch for this mount.
      const s=await lookup(args.session,extra._meta);
      const child=s.child;
      if (!child || s.error || !s.result || s.job!==args.job || s.mount!==args.mount ||
          args.batch<=(s.batch??0)) return fail(unavailable);
      s.batch=args.batch;
      const id=randomUUID();
      const listing=s.listing={id,refs:[] as string[]};
      const parsed=variables.safeParse(await queryKernel(s,id));
      if (s.listing===listing && !parsed.success) releaseListing(s);
      if (!parsed.success || await lookup(args.session,extra._meta)!==s || s.error ||
          s.listing!==listing) return fail(unavailable);
      const refs=parsed.data.items.map(()=>randomUUID());
      const reply={...ok(parsed.data),_meta:{refs}};
      if (Buffer.byteLength(JSON.stringify(reply))>65536) return fail(unavailable);
      listing.refs=refs;
      return reply;
    } catch {return fail(unavailable);}
  });
  server.registerTool('preview_variable',{
    title:'查看选定变量的有限预览',_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false},
    inputSchema:z.object({...scope,ref:session,request:sequence.optional()}).strict()
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      const listing=s.listing;
      if (!listing || !s.child || s.error || !s.result || s.mount!==args.mount ||
          s.job!==args.job || s.batch!==args.batch) return fail(unavailable);
      const index=listing.refs.indexOf(args.ref);
      // Transport or file checks can reorder selections. Reject older requests
      // before they cancel a newer query. Older viewers never send a sequence.
      if (index<0 || (listing.request!==undefined && (args.request??0)<=listing.request))
        return fail(unavailable);
      const selected=s.listing={...listing,request:args.request};
      const parsed=preview.safeParse(await queryKernel(s,randomUUID(),{listing:listing.id,index}));
      if (await lookup(args.session,extra._meta)!==s || s.error || s.listing!==selected)
        return fail(unavailable);
      if (!parsed.success) {releaseListing(s);return fail(unavailable);}
      const data=parsed.data;
      if (data.kind==='table' && (data.head.length>data.columns || data.data.length>data.rows ||
          data.data.some(row=>row.length!==data.head.length))) return fail(unavailable);
      const reply=ok(parsed.data);
      return Buffer.byteLength(JSON.stringify(reply))<=65536?reply:fail(unavailable);
    } catch {return fail(unavailable);}
  });
  server.registerTool('close_variables',{
    title:'关闭变量预览',_meta:appOnly,annotations:{readOnlyHint:false,openWorldHint:false},
    inputSchema:z.object(scope).strict()
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (s.mount!==args.mount || s.job!==args.job || args.batch<(s.batch??0)) return fail(unavailable);
      s.batch=args.batch;
      releaseListing(s);
      return ok({closed:true});
    } catch {return fail(unavailable);}
  });
  server.registerTool('interrupt_kernel',{
    title:'中断当前任务',inputSchema:{session,job:session.optional(),request:sequence.optional()},_meta:appOnly,
    annotations:{readOnlyHint:false,openWorldHint:false}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      // A stop can overtake run_cell or its acknowledgement. Only the matching
      // session and request may interrupt a child, never a newer job.
      if (args.request!==undefined && args.job===undefined) {
        s.cancelledThrough=Math.max(s.cancelledThrough??0,args.request);
        if (s.request!==args.request) return ok({requested:true});
      } else if (!args.job || args.request!==undefined || s.job!==args.job) return fail('执行任务不匹配。');
      if (!s.child) return fail('执行任务不匹配。');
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
      releaseListing(s);
      s.outputs=[];s.revision=0;
      s.request=undefined;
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
