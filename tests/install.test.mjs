import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const read=path=>readFileSync(path,'utf8');
const version=JSON.parse(read('package.json')).version;
const name='codex-jupyter-viewer',market='mrlqq-notebooks',id=name+'@'+market;
const cli=process.env.CODEX_CLI || process.env.CODEX_APP_RUNTIME_CLI_PATH ||
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';

// Only fixture creation needs Python. Neither the installer nor its child processes have it on PATH.
// Keep every entry but avoid Node 22's native directory copy for Unicode Windows paths here and in the mock CLI.
function bundle(home,target=version) {
  const root=join(home,name+'-'+target+'-0123456789ab');
  for(const file of ['package.json','package-lock.json','LICENSE','NOTICE.md','plugin',
    'scripts/install.mjs','scripts/verify-install.mjs','scripts/check-release.mjs','scripts/prepare-local.mjs',
    '.agents/plugins/marketplace.json','docs/install.md','examples/weekly-orders.ipynb'])
    cpSync(file,join(root,file),{recursive:true,filter:()=>true});
  if(target!==version) {
    for(const file of ['package.json','package-lock.json','plugin/.codex-plugin/plugin.json',
      'plugin/dist/server.mjs','plugin/dist/viewer.html']) {
      const path=join(root,file);
      if(file.endsWith('.json')) {
        const manifest=JSON.parse(read(path));
        manifest.version=target;
        // 1.0.0 also occurs in unrelated dependency versions and tarball names.
        if(file==='package-lock.json')manifest.packages[''].version=target;
        writeFileSync(path,JSON.stringify(manifest,null,2)+'\n');
      } else {
        writeFileSync(path,read(path).replace('version:"'+version+'"','version:"'+target+'"'));
      }
    }
  }
  const archive=root+'.zip';
  execFileSync(process.platform==='win32'?'python':'python3',['-m','zipfile','-c',archive,basename(root)],{cwd:home});
  const digest=createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(archive+'.sha256',digest+'  '+basename(archive)+'\n');
  return {archive,root,tag:'v'+target};
}

function setup(t,executable=process.execPath) {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'安装 test-')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const temp=mkdtempSync(join(tmpdir(),'viewer-cli-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  t.diagnostic(executable===process.execPath?'Simulated CLI':'Real Codex CLI, isolated profile');
  const config=join(home,'codex'),base=join(home,'.codex-jupyter-viewer');
  mkdirSync(config);
  mkdirSync(join(base,'drafts'),{recursive:true});
  const keep=[join(base,'drafts/keep.json'),join(home,'personal.ipynb')];
  writeFileSync(join(config,'config.toml'),'# keep\n');
  for(const file of keep) writeFileSync(file,'# keep\n');
  const current=bundle(home);
  const env={...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:config,TMPDIR:temp,TEMP:temp,TMP:temp,PATH:''};
  function run(status,release=current,extra=[],preload) {
    const args=preload?['--require',preload]:[];
    const result=spawnSync(process.execPath,[...args,join(release.root,'scripts/install.mjs'),'--archive',release.archive,
      '--tag',release.tag,'--cli',executable,'--codex-home',config,...extra],
      {cwd:home,env,encoding:'utf8',timeout:60000});
    assert.equal(result.status,status,result.stdout+result.stderr+(result.error || ''));
    for(const file of keep) assert.equal(read(file),'# keep\n');
    return JSON.parse(result.stdout);
  }
  return {home,config,current,run,env};
}

// As the CLI, node runs the temporary "plugin" and "app-server" files in the test home.
// Model only local registration and cache writes. Service discovery is tested with the real CLI below.
function simulate(home) {
  const file=join(home,'codex','state.json');
  const save=state=>writeFileSync(file,JSON.stringify(state));
  save({other:'keep'});
  writeFileSync(join(home,'app-server'),'process.exit(1)');
  writeFileSync(join(home,'plugin'),`
const fs=require('node:fs'),{join}=require('node:path');
const [op,arg,path]=process.argv.slice(2),config=process.env.CODEX_HOME;
if(config!==join(process.cwd(),'codex')) process.exit(1);
const file=join(config,'state.json'),state=JSON.parse(fs.readFileSync(file));
const name='codex-jupyter-viewer',market='mrlqq-notebooks',pluginId=name+'@'+market;
const root=state.root,marketplaceSource={sourceType:'local',source:root};
const version=root && JSON.parse(fs.readFileSync(join(root,'plugin/.codex-plugin/plugin.json'))).version;
const installedPath=version && join(config,'plugins/cache',market,name,version);
const installed=!!installedPath && fs.existsSync(installedPath);
const entry={name,marketplaceName:market,pluginId,version,installed,enabled:installed && !state.disabled,
  source:{source:'local',path:root && join(root,'plugin')},marketplaceSource};
function reply(value) { console.log(JSON.stringify(value)); }
if(op==='marketplace' && arg==='list') {
  const target={name:market,root,marketplaceSource};
  if(state.omit==='market') delete target.marketplaceSource;
  reply({marketplaces:[{name:'other',root:join(process.cwd(),'other')},...root?[target]:[]]});
} else if(op==='list') {
  if(state.omit==='plugin') delete entry.marketplaceSource;
  if(state.partial) console.error('remote catalog failed');
  reply({installed:installed?[entry]:[],available:state.conflict?[state.conflict]:root&&!installed?[entry]:[]});
} else if(op==='marketplace' && arg==='add') {
  state.root=path;
  reply({installedRoot:path,marketplaceName:market,alreadyAdded:false});
} else if(op==='marketplace' && arg==='remove' && path===market) {
  delete state.root;
  reply({});
} else if(op==='add' && arg===pluginId) {
  if(state.fail===version || state.fail==='all') process.exit(1);
  fs.cpSync(join(root,'plugin'),installedPath,{recursive:true,filter:()=>true});
  reply({pluginId,version,installedPath});
} else if(op==='remove' && arg===pluginId) {
  fs.rmSync(installedPath,{recursive:true});
  reply({});
} else process.exit(1);
if(op!=='list' && arg!=='list') fs.writeFileSync(file,JSON.stringify(state));
`);
  return {save,state:()=>JSON.parse(read(file))};
}

test('rejects wrong profile, release metadata, truncated ZIP and changed runtime before registration',t=>{
  const {home,config,current,run,env}=setup(t);
  const {state}=simulate(home);
  const {archive,root}=current;
  env.CODEX_HOME=home;
  assert.match(run(1).error,/CODEX_HOME/);
  env.CODEX_HOME=config;
  assert.equal(run(1,{...current,tag:current.tag+'-beta.1'}).release,'failed');
  const runtime=join(root,'plugin/dist/server.mjs');
  writeFileSync(runtime,'changed');
  assert.match(run(1).error,/mismatch/);
  writeFileSync(archive,readFileSync(archive).subarray(0,512));
  assert.match(run(1).error,/SHA-256/);
  assert.deepEqual(state(),{other:'keep'});
  assert.equal(read(join(config,'config.toml')),'# keep\n');
});

test('a partial catalog or same-name plugin or market blocks all writes',t=>{
  const {home,run}=setup(t);
  const {save,state}=simulate(home);
  save({partial:true,conflict:{name,pluginId:name+'@other',marketplaceName:'other'}});
  assert.match(run(1).error,/Conflicting.*@other/);
  for(const conflict of [{name,pluginId:name+'@other',marketplaceName:'other'},
    {name:'different',pluginId:'different@'+market,marketplaceName:market},null]) {
    const before=conflict?{conflict}:{partial:true};
    save(before);
    assert.match(run(1).error,/Conflicting|failed or warned/);
    assert.deepEqual(state(),before);
  }
});

test('an unrelated market may omit its source, the target and its plugin must both supply it',t=>{
  const {home,run}=setup(t);
  const {state,save}=simulate(home);
  const first=run(2);
  const original=state();
  assert.equal(first.installed,'passed');
  for(const omit of ['market','plugin']) {
    const missing={...original,omit};
    save(missing);
    const result=run(1);
    assert.match(result.error,/Inconsistent plugin source/);
    assert.equal(result.transaction,undefined);
    assert.deepEqual(state(),missing);
  }
  save({...original,conflict:{name,pluginId:name+'@other',marketplaceName:'other'}});
  const conflict=run(1);
  assert.match(conflict.error,/Conflicting.*@other/);
  assert.equal(conflict.transaction,undefined);
  save(original);
  assert.equal(run(2).action,'verify');
});

// Observe the actual spawn options and inject receipts only in the isolated installer process.
// Keep the outer 60 s test guard. CI need not block a worker for four minutes.
function catalogProbe(home,run) {
  const preload=join(home,'catalog.cjs'),log=join(home,'calls.json');
  writeFileSync(preload,`
const cp=require('node:child_process'),spawn=cp.spawnSync,fs=require('node:fs');
const faults=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'faults.json'),'utf8'));
let index=0;
cp.spawnSync=(file,args,options)=>{
  if(args[0]!=='plugin') return spawn(file,args,options);
  const command=args.join(' ');
  const call={command,timeout:options.timeout,buffer:options.maxBuffer};
  fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(call)+'\\n');
  const fault=command==='plugin list --available --json' && faults[++index];
  if(!fault) return spawn(file,args,options);
  return {status:0,stdout:'{"installed":[],"available":[]}',stderr:'',...fault};
};
require('node:module').syncBuiltinESMExports();
`);
  return (faults,extra=[])=>{
    writeFileSync(log,'');
    writeFileSync(join(home,'faults.json'),JSON.stringify(faults));
    const result=run(1,undefined,extra,preload);
    const calls=read(log).trim().split('\n').map(line=>JSON.parse(line));
    const full='plugin list --available --json';
    for(const {command,timeout,buffer} of calls) {
      assert.equal(timeout,command===full?240000:60000,command);
      assert.equal(buffer,16*1024*1024);
    }
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE_FIXTURE/);
    return {result,commands:calls.map(c=>c.command),queries:calls.filter(c=>c.command===full).length};
  };
}

test('only full catalogs get four minutes, incomplete or failed reads stop without retry',t=>{
  const {home,run}=setup(t);
  const {state}=simulate(home);
  const probe=catalogProbe(home,run);
  for(const [fault,message] of [
    [{status:null,error:{code:'ETIMEDOUT'},stdout:'{"PRIVATE_FIXTURE":'},/timed out.*240/],
    [{status:null,error:{code:'ENOBUFS'}},/Incomplete.*limit/],
    [{status:1,stderr:'PRIVATE_FIXTURE'},/CLI failed/],
    [{stderr:'PRIVATE_FIXTURE'},/warning/],
    [{stdout:'{"PRIVATE_FIXTURE":'},/incomplete|invalid/i],
    [{stdout:'{"installed":[]}'},/Incomplete/],
    [{stdout:'{"installed":[],"available":null}'},/Incomplete/],
    [{stdout:'{"installed":[],"available":[{"pluginId":"codex-jupyter-viewer@other","name":"codex-jupyter-viewer","marketplaceName":"other"}]}',stderr:'PRIVATE_FIXTURE'},/Conflicting.*@other/],
  ]) {
    const {result,commands}=probe({1:fault});
    assert.match(result.error,message);
    assert.deepEqual(commands,['plugin marketplace list --json','plugin list --available --json']);
    assert.equal(result.transaction,undefined);
    assert.equal(result.example,undefined);
    assert.deepEqual(state(),{other:'keep'});
  }
});

test('a catalog timeout after upgrade requires fresh recovery evidence',t=>{
  const {home,run,config}=setup(t);
  const {state}=simulate(home);
  const old=bundle(home,'1.0.0'),previous=run(2,old);
  const approved=['--upgrade-from',old.archive];
  const probe=catalogProbe(home,run);
  const timeout={status:null,error:{code:'ETIMEDOUT'}};
  const early=probe({2:timeout},approved);
  assert.equal(early.queries,2);
  assert.deepEqual(early.result.transaction.changes,[]);
  assert.equal(state().root,previous.market);
  const recovered=probe({3:timeout},approved);
  assert.match(recovered.result.error,/timed out.*240/);
  assert.equal(recovered.queries,7);
  assert.match(recovered.result.transaction.recovery,/restored/);
  assert.equal(state().root,previous.market);
  assert.equal(run(2,old).action,'verify');
  const blocked=probe({3:{stderr:'PRIVATE_FIXTURE'},4:timeout},approved);
  assert.match(blocked.result.error,/warning/);
  assert.match(blocked.result.transaction.recovery.error,/timed out.*240/);
  assert.equal(blocked.queries,4);
  assert.equal(blocked.result.transaction.recovery.previous,previous.market);
  assert.equal(blocked.result.transaction.recovery.inspect,state().root);
  assert.equal(blocked.commands.at(-1),'plugin list --available --json');
  assert.equal(blocked.result.example,undefined);
  assert.ok(existsSync(join(config,'plugins/cache',market,name,version,'dist/viewer.html')));
  assert.ok(existsSync(previous.market));
  assert.equal(state().other,'keep');
});

test('installs without Git or Python, repeats, preserves edits, respects disabled state and resumes',t=>{
  const {home,run,config}=setup(t);
  const {state,save}=simulate(home);
  const first=run(2);
  assert.equal(first.action,'install');
  assert.equal(first.installed,'passed');
  assert.equal(first.service.status,'unverified');
  assert.equal(first.desktop,'unverified');
  assert.equal(read(first.example),read('examples/weekly-orders.ipynb'));
  const repeat=run(2);
  assert.equal(repeat.action,'verify');
  assert.equal(repeat.transaction,undefined);
  assert.equal(repeat.example,first.example);
  save({...state(),disabled:true});
  assert.match(run(1).error,/disabled/);
  assert.equal(state().disabled,true);
  save({other:'keep',root:first.market});
  writeFileSync(first.example,'user edits');
  rmSync(join(config,'plugins/cache',market,name,version),{recursive:true});
  const resumed=run(2);
  assert.equal(resumed.action,'resume');
  assert.deepEqual(resumed.transaction.changes,['add '+id]);
  assert.equal(read(first.example),'user edits');
  assert.equal(read(resumed.example),read('examples/weekly-orders.ipynb'));
  assert.deepEqual(state(),{other:'keep',root:first.market});
  const path=join(first.market,'plugin/.codex-plugin/plugin.json');
  const manifest=JSON.parse(read(path));
  for(const other of ['99.0.0',version+'-beta.1']) {
    writeFileSync(path,JSON.stringify({...manifest,version:other}));
    assert.match(run(1).error,/downgrade|Preview/);
    assert.equal(state().root,first.market);
  }
});

test('upgrades only with approval, restores an old install on failure and reports failed restoration',async t=>{
  const {home,config,run}=setup(t);
  const {save,state}=simulate(home);
  const old=bundle(home,'1.0.0');
  const previous=run(2,old);
  assert.equal(previous.version,'1.0.0');
  const lock=JSON.parse(read('package-lock.json'));
  lock.version=lock.packages[''].version=previous.version;
  assert.deepEqual(JSON.parse(read(join(old.root,'package-lock.json'))),lock);
  assert.match(run(1).error,/approval/);
  const approved=['--upgrade-from',old.archive];
  const cache=join(config,'plugins/cache',market,name);
  const viewer=join(cache,previous.version,'dist/viewer.html');
  const before=readFileSync(viewer);
  const intact=()=>{
    assert.equal(state().root,previous.market);
    assert.equal(state().other,'keep');
    assert.equal(read(join(config,'config.toml')),'# keep\n');
    assert.equal(existsSync(join(cache,version)),false);
    assert.ok(readFileSync(viewer).equals(before));
  };
  await t.test('Windows exclusive cache lock blocks upgrade before mutation and releases cleanly (simulated CLI)',
    {skip:process.platform!=='win32' && 'Requires native Windows file sharing'},async t=>{
      assert.match(viewer,/安装 test-/);
      // Only the fixture uses Python. Deny sharing until stdin closes, including on test failure.
      const holder=spawn('python',['-I','-B','-c',`import _winapi as win,sys
handle=win.CreateFile(sys.argv[1],win.GENERIC_READ,0,0,win.OPEN_EXISTING,0,0)
try:
    print("1",end="",flush=True)
    sys.stdin.buffer.read(1)
finally:
    win.CloseHandle(handle)
`,viewer],{windowsHide:true,timeout:60000,stdio:['pipe','pipe','inherit']});
      const closed=once(holder,'close');
      try {
        const [ready]=await Promise.race([once(holder.stdout,'data'),closed]);
        assert.deepEqual(ready,Buffer.from('1'));
        const busy=()=>assert.throws(()=>readFileSync(viewer),{code:'EBUSY'});
        busy();
        const blocked=run(1,undefined,approved);
        busy();
        assert.match(blocked.error,/EBUSY.*viewer\.html/);
        assert.equal(blocked.release,'passed');
        assert.equal(blocked.installed,'failed');
        assert.equal(blocked.transaction,undefined);
        assert.equal(blocked.example,undefined);
        t.diagnostic('Native read denied before and after upgrade preflight. No transaction started.');
      } finally {
        holder.stdin.end();
        assert.deepEqual(await closed,[0,null]);
      }
      intact();
      assert.equal(run(2,old).action,'verify');
      t.diagnostic('Holder exited cleanly. Previous cache bytes and registration verified.');
    });
  save({...state(),fail:version});
  const failed=run(1,undefined,approved);
  assert.match(failed.transaction.recovery,/restored/);
  assert.equal(state().root,previous.market);
  intact();
  assert.equal(run(2,old).action,'verify');
  save({...state(),fail:'all'});
  const residual=run(1,undefined,approved).transaction.recovery;
  assert.equal(residual.previous,previous.market);
  assert.ok(residual.next);
  assert.equal(state().other,'keep');
  save({other:'keep',root:previous.market});
  assert.equal(run(2,old).action,'resume');
  const upgraded=run(2,undefined,approved);
  assert.equal(upgraded.action,'upgrade');
  assert.equal(upgraded.version,version);
  assert.notEqual(upgraded.market,previous.market);
  assert.match(run(1,old).error,/Refusing to downgrade/);
  assert.equal(state().root,upgraded.market);
  assert.ok(existsSync(previous.market));
  assert.ok(readFileSync(join(previous.market,'plugin/dist/viewer.html')).equals(before));
  assert.equal(state().other,'keep');
  assert.equal(read(join(config,'config.toml')),'# keep\n');
});

test('a confirmed service failure rolls back upgrades, an unavailable query leaves the new install intact',t=>{
  const {home,run,config}=setup(t);
  const {state}=simulate(home);
  const old=bundle(home,'1.0.0');
  const previous=run(2,old);
  const approved=['--upgrade-from',old.archive];
  const server=join(home,'app-server');
  writeFileSync(server,`
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id}=JSON.parse(line);
  if(id===undefined) return;
  const result=id===1?{}:{data:[{pluginId:'${id}',toolsError:'invalid tool definition'}]};
  console.log(JSON.stringify({id,result}));
});
`);
  const failed=run(1,undefined,approved);
  assert.equal(failed.service.status,'failed');
  assert.equal(failed.example,undefined);
  assert.equal(failed.next,undefined);
  assert.match(failed.transaction.recovery,/restored/);
  assert.equal(state().root,previous.market);
  assert.equal(existsSync(join(config,'plugins/cache',market,name,version)),false);
  const existing=run(2,old);
  assert.equal(existing.service.status,'failed');
  assert.equal(existing.example,undefined);
  assert.doesNotMatch(existing.next,/open the sample/i);
  writeFileSync(server,read(server).replace('invalid tool definition','Authorization required'));
  const pending=run(2,undefined,approved);
  assert.equal(pending.service.status,'unverified');
  assert.match(pending.service.reason,/authorization/);
  assert.equal(pending.installed,'passed');
  assert.equal(pending.transaction.recovery,undefined);
  assert.equal(state().root,pending.market);
  assert.equal(run(2).action,'verify');
});

test('real Codex discovers the installed viewer in a clean profile and on repeat',
  {skip:!existsSync(cli) && 'Desktop Codex CLI unavailable'},t=>{
    const {run,home,env}=setup(t,cli);
    const other=join(home,'other');
    mkdirSync(join(other,'.agents/plugins'),{recursive:true});
    writeFileSync(join(other,'.agents/plugins/marketplace.json'),JSON.stringify({name:'preserved',plugins:[]}));
    const markets=(...args)=>JSON.parse(execFileSync(cli,['plugin','marketplace',...args,'--json'],
      {cwd:home,env,encoding:'utf8',timeout:10000}));
    markets('add',other);
    const findOther=()=>markets('list').marketplaces.find(m=>m.name==='preserved');
    const before=findOther();
    assert.ok(before);
    for(const action of ['install','verify']) {
      const result=run(0);
      assert.equal(result.action,action);
      assert.equal(result.service.status,'passed');
      assert.equal(result.service.extension,'.ipynb');
      assert.equal(result.service.html,'matched');
      assert.equal(result.desktop,'unverified');
      assert.deepEqual(findOther(),before);
    }
  });

test('without Node, the guide requires consent and a unique valid checksum before extraction',
  {skip:process.platform==='win32' && 'POSIX guide only'},t=>{
    const home=realpathSync(mkdtempSync(join(tmpdir(),'无 Node-')));
    t.after(()=>rmSync(home,{recursive:true,force:true}));
    const guide=read('docs/install.md').split('```sh\n')[1].split('```')[0];
    const platform=process.platform,arch=process.arch,version='v24.0.0';
    const name='node-'+version+'-'+platform+'-'+arch;
    const file=name+(platform==='darwin'?'.tar.gz':'.tar.xz');
    mkdirSync(join(home,name,'bin'),{recursive:true});
    writeFileSync(join(home,name,'bin/node'),'#!/bin/sh\necho verified-runtime\n',{mode:0o755});
    execFileSync('tar',['-czf',file,name],{cwd:home});
    const hash=createHash('sha256').update(readFileSync(join(home,file))).digest('hex');
    const line=hash+'  '+file+'\n';
    const target=join(home,'.codex-jupyter-viewer','runtime',name);
    // Use the guide verbatim. The curl stand-in can only serve fixture files.
    writeFileSync(join(home,'curl'),'#!/bin/sh\necho "$4" >> requests\n[ "$4" = "https://nodejs.org/dist/$version/$3" ] || exit 1\ncp "$HOME/$3" "$3"\n',{mode:0o755});
    const run=approved=>spawnSync('/bin/sh',['-c',guide],{
      cwd:mkdtempSync(join(home,'download-')),encoding:'utf8',
      env:{HOME:home,PATH:home+':/usr/bin:/bin',approved,version,platform,arch}
    });
    assert.equal(run('no').status,2);
    assert.equal(existsSync(target),false);
    assert.notEqual(run('yes').status,0); // Missing checksum download.
    for(const sums of [line+line,line.replace(hash,'0'.repeat(64)),line.replace(file,'other')]) {
      writeFileSync(join(home,'SHASUMS256.txt'),sums);
      assert.notEqual(run('yes').status,0);
      assert.equal(existsSync(target),false);
    }
    writeFileSync(join(home,'SHASUMS256.txt'),line);
    const result=run('yes');
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/verified-runtime/);
    assert.notEqual(run('yes').status,0);
  });
