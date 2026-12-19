// node scripts/measure.mjs <verified release directory> <commit> <viewer.html SHA-256> <new results directory>
// Check the release ZIP and commit separately before running. Only synthetic input, no kernel or writes to the host.
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
const [root,id,bundle,dir]=process.argv.slice(2);
assert(root && dir && /^[0-9a-f]{40}$/.test(id) && /^[0-9a-f]{64}$/.test(bundle));
const widths=[1440,390],runs=3,rounds=10;
const sha=x=>createHash('sha256').update(x).digest('hex');
const read=(file,digest)=>{const raw=fs.readFileSync(file);assert.equal(sha(raw),digest);return raw.toString()};
const html=read(root+'/plugin/dist/viewer.html',bundle);
const weekly=read(root+'/examples/weekly-orders.ipynb','d657394fe27f5e60bf7257dcbb5e5291501350e24485a9b2f2d33f98c31cc67e');
const sample=JSON.parse(weekly);

// Derive the long fixture from the shipped example. Every cell gets its own output array.
const extended=Array.from({length:500},(_,index)=>{
  const template=sample.cells[index%2?2:0];
  const cell={...structuredClone(template),id:'sample-'+index};
  if (!index) cell.source='# Start · 起点';
  else if (cell.attachments) {
    const svg=cell.attachments['orders.svg']['image/svg+xml'];
    cell.attachments={'orders.svg':{'image/svg+xml':svg.replace('Orders per day','Orders per day '+index)}};
  }
  return cell;
});
extended[499].source+='\n# JV_END_500';
for(let i=9;i<499;i+=10){
  extended[i].outputs.push({output_type:'stream',name:'stdout',
    text:Array.from({length:128},(_,n)=>'Line '+(n+1)+' / section '+(i+1)+'    sample 订单  12  19  16  28  31  42  38\n').join('')});
}
const large=JSON.stringify({...sample,cells:extended});
assert.equal(sha(large),'4be3b20641e24aba4f6e24552a4e244afd4db88db7292d466a51252eff6d9b3b');
assert.equal(extended.filter(c=>c.outputs?.length>1).length,49);
assert.equal(extended.filter(c=>c.attachments).length,250);
fs.mkdirSync(dir);
fs.writeFileSync(dir+'/extended.ipynb',large,{flag:'wx'});
const write=(name,data)=>fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const percentile=(a,p)=>a.toSorted((x,y)=>x-y)[Math.ceil(a.length*p)-1];
const script=sha(fs.readFileSync(new URL(import.meta.url)));
const data=[];
function cpuTime(){
  const times=os.cpus().map(c=>c.times);
  return {idle:times.reduce((sum,t)=>sum+t.idle,0),
    total:times.reduce((sum,t)=>sum+Object.values(t).reduce((x,y)=>x+y,0),0)};
}
for(const [name,text] of [['extended',large],['weekly',weekly]]){
 const long=name==='extended',pictureCount=long?249:1;
 const fixture=sha(text),count=long?500:3;
 const typed='notebook_local_edits_091',query=long?'JV_END_500':typed;
 for(let trial=1;trial<=runs;trial++)for(const width of widths){
 const key=name+'-'+width+'-'+trial;
 const m={name,started:new Date().toISOString(),load:os.loadavg(),id,bundle,fixture,script,
   node:process.version,os:os.platform(),arch:os.arch(),release:os.release(),cpu:os.cpus()[0].model,
   viewport:{width,height:840},trial,rounds,locale:'en-US',kernel:'off',tools:[],faults:[],jumps:[],input:[]};
 const startCPU=cpuTime();
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
   headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
   '--no-default-browser-check','--use-mock-keychain','--password-store=basic','--proxy-server=http://127.0.0.1:1',
   '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
 try{
  m.chrome=browser.version();
  const processInfo=await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
  m.pid=processInfo.processInfo.find(p=>p.type==='browser').id;
  assert(!data.some(x=>x.pid===m.pid));
  if(data.length)assert.equal(m.chrome,data[0].chrome);
  const page=await browser.newPage({viewport:m.viewport,deviceScaleFactor:1,locale:m.locale,serviceWorkers:'block',permissions:[]});
  const cdp=await page.context().newCDPSession(page);
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>m.faults.push(e.message));page.on('console',e=>{if(['warning','error'].includes(e.type()))m.faults.push(e.text().slice(0,300))});
  await page.route('**/*',r=>{if(r.request().url()==='https://viewer.test/')return r.fulfill({contentType:'text/html',body:'<body></body>'});m.faults.push('network');return r.abort()});
  await page.goto('https://viewer.test/');
  await page.evaluate(({html,text})=>{
    const frame=document.createElement('iframe');frame.name='viewer';frame.style='position:fixed;inset:0;width:100%;height:100%;border:none';
    window.tools=[];window.long=[];window.errors=[];
    if(!PerformanceObserver.supportedEntryTypes.includes('longtask'))throw Error('No longtask observer');
    window.obs=new PerformanceObserver(list=>{for(const {startTime,duration} of list.getEntries())if(duration>50)window.long.push({startTime,duration})});
    window.obs.observe({type:'longtask',buffered:false});
    window.addEventListener('message',({source,data:{method,id,params}})=>{
      if(source!==frame.contentWindow)return;
      const reply=result=>source.postMessage({jsonrpc:'2.0',id,result},'*');
      if(method==='ui/initialize')return reply({protocolVersion:params.protocolVersion,hostInfo:{name:'profile',version:'1'},hostCapabilities:{serverTools:{},experimental:{'openai/resource':{}}},hostContext:{locale:'en-US',theme:'light'}});
      if(method==='ui/notifications/initialized')return source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:{file:{name:'profile.ipynb',resourceUri:'host-resource://profile'}}}},'*');
      if(method==='ui/notifications/size-changed')return;
      if(method==='tools/call'&&params.name==='list_project_files'){window.tools.push(params.name);return reply({content:[],structuredContent:{entries:[],expanded:[],active:'profile.ipynb',root:'/sample'}})}
      if(method==='resources/read'&&!window.readAt){
        window.readAt=performance.now();reply({contents:[{uri:params.uri,text,_meta:{'openai/resource':{etag:'v1',writable:true}}}]});
        function mark(){
          const n=frame.contentDocument.querySelector('main>section:first-child h1');
          if(!n||!n.getBoundingClientRect().height)return requestAnimationFrame(mark);
          requestAnimationFrame(()=>window.first=performance.now());
        }
        requestAnimationFrame(mark);return;
      }
      window.errors.push(method||'unexpected');
    });
    window.mountAt=performance.now();frame.srcdoc=html;document.body.append(frame);
  },{html,text});
  await page.waitForFunction(()=>window.first);
  const f=page.frame({name:'viewer'}),sections=f.locator('main>section');
  const stamp=async()=>page.evaluate(()=>performance.now());
  const settle=()=>f.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  async function guard(){
    const state=await page.evaluate(()=>({tools:window.tools,errors:window.errors,long:window.long}));
    m.tools=state.tools;
    m.long=state.long.filter(e=>!m.clock?.end||e.startTime<m.clock.end);
    m.faults.push(...state.errors);assert.deepEqual(m.faults,[]);
  }
  m.clock=await page.evaluate(()=>({mount:mountAt,reply:readAt,first}));m.firstMs=m.clock.first-m.clock.reply;
  m.scale=await f.evaluate(()=>[devicePixelRatio,visualViewport.scale]);assert.deepEqual(m.scale,[1,1]);
  assert.equal(await sections.count(),count);
  m.decoded=await f.evaluate(async()=>{
    const images=[...document.querySelectorAll('main img')];
    await Promise.all(images.map(i=>i.decode()));
    return images.filter(i=>i.naturalWidth===840&&i.naturalHeight===292).length;
  });
  assert.equal(m.decoded,pictureCount);
  await guard();m.clock.input=await stamp();
  const edit=sections.nth(long?1:2);
  await edit.locator('.input pre').dblclick();await f.locator('.cm-content').waitFor();
  for(const ch of typed){const t=performance.now();await page.keyboard.insertText(ch);await settle();m.input.push(performance.now()-t)}
  await page.keyboard.press('Escape');await settle();
  assert((await edit.innerText()).includes(typed));m.clock.scroll=await stamp();
  m.scroll=await f.evaluate(async()=>{
    const el=document.querySelector('.reader'),frames=[],ys=[],gaps=[];
    el.scrollTop=0;const rect=el.getBoundingClientRect();let last;
    for(let i=0;i<=120;i++){
      const t=await new Promise(resolve=>requestAnimationFrame(resolve));
      if(last!==undefined)frames.push(t-last);last=t;ys.push(el.scrollTop);
      if(![.2,.5,.8].some(p=>document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height*p)?.closest('section')))gaps.push(i);
      if(i<120)el.scrollBy(0,i<60?180:-180);
    }
    return {frames,ys,gaps,range:el.scrollHeight-el.clientHeight};
  });
  if(long)assert(Math.max(...m.scroll.ys)>5000);
  await guard();m.clock.navigation=await stamp();
  const outline=f.locator('.outline-toggle');
  async function heading(n){
    if(await outline.getAttribute('aria-expanded')!=='true')await outline.press('Enter');
    const b=f.locator('.outline-link').nth(long?n/2:n);await b.waitFor();
    const begin=await stamp();await b.press('Enter');
    const target=sections.nth(n).locator(n===1?'h2':'h1');
    await target.evaluate(e=>new Promise((resolve,reject)=>{
      let ticks=0;function check(){const box=e.getBoundingClientRect(),r=e.closest('.reader').getBoundingClientRect();
        if(document.activeElement===e&&e.classList.contains('outline-flash')&&box.top>=r.top-2&&box.top<r.bottom)return resolve();
        if(++ticks>90)return reject(Error('Heading focus, flash or position'));requestAnimationFrame(check)}
      check();
    }));
    const dt=(await stamp())-begin;await settle();
    const y=await target.evaluate(e=>e.getBoundingClientRect().top-e.closest('.reader').getBoundingClientRect().top);
    m.jumps.push({cell:n+1,ms:dt,y});assert(y>=-2&&y<(long?360:840));
  }
  for(let round=0;round<rounds;round++){
    await heading(long?400:1);await page.keyboard.press('ControlOrMeta+f');
    const input=f.locator('.find input').first();await input.waitFor();
    assert.equal(await input.inputValue(),'');
    const begin=await stamp();await input.fill(query);await f.locator('.hit mark').waitFor();
    await f.waitForFunction(()=>{const e=document.querySelector('main>section:last-child.selected'),r=document.querySelector('.reader').getBoundingClientRect();
      if(!e)return false;const b=e.getBoundingClientRect();return b.top<r.bottom&&b.bottom>r.top});
    assert.equal(await f.locator('.hit mark').innerText(),query);assert(await input.evaluate(e=>document.activeElement===e));
    m.jumps.push({cell:count,ms:(await stamp())-begin});
    const output=sections.last().locator('.output pre').first();
    await output.waitFor();assert.equal((await output.textContent()).trim(),'Saturday: 22.6%');
    // Escape remembers the query. Clear it so the next timed search cannot reuse a previous hit.
    await input.fill('');
    await f.locator('.hit mark').waitFor({state:'detached'});
    await input.press('Escape');await heading(0);await guard();
  }
  m.clock.end=await stamp();await settle();await guard();
  assert((await edit.innerText()).includes(typed));assert.equal(await f.locator('main img').count(),pictureCount);
  assert.equal((await sections.last().locator('.output pre').first().textContent()).trim(),'Saturday: 22.6%');
  await guard();
  await cdp.send('HeapProfiler.collectGarbage');m.heap=await cdp.send('Runtime.getHeapUsage');
  assert.deepEqual(m.tools,width===1440?['list_project_files']:[]);
  assert.equal(m.jumps.length,rounds*3);
  m.metrics={firstMs:m.firstMs,inputP95Ms:percentile(m.input,.95),frameP95Ms:percentile(m.scroll.frames,.95),
    maxFrameMs:Math.max(...m.scroll.frames),gapSamples:m.scroll.gaps.length,longTasks:m.long.length,maxLongMs:Math.max(0,...m.long.map(e=>e.duration)),
    retainedJSHeapMiB:m.heap.usedSize/1048576};
  for(const n of [long?401:2,count,1]){
    const times=m.jumps.filter(x=>x.cell===n).map(x=>x.ms);
    m.metrics['cell'+n+'P50Ms']=percentile(times,.5);
    m.metrics['cell'+n+'MaxMs']=Math.max(...times);
  }
  const endCPU=cpuTime();
  m.cpuBusyPct=100*(1-(endCPU.idle-startCPU.idle)/(endCPU.total-startCPU.total));
  await guard();m.ok=true;data.push(m);console.log(key,m.metrics);
 }catch(e){m.error=e.stack;throw e}
 finally{await browser.close();write(key,m)}
 }
}
const summary=['extended','weekly'].flatMap(name=>widths.map(width=>{
 const rows=data.filter(m=>m.name===name&&m.viewport.width===width);
 return {name,width,runs:rows.length,rounds,stats:Object.fromEntries(Object.keys(rows[0].metrics).map(k=>{
   const vals=rows.map(m=>m.metrics[k]);
   return [k,{median:percentile(vals,.5),worst:Math.max(...vals)}];
 }))};
}));
assert.equal(sha(fs.readFileSync(new URL(import.meta.url))),script);
write('summary',{id,bundle,script,summary});
