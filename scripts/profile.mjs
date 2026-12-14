// Run after npm run build. No Python, disk writes or private notebooks needed.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const html=await readFile('plugin/dist/viewer.html','utf8');
const sample=JSON.parse(await readFile('examples/weekly-orders.ipynb','utf8'));
const cells=Array.from({length:500},(_,index)=>{
  const template=sample.cells[index%2?2:0];
  const cell={...template,id:'sample-'+index};
  if (!index) cell.source='Edit this title';
  else if (cell.attachments) {
    const svg=cell.attachments['orders.svg']['image/svg+xml'];
    cell.attachments={'orders.svg':{'image/svg+xml':svg.replace('Orders per day','Orders per day '+index)}};
  }
  return cell;
});
const text=JSON.stringify({...sample,cells});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try {
  const metrics=[];
  for (let repeat=0;repeat<3;repeat++){
    const page=await browser.newPage({viewport:{width:1080,height:780}});
    const session=await page.context().newCDPSession(page);
    await page.evaluate(({html,text})=>{
      const frame=document.createElement('iframe');
      frame.name='viewer';frame.style='position:fixed;inset:0;width:100%;height:100%;border:none';
      window.addEventListener('message',({source,data:{method,id,params}})=>{
        if (source!==frame.contentWindow) return;
        const reply=result=>source.postMessage({jsonrpc:'2.0',id,result},'*');
        if (method==='ui/initialize')reply({protocolVersion:params.protocolVersion,hostInfo:{name:'profile',version:'1'},
          hostCapabilities:{serverTools:{},experimental:{'openai/resource':{}}},hostContext:{locale:'en'}});
        if (method==='ui/notifications/initialized') source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',
          params:{arguments:{file:{name:'profile.ipynb',resourceUri:'host-resource://profile'}}}},'*');
        if (method==='tools/call') reply({content:[],structuredContent:{entries:[],expanded:[],active:'profile.ipynb',root:'/sample'}});
        if (method==='resources/read') {
          window.start=performance.now();
          reply({contents:[{uri:params.uri,text,_meta:{'openai/resource':{etag:'v1',writable:true}}}]});
        }
      });
      frame.srcdoc=html;document.body.append(frame);
    },{html,text});
    await page.waitForFunction(()=>document.querySelector('iframe').contentDocument.querySelector('main section'));
    const first=await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>done(performance.now()-window.start))));
    const frame=page.frame({name:'viewer'});
    await frame.locator('section').first().dblclick();
    await frame.locator('.cm-content').waitFor();
    const inputs=[];
    for(const ch of 'notebook'){
      const start=performance.now();
      await page.keyboard.insertText(ch);
      await frame.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      inputs.push(performance.now()-start);
    }
    await page.keyboard.press('Escape');
    await frame.locator('section').last().scrollIntoViewIfNeeded();
    await frame.locator('section').last().getByText('Saturday: 22.6%',{exact:true}).waitFor();
    await frame.waitForFunction(()=>Array.from(document.images).at(-1)?.naturalWidth===840);
    assert.equal(await frame.locator('section').count(),500);
    assert.equal(await frame.locator('img').count(),249);
    await session.send('HeapProfiler.collectGarbage');
    const heap=await session.send('Runtime.getHeapUsage');
    metrics.push({firstMs:Math.round(first),inputMs:Math.round(inputs.sort((a,b)=>a-b)[4]),
      retainedJSHeapMiB:Math.round(heap.usedSize/1048576)});
    await page.close();
  }
  console.table(metrics);
} finally {await browser.close();}
