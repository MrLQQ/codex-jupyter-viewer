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
    for(let n=0;n<300;n++){
      const r=await request(path,'kernel_result',{session,job});
      if (r.done) return r;
      await wait(100);
    }
    throw Error('kernel timeout');
  }
  assert.equal((await run(first,a,args.code)).execution_count,1);
  const result=await run(first,a,'import sys, os, json\nprint(json.dumps([sys.executable, os.getcwd(), os.getpid()]))\nn*7');
  assert.equal(result.execution_count,2);
  assert.ok(Number.isFinite(result.duration_ms) && result.duration_ms>=0);
  const [python,dir,pid]=JSON.parse(result.outputs[0].text);
  assert.equal(python,a.choices[0].path);
  assert.equal(dir,cwd);
  assert.equal(result.outputs[1].data['text/plain'],'42');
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
    const s=await request('prepare_kernel');
    assert.deepEqual(s.choices.slice(0,2).map(p=>p.path),[python,interpreter]);
    const selected={session:s.session,candidate:s.choices[1].id};
    const report=await request('check_python',{...selected,modules:[]});
    assert.deepEqual(report.missing,[]);
    assert.equal(report.executable,interpreter);
    assert.equal(report.venv,true);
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
