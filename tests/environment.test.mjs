import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {mkdtemp,mkdir,readFile,writeFile,copyFile,realpath,rm,symlink,readdir} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const enabled=process.env.VIEWER_KERNEL_TESTS==='1';
const bin=process.platform==='win32'?'Scripts':'bin';
const entry=process.platform==='win32'?'Scripts/python.exe':'bin/python';
const origin='https://pypi.org/simple';
const roots=['jupyter_client','ipykernel'];
const fixture=async t=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),'viewer 专用-')));
  const clients=[];
  t.after(async()=>{
    const errors=[];
    for(const client of clients){
      try {await client.close();} catch(error) {errors.push(error);}
    }
    try {await rm(home,{recursive:true,force:true});} catch(error) {errors.push(error);}
    if(errors.length===1)throw errors[0];
    if(errors.length)throw new AggregateError(errors,'Environment fixture cleanup failed');
  });
  const config=join(home,'.codex-jupyter-viewer'),root=join(config,'environments');
  const notebook=join(home,'private-999.ipynb'),base=join(home,'基础');
  const python=(await readFile(join(homedir(),'.codex-jupyter-viewer/python-paths'),'utf8')).split(/\r?\n/)[0];
  const env={HOME:home,USERPROFILE:home,CONDA_PREFIX:'',VIRTUAL_ENV:'',UV_PYTHON_INSTALL_DIR:join(home,'uv'),
    PIP_INDEX_URL:'https://invalid.test',PIP_EXTRA_INDEX_URL:'https://invalid.test',PIP_TARGET:home};
  const run=args=>execFileSync(python,['-I','-B','-X','utf8',...args],{env:{...process.env,...env},encoding:'utf8'}).trim();
  run(['-m','venv','--without-pip',base]);
  await mkdir(config);
  await writeFile(notebook,'{}');
  const paths=python+'\n'+join(base,entry)+'\n';
  await writeFile(join(config,'python-paths'),paths);
  // Replace only subprocess calls in this isolated helper. Never contact a package index in CI.
  const packages=run(['-c','import site;print("\\n".join(site.getsitepackages()))']);
  const helper=await readFile('plugin/dist/kernel.py','utf8');
  await copyFile('plugin/dist/server.mjs',join(home,'server.mjs'));
  await copyFile('plugin/dist/viewer.html',join(home,'viewer.html'));
  // A venv launcher can have a different PID from the Python it starts.
  await writeFile(join(home,'blocked.py'),`import json,os,subprocess,sys,time
from pathlib import Path
marker=Path(sys.argv[1])
if len(sys.argv)==2:
    subprocess.run([sys.executable,'-I',__file__,str(marker),str(os.getpid()),str(os.getppid())],check=True)
else:
    roles=dict(stage=int(sys.argv[2]),stageParent=int(sys.argv[3]),leaf=os.getpid(),leafParent=os.getppid())
    temp=marker.with_suffix('.tmp')
    temp.write_text(json.dumps(roles))
    temp.replace(marker)
    time.sleep(90)
`);
  const hook=`import subprocess,os,sys,json
from pathlib import Path
fixture=Path(__file__).parent
original=subprocess.Popen
def captured(args,*a,**kw):
    phase='install' if 'pip' in args else 'create' if 'venv' in args else 'verify' if '--verify' in args else ''
    if phase:
        mode=(fixture/'mode').read_text()
        with (fixture/'events').open('a') as log:
            print(json.dumps([phase,args,kw['env'].get('PIP_CONFIG_FILE'),kw['env'].get('PIP_INDEX_URL')]),file=log,flush=True)
        if mode=='disk' and phase=='install':
            raise OSError(28,'synthetic disk full')
        if mode=='timeout' and phase=='install':
            import time
            real=time.monotonic
            start=real()
            time.monotonic=lambda:real()+(500 if real()-start>0.7 else 0)
            args=[sys.executable,'-I','-c','import time;time.sleep(90)']
        elif mode in ('block-'+phase,'crash-'+phase,'early-'+phase):
            marker=fixture/Path(sys.argv[-1]).name
            early=mode=='early-'+phase
            args=([sys._base_executable,'-I','-c','import time;time.sleep(90)'] if early else
                  [args[0],'-I',str(fixture/'blocked.py'),str(marker)])
            proc=original(args,*a,**kw)
            temp=marker.with_suffix('.writing')
            temp.write_text(json.dumps(dict(worker=os.getpid(),parent=os.getppid(),entry=proc.pid,early=early)))
            temp.replace(marker.with_suffix('.started'))
            if mode=='crash-'+phase:
                import time
                deadline=time.monotonic()+30
                while not marker.with_suffix('.crash').exists() and time.monotonic()<deadline:
                    time.sleep(0.01)
                os._exit(73)
            return proc
        elif mode=='fail-'+phase:
            if phase=='install':
                (Path(args[0]).parent/'备注.txt').write_bytes(b'unrelated')
            args=[sys.executable,'-I','-c','raise SystemExit(3)']
        elif phase=='create':
            args=[*args,'--without-pip']
        elif phase=='install':
            args=[args[0],'-I','-c',r"""import sysconfig,pathlib
pathlib.Path(sysconfig.get_path('purelib'),'fixture.pth').write_text(${JSON.stringify(packages+'\n')},encoding='utf8')"""]
    return original(args,*a,**kw)
if '--create' in sys.argv:
    # On Windows asyncio defines a subclass of the real subprocess.Popen.
    import asyncio
    subprocess.Popen=captured
    if (fixture/'mode').read_text()=='deny-job':
        import ctypes
        library=ctypes.WinDLL
        def deny_job(*args,**kwargs):
            dll=library(*args,**kwargs)
            dll.AssignProcessToJobObject=lambda *_:0
            return dll
        ctypes.WinDLL=deny_job
    if (fixture/'mode').read_text()=='readonly':
        def denied(*args,**kwargs):
            raise PermissionError('synthetic read-only directory')
        Path.mkdir=denied
`;
  await writeFile(join(home,'kernel.py'),hook+helper);
  const mode=value=>writeFile(join(home,'mode'),value);
  const worker=async (auth,client,label)=>{
    const marker=join(home,auth.plan.token);
    for(let i=0;i<200;i++){
      const data=await readFile(marker+'.started','utf8').catch(()=>'');
      if(data){
        const {worker,parent,entry,early}=JSON.parse(data);
        const ready=early?'':await readFile(marker,'utf8').catch(()=>'');
        if(early||ready){
          const roles={worker};
          if(parent!==client.transport.pid)roles.workerLauncher=parent;
          if(early)roles.stage=entry;
          else {
            const {stage,stageParent,leaf,leafParent}=JSON.parse(ready);
            assert.equal(stageParent,stage===entry?worker:entry,label);
            if(stage!==entry)roles.stageLauncher=entry;
            roles.stage=stage;
            if(leafParent!==stage)roles.leafLauncher=leafParent;
            roles.leaf=leaf;
          }
          return observe(t,python,roles,label);
        }
      }
      await wait(50);
    }
    assert.fail(label+' did not reach the blocked subprocess');
  };
  const events=async()=> (await readFile(join(home,'events'),'utf8').catch(()=>'')).trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
  await mode('ok');
  async function connect(){
    const client=new Client({name:'setup-test',version:'1'});
    const transport=new StdioClientTransport({command:process.execPath,args:[join(home,'server.mjs')],env});
    clients.push(client);
    await client.connect(transport);
    const call=(name,args={})=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path:notebook}}});
    const request=async(...args)=>{
      const r=await call(...args);
      assert.ok(!r.isError,JSON.stringify(r.content));
      return r.structuredContent;
    };
    const plan=async(active)=>{
      const {session,choices}=await request('prepare_kernel',{active});
      const candidate=choices[1].id;
      const {plan}=await request('check_python',{session,candidate,modules:['private_module_999']});
      assert.equal(plan?.source,origin);
      assert.equal(plan.base,join(base,entry));
      assert.deepEqual(plan.packages,roots);
      return {session,plan};
    };
    const start=async auth=>request('create_python',{...auth,approved:true});
    const status=auth=>request('environment_status',{session:auth.session,token:auth.plan.token});
    const cancel=auth=>request('close_kernel',{session:auth.session});
    const finished=async auth=>{
      for(let i=0;i<400;i++){
        const info=await status(auth);
        if (info.done) return info;
        await wait(100);
      }
      assert.fail('Preparation did not finish');
    };
    return {call,request,plan,start,status,cancel,finished,transport};
  }
  return {home,root,config,notebook,paths,connect,mode,events,worker};
};

// Pin live Windows process objects before interrupting. PID reuse cannot change the result.
async function observe(t,python,roles,label) {
  const observer=spawn(python,['-I','-B','-c',`import json,os,sys,time
pids=json.loads(sys.argv[1])
if os.name=='nt':
    import _winapi as win
    handles={role:win.OpenProcess(0x100000,False,pid) for role,pid in pids.items()} # SYNCHRONIZE only
    def running(role):
        result=win.WaitForSingleObject(handles[role],0)
        assert result in (0,258)
        return result==258
else:
    def running(role):
        try:
            os.kill(pids[role],0)
            return True
        except ProcessLookupError:
            return False
print(json.dumps([role for role in pids if running(role)]),flush=True)
if sys.stdin.readline():
    for i in range(200):
        live=[role for role in pids if running(role)]
        if not live or i==199:
            break
        time.sleep(0.05)
    print(json.dumps(live),flush=True)
`,JSON.stringify(roles)],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  t.after(()=>observer.stdin.end());
  const lines=createInterface({input:observer.stdout})[Symbol.asyncIterator]();
  const read=async()=>{
    const line=await lines.next();
    assert.ok(!line.done,label+' lost process observer');
    return JSON.parse(line.value);
  };
  assert.deepEqual(await read(),Object.keys(roles),label+' before interruption');
  return async()=>{
    observer.stdin.end('check\n');
    const live=await read();
    t.diagnostic(label+' observed='+Object.keys(roles).join(',')+' still running='+(live.join(',')||'none'));
    assert.deepEqual(live,[],label+' preparation process still running');
  };
}

test('creation consent binds every field, cancellation and duplicate actions never install',
  {skip:!enabled,timeout:60000},async t=>{
    const {root,connect,mode,events,worker}=await fixture(t);
    const a=await connect();
    const denied=await a.plan();
    assert.equal((await a.call('create_python',{...denied,approved:false})).isError,true);
    await a.cancel(denied);
    for(const change of [{source:'https://invalid.test'},{target:root},{base:root},{packages:['extra']}]) {
      const auth=await a.plan();

      const modified={...auth.plan,...change};
      assert.equal((await a.call('create_python',{...auth,plan:modified,approved:true})).isError,true);
      assert.equal((await a.call('create_python',{...auth,approved:true})).isError,true);
      await a.cancel(auth);
    }
    await assert.rejects(readdir(root),{code:'ENOENT'});
    assert.deepEqual(await events(),[]);
    await mkdir(root);
    if(process.platform==='win32'){
      await mode('deny-job');
      const unsafe=await a.plan();
      await a.start(unsafe);
      assert.equal((await a.finished(unsafe)).error,'protection');
      assert.deepEqual(await events(),[]);
      assert.deepEqual(await readdir(root),[]);
      const manual=await a.request('inspect_python',{session:unsafe.session,path:unsafe.plan.base});
      assert.equal(manual.candidate.path,unsafe.plan.base);
      await a.cancel(unsafe);
    }
    const b=await connect();
    await mode('block-create');
    const first=await a.plan(),second=await b.plan();
    await a.start(first);
    assert.equal((await a.call('create_python',{...first,approved:true})).isError,true);
    const stopped=await worker(first,a,'create / cancel with competing request');
    await b.start(second);
    assert.equal((await b.finished(second)).error,'busy');
    assert.equal((await events()).length,1);
    await a.cancel(first);
    await b.cancel(second);
    await stopped();
    assert.deepEqual(await readdir(root),['.prepare.lock']);
  });

test('service disconnect immediately after spawn stops preparation before installation',
  {skip:!enabled,timeout:60000},async t=>{
    const {root,connect,mode,worker,events}=await fixture(t);
    await mode('early-create');
    for(const action of ['stdin EOF','service exit']){
      const client=await connect();
      const auth=await client.plan();
      await client.start(auth);
      const stopped=await worker(auth,client,'create / immediately after spawn / '+action);
      if(action==='stdin EOF')client.transport._process.stdin.end();
      else assert.ok(client.transport._process.kill('SIGKILL'));
      await stopped();
      assert.ok(!(await readdir(root)).includes('ready.json'),action);
    }
    assert.deepEqual((await events()).map(e=>e[0]),['create','create']);
  });

async function runCell(client,selected,code) {
  const {job}=await client.request('run_cell',{...selected,code});
  for(let i=0;i<200;i++){
    const reply=await client.request('kernel_result',{session:selected.session,job});
    if(reply.done)return reply;
    await wait(100);
  }
  assert.fail('Kernel did not return');
}

test('provision once, validate without cells, preserve the old process and reuse only a ready environment',
  {skip:!enabled,timeout:90000},async t=>{
    const {config,paths,connect,events,notebook}=await fixture(t);
    const a=await connect(),b=await connect();
    const initial=await a.request('prepare_kernel');
    const selected={session:initial.session,candidate:initial.choices[0].id};
    await a.request('check_python',{...selected,modules:[]});
    const old=await runCell(a,selected,'import os\nn=6\nprint(os.getpid())');
    const pid=old.outputs[0].text;
    const auth=await a.plan(initial.session);
    await a.start(auth);
    const done=await a.finished(auth);
    assert.equal(done.error,undefined,JSON.stringify(done));
    const log=await events();
    assert.deepEqual(log.map(e=>e[0]),['create','install','verify']);
    const [,cmd,configFile,index]=log[1];
    assert.equal(configFile,process.platform==='win32'?'nul':'/dev/null');
    assert.equal(index,null);
    assert.ok(cmd.includes('--isolated') && cmd.includes('--only-binary=:all:') && cmd.includes('--require-virtualenv'));
    assert.deepEqual(cmd.slice(cmd.indexOf('--index-url')+1),[origin,'--only-binary=:all:',...roots]);
    assert.doesNotMatch(JSON.stringify(log),/private-999|private_module_999|invalid\.test/);
    const env=join(auth.plan.target,entry);
    assert.equal(done.entry.path,env);
    const other=await b.request('prepare_kernel');
    const found=other.choices.find(p=>p.path===env);
    assert.equal(found.source,'专用环境');
    const fresh={session:other.session,candidate:found.id};
    assert.equal((await b.call('run_cell',{...fresh,code:'42'})).isError,true);
    await b.request('check_python',{...fresh,modules:[]});
    const main=await b.request('check_python',{...fresh,modules:['__main__']});
    assert.deepEqual(main.missing,[]);
    assert.deepEqual(main.unverified,[]);
    assert.equal(main.plan,undefined);
    const result=await runCell(b,fresh,'import sys\nprint(sys.executable)\n6*7');
    assert.equal(result.execution_count,1);
    assert.equal(result.outputs[0].text.trim(),env);
    assert.equal(result.outputs[1].data['text/plain'],'42');
    const imported=await runCell(b,fresh,'x=42\nfrom __main__ import x\nx');
    assert.equal(imported.execution_count,2);
    assert.equal(imported.outputs[0].data['text/plain'],'42');
    assert.deepEqual((await events()).map(e=>e[0]),['create','install','verify']);
    await b.cancel(other);
    const candidate={session:auth.session,candidate:done.entry.id,modules:[]};
    await a.request('check_python',candidate);
    await a.request('check_python',{...candidate,verifySwitch:true});
    await a.cancel(auth);
    const preserved=await runCell(a,selected,'print(os.getpid())\nn');
    assert.equal(preserved.outputs[0].text,pid);
    assert.equal(preserved.outputs[1].data['text/plain'],'6');
    const recheck=await a.request('prepare_kernel',{active:initial.session});
    const choice={session:recheck.session,candidate:recheck.choices.find(c=>c.path===env).id,modules:[]};
    await a.request('check_python',choice);
    await rm(env);
    assert.equal((await a.call('check_python',{...choice,verifySwitch:true})).isError,true);
    assert.equal((await runCell(a,selected,'n')).outputs[0].data['text/plain'],'6');
    await a.cancel(initial);
    assert.equal(await readFile(join(config,'python-paths'),'utf8'),paths);
    assert.equal(await readFile(notebook,'utf8'),'{}');
  });

test('failure, cancellation, server exit and retry isolate unfinished directories',
  {skip:!enabled,timeout:90000},async t=>{
    const {home,root,mode,connect,events,worker}=await fixture(t);
    const a=await connect();
    await mkdir(root);
    const occupied=await a.plan();
    await mkdir(occupied.plan.target);
    const keep=join(occupied.plan.target,'keep');
    await writeFile(keep,'owned by someone else');
    await a.start(occupied);
    assert.equal((await a.finished(occupied)).error,'occupied');
    assert.equal(await readFile(keep,'utf8'),'owned by someone else');
    await a.cancel(occupied);
    for(const [fault,error] of [['readonly','create'],['disk','install'],['timeout','timeout']]) {
      await mode(fault);
      const failed=await a.plan();
      await a.start(failed);
      const result=await a.finished(failed);
      assert.equal(result.error,error);
      assert.equal(result.phase,fault==='readonly'?'create':'install');
      await a.cancel(failed);
      assert.ok(!(await readdir(root)).includes('ready.json'));
    }
    for(const phase of ['create','install','verify']){
      await mode('fail-'+phase);
      const failed=await a.plan();
      await a.start(failed);
      assert.equal((await a.finished(failed)).error,phase);
      if(phase==='install')
        assert.equal(await readFile(join(failed.plan.target,bin,'备注.txt'),'utf8'),'unrelated');
      await a.cancel(failed);
      await mode('block-'+phase);
      const b=await connect();
      const auth=await b.plan();
      await b.start(auth);
      const stopped=await worker(auth,b,phase+(phase==='install'?' / service exit':' / cancel'));
      assert.equal((await events()).at(-1)[0],phase);
      const other=await a.request('prepare_kernel');
      assert.equal(other.choices.length,2);
      assert.equal((await a.call('inspect_python',{session:other.session,path:join(auth.plan.target,entry)})).isError,true);
      await a.cancel(other);
      if(phase==='install')assert.ok(b.transport._process.kill('SIGKILL'));
      else await b.cancel(auth);
      await stopped();
      assert.equal((await readdir(root)).includes(auth.plan.token),phase!=='create');
      assert.ok(!(await readdir(root)).includes('ready.json'));
      if(phase!=='create'){
        const path=join(auth.plan.target,entry);
        await realpath(path);
        const fresh=await a.request('prepare_kernel');
        assert.equal(fresh.choices.length,2);
        assert.equal((await a.call('inspect_python',{session:fresh.session,path})).isError,true);
        const alias=join(home,'alias-'+phase);
        await symlink(auth.plan.target,alias,'junction');
        assert.equal((await a.call('inspect_python',{session:fresh.session,path:join(alias,entry)})).isError,true);
        await a.cancel(fresh);
      }
    }
    await mode('ok');
    const retry=await a.plan();
    await a.start(retry);
    assert.equal((await a.finished(retry)).entry.path,join(retry.plan.target,entry));
    assert.equal(await readFile(keep,'utf8'),'owned by someone else');
  });

test('interrupted preparation preserves unrelated contents at every depth and retries separately',
  {skip:!enabled,timeout:90000},async t=>{
    const {home,root,config,notebook,paths,mode,connect,worker}=await fixture(t);
    const a=await connect();
    const initial=await a.request('prepare_kernel');
    const selected={session:initial.session,candidate:initial.choices[0].id};
    await a.request('check_python',{...selected,modules:[]});
    const old=await runCell(a,selected,'import os\nn=6\nprint(os.getpid())');
    const {binding}=await a.request('list_drafts');
    const draft={binding,etag:'v1',base:'a'.repeat(64),text:'{"cells":[],"nbformat":4}'};
    const {id}=await a.request('store_draft',draft);
    const saved=[];
    const outside=join(home,'unrelated');
    await mkdir(outside);
    await writeFile(join(outside,'keep'),'external');
    const nested=join(bin,'独立文件夹');
    const rounds=[['cancel',''],['cancel',bin],['cancel',nested],['exit',nested]];
    if(process.platform==='win32')rounds.push(['crash',nested]);
    for(const [index,[action,dir]] of rounds.entries()){
      const b=action==='exit'?await connect():a;
      const phase=action==='cancel'?'create':'install';
      const label='round '+(index+1)+' / '+phase+' / '+action;
      await mode((action==='crash'?'crash-':'block-')+phase);
      const auth=await b.plan();
      const {target}=auth.plan;
      await b.start(auth);
      const stopped=await worker(auth,b,label);
      const folder=join(target,dir);
      await mkdir(folder,{recursive:true});
      const file=join(folder,'备注.txt');
      await writeFile(file,'unrelated');
      saved.push(file);
      if(action==='exit'){
        await symlink(outside,join(folder,'linked'),'junction');
        assert.ok(b.transport._process.kill('SIGKILL'));
      } else if(action==='crash'){
        await writeFile(join(home,auth.plan.token+'.crash'),'');
      } else await b.cancel(auth);
      await stopped();
      if(action==='crash'){
        assert.equal((await b.finished(auth)).error,'install',label);
        await b.cancel(auth);
      }
      assert.equal(await readFile(file,'utf8'),'unrelated');
      if(action==='exit')assert.equal(await realpath(join(folder,'linked')),outside);
      assert.deepEqual(await readdir(outside),['keep']);
      assert.equal(await readFile(join(outside,'keep'),'utf8'),'external');
      assert.ok(!(await readdir(root)).includes('ready.json'));
      assert.ok(!(await readdir(target)).includes('.viewer-ready'));
      if(phase==='install'){
        const other=await a.request('prepare_kernel');
        assert.equal(other.choices.length,2,label);
        assert.equal((await a.call('inspect_python',{session:other.session,path:join(target,entry)})).isError,true,label);
        await a.cancel(other);
      }
      t.diagnostic(label+' unrelated files preserved, no ready record');
    }
    await mode('ok');
    const retry=await a.plan(initial.session);
    assert.ok(!(await readdir(root)).includes(retry.plan.token));
    await a.start(retry);
    assert.equal((await a.finished(retry)).entry.path,join(retry.plan.target,entry));
    for(const file of saved)assert.equal(await readFile(file,'utf8'),'unrelated');
    const preserved=await runCell(a,selected,'print(os.getpid())\nn');
    assert.equal(preserved.outputs[0].text,old.outputs[0].text);
    assert.equal(preserved.outputs[1].data['text/plain'],'6');
    assert.deepEqual(await a.request('read_draft',{binding,id}),draft);
    assert.equal(await readFile(join(config,'python-paths'),'utf8'),paths);
    assert.equal(await readFile(notebook,'utf8'),'{}');
    await a.cancel(retry);
    await a.cancel(initial);
  });

test('redirected environment root invalidates approval without writing through the link',
  {skip:!enabled},async t=>{
    const {root,home,connect}=await fixture(t);
    const a=await connect(),auth=await a.plan();
    const elsewhere=join(home,'unrelated');
    await mkdir(elsewhere);
    await symlink(elsewhere,root,'junction');
    assert.equal((await a.call('create_python',{...auth,approved:true})).isError,true);
    assert.deepEqual(await readdir(elsewhere),[]);
  });
