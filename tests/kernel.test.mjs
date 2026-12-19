import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readFile, rm, symlink, unlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('explicit local execution, path binding, isolation and cleanup',{timeout:90000,skip:process.env.VIEWER_KERNEL_TESTS!=='1'},async t=>{
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'viewer 单格-')));
  const first=join(cwd,'first.ipynb'),second=join(cwd,'second.ipynb');
  const original=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[]});
  for(const path of [first,second])await writeFile(path,original);
  const client=new Client({name:'single-cell',version:'1'});
  t.after(async()=>{await client.close();await rm(cwd,{recursive:true,force:true});});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs']}));
  const call=(path,name,args)=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
  const request=async(...args)=>{
    const r=await call(...args);
    assert.ok(!r.isError,JSON.stringify(r.content));
    return r.structuredContent;
  };
  assert.equal((await client.callTool({name:'prepare_kernel',arguments:{}})).isError,true);
  const a=await request(first,'prepare_kernel',{});
  if (!a.choices)throw Error('missing interpreters');
  assert.equal(a.cwd,cwd);
  const probe={session:a.session,candidate:a.choices[0].id,modules:['os','json','viewer_absent_package']};
  assert.equal((await call(second,'check_python',probe)).isError,true);
  assert.equal((await call(first,'check_python',{...probe,candidate:'/bin/sh'})).isError,true);
  assert.equal((await call(first,'check_python',{...probe,modules:['a.b']})).isError,true);
  const args={session:a.session,candidate:probe.candidate,code:'n=6'};
  assert.equal((await call(first,'run_cell',args)).isError,true);
  const check=await request(first,'check_python',probe);
  assert.match(check.version,/^3\./);
  assert.deepEqual(check.missing,['viewer_absent_package']);
  assert.ok(check.checked.includes('ipykernel') && check.checked.includes('jupyter_client'));
  const b=await request(first,'prepare_kernel',{});
  const c=await request(second,'prepare_kernel',{});
  assert.notEqual(a.session,b.session);
  for (const [path,s] of [[first,b],[second,c]])
    await request(path,'check_python',{session:s.session,candidate:s.choices[0].id,modules:[]});
  assert.equal((await call(second,'run_cell',args)).isError,true);
  assert.equal((await call(first,'run_cell',{...args,candidate:'/bin/sh'})).isError,true);
  async function run(path,config,code,python=config.choices[0]) {
    const {session}=config;
    const {job}=await request(path,'run_cell',{session,candidate:python.id,code});
    if(code===args.code)assert.equal((await call(first,'run_cell',args)).isError,true);
    return resultFor(path,session,job);
  }
  async function resultFor(path,session,job) {
    for(let n=0;n<300;n++){
      const r=await request(path,'kernel_result',{session,job});
      if (r.done) return r;
      await wait(100);
    }
    throw Error('kernel timeout');
  }
  const stop={session:a.session,request:1};
  assert.equal((await call(second,'interrupt_kernel',stop)).isError,true);
  await request(first,'interrupt_kernel',stop);
  const marker={...args,code:'should_not_run=True'};
  assert.deepEqual(await request(first,'run_cell',{...marker,request:1}),{cancelled:true});
  const stale=await request(first,'prepare_kernel',{active:a.session});
  const {job}=await request(first,'run_cell',{...marker,request:2});
  await request(first,'interrupt_kernel',{session:a.session,job});
  const cancelled=await resultFor(first,a.session,job);
  assert.equal(cancelled.cancelled,true);
  assert.equal(cancelled.execution_count,undefined);
  assert.deepEqual(cancelled.outputs,[]);
  // A switch prepared before a newer job cannot replace it, even after it stops.
  const verify=setup=>call(first,'check_python',{session:setup.session,candidate:setup.choices[0].id,modules:[],verifySwitch:true});
  assert.equal((await verify(stale)).isError,true);
  await request(first,'close_kernel',{session:stale.session});
  assert.equal((await run(first,a,args.code)).execution_count,1);
  const result=await run(first,a,'import sys, os, json\nprint(json.dumps([sys.executable, os.getcwd(), os.getpid()]))\nn*7');
  assert.equal(result.execution_count,2);
  assert.ok(Number.isFinite(result.duration_ms) && result.duration_ms>=0);
  const [python,dir,pid]=JSON.parse(result.outputs[0].text);
  assert.equal(python,a.choices[0].path);
  assert.equal(dir,cwd);
  assert.equal(result.outputs[1].data['text/plain'],'42');
  const pending=await request(first,'prepare_kernel',{active:a.session});
  const live=await request(first,'run_cell',{...args,request:3,
    code:'import time\nassert "should_not_run" not in globals()\nprint("B-enter",flush=True)\ntime.sleep(30)'});
  await request(first,'interrupt_kernel',{session:a.session,request:2});
  const poll={session:a.session,job:live.job};
  let entered=false;
  for (let i=0;i<100;i++) {
    const state=await request(first,'kernel_result',poll);
    if (state.outputs?.[0]?.text==='B-enter\n') {entered=true;break;}
    await wait(100);
  }
  assert.ok(entered);
  assert.equal((await call(first,'prepare_kernel',{active:a.session})).isError,true);
  assert.equal((await verify(pending)).isError,true);
  await request(first,'close_kernel',{session:pending.session});
  await request(first,'interrupt_kernel',{session:a.session,request:3});
  const interrupted=await resultFor(first,a.session,live.job);
  assert.equal(interrupted.interrupted,true);
  assert.equal(interrupted.failed,true);
  assert.equal(interrupted.execution_count,3);
  const recovered=await run(first,a,'n*7');
  assert.equal(recovered.execution_count,4);
  assert.equal(recovered.outputs[0].data['text/plain'],'42');
  const other=await run(first,b,'n');
  assert.equal(other.outputs[0].ename,'NameError');
  const last=await run(second,c,'import sys\nprint(sys.executable)\n"n" in globals()',c.choices[0]);
  assert.equal(last.outputs[0].text.trim(),c.choices[0].path);
  assert.equal(last.outputs[1].data['text/plain'],'False');
  assert.equal((await run(first,a,'n')).outputs[0].data['text/plain'],'6');
  for(const [path,{session}] of [[first,a],[first,b],[second,c]])await request(path,'close_kernel',{session});
  assert.equal((await call(first,'run_cell',args)).isError,true);
  for(let i=0;i<60;i++){
    try { process.kill(pid,0); } catch(e) {assert.equal(e.code,'ESRCH');break;}
    await wait(100);
  }
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  for(const path of [first,second])assert.equal(await readFile(path,'utf8'),original);
});

for (const mode of ['disconnect','timeout']) {
  test('release busy kernel and private runtime on '+mode,{
    skip:process.env.VIEWER_KERNEL_TESTS!=='1'||(mode==='timeout'&&process.env.VIEWER_TIMEOUT_TEST!=='1'),
    timeout:155000
  },async t=>{
    const cwd=await realpath(await mkdtemp(join(tmpdir(),'viewer-lifetime-')));
    const path=join(cwd,'sample.ipynb');
    await writeFile(path,'{}');
    const client=new Client({name:'lifetime',version:'1'});
    t.after(async()=>{await client.close();await rm(cwd,{recursive:true,force:true});});
    await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs']}));
    const call=(name,args)=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
    const {session,choices}= (await call('prepare_kernel',{})).structuredContent;
    const code='import os, time, json\nprint(json.dumps([os.getpid(), os.environ["JUPYTER_RUNTIME_DIR"]]), flush=True)\ntime.sleep(140)';
    const candidate=choices[0].id;
    assert.deepEqual((await call('check_python',{session,candidate,modules:[]})).structuredContent.missing,[]);
    const {job}=(await call('run_cell',{session,candidate,code})).structuredContent;
    let pid,dir;
    for(let i=0;i<100;i++){
      const reply=await call('kernel_result',{session,job});
      if(reply.structuredContent?.outputs?.length){
        [pid,dir]=JSON.parse(reply.structuredContent.outputs[0].text);
        break;
      }
      await wait(150);
    }
    assert.ok(pid&&dir);
    const {existsSync}=await import('node:fs');
    assert.ok(existsSync(dir));
    if (mode==='disconnect') await client.close();
    else {
      await wait(121000);
      const reply=await call('kernel_result',{session,job});
      assert.equal(reply.isError,true);
      assert.match(reply.content[0].text,/超时/);
    }
    for(let i=0;i<80&&existsSync(dir);i++)await wait(100);
    assert.ok(!existsSync(dir));
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  });
}

test('manual trust, changed targets and actual B interpreter in an isolated profile',
  {skip:process.env.VIEWER_KERNEL_TESTS!=='1',timeout:60000},async t=>{
    const home=await realpath(await mkdtemp(join(tmpdir(),'viewer 环境-')));
    const path=join(home,'sample.ipynb');
    await writeFile(path,'{}');
    const client=new Client({name:'diagnosis',version:'1'});
    t.after(async()=>{await client.close();await rm(home,{recursive:true,force:true});});
    const config=join(home,'.codex-jupyter-viewer');
    await mkdir(config);
    const {homedir}=await import('node:os');
    const {execFileSync}=await import('node:child_process');
    const python=(await readFile(join(homedir(),'.codex-jupyter-viewer/python-paths'),'utf8')).split(/\r?\n/)[0];
    const env={HOME:home,USERPROFILE:home,VIRTUAL_ENV:'',CONDA_PREFIX:'',UV_PYTHON_INSTALL_DIR:join(home,'uv')};
    const run=(exe,args)=>execFileSync(exe,['-I','-B','-X','utf8',...args],{encoding:'utf8',env:{...process.env,...env}}).trim();
    const b=join(home,'环境 B');
    run(python,['-m','venv','--without-pip',b]);
    const entry=process.platform==='win32'?'Scripts/python.exe':'bin/python';
    const interpreter=join(b,entry);
    const packages=run(interpreter,['-c','import sysconfig;print(sysconfig.get_path("purelib"))']);
    await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs'],env}));
    const call=(name,args={})=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
    const request=async(...args)=>{
      const reply=await call(...args);
      assert.ok(!reply.isError,JSON.stringify(reply.content));
      return reply.structuredContent;
    };
    const {session,choices}=await request('prepare_kernel');
    assert.deepEqual(choices,[]);
    const {candidate}=await request('inspect_python',{session,path:interpreter});
    const probe={session,candidate:candidate.id,modules:['viewer_absent']};
    for(const [present,missing] of [['ipykernel','jupyter_client'],['jupyter_client','ipykernel']]){
      const stub=join(packages,present+'.py');
      await writeFile(stub,'raise RuntimeError("must not import")');
      const report=await request('check_python',probe);
      assert.deepEqual(report.missing,[missing,'viewer_absent']);
      const mixed=await request('check_python',{...probe,modules:['__main__',missing,'viewer_absent']});
      assert.deepEqual(mixed.missing,[missing,'viewer_absent']);
      assert.deepEqual(mixed.plan.packages,['jupyter_client','ipykernel']);
      assert.equal((await call('run_cell',{session,candidate:candidate.id,code:'1'})).isError,true);
      await unlink(stub);
    }
    const paths=run(python,['-c','import site;print("\\n".join(site.getsitepackages()))']);
    await writeFile(join(packages,'fixture.pth'),paths+'\n');
    assert.deepEqual((await request('check_python',probe)).missing,['viewer_absent']);
    // A failed repeat check must revoke even a previously successful probe.
    const startup=join(packages,'viewer_fixture.py');
    const hook=join(packages,'viewer_fixture.pth');
    await writeFile(hook,'import viewer_fixture\n');
    await writeFile(join(packages,'viewer_side_effect.py'),
      'from pathlib import Path\nPath(__file__).with_name("imported").touch()\nraise RuntimeError("must not import")');
    await writeFile(startup,`import sys, types
sys.modules['viewer_loaded']=types.ModuleType('viewer_loaded')
sys.modules['viewer_blocked']=None
class Finder:
    def find_spec(self, name, path=None, target=None):
        if name in ('viewer_unknown','venv'): raise RuntimeError('synthetic lookup failure')
sys.meta_path.insert(0,Finder())
`);
    const modules=['__main__','viewer_loaded','viewer_unknown','math','viewer_absent','viewer_blocked','viewer_side_effect','__main__'];
    const diagnostic=await request('check_python',{...probe,modules});
    assert.deepEqual(diagnostic.checked,['jupyter_client','ipykernel',...new Set(modules)]);
    assert.deepEqual(diagnostic.missing,['viewer_absent','viewer_blocked']);
    assert.deepEqual(diagnostic.unverified,['viewer_unknown']);
    assert.equal(diagnostic.venv,false);
    assert.equal(diagnostic.plan,undefined);
    await assert.rejects(realpath(join(packages,'imported')),{code:'ENOENT'});
    await writeFile(startup,"import sys, types\nsys.modules['ipykernel']=types.ModuleType('ipykernel')\n");
    assert.equal((await call('check_python',{...probe,modules})).isError,true);
    assert.equal((await call('run_cell',{session,candidate:candidate.id,code:'1'})).isError,true);
    await writeFile(startup,'');
    assert.deepEqual((await request('check_python',probe)).missing,['viewer_absent']);
    await writeFile(startup,'import sys\nsys.exit(3)\n');
    const failure=await call('check_python',probe);
    assert.equal(failure.isError,true);
    assert.match(failure.content[0].text,/检查失败/);
    assert.equal((await call('run_cell',{session,candidate:candidate.id,code:'1'})).isError,true);
    await writeFile(startup,'import sys\nsys.modules["venv"]=None\n');
    const existing=await request('check_python',probe);
    assert.equal(existing.venv,false);
    assert.deepEqual(existing.missing,['viewer_absent']);
    await writeFile(startup,'import time\ntime.sleep(30)\n');
    const expired=await call('check_python',probe);
    assert.equal(expired.isError,true);
    assert.match(expired.content[0].text,/超时/);
    await unlink(hook);
    await unlink(startup);
    assert.equal((await call('run_cell',{session,candidate:candidate.id,code:'1'})).isError,true);
    const link=join(home,'选择');
    await symlink(b,link,'junction');
    const preview=async()=> (await request('inspect_python',{session,path:join(link,entry)})).candidate;
    const before=await preview();
    const redirect=async dest=>{await unlink(link);await symlink(dest,link,'junction');};
    const other=join(home,'另一个');
    run(python,['-m','venv','--without-pip',other]);
    await redirect(other);
    assert.equal((await call('check_python',{...probe,candidate:before.id})).isError,true);
    await redirect(b);
    const trusted=await preview();
    assert.deepEqual((await request('check_python',{...probe,candidate:trusted.id})).missing,['viewer_absent']);
    await redirect(other);
    assert.equal((await call('run_cell',{session,candidate:trusted.id,code:'1'})).isError,true);
    await redirect(b);
    assert.equal((await call('run_cell',{session,candidate:trusted.id,code:'1'})).isError,true);
    await request('close_kernel',{session});
    await writeFile(join(config,'python-paths'),python+'\n'+interpreter+'\n');
    // Stop reaches the service before the very first run. No helper or job exists.
    const mount='a'.repeat(32);
    const prior=await request('prepare_kernel',{mount});
    const active=prior.session;
    const first={session:active,candidate:prior.choices[0].id};
    await request('check_python',{...first,modules:[]});
    const stop={session:active,request:1};
    await request('interrupt_kernel',stop);
    const delayed={...first,request:1,code:'unexpected=True'};
    assert.deepEqual(await request('run_cell',delayed),{cancelled:true});
    assert.equal((await call('prepare_kernel',{active,mount:'b'.repeat(32)})).isError,true);
    const s=await request('prepare_kernel',{active,mount});
    assert.deepEqual(s.choices.slice(0,2).map(p=>p.path),[python,interpreter]);
    const selected={session:s.session,candidate:s.choices[1].id};
    const report=await request('check_python',{...selected,modules:[]});
    assert.deepEqual(report.missing,[]);
    assert.equal(report.executable,interpreter);
    assert.equal(report.venv,true);
    const verified=await request('check_python',{...selected,modules:[],verifySwitch:true});
    assert.equal(verified.executable,interpreter);
    assert.deepEqual(await request('run_cell',delayed),{cancelled:true});
    await request('close_kernel',{session:active});
    assert.equal((await call('run_cell',delayed)).isError,true);
    assert.equal((await call('interrupt_kernel',stop)).isError,true);
    assert.equal((await call('run_cell',{...selected,candidate:s.choices[0].id,code:'1'})).isError,true);
    const {job}=await request('run_cell',{...selected,code:'import sys\nprint(sys.executable)\n6*7'});
    for(let n=0;n<200;n++){
      const reply=await request('kernel_result',{session:s.session,job});
      if (!reply.done) {await wait(100);continue;}
      assert.equal(reply.outputs[0].text.trim(),interpreter);
      assert.equal(reply.outputs[1].data['text/plain'],'42');
      assert.equal(reply.execution_count,1);
      await request('close_kernel',{session:s.session});
      assert.equal(await readFile(path,'utf8'),'{}');
      return;
    }
    assert.fail('B did not finish');
  });

test('variable lists are read-only and bound to the mounted file, session, execution and batch',
  {timeout:90000,skip:process.env.VIEWER_KERNEL_TESTS!=='1'},async t=>{
    const cwd=await realpath(await mkdtemp(join(tmpdir(),'viewer variables-')));
    const a=join(cwd,'first.ipynb'),b=join(cwd,'second.ipynb');
    for(const path of [a,b])await writeFile(path,'{}');
    const client=new Client({name:'variables',version:'1'});
    t.after(async()=>{await client.close();await rm(cwd,{recursive:true,force:true});});
    const {homedir}=await import('node:os');
    const config='.codex-jupyter-viewer';
    await mkdir(join(cwd,config));
    await writeFile(join(cwd,config,'python-paths'),await readFile(join(homedir(),config,'python-paths')));
    await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs'],
      env:{HOME:cwd,USERPROFILE:cwd,VIRTUAL_ENV:'',CONDA_PREFIX:'',UV_PYTHON_INSTALL_DIR:join(cwd,'uv')}}));
    const call=(path,name,args)=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
    async function request(path,name,args){
      const reply=await call(path,name,args);
      assert.ok(!reply.isError,name);
      return reply.structuredContent;
    }
    async function prepare(path,mount){
      const {session,choices}=await request(path,'prepare_kernel',{mount});
      const candidate=choices[0].id;
      await request(path,'check_python',{session,candidate,modules:[]});
      return {path,session,candidate,mount};
    }
    async function run({path,session,candidate},code,during){
      const {job}=code===undefined?await request(path,'restart_kernel',{session}):
        await request(path,'run_cell',{session,candidate,code});
      if(during)await during(job);
      for(let i=0;i<300;i++){
        const r=await request(path,'kernel_result',{session,job});
        if(r.done){
          assert.ok(!r.failed);
          return {job,...r};
        }
        await wait(100);
      }
      assert.fail('No execution result');
    }
    const list=async({session,mount,path},job,batch,refs=[])=>{
      const r=await call(path,'list_variables',{session,mount,job,batch});
      assert.ok(!r.isError);
      assert.deepEqual(r.content,[]);
      const bytes=Buffer.byteLength(JSON.stringify(r));
      assert.ok(bytes<=65536);
      if(r.structuredContent.truncated)t.diagnostic('Complete truncated MCP result in bytes: '+bytes);
      assert.deepEqual(Object.keys(r.structuredContent).sort(),['items','truncated']);
      assert.equal(r._meta.refs.length,r.structuredContent.items.length);
      assert.equal(new Set(r._meta.refs).size,r._meta.refs.length);
      for (const ref of r._meta.refs) {
        assert.match(ref,/^[a-f0-9-]{36}$/);
        refs.push(ref);
      }
      return r.structuredContent;
    };
    const preview=async(path,args)=>{
      const r=await call(path,'preview_variable',args);
      assert.ok(!r.isError);
      assert.deepEqual(r.content,[]);
      const bytes=Buffer.byteLength(JSON.stringify(r));
      assert.ok(bytes<=65536);
      if(r.structuredContent.truncated)t.diagnostic('Complete truncated preview MCP bytes: '+bytes);
      return r.structuredContent;
    };
    const stale=async(path,args)=>assert.equal((await call(path,'preview_variable',args)).isError,true);
    const rejected=async(path,args)=>assert.equal((await call(path,'list_variables',args)).isError,true);
    const tab=await prepare(a,'a'.repeat(32));
    const {session,mount}=tab;
    const {binding}=await request(a,'list_drafts',{});
    const draft={binding,etag:'v1',base:'a'.repeat(64),text:'{"cells":[],"nbformat":4}'};
    const {id}=await request(a,'store_draft',draft);
    await rejected(a,{session,mount,job:tab.candidate,batch:1});
    const {job,...first}=await run(tab,`_calls=[]
_pandas='pandas' in __import__('sys').modules
class _Meta(type):
    def __getattribute__(self,k): _calls.append(1); raise RuntimeError()
    def __hash__(self): _calls.append(2); raise RuntimeError()
    def __eq__(self,k): _calls.append(7); raise RuntimeError()
class _Trap(metaclass=_Meta):
    def __getattribute__(self,k): _calls.append(3); raise RuntimeError()
    def __str__(self): _calls.append(4); raise RuntimeError()
    def __repr__(self): _calls.append(5); raise RuntimeError()
    def __iter__(self): _calls.append(6); raise RuntimeError()
trap=_Trap()
alpha='SYNTHETIC_FIRST'
乙='SYNTHETIC_SECOND'
_held=id(trap)
6*7`);
    const direct={session,mount,job,batch:1};
    const expected={items:[{name:'trap',type:'_Trap'},{name:'alpha',type:'str'},{name:'乙',type:'str'}],truncated:false};
    await rejected(b,direct);
    await rejected(a,{...direct,mount:'c'.repeat(32)});
    await rejected(a,{...direct,code:'alpha=123'});
    const refs=[];
    assert.deepEqual(await list(tab,job,1,refs),expected);
    const selected={...direct,ref:refs[1]};
    await stale(b,selected);
    await stale(a,{...selected,mount:'d'.repeat(32)});
    await stale(a,{...selected,ref:'print(42)'});
    await stale(a,{...selected,code:'alpha=123'});
    await stale(a,{...selected,batch:2});
    assert.deepEqual(await preview(a,selected),{kind:'scalar',value:'SYNTHETIC_FIRST',truncated:false});
    assert.deepEqual(await preview(a,{...selected,ref:refs[0]}),{kind:'scalar',value:false,truncated:false});
    // The second selection reaches the service first. No older request can replace it.
    assert.equal((await preview(a,{...selected,request:2})).value,'SYNTHETIC_FIRST');
    await stale(a,{...selected,ref:refs[2],request:1});
    await stale(a,{...selected,request:2});
    await stale(a,selected);
    await stale(a,{...selected,request:4,ref:refs[2],mount:'d'.repeat(32)});
    assert.equal((await preview(a,{...selected,request:3,ref:refs[2]})).value,'SYNTHETIC_SECOND');
    await rejected(a,direct);
    await request(a,'close_variables',direct);
    await stale(a,selected);
    await rejected(a,direct);
    const refreshed=[];
    assert.deepEqual(await list(tab,job,2,refreshed),expected);
    assert.equal((await preview(a,{...direct,batch:2,ref:refreshed[1],request:1})).value,'SYNTHETIC_FIRST');
    await stale(a,{...selected,batch:2});
    assert.deepEqual(await list(tab,job,3),expected);
    await stale(a,{...selected,ref:refreshed[1],batch:3});
    await rejected(a,{...direct,batch:2});
    assert.deepEqual(await request(a,'kernel_result',{session,job}),first);
    const other=await prepare(a,'b'.repeat(32));
    const second=await run(other,'alpha=123');
    await rejected(a,{...direct,session:other.session,job:second.job,batch:4});
    await rejected(a,{...direct,job:second.job,batch:4});
    const otherRefs=[];
    assert.deepEqual((await list(other,second.job,1,otherRefs)).items,[{name:'alpha',type:'int'}]);
    const otherScope={session:other.session,mount:other.mount,job:second.job,batch:1};
    await stale(a,{...otherScope,ref:refs[1]});
    await stale(a,{...otherScope,ref:otherRefs[0],mount});
    assert.equal((await preview(a,{...otherScope,ref:otherRefs[0]})).value,'123');
    const after=await run(tab,`assert not _calls and id(trap)==_held
assert alpha=='SYNTHETIC_FIRST' and 乙=='SYNTHETIC_SECOND'
assert len(In)==len(_ih)==len(get_ipython().history_manager.input_hist_raw)==3
assert _i==_i1 and _==_1==Out[1]==42 and list(_oh)==[1]
assert _pandas==('pandas' in __import__('sys').modules)
for _n in range(115): globals()['名'+str(_n)]=_n`);
    assert.equal(after.execution_count,2);
    await rejected(a,{...direct,batch:5});
    const beforeRestart=[];
    const many=await list(tab,after.job,5,beforeRestart);
    assert.equal(many.items.length,100);
    assert.equal(many.truncated,true);
    const reset=await run(tab);
    await stale(a,{session,mount,job:after.job,batch:5,ref:beforeRestart[1]});
    await rejected(a,{...direct,job:after.job,batch:6});
    assert.deepEqual(await list(tab,reset.job,6),{items:[],truncated:false});
    const large=await run(tab,`_sizes=[]
_session=get_ipython().kernel.session
_original=_session.serialize
def _measure(msg,*args,**kw):
    _frames=_original(msg,*args,**kw)
    if msg['header']['msg_type']=='viewer_list_reply': _sizes.append(sum(map(len,_frames)))
    return _frames
_session.serialize=_measure
for _n in range(101):
    globals()[str(_n)+('中😀"'+chr(1)+chr(92))*200]='NEVER_LISTED'`);
    assert.equal(large.execution_count,1);
    const bounded=await list(tab,large.job,7);
    assert.ok(bounded.truncated && bounded.items.length>0 && bounded.items.length<100);
    assert.ok(bounded.items.every(r=>[...r.name].length<=200 && r.type==='str' && !('value' in r)));
    const measured=await run(tab,'_session.serialize=_original\nmax(_sizes)');
    const bytes=Number(measured.outputs[0].data['text/plain']);
    assert.ok(bytes>0 && bytes<=65536);
    t.diagnostic('Escaped list sample, complete Jupyter reply in bytes: '+bytes);
    // Model an ipykernel without this optional shell handler.
    const missing=await run(other,"_old=get_ipython().kernel.shell_handlers.pop('viewer_list_request')");
    await rejected(a,{session:other.session,mount:other.mount,job:missing.job,batch:2});
    const pending=call(a,'list_variables',{session:other.session,mount:other.mount,job:missing.job,batch:3});
    const recovered=await run(other,"get_ipython().kernel.shell_handlers['viewer_list_request']=_old\nalpha+1");
    assert.equal((await pending).isError,true);
    assert.equal(recovered.execution_count,3);
    assert.equal(recovered.outputs[0].data['text/plain'],'124');
    const restored=[];
    assert.equal((await list(other,recovered.job,4,restored)).items.length,1);
    const old={...otherScope,job:recovered.job,batch:4,ref:restored[0]};
    const deleted=await run(other,'del alpha',async()=>await stale(a,old));
    await stale(a,old);
    assert.deepEqual((await list(other,deleted.job,5)).items,[]);
    const replaced=await run(other,`alpha='新值'
huge=1<<1000000
long='中😀'*50000
globals()['alpha.upper()']='literal key'
globals()['x'*201]=123
globals()['x'*202]=456`);
    const fresh=[];
    const replacedList=await list(other,replaced.job,6,fresh);
    const scope={...otherScope,job:replaced.job,batch:6};
    await stale(a,{...scope,ref:old.ref});
    const read=i=>preview(a,{...scope,ref:fresh[i]});
    assert.equal((await read(0)).value,'新值');
    assert.equal((await read(1)).truncated,true);
    assert.equal([...(await read(2)).value].length,200);
    assert.equal((await read(3)).value,'literal key');
    assert.equal(replacedList.items[4].name,replacedList.items[5].name);
    assert.equal((await read(4)).value,'123');
    assert.equal((await read(5)).value,'456');
    // Simulate a lost detail response and a background rebind between listing
    // and selection. Neither may expose a new value under an old reference.
    const race=await run(other,`_handlers=get_ipython().kernel.shell_handlers
_original=_handlers['viewer_list_request']
_faults=['drop','replace']
def _fault(stream,ident,message):
    if 'index' in message['content'] and _faults:
        if _faults.pop(0)=='drop': return
        globals()['alpha']='replacement'
    return _original(stream,ident,message)
_handlers['viewer_list_request']=_fault`);
    const selectAlpha=async batch=>{
      const refs=[];
      const result=await list(other,race.job,batch,refs);
      return {...otherScope,job:race.job,batch,ref:refs[result.items.findIndex(x=>x.name==='alpha')]};
    };
    const dropped=await selectAlpha(7);
    await stale(a,dropped);
    await stale(a,dropped);
    const rebound=await selectAlpha(8);
    await stale(a,rebound);
    assert.equal((await preview(a,await selectAlpha(9))).value,'replacement');
    const again=await run(other,"_handlers['viewer_list_request']=_original\nassert not _faults\n6*7");
    assert.equal(again.execution_count,race.execution_count+1);
    assert.equal(again.outputs[0].data['text/plain'],'42');
    await t.test('a background float replacement cannot reuse a listed identity',async()=>{
      // Force an address collision in the old check, even on a non-reusing allocator.
      const initial=await run(other,`import threading as _th, time as _time, os as _os
_module=_original.__globals__
_module['id']=lambda x,_id=id: 1 if type(x) is float else _id(x)
sample=float('123.5')
def _replace():
    global sample
    for _n in range(500):
        if _os.path.exists('replace'):
            del sample
            sample=float('987.5')
            with open('changed','w'): pass
            return
        _time.sleep(.02)
_th.Thread(target=_replace,daemon=True).start()
6*7`);
      const select=async batch=>{
        const refs=[];
        const result=await list(other,initial.job,batch,refs);
        assert.doesNotMatch(JSON.stringify(result),/123\.5|987\.5/);
        const ref=refs[result.items.findIndex(x=>x.name==='sample')];
        assert.ok(ref);
        return {...otherScope,job:initial.job,batch,ref};
      };
      const original=await select(10);
      await writeFile(join(cwd,'replace'),'');
      for(let i=0;i<200;i++){
        if(await realpath(join(cwd,'changed')).catch(()=>false))break;
        await wait(50);
      }
      await realpath(join(cwd,'changed'));
      await stale(a,original);
      await stale(a,original);
      const updated=await select(11);
      assert.equal((await preview(a,updated)).value,'987.5');
      await stale(a,original);
      await request(a,'close_variables',{session:other.session,mount:other.mount,job:initial.job,batch:11});
      await stale(a,updated);
      const next=await run(other,"del _module['id']\nassert _ == 42\n6*7");
      assert.equal(next.execution_count,initial.execution_count+1);
    });
    await t.test('batch cleanup releases scalar pins and never retains an oversized value',async()=>{
      const pinned=await run(other,`import sys as _sys
sample=float("11.25")
oversized="X"*2000000
_counts=[]
def _observe(stream,ident,message):
    _original(stream,ident,message)
    _counts.append((_sys.getrefcount(sample),_sys.getrefcount(oversized)))
_baseline=(_sys.getrefcount(sample),_sys.getrefcount(oversized))
_handlers['viewer_list_request']=_observe`);
      const scope={session:other.session,mount:other.mount,job:pinned.job};
      const refs=[];
      const names=await list(other,pinned.job,12,refs);
      const entry=name=>({...scope,batch:12,ref:refs[names.items.findIndex(x=>x.name===name)]});
      assert.deepEqual(await preview(a,entry('oversized')),{kind:'capacity'});
      assert.equal((await preview(a,entry('sample'))).value,'11.25');
      await list(other,pinned.job,13);
      await stale(a,entry('oversized'));
      await list(other,pinned.job,14);
      await request(a,'close_variables',{...scope,batch:14});
      await list(other,pinned.job,15);
      const checked=await run(other,`_handlers['viewer_list_request']=_original
_pinned=(_baseline[0]+1,_baseline[1])
assert _counts[:3]==[_pinned]*3 and _counts[-5:]==[_pinned,_pinned,_baseline,_pinned,_baseline]
assert _sys.getrefcount(sample)==_baseline[0] and _sys.getrefcount(oversized)==_baseline[1]
6*7`);
      assert.equal(checked.execution_count,pinned.execution_count+1);
      assert.equal(checked.outputs[0].data['text/plain'],'42');
    });
    await t.test('scalar retention includes the exact limit and reports overflow only on selection',async()=>{
      await run(other);
      for(const delta of [-1,0,1]){
        const {job}=await run(other,`first='A'*600000
_used=sum(str.__sizeof__(s) for s in ('first','second',first,''))
second='B'*(1048576+${delta}-_used)`);
        const batch=17+delta,refs=[];
        assert.deepEqual(await list(other,job,batch,refs),{
          items:[{name:'first',type:'str'},{name:'second',type:'str'}],truncated:false
        });
        const select=i=>preview(a,{...otherScope,job,batch,ref:refs[i]});
        const clipped=c=>({kind:'scalar',value:c.repeat(199)+'…',truncated:true});
        assert.deepEqual(await select(1),delta>0?{kind:'capacity'}:clipped('B'));
        assert.deepEqual(await select(0),clipped('A'));
      }
    });
    const third=await prepare(b,'c'.repeat(32));
    const another=await run(third,`import time as _time, os as _os
while not _os.path.exists('continue'): _time.sleep(.02)
alpha=False`,async job=>{
      await rejected(b,{session:third.session,mount:third.mount,job,batch:1});
      await writeFile(join(cwd,'continue'),'');
    });
    const thirdRefs=[];
    assert.deepEqual((await list(third,another.job,1,thirdRefs)).items,[{name:'alpha',type:'bool'}]);
    const thirdRef={session:third.session,mount:third.mount,job:another.job,batch:1,ref:thirdRefs[0]};
    await stale(b,{...thirdRef,ref:fresh[0]});
    await stale(a,thirdRef);
    assert.equal((await preview(b,thirdRef)).value,'False');
    await rejected(a,{session:third.session,mount:third.mount,job:another.job,batch:2});
    await request(b,'close_kernel',{session:third.session});
    await stale(b,thirdRef);
    for(const s of [session,other.session])await request(a,'close_kernel',{session:s});
    await rejected(a,{...direct,job:measured.job,batch:8});
    // CI can point this at an isolated Python with pandas, independently of
    // the ordinary kernel profile. The viewer never imports or installs pandas.
    const tablePython=process.env.VIEWER_PANDAS_PYTHON;
    if(tablePython)await t.test('positional pandas samples, cell safety and complete wire bounds',async()=>{
      const mount='e'.repeat(32);
      const {session}=await request(a,'prepare_kernel',{mount});
      const {candidate}=await request(a,'inspect_python',{session,path:tablePython});
      await request(a,'check_python',{session,candidate:candidate.id,modules:[]});
      const tableTab={path:a,session,mount,candidate:candidate.id};
      const first=await run(tableTab,`import pandas as _pd,numpy as _np
_calls=[]
class _Trap:
    def __getattribute__(self,k): _calls.append(1); raise RuntimeError()
    def __repr__(self): _calls.append(2); raise RuntimeError()
    def __str__(self): _calls.append(3); raise RuntimeError()
    def __iter__(self): _calls.append(4); raise RuntimeError()
    def __eq__(self,v): _calls.append(5); raise RuntimeError()
    def __bool__(self): _calls.append(6); raise RuntimeError()
class _Frame(_pd.DataFrame):
    def __getattribute__(self,k): _calls.append(7); raise RuntimeError()
class _Int(int):
    def __str__(self): _calls.append(8); raise RuntimeError()
bad=_Frame()
number=_Int(12)
amount=_np.int64(42)
ordinary=_pd.DataFrame({'城市':['上海','成都'],'余额':[3.5,_np.nan],'订单':_pd.array([2,None],dtype='Int64')})
ordinary.attrs['ignore']=_Trap()
empty=_pd.DataFrame(columns=['列','列'])
zero=_pd.DataFrame(index=range(5))
_array=_np.empty((2,4),dtype=object)
_array[0]=['',None,'<img src="https://invalid.test/">',_pd.NA]
_array[1,0]=_Trap()
_array[1,1]=_Int(1)
_array[1,2]=_np.bool_(False)
_array[1,3]=_pd.NaT
mixed=_pd.DataFrame(_array,columns=['重复','重复','HTML','缺失'],dtype=object)
wide=_pd.DataFrame(_np.arange(3000000).reshape(100000,30))
escaped=_pd.DataFrame([[('中😀"'+chr(92)+chr(1))*80]*10]*20,columns=['列'*500]*10)
control=_pd.DataFrame([[chr(1)*200]*10]*20)
marker='UNSELECTED_542'
_sizes=[]
_session=get_ipython().kernel.session
_serialize=_session.serialize
def _measure(msg,*args,**kw):
    _frames=_serialize(msg,*args,**kw)
    if msg['header']['msg_type']=='viewer_list_reply':_sizes.append(sum(map(len,_frames)))
    return _frames
_session.serialize=_measure
_calls.clear()
6*7`);
      const refs=[];
      const listing=await list(tableTab,first.job,1,refs);
      assert.doesNotMatch(JSON.stringify(listing),/城市|上海|重复|UNSELECTED_542|invalid\.test/);
      const read=async name=>{
        const ref=refs[listing.items.findIndex(row=>row.name===name)];
        assert.ok(ref);
        const result=await preview(a,{session,mount,job:first.job,batch:1,ref});
        assert.ok(!JSON.stringify(result).includes('UNSELECTED_542'));
        return result;
      };
      for(const name of ['bad','number'])assert.equal((await read(name)).value,false);
      assert.equal((await read('amount')).value,'42');
      assert.deepEqual(await read('ordinary'),{kind:'table',rows:2,columns:3,head:['城市','余额','订单'],
        data:[['上海','3.5','2'],['成都',null,null]],truncated:false});
      assert.deepEqual(await read('empty'),{kind:'table',rows:0,columns:2,head:['列','列'],data:[],truncated:false});
      assert.deepEqual(await read('zero'),{kind:'table',rows:5,columns:0,head:[],data:[],truncated:false});
      assert.deepEqual(await read('mixed'),{kind:'table',rows:2,columns:4,head:['重复','重复','HTML','缺失'],
        data:[['',null,'<img src="https://invalid.test/">',null],[false,false,'False',null]],truncated:false});
      const wide=await read('wide');
      assert.deepEqual([wide.rows,wide.columns,wide.data.length,wide.head.length,wide.truncated],[100000,30,20,10,true]);
      assert.equal(wide.data[19][9],'579');
      const escaped=await read('escaped');
      assert.ok(escaped.truncated && escaped.data.length>0 && escaped.data.length<20);
      assert.ok([...escaped.head,...escaped.data.flat()].every(s=>[...s].length===200));
      const control=await read('control');
      assert.ok(control.truncated && control.data.length>0 && control.data.length<20);
      const next=await run(tableTab,`_session.serialize=_serialize
assert not _calls and Out[1]==42 and _i==_i1
assert len(In)==len(get_ipython().history_manager.input_hist_raw)==3
max(_sizes)`);
      assert.equal(next.execution_count,2);
      const bytes=Number(next.outputs[0].data['text/plain']);
      assert.ok(bytes>59000 && bytes<=65536);
      t.diagnostic('Complete Jupyter preview bytes: '+bytes);
      const changes=await run(tableTab,`import gc as _gc, weakref as _weakref
_weak=_weakref.ref(wide)
_handlers=get_ipython().kernel.shell_handlers
_before=_handlers['viewer_list_request']
_actions=['keep','edit','replace']
_collected=[]
def _change(stream,ident,message):
    global wide
    if 'index' in message['content'] and _actions:
        _action=_actions.pop(0)
        if _action=='edit': ordinary.iat[0,1]=9.5
        if _action=='replace':
            del wide
            _gc.collect()
            _collected.append(_weak() is None)
            wide=_pd.DataFrame([[987]])
    return _before(stream,ident,message)
_handlers['viewer_list_request']=_change`);
      const ids=[];
      const live=await list(tableTab,changes.job,2,ids);
      const entry=name=>({session,mount,job:changes.job,batch:2,ref:ids[live.items.findIndex(x=>x.name===name)]});
      assert.equal((await preview(a,entry('ordinary'))).data[0][1],'3.5');
      assert.equal((await preview(a,entry('ordinary'))).data[0][1],'9.5');
      await stale(a,entry('wide'));
      await stale(a,entry('ordinary'));
      const latest=[];
      const updated=await list(tableTab,changes.job,3,latest);
      const ref=latest[updated.items.findIndex(x=>x.name==='wide')];
      assert.deepEqual((await preview(a,{session,mount,job:changes.job,batch:3,ref})).data,[['987']]);
      const freed=await run(tableTab,"_handlers['viewer_list_request']=_before\nassert _collected==[True] and not _actions and not _calls\n6*7");
      assert.equal(freed.execution_count,changes.execution_count+1);
      assert.equal(freed.outputs[0].data['text/plain'],'42');
      await request(a,'close_kernel',{session});
    });
    assert.deepEqual(await request(a,'read_draft',{binding,id}),draft);
    await request(a,'delete_draft',{binding,id});
    for(const path of [a,b])assert.equal(await readFile(path,'utf8'),'{}');
  });
