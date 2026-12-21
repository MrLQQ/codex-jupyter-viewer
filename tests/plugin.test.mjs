import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('packaged plugin starts in a minimal GUI PATH and restricts Python tools to the viewer and opens notebooks read-only',async t=>{
  const client=new Client({name:'viewer-test',version:'1'});
  t.after(()=>client.close());
  const manifest=JSON.parse(await readFile('plugin/.mcp.json','utf8'));
  const config=manifest.mcpServers['codex-jupyter-viewer'];
  await client.connect(new StdioClientTransport({...config,cwd:join('plugin',config.cwd),env:{PATH:process.env.CI?process.env.PATH:'/usr/bin:/bin'}}));
  const {tools}=await client.listTools();
  assert.deepEqual(tools.map(tool=>tool.name),['open_notebook','list_project_files','prepare_kernel','inspect_python','check_python','create_python','environment_status','run_cell','kernel_result','list_variables','preview_variable','close_variables','interrupt_kernel','restart_kernel','close_kernel','list_drafts','read_draft','store_draft','delete_draft','selection_target']);
  for(const tool of tools.slice(2)) {
    assert.deepEqual(tool._meta.ui.visibility,['app']);
    assert.equal(tool._meta['openai/ui'],undefined);
  }
  assert.equal(tools.find(tool=>tool.name==='run_cell').annotations.readOnlyHint,false);
  const tree=tools[1];
  assert.deepEqual(tree._meta.ui.visibility,['app']);
  assert.equal(tree.annotations.readOnlyHint,true);
  assert.equal(tree._meta['openai/ui'],undefined);
  assert.equal((await client.callTool({name:tree.name,arguments:{}})).isError,true);
  const [tool]=tools;
  assert.equal(tool.annotations.readOnlyHint,true);
  assert.deepEqual(tool._meta['openai/ui'].entrypoints,[{type:'file',extensions:['.ipynb']}]);
  assert.deepEqual(tool._meta.ui.visibility,['app']);
  const {contents:[resource]}=await client.readResource({uri:tool._meta.ui.resourceUri});
  assert.equal(resource.mimeType,'text/html;profile=mcp-app');
  assert.equal(resource.text,await readFile('plugin/dist/viewer.html','utf8'));
  for (const name of ['a.ipynb','a.md','a.py','a.pdf','a.png','a.json','a.ipynb.txt']) {
    const r=await client.callTool({name:tool.name,arguments:{file:{name,resourceUri:'host-resource://test'}}});
    assert.equal(Boolean(r.isError),!name.endsWith('.ipynb'));
  }
});

const cli=process.env.CODEX_CLI || '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
test('switch marketplace versions, roll back and remove without losing user data',
  {skip:!process.env.CODEX_CLI && !existsSync(cli) && 'Desktop Codex CLI unavailable',timeout:30000},async t=>{
    const home=await mkdtemp(join(tmpdir(),'插件 switch-'));
    t.after(()=>rm(home,{recursive:true,force:true}));
    const env={...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:join(home,'codex')};
    await mkdir(env.CODEX_HOME);
    const market='mrlqq-notebooks',id='codex-jupyter-viewer@'+market;
    const plugin=(...args)=>JSON.parse(execFileSync(cli,['plugin',...args,'--json'],
      {cwd:home,env,encoding:'utf8',timeout:10000}));
    const draft=join(home,'.codex-jupyter-viewer','drafts');
    await mkdir(draft,{recursive:true});
    await writeFile(join(draft,'keep.json'),'{}');
    const old=join(home,'previous'),current=join(home,'current');
    for (const path of [old,current]) execFileSync(process.execPath,['scripts/prepare-local.mjs',path]);
    // Only the CLI's version and cache handling are under test. No old code is executed.
    const manifest=join(old,'plugin','.codex-plugin','plugin.json');
    const meta=JSON.parse(await readFile(manifest,'utf8'));
    await writeFile(manifest,JSON.stringify({...meta,version:'0.0.0-test.1'}));
    for (const path of [old,current,old]) {
      plugin('marketplace','add',path);
      const install=plugin('add',id);
      assert.equal(install.version,path===old?'0.0.0-test.1':meta.version);
      const entry=plugin('list','--marketplace',market).installed.find(p=>p.pluginId===id);
      assert.equal(entry.version,install.version);
      assert.equal(entry.enabled,true);
      assert.ok(existsSync(join(install.installedPath,'dist/viewer.html')));
      plugin('remove',id);
      assert.equal(existsSync(install.installedPath),false);
      plugin('marketplace','remove',market);
      assert.equal(await readFile(join(draft,'keep.json'),'utf8'),'{}');
    }
  });

for (const local of [false,true]) test('Codex discovers the .ipynb entrypoint in a clean profile with '+(local?'pinned Node':'shell launcher'),
  {skip:!process.env.CODEX_CLI && !existsSync(cli) && 'Desktop Codex CLI unavailable',timeout:30000}, async t=>{
    const home=await mkdtemp(join(tmpdir(),'jupyter-viewer-'));
    let host;
    t.after(async()=>{
      if(host?.exitCode===null && host.signalCode===null){
        const closed=new Promise(resolve=>host.once('close',resolve));
        host.stdin.end();
        await closed;
      }
      await rm(home,{recursive:true,force:true});
    });
    const env={...process.env,CODEX_HOME:home};
    const name='codex-jupyter-viewer';
    const id=name+'@mrlqq-notebooks';
    const marketplace=local?join(home,'local marketplace'):process.cwd();
    if (local) execFileSync(process.execPath,['scripts/prepare-local.mjs',marketplace]);
    execFileSync(cli,['plugin','marketplace','add',marketplace,'--json'],{env,cwd:home});
    execFileSync(cli,['plugin','add',id,'--json'],{env,cwd:home});
    host=spawn(cli,['app-server','--stdio'],{env,cwd:home,stdio:['pipe','pipe','inherit'],timeout:20000});
    const lines=createInterface({input:host.stdout})[Symbol.asyncIterator]();
    async function request(id,method,params){
      host.stdin.write(JSON.stringify({id,method,params})+'\n');
      if(id===undefined)return;
      while(true){
        const {value,done}=await lines.next();
        assert.ok(!done,'Codex closed before '+method);
        const reply=JSON.parse(value);
        if(reply.id!==id)continue;
        assert.equal(reply.error,undefined);
        return reply.result;
      }
    }
    await request(1,'initialize',{clientInfo:{name:'viewer-check',version:'1'},capabilities:{experimentalApi:true}});
    await request(undefined,'initialized',{});
    const {data}=await request(2,'mcpServerStatus/list',{serverName:name,detail:'toolsAndAuthOnly'});
    const server=data.find(s=>s.pluginId===id);
    assert.ok(server,'Codex could not find the installed plugin');
    assert.equal(server.toolsError,null);
    assert.deepEqual(server.tools.list_project_files._meta.ui.visibility,['app']);
    const meta=server.tools.open_notebook._meta;
    assert.deepEqual(meta['openai/ui'].entrypoints,[{type:'file',extensions:['.ipynb']}]);
    const {contents}=await request(3,'mcpServer/resource/read',{server:name,uri:meta.ui.resourceUri});
    assert.equal(contents[0].text,await readFile('plugin/dist/viewer.html','utf8'));
    const path=join(home,'sample.ipynb');
    await writeFile(path,'{}');
    const {thread}=await request(4,'thread/start',{cwd:home,ephemeral:true});
    const result=await request(5,'mcpServer/tool/call',{
      server:name,tool:'list_project_files',threadId:thread.id,arguments:{query:'sample.ipynb'},
      _meta:{'openai/resource':{path}}
    });
    assert.deepEqual(result.structuredContent?.entries,[{path:'sample.ipynb',kind:'file'}]);
    const listed=await request(6,'mcpServer/tool/call',{
      server:name,tool:'list_drafts',threadId:thread.id,arguments:{},_meta:{'openai/resource':{path}}
    });
    assert.match(listed.structuredContent.binding,/^[a-f0-9]{64}$/);
    assert.deepEqual(listed.structuredContent.entries,[]);
    if (process.env.VIEWER_KERNEL_TESTS!=='1') return;
    let seq=7;
    async function call(tool,args) {
      const r=await request(seq++,'mcpServer/tool/call',{server:name,tool,threadId:thread.id,
        arguments:args,_meta:{'openai/resource':{path}}});
      assert.ok(!r.isError,JSON.stringify(r.content));
      return r.structuredContent;
    }
    const {session,choices}=await call('prepare_kernel',{});
    const candidate=choices[0].id;
    const probe=await call('check_python',{session,candidate,modules:['math']});
    assert.deepEqual(probe.missing,[]);
    const {job}=await call('run_cell',{session,candidate,code:'20+22'});
    for(let i=0;i<100;i++){
      const reply=await call('kernel_result',{session,job});
      if (reply.done) {
        assert.equal(reply.outputs[0].data['text/plain'],'42');
        assert.ok(Number.isInteger(reply.duration_ms));
        await call('close_kernel',{session});
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.fail('No result across app-server tool calls');
  });
