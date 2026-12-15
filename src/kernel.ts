import { promisify } from 'node:util';
import type { Cell } from './notebook';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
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
  const candidates=paths.split(/\r?\n/).map(line=>line.trim()).filter(isAbsolute);
  candidates.push(join(config,'venv',venvPython));
  const versions=await readFile(join(home,'.pyenv/version'),'utf8').catch(()=>'');
  for (const version of versions.trim().split(/\s+/)) {
    if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version))
      candidates.push(join(home,'.pyenv/versions',version,python));
  }
  const {VIRTUAL_ENV,CONDA_PREFIX,UV_PYTHON_INSTALL_DIR,APPDATA}=process.env;
  if (VIRTUAL_ENV && isAbsolute(VIRTUAL_ENV)) candidates.push(join(VIRTUAL_ENV,venvPython));
  if (CONDA_PREFIX && isAbsolute(CONDA_PREFIX)) candidates.push(join(CONDA_PREFIX,python));
  const conda=await readFile(join(home,'.conda/environments.txt'),'utf8').catch(()=>'');
  for (const dir of conda.split(/\r?\n/).map(line=>line.trim()).filter(isAbsolute))
    candidates.push(join(dir,python));
  const uv=UV_PYTHON_INSTALL_DIR || (windows?join(APPDATA||join(home,'AppData/Roaming'),'uv/python'):join(home,'.local/share/uv/python'));
  if (isAbsolute(uv)) {
    const versions=await readdir(uv,{withFileTypes:true}).catch(()=>[]);
    for (const item of versions) if (item.isDirectory() && item.name.startsWith('cpython-'))
      candidates.push(join(uv,item.name,python));
  }
  return new Set(candidates);
}
type Session={
  path:string; expires:number; choices:string[]; python?:string;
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

function close(id:string) {
  const s=sessions.get(id);
  sessions.delete(id);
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
print(json.dumps(dict(version=sys.version.split()[0],checked=names,missing=missing)))`;

function launch(s:Session,python:string) {
  const env=environment(python);
  const child=spawn(python,['-I','-X','utf8','-B','-u',helper,dirname(s.path)],{env,windowsHide:true});
  s.python=python;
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
    title:'选择本机 Python',inputSchema:{},_meta:appOnly,annotations:{readOnlyHint:true,openWorldHint:false}
  },async (_,extra)=>{
    try {
      const path=await hostFile(extra._meta);
      const choices=[];
      for (const candidate of await pythonCandidates()) {
        try {await access(candidate,constants.X_OK);if ((await stat(candidate)).isFile()) choices.push(candidate);} catch { /* not installed */ }
      }
      if (!choices.length) return fail('未找到支持的 Python 环境，仍可预览和编辑。请先安装 jupyter_client 和 ipykernel，再在 ~/.codex-jupyter-viewer/python-paths 中指定解释器绝对路径。');
      const id=randomUUID();
      sessions.set(id,{path,choices,outputs:[],revision:0,expires:Date.now()+idle});
      return ok({session:id,choices,cwd:dirname(path)});
    } catch {return fail('无法验证当前 Notebook 路径，未启动 Python。');}
  });
  server.registerTool('check_python',{
    title:'检查所选 Python 环境',_meta:appOnly,
    annotations:{readOnlyHint:false,openWorldHint:false},
    inputSchema:{session,python:z.string(),modules:z.array(z.string().max(100).regex(/^[a-zA-Z_]\w*$/)).max(128)}
  },async(args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (!s.choices.includes(args.python)) return fail('解释器与会话不匹配。');
      const {stdout}=await promisify(execFile)(args.python,['-I','-B','-X','utf8','-c',probe,...args.modules],
        {env:environment(args.python),timeout:8000,windowsHide:true,maxBuffer:65536,encoding:'utf8'});
      const result=z.object({version:z.string(),checked:z.array(z.string()),missing:z.array(z.string())});
      return ok(result.parse(JSON.parse(stdout)));
    } catch {return fail('环境检查失败，请核对解释器路径或重新选择环境。');}
  });
  server.registerTool('run_cell',{
    title:'在本机执行当前 Python 单元格',_meta:appOnly,
    description:'Execute only the cell explicitly requested in this viewer. Code has local user permissions.',
    annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true,idempotentHint:false},
    inputSchema:{session,python:z.string(),code:z.string().max(512*1024)}
  },async (args,extra)=>{
    try {
      const s=await lookup(args.session,extra._meta);
      if (!s.choices.includes(args.python) || (s.python && s.python!==args.python)) return fail('解释器与会话不匹配。');
      if (s.error) return fail(s.error);
      if (s.job && !s.result) return fail('当前内核正在运行。');
      const child=s.child??launch(s,args.python);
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
