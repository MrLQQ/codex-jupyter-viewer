// Run only from a verified release, after the Agent has matched the desktop profile.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkRelease, readEntry, verifyArchive } from './check-release.mjs';
import { exampleCopy, verifyService } from './verify-install.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const name='codex-jupyter-viewer', market='mrlqq-notebooks', id=name+'@'+market;
const origin='https://github.com/MrLQQ/codex-jupyter-viewer.git';
const marketFile='.agents/plugins/marketplace.json';
const files=['.codex-plugin/plugin.json','dist/server.mjs','dist/viewer.html','dist/kernel.py','dist/THIRD_PARTY_NOTICES.txt'];
const home=realpathSync(homedir());
const base=join(home,'.codex-jupyter-viewer');
let config;
const string={type:'string'};
const {values:args}=parseArgs({options:{cli:string,'codex-home':string,archive:string,tag:string,'upgrade-from':string}});
const {cli,archive,tag}=args;
const report={release:'unverified',installed:'unverified',service:{status:'unverified'},desktop:'unverified'};

function requireState(ok,message) {
  if(!ok) throw Error(message);
}
function plugin(cwd,...command) {
  const catalog=command.length===2 && command[0]==='list' && command[1]==='--available';
  const timeout=catalog?240000:60000;
  const label='Codex plugin '+command.slice(0,2).join(' ');
  const result=spawnSync(cli,['plugin',...command,'--json'],{cwd,env:{...process.env,CODEX_HOME:config},
    encoding:'utf8',timeout,maxBuffer:16*1024*1024});
  requireState(result.error?.code!=='ETIMEDOUT',label+' timed out after '+timeout/1000+' seconds.');
  requireState(result.error?.code!=='ENOBUFS','Incomplete response from '+label+'. Output limit exceeded.');
  requireState(!result.error && result.status===0,'CLI failed during '+label+'. Check CLI, network, sign-in and permissions.');
  // Do not include raw diagnostics or fragments of a private inventory in the report.
  let value;
  try { value=JSON.parse(result.stdout); }
  catch { throw Error('Incomplete or invalid JSON from '+label+'.'); }
  const warning=result.stderr?.trim();
  if(catalog) {
    const lists=[value?.installed,value?.available];
    const complete=lists.every(Array.isArray);
    // A partial catalog may prove a conflict, but never the absence of one.
    if(warning || !complete) {
      const conflict=lists.filter(Array.isArray).flat().find(p=>
        (p?.name===name || p?.marketplaceName===market) && p.pluginId && p.pluginId!==id);
      if(conflict) throw Error('Conflicting plugin or marketplace: '+conflict.pluginId);
    }
    requireState(complete,'Incomplete plugin inventory');
  }
  requireState(!warning,label+' returned a warning. Do not use results from commands that failed or warned.');
  return value;
}
function query(cwd=home) {
  const marketplaces=plugin(cwd,'marketplace','list')?.marketplaces;
  requireState(Array.isArray(marketplaces),'Incomplete marketplace inventory');
  const {installed,available}=plugin(cwd,'list','--available');
  const markets=marketplaces.filter(m=>m.name===market);
  const candidates=[...installed,...available].filter(p=>p.name===name || p.pluginId?.startsWith(name+'@') || p.marketplaceName===market);
  requireState(markets.length<=1 && candidates.length<=1 && candidates.every(p=>p.pluginId===id && p.name===name && p.marketplaceName===market),
    'Conflicting plugin or marketplace: '+candidates.map(p=>p.pluginId).join(', '));
  const [m]=markets,[p]=candidates;
  if(!m && !p) return null;
  requireState(m && p,'Missing marketplace or plugin. Keep the existing registration and verify its source.');
  const path=realpathSync(m.root);
  const sources=[m.marketplaceSource,p.marketplaceSource];
  const git=sources.every(s=>s?.sourceType==='git' && s.source===origin);
  requireState((git || sources.every(s=>s?.sourceType==='local' && realpathSync(s.source)===path)) &&
    p.source?.source==='local' && realpathSync(p.source.path)===join(path,'plugin') &&
    p.installed===installed.includes(p) && typeof p.enabled==='boolean' && typeof p.version==='string',
    'Inconsistent plugin source or state');
  return {path,version:p.version,installed:p.installed,enabled:p.enabled,git};
}
function cache(version) {
  return join(config,'plugins','cache',market,name,version);
}
function checkLocal(state,zip) {
  const {path,version,installed}=state;
  function match(dir,file,expected) {
    const target=join(dir,file);
    requireState(realpathSync(target)===target && readFileSync(target).equals(expected),'Unexpected installed file: '+file);
  }
  match(path,marketFile,readEntry(zip,marketFile));
  const dir=join(path,'plugin');
  const mcp=readFileSync(join(dir,'.mcp.json'));
  const {command}=JSON.parse(mcp).mcpServers[name];
  if(command==='/bin/sh') {
    requireState(process.platform!=='win32','Shell-based marketplace is not supported on native Windows');
    match(dir,'.mcp.json',readEntry(zip,'plugin/.mcp.json'));
    match(dir,'bin/launch.sh',readEntry(zip,'plugin/bin/launch.sh'));
  } else {
    const server={type:'stdio',command:process.execPath,args:['./dist/server.mjs'],cwd:'.'};
    match(dir,'.mcp.json',Buffer.from(JSON.stringify({mcpServers:{[name]:server}},null,2)+'\n'));
  }
  for(const file of files) match(dir,file,readEntry(zip,'plugin/'+file));
  if(installed) {
    const expected=[...files,'.mcp.json',...(command==='/bin/sh'?['bin/launch.sh']:[])];
    for(const file of expected)
      match(cache(version),file,readFileSync(join(dir,file)));
    for(const item of readdirSync(cache(version),{recursive:true})) {
      const file=item.replaceAll('\\','/');
      requireState(expected.some(f=>f===file || f.startsWith(file+'/')),'Unrecognized plugin cache content. Keep the existing installation.');
    }
  }
}
// Removing a Git registration deletes its managed checkout. Only switch a pristine, pinned release.
function checkGit(state,commit) {
  const tag='v'+state.version;
  const git=(...args)=>execFileSync('git',['--no-optional-locks','-C',state.path,...args],
    {encoding:'utf8',timeout:15000,stdio:'pipe'}).trim();
  const section=readFileSync(join(config,'config.toml'),'utf8').split(/^\[marketplaces\.mrlqq-notebooks\]\r?$/m)[1]?.split(/^\[/m)[0];
  requireState(state.path===join(config,'.tmp','marketplaces',market) && section?.split(/\r?\n/).includes('ref = "'+tag+'"') &&
    git('rev-parse','HEAD').startsWith(commit) && git('rev-parse',tag+'^{commit}')===git('rev-parse','HEAD') &&
    !git('status','--porcelain','--ignored'),'Git marketplace is not a clean, tagged release. Keep its checkout.');
}
function classify(state,release) {
  if(!state) return 'install';
  const {version,installed,enabled}=state;
  requireState(/^\d+\.\d+\.\d+$/.test(version),'Preview or unknown version: '+version);
  const order=version.localeCompare(release.version,'en',{numeric:true});
  requireState(order<=0,'Refusing to downgrade '+version);
  if(installed && !enabled) throw Error('Plugin disabled. Ask before enabling it in desktop settings.');
  if(!order) {
    checkLocal(state,archive);
    return installed?'verify':'resume';
  }
  requireState(args['upgrade-from'], 'Upgrade '+version+' -> '+release.version+' requires approval and the verified previous ZIP. Keep the previous directory for rollback.');
  const previous=args['upgrade-from'];
  const {commit}=verifyArchive(previous,'v'+version);
  checkLocal(state,previous);
  if(state.git) checkGit(state,commit);
  return 'upgrade';
}

async function change(action,old,release,html) {
  const log={before:old,created:[],changes:[]};
  report.transaction=log;
  const run=(...command)=>{
    const result=plugin(home,...command);
    log.changes.push(command.join(' '));
    return result;
  };
  let created,target=old?.path,attempted=false,registered=false,installed=false;
  try {
    if(action!=='resume') {
      for(const dir of [base,join(base,'installs')]) {
        if(!existsSync(dir)) {
          mkdirSync(dir,{mode:0o700});
          log.created.push(dir);
        }
        requireState(lstatSync(dir).isDirectory(),'Unexpected installation directory: '+dir);
      }
      created=mkdtempSync(join(base,'installs',release.version+'-'));
      log.created.push(created);
      target=join(created,'market');
      execFileSync(process.execPath,[join(root,'scripts/prepare-local.mjs'),target],{cwd:home,stdio:'pipe',timeout:15000});
      writeFileSync(join(created,'release.json'),JSON.stringify(release)+'\n',{flag:'wx'});
    }
    requireState(JSON.stringify(query())===JSON.stringify(old),'Plugin state changed. Run preflight again.');
    requireState(!existsSync(cache(release.version)),'Existing cache without a matching installation. Inspect it first.');
    attempted=true;
    if(action==='upgrade') {
      if(old.installed) run('remove',id);
      run('marketplace','remove',market);
    }
    if(created) {
      const added=run('marketplace','add',target);
      requireState(added.marketplaceName===market && added.alreadyAdded===false && realpathSync(added.installedRoot)===target,
        'Unexpected registration result');
      registered=true;
    }
    const added=run('add',id);
    requireState(added.pluginId===id && added.version===release.version && realpathSync(added.installedPath)===cache(release.version),
      'Unexpected installation result');
    installed=true;
    const current=query();
    requireState(current?.path===target && current.version===release.version && current.enabled && current.installed,'Installation not confirmed');
    checkLocal(current,archive);
    if(action==='upgrade') {
      report.service=await verifyService(cli,config,html);
      requireState(report.service.status!=='failed','Upgrade failed service verification. See transaction.recovery.');
    }
    return current;
  } catch(error) {
    try {
      if(attempted) {
        const current=query();
        requireState(!current || current.path===target || current.path===old?.path,'Marketplace changed during installation');
        if(current?.path===target) {
          requireState(current.version===release.version && (!created || registered) && (!current.installed || installed),
            'Cannot confirm ownership of the current registration');
          if(current.installed) run('remove',id);
          if(registered) run('marketplace','remove',market);
        }
        if(old && !query()) {
          if(old.git) run('marketplace','add',origin,'--ref','v'+old.version);
          else run('marketplace','add',old.path);
        }
        if(old?.installed) {
          const restored=query();
          requireState(restored?.path===old.path && restored.version===old.version,'Previous market changed');
          checkLocal(restored,args['upgrade-from']);
          if(!restored.installed) run('add',id);
        }
        requireState(JSON.stringify(query())===JSON.stringify(old),'Previous plugin state not restored');
        if(old?.installed) checkLocal(old,args['upgrade-from']);
        requireState(!existsSync(cache(release.version)),'Inspect residual cache: '+cache(release.version));
      }
      if(created) rmSync(created,{recursive:true,force:true});
      for(const dir of log.created.slice().reverse()) if(dir!==created) rmdirSync(dir);
      log.recovery='Previous plugin state preserved or restored';
    } catch(recovery) {
      log.recovery={error:recovery.message,inspect:target,previous:old?.git?origin+' --ref v'+old.version:old?.path,
        next:'Inspect plugin and marketplace lists. Remove only this new registration if present. Re-register the previous path and reinstall only if previously installed.'};
    }
    throw error;
  }
}

try {
  requireState(Number(process.versions.node.split('.')[0])>=22,'Node.js 22+ required');
  requireState(!process.env.CODEX_HOME || isAbsolute(process.env.CODEX_HOME),'Use an absolute CODEX_HOME');
  config=realpathSync(process.env.CODEX_HOME || join(home,'.codex'));
  requireState(cli && isAbsolute(cli) && args['codex-home'] && isAbsolute(args['codex-home']) && realpathSync(args['codex-home'])===config,
    'Pass the absolute desktop --cli and confirmed --codex-home. Check CODEX_HOME.');
  report.release='failed';
  const release=checkRelease(root,archive,tag);
  report.release='passed';
  report.version=release.version;
  report.installed='failed';
  const before=query();
  if(realpathSync(process.cwd())!==home)
    requireState(JSON.stringify(query(process.cwd()))===JSON.stringify(before),'Workspace and user plugin views differ');
  const action=classify(before,release);
  report.action=action;
  const html=readFileSync(join(root,'plugin/dist/viewer.html'),'utf8');
  const state=action==='verify'?before:await change(action,before,release,html);
  report.installed='passed';
  report.market=state.path;
  if(action!=='upgrade') report.service=await verifyService(cli,config,html);
  if(report.service.status!=='passed') process.exitCode=2;
  if(report.service.status==='failed') report.next=report.service.reason;
  else {
    report.example=exampleCopy(root,base,release.version);
    report.next=report.service.status==='passed'
      ? 'Open the sample in the desktop panel. Select Jupyter Viewer in Open if needed. Keep the kernel off.'
      : 'Check desktop authorization and host support. Verify the sample manually with the kernel off.';
  }
} catch(error) {
  report.error=error.message;
  process.exitCode=1;
}
console.log(JSON.stringify(report,null,2));
