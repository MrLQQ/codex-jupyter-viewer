import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, writeFile, readFile, rm } from 'node:fs/promises';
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
  const probe={session:a.session,python:a.choices[0],modules:['os','json','viewer_absent_package']};
  assert.equal((await call(second,'check_python',probe)).isError,true);
  assert.equal((await call(first,'check_python',{...probe,python:'/bin/sh'})).isError,true);
  assert.equal((await call(first,'check_python',{...probe,modules:['a.b']})).isError,true);
  const check=await request(first,'check_python',probe);
  assert.match(check.version,/^3\./);
  assert.deepEqual(check.missing,['viewer_absent_package']);
  assert.ok(check.checked.includes('ipykernel') && check.checked.includes('jupyter_client'));
  const b=await request(first,'prepare_kernel',{});
  const c=await request(second,'prepare_kernel',{});
  assert.notEqual(a.session,b.session);
  const args={session:a.session,python:a.choices[0],code:'n=6'};
  assert.equal((await call(second,'run_cell',args)).isError,true);
  assert.equal((await call(first,'run_cell',{...args,python:'/bin/sh'})).isError,true);
  async function run(path,config,code,python=config.choices[0]) {
    const {session}=config;
    const {job}=await request(path,'run_cell',{session,python,code});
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
  assert.equal(python,a.choices[0]);
  assert.equal(dir,cwd);
  assert.equal(result.outputs[1].data['text/plain'],'42');
  const other=await run(first,b,'n');
  assert.equal(other.outputs[0].ename,'NameError');
  const last=await run(second,c,'import sys\nprint(sys.executable)\n"n" in globals()',c.choices[0]);
  assert.equal(last.outputs[0].text.trim(),c.choices[0]);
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
    const {job}=(await call('run_cell',{session,python:choices[0],code})).structuredContent;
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
