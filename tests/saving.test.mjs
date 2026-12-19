import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const chrome=process.env.CHROME_PATH;
const html=await readFile('plugin/dist/viewer.html','utf8');
const original=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[
  {id:'a',cell_type:'markdown',source:'Original',metadata:{}}
]});

test('save options in isolated viewer tabs',async t=>{
  const home=await mkdtemp(join(tmpdir(),'viewer drafts-'));
  const path=join(home,'notes.ipynb');
  await writeFile(path,original);
  const client=new Client({name:'saving',version:'1'});
  const browser=await chromium.launch(chrome?{executablePath:chrome}:{channel:'chrome'});
  t.after(async()=>{await browser.close();await client.close();await rm(home,{recursive:true,force:true});});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs'],
    env:{HOME:home,USERPROFILE:home}}));
  const call=(name,args={},file=path)=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path:file}}});
  const drafts=async()=> (await call('list_drafts')).structuredContent.entries;
  const errors=[];
  async function open(text=original,etag='v1',blocked=false,writable=true,fault='',host={}) {
    const page=await browser.newPage({viewport:{width:900,height:740}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',err=>errors.push(err.message));
    if (fault) await page.addInitScript(mode=>{
      if (['source','ignored','rounded'].includes(mode)) {
        const parse=JSON.parse;
        JSON.parse=(text,revive)=>mode==='ignored'||!revive?parse(text):parse(text,(k,v)=>
          revive(k,v,mode==='rounded' && typeof v==='number'?{source:String(v)}:undefined));
      } else if (mode==='noDigest') Object.defineProperty(crypto,'subtle',{value:undefined});
      else if (mode==='broken') JSON.rawJSON=source=>Number(source);
      else if (mode==='throws') JSON.rawJSON=()=>{throw Error('unsupported');};
      else JSON.rawJSON=undefined;
    },fault);
    await page.route('https://viewer.test/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.route(/^https?:\/\/(?!viewer\.test\/)/,route=>{errors.push('external request');return route.abort();});
    await page.goto('https://viewer.test/');
    await page.exposeFunction('tool',({name,arguments:args})=>blocked&&name.endsWith('_drafts')?
      {isError:true,content:[]}:call(name,args,host.path));
    await page.evaluate(({html,text,etag,writable,host})=>{
      window.writes=[];window.draftCalls=[];window.writable=writable;
      window.reads=[];window.tools=[];
      window.external=(raw,version)=>{text=raw;etag=version;};
      const panel=document.createElement('iframe');
      panel.name='viewer';panel.style='position:fixed;inset:0;width:100%;height:100%;border:none';
      const send=(method,params)=>panel.contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
      window.addEventListener('message',async event=>{
        if(event.source!==panel.contentWindow)return;
        const {method,id,params}=event.data;
        const reply=result=>panel.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*');
        if(method==='ui/initialize')reply({protocolVersion:params.protocolVersion,hostInfo:{name:'test',version:'1'},
          hostCapabilities:{serverTools:{},experimental:host.noResource?{}:{'openai/resource':{}}},hostContext:{locale:'en-US'}});
        if(method==='ui/notifications/initialized'){
          window.loadFile=()=>send('ui/notifications/tool-input',
            {arguments:{file:{name:'notes.ipynb',resourceUri:'host-resource://'+Math.random()}}});
          window.loadFile();
        }
        if(method==='tools/call'){
          window.tools.push(params.name);
          if(params.name.includes('_draft'))window.draftCalls.push(params.name);
          const result=await window.tool(params);
          if(params.name==='store_draft')window.stored=result.structuredContent?.id;
          if(window.hold===params.name)await new Promise(resolve=>window.releaseDraft=resolve);
          reply(result);
        }
        if(method==='resources/read'){
          window.reads.push(params);
          const payload=window.payload??host.payload??{text};
          const contents=(Array.isArray(payload)?payload:[payload]).map(fields=>({uri:params.uri,
            _meta:{'openai/resource':{etag:window.changedVersion?'new':etag,writable:window.writable}},...fields,...window.disk}));
          if(window.holdRead)await new Promise(resolve=>window.releaseRead=resolve);
          reply({contents:window.empty?[]:contents});
        }
        if(method==='openai/resources/write'){
          window.writes.push(params);
          if(window.delay)await new Promise(resolve=>window.resume=resolve);
          if(window.conflict || params.ifMatch!==etag)return reply({outcome:'conflict',etag:'external'});
          if(window.large)return reply({outcome:'too-large',maxBytes:10});
          text=params.text;etag=window.nextTag??'v'+(Number(etag.slice(1))+1);reply({outcome:'saved',etag});
        }
      });
      panel.srcdoc=html;document.body.append(panel);
    },{html,text,etag,writable,host});
    const view=page.frameLocator('iframe');
    if(host.invalid)await view.locator('section, p.message[role=status]').filter({hasNotText:/Loading/}).first().waitFor();
    else await view.getByText(fault||host.noResource?/^(Saved|Read only)$/:writable?'Saved':'Read only',{exact:true}).waitFor();
    const options=view.getByRole('button',{name:'Save options',exact:true});
    const dialog=view.getByRole('dialog',{name:'Save options'});
    const finish=()=>dialog.getByText('Done',{exact:true}).click();
    async function enable(name) {
      await options.click();await dialog.getByLabel(name).check();await finish();
    }
    const editor=view.locator('.cm-content');
    async function edit(value) {
      await view.locator('section.markdown').first().dblclick();
      await editor.press('ControlOrMeta+a');await page.keyboard.insertText(value);await editor.press('Escape');
    }
    const review=view.getByRole('button',{name:'Review changes',exact:true});
    const panel=view.getByRole('dialog',{name:'Review changes'});
    const save=view.getByRole('button',{name:'Save',exact:true});
    return {page,view,options,dialog,finish,enable,editor,edit,review,panel,save};
  }
  async function draftPair(name) {
    const file=join(home,name+'.ipynb');
    await writeFile(file,original);
    const {binding}=(await call('list_drafts',{},file)).structuredContent;
    const ids=[];
    for(const value of ['Draft A','Draft B']) {
      const {id}=(await call('store_draft',{binding,etag:'v1',base:createHash('sha256').update(original).digest('hex'),
        text:original.replace('Original',value)},file)).structuredContent;
      ids.push(id);
    }
    const bytes=id=>readFile(join(home,'.codex-jupyter-viewer','drafts',binding,id+'.json'));
    const before=await Promise.all(ids.map(bytes));
    const tab=await open(original,'v1',false,true,'',{path:file});
    async function check(deleted=false) {
      const {entries}=(await call('list_drafts',{},file)).structuredContent;
      assert.deepEqual(entries.map(e=>e.id).sort(),ids.slice(deleted?1:0).sort());
      if(deleted)await assert.rejects(bytes(ids[0]),{code:'ENOENT'});
      for(const {id} of entries)assert.deepEqual(await bytes(id),before[ids.indexOf(id)]);
      assert.equal(await readFile(file,'utf8'),original);
      assert.deepEqual(await tab.page.evaluate(()=>[window.writes,window.tools.filter(n=>['delete_draft','store_draft','run_cell'].includes(n))]),
        [[],deleted?['delete_draft']:[]]);
    }
    return {...tab,ids,check};
  }
  for(const zh of [false,true])await t.test('draft deletion requires an independent action in '+(zh?'Chinese':'English'),async()=>{
    const {page,view,edit,ids,check}=await draftPair(zh?'中文':'English');
    if(zh)await view.getByLabel('切换到中文').click();
    await edit('Still editing');
    await page.setViewportSize({width:320,height:600});
    const dialog=view.locator('dialog.saving'),pick=dialog.locator('select');
    const button=name=>dialog.getByRole('button',{name,exact:true});
    const start=button(zh?'删除草稿':'Delete draft'),confirm=button(zh?'确认删除草稿':'Confirm draft deletion');
    const cancel=button(zh?'取消':'Cancel');
    const focused=locator=>locator.evaluate(el=>el===document.activeElement);
    const choose=async id=>{
      await pick.selectOption(id);await start.waitFor();
      assert.ok(await start.isEnabled());
      assert.equal(await confirm.count(),0);
    };
    const openDraft=async()=>{
      await view.getByRole('button',{name:zh?'保存选项':'Save options',exact:true}).click();
      await choose(ids[0]);
    };
    await openDraft();
    for(const key of ['Enter','Space']) {
      await start.focus();
      await page.keyboard.down(key);await page.keyboard.down(key);await page.keyboard.down(key);
      await page.keyboard.up(key);
      await cancel.waitFor();
      assert.ok(await focused(cancel));
      await check();
      await page.keyboard.press('Enter');
      await start.waitFor({state:'attached'});assert.ok(await start.isEnabled());
    }
    await start.scrollIntoViewIfNeeded();
    const pos=await start.boundingBox();
    const x=pos.x+pos.width/2,y=pos.y+pos.height/2;
    await page.mouse.dblclick(x,y);
    await page.mouse.click(x,y);
    await confirm.waitFor();
    assert.deepEqual(await start.boundingBox(),pos);
    assert.ok(await start.isDisabled()&&await focused(cancel));
    assert.ok((await dialog.getByRole('group').innerText()).includes(ids[0].slice(0,6)));
    assert.ok(await confirm.evaluate(el=>{
      const bounds=el.parentElement.getBoundingClientRect(),button=el.getBoundingClientRect();
      return button.top>=bounds.top&&button.bottom<=bounds.bottom&&button.right<=bounds.right;
    }));
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await button(zh?'确认删除':'Delete cell').count(),0);
    await check();
    await choose(ids[1]);await start.click();await cancel.waitFor();
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    await openDraft();await start.click();await cancel.waitFor();await check();
    await page.keyboard.press('Tab');assert.ok(await focused(confirm));
    await page.keyboard.press('Enter');
    await pick.locator('option[value="'+ids[0]+'"]').waitFor({state:'detached'});
    await check(true);
    await button(zh?'完成':'Done').click();
    await view.getByText('Still editing',{exact:true}).waitFor();
    await page.close();
  });
  for(const mode of ['cancel','switch draft','close','switch file','revoked','reused version','wrong file','new version'])
    await t.test('draft deletion rechecks access and selection: '+mode,async()=>{
      const {page,view,options,dialog,ids,check,finish}=await draftPair(mode);
      await options.click();
      const pick=dialog.locator('select');
      await pick.selectOption(ids[0]);
      await dialog.getByText('Delete draft',{exact:true}).click();
      await page.evaluate(({mode,original})=>{
        window.holdRead=true;
        if(mode==='revoked')window.writable=false;
        if(mode==='reused version')window.external(' '+original,'v1');
        if(mode==='wrong file')window.disk={uri:'host-resource://other'};
        if(mode==='new version')window.external(original,'v2');
      },{mode,original});
      await dialog.getByText('Confirm draft deletion',{exact:true}).click();
      await page.waitForFunction(()=>window.releaseRead);
      await page.evaluate(()=>window.holdRead=false);
      if(mode==='cancel')await dialog.getByText('Cancel',{exact:true}).click();
      if(mode==='switch draft')await pick.selectOption(ids[1]);
      if(mode==='close'){await finish();await dialog.waitFor({state:'hidden'});await options.click();await pick.selectOption(ids[0]);}
      if(mode==='switch file'){
        await page.evaluate(raw=>{window.external(raw,'v2');window.loadFile();},original.replace('Original','Another file'));
        await view.getByText('Another file',{exact:true}).waitFor();
      }
      await page.evaluate(()=>window.releaseRead());
      if(['revoked','reused version','wrong file','new version'].includes(mode)){
        await dialog.getByRole('alert').waitFor();
        assert.equal(await dialog.locator('select,textarea').count(),0);
      }else if(mode!=='switch file'){
        await dialog.getByText('Restore to editor',{exact:true}).waitFor();
        assert.equal(await dialog.getByText('Confirm draft deletion').count(),0);
      }
      await view.locator('body').evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      await check();await page.close();
    });
  await t.test('opt-in local recovery across tabs, mismatched bases, cleanup and disabled storage',async()=>{
    const one=await open();
    await one.edit('First tab');
    await one.page.waitForTimeout(2100);
    assert.deepEqual(await drafts(),[]);
    assert.deepEqual(await one.page.evaluate(()=>window.writes),[]);
    await one.enable('Keep local drafts');
    await one.view.getByText(/Draft stored locally/).waitFor();
    await one.page.close();
    const other=await open();
    await other.enable('Keep local drafts');await other.edit('Second tab');
    await other.view.getByText(/Draft stored locally/).waitFor();
    assert.equal((await drafts()).length,2);
    for(const mismatch of [await open(original,'v2'),await open(original.replace('Original','Changed'))]){
      await mismatch.options.click();
      await mismatch.dialog.getByLabel('Local drafts',{exact:true}).selectOption({index:2});
      await mismatch.dialog.getByText(/File version changed/).waitFor();
      assert.match(await mismatch.dialog.getByLabel('Draft contents').inputValue(),/First tab/);
      assert.equal(await mismatch.dialog.getByText('Restore to editor').count(),0);
      await mismatch.page.close();
    }
    const reopened=await open();
    await reopened.options.click();
    await reopened.dialog.getByLabel('Local drafts',{exact:true}).selectOption({index:2});
    const recover=reopened.dialog.getByText('Restore to editor');
    await recover.waitFor();
    if (process.env.SAVING_SCREENSHOT) {
      await reopened.page.mouse.move(0,0);
      await reopened.dialog.screenshot({path:process.env.SAVING_SCREENSHOT});
    }
    await recover.click();
    await reopened.view.getByText('First tab').waitFor();
    assert.deepEqual(await reopened.page.evaluate(()=>window.writes),[]);
    await reopened.view.getByRole('button',{name:'Save',exact:true}).click();
    await reopened.view.getByText('Saved',{exact:true}).waitFor();
    assert.equal((await drafts()).length,1);
    await other.view.getByText('Discard and reload',{exact:true}).click();
    await other.view.getByText('Discard changes',{exact:true}).click();
    await other.view.getByText('Original',{exact:true}).waitFor();
    assert.equal((await drafts()).length,0);
    const disabled=await open(original,'v1',true);
    await disabled.options.click();
    await disabled.dialog.getByText(/storage unavailable/).waitFor();
    assert.ok(await disabled.dialog.getByLabel('Keep local drafts').isDisabled());
    await disabled.finish();await disabled.edit('Manual');
    await disabled.view.getByRole('button',{name:'Save',exact:true}).click();
    await disabled.view.getByText('Saved',{exact:true}).waitFor();
    assert.equal(await readFile(path,'utf8'),original);
  });
  await t.test('repeated local changes replace snapshots, and autosave retires the last one',async()=>{
    const {page,view,enable,edit,options,dialog,finish}=await open();
    await enable('Keep local drafts');
    await edit('Draft 1');await view.getByText(/Draft stored locally/).waitFor();
    const [first]=await drafts();
    await edit('Draft 2');await view.getByText(/Draft stored locally/).waitFor();
    await options.click();
    await dialog.getByLabel('Local drafts',{exact:true}).selectOption({index:1});
    assert.match(await dialog.getByLabel('Draft contents').inputValue(),/Draft 2/);
    const remaining=await drafts();
    assert.equal(remaining.length,1);assert.notEqual(first.id,remaining[0].id);
    await dialog.getByLabel('Autosave this notebook').check();await finish();
    await view.getByText('Autosave · Saved',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),1);
    assert.deepEqual(await drafts(),[]);
    await page.close();
  });
  await t.test('autosave debounces, cancels on undo, serializes writes and stops after conflict',async()=>{
    const {page,view,enable,edit,dialog,options}=await open();
    await enable('Autosave this notebook');
    await edit('Undo');
    await view.getByRole('button',{name:'Undo',exact:true}).click();
    await page.waitForTimeout(2150);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.evaluate(()=>window.delay=true);
    await edit('Burst');await edit('First');
    await page.waitForFunction(()=>window.resume);
    await edit('Second');
    await page.waitForTimeout(2100);
    assert.equal(await page.evaluate(()=>window.writes.length),1);
    await page.evaluate(()=>{window.delay=false;window.resume();});
    await page.waitForFunction(()=>window.writes.length===2);
    const entries=await page.evaluate(()=>window.writes);
    assert.deepEqual(entries.map(e=>e.ifMatch),['v1','v2']);
    assert.deepEqual(entries.map(e=>JSON.parse(e.text).cells[0].source),['First','Second']);
    await page.evaluate(()=>window.conflict=true);
    await edit('Conflict');
    await view.getByText(/Save blocked/).waitFor();
    await options.click();
    assert.ok(await dialog.getByLabel('Autosave this notebook').isDisabled());
    assert.ok(!await dialog.getByLabel('Autosave this notebook').isChecked());
    assert.equal(await page.evaluate(()=>window.writes.length),3);
  });
  await t.test('failed autosave returns to manual mode',async()=>{
    const {page,view,enable,edit,options,dialog,finish}=await open();
    await enable('Autosave this notebook');await page.evaluate(()=>window.large=true);
    await edit('Still here');await view.getByText(/host limit/).waitFor();
    await options.click();
    assert.ok(!await dialog.getByLabel('Autosave this notebook').isChecked());
    await finish();await page.evaluate(()=>window.large=false);
    await view.getByRole('button',{name:'Save',exact:true}).click();
    await view.getByText('Saved',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),2);
  });
  // Compare the original JSON tokens, never numbers already rounded by the test runner.
  const numbers='[1.0000000000000001,1e-330,9007199254740991.1,90071992547409931234567890,0.25,0.1234567890123456789012345,-0,1.0,2e+1,1e400]';
  const rich='{"nbformat":4,"nbformat_minor":5,"metadata":{"nested":{"n":'+numbers+'}},"ext":'+numbers+',"cells":['+
    '{"id":"a","cell_type":"markdown","metadata":{"n":'+numbers+'},"source":"Original","attachments":{"a.json":{"application/json":'+numbers+'}}},'+
    '{"id":"b","cell_type":"code","metadata":{},"source":"6 * 7","execution_count":1,"outputs":['+
    '{"output_type":"display_data","data":{"text/plain":"42","application/json":'+numbers+'},"metadata":{},"extra":'+numbers+'}]}]}';
  const save=async tab=>{
    await tab.view.getByRole('button',{name:'Save',exact:true}).click();
    await tab.view.getByText('Saved',{exact:true}).waitFor();
    return tab.page.evaluate(()=>window.writes.at(-1).text);
  };
  await t.test('exact numeric tokens survive undo, redo, save, reopen and autosave',async()=>{
    const tab=await open(rich);
    await tab.edit('Edited');
    await tab.view.getByRole('button',{name:'Undo',exact:true}).click();
    await tab.view.getByText('Original',{exact:true}).waitFor();
    await tab.view.getByRole('button',{name:'Redo',exact:true}).click();
    const written=await save(tab);
    assert.equal(written,rich.replace('Original','Edited'));
    await tab.page.close();
    const next=await open(written,'v2');
    await next.enable('Autosave this notebook');await next.edit('Automatic');
    await next.view.getByText('Autosave · Saved',{exact:true}).waitFor();
    assert.deepEqual(await next.page.evaluate(()=>window.writes.map(w=>w.text)),[rich.replace('Original','Automatic')]);
    await next.page.close();
  });
  await t.test('format checks and execution labels handle noncanonical numeric tokens',async()=>{
    const text=rich.replace('"nbformat":4','"nbformat":4.0').replace('"nbformat_minor":5','"nbformat_minor":5e0')
      .replace('"execution_count":1','"execution_count":1.0');
    const tab=await open(text);
    assert.equal(await tab.view.locator('.count').textContent(),'[1.0]');
    await tab.edit('Changed');
    assert.equal(await save(tab),text.replace('Original','Changed'));
    await tab.page.close();
  });
  await t.test('draft storage and restoration preserve numeric tokens without writing the original',async()=>{
    const tab=await open(rich);
    await tab.enable('Keep local drafts');await tab.edit('Recovered');
    await tab.view.getByText(/Draft stored locally/).waitFor();
    const {binding,entries:[{id}]}=(await call('list_drafts')).structuredContent;
    const snapshot=(await call('read_draft',{binding,id})).structuredContent;
    assert.equal(await tab.page.evaluate(()=>window.writes.length),0);
    await tab.page.close();
    const next=await open(rich);
    await next.options.click();
    await next.dialog.getByLabel('Local drafts',{exact:true}).selectOption(id);
    await next.dialog.getByText('Restore to editor').click();
    await next.view.getByText('Recovered',{exact:true}).waitFor();
    assert.equal(await next.page.evaluate(()=>window.writes.length),0);
    const written=await save(next);
    assert.deepEqual([snapshot.text,written],Array(2).fill(rich.replace('Original','Recovered')));
    await next.page.close();
  });
  for (const fault of ['raw','source','broken','ignored','rounded','throws']) await t.test('numeric protection with unavailable or unreliable '+fault,async()=>{
    const risk=original.replace('"metadata":{}','"metadata":{"n":1e-330}');
    const tab=await open(risk,'v1',false,true,fault);
    assert.ok(await tab.view.getByText('Read only',{exact:true}).isVisible());
    await tab.view.getByRole('alert').getByText(/number precision.*original/i).waitFor();
    assert.ok(await tab.view.getByRole('button',{name:'Save',exact:true}).isDisabled());
    assert.equal(await tab.options.count(),0);
    await tab.page.keyboard.press('ControlOrMeta+s');
    assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
    await tab.page.close();
    const safe=original.replace('"metadata":{}','"metadata":{"n":0.25,"s":'+JSON.stringify('"-0 \\ 1e-330')+'}');
    const normal=await open(safe,'v1',false,true,fault);
    await normal.edit('Safe');
    assert.equal(await save(normal),safe.replace('Original','Safe'));
    await normal.page.close();
  });
  await t.test('a risky draft stays available for copying but cannot enter a writable document',async()=>{
    const {binding}=(await call('list_drafts')).structuredContent;
    const base=createHash('sha256').update(original).digest('hex');
    const {id}=(await call('store_draft',{binding,etag:'v1',base,text:rich})).structuredContent;
    const tab=await open(original,'v1',false,true,'source');
    await tab.options.click();
    await tab.dialog.getByLabel('Local drafts',{exact:true}).selectOption(id);
    await tab.dialog.getByText('Restore to editor').click();
    await tab.dialog.getByRole('alert').filter({hasText:/number precision/i}).waitFor();
    assert.equal(await tab.dialog.getByLabel('Draft contents').inputValue(),rich);
    assert.ok((await drafts()).some(entry=>entry.id===id));
    await tab.finish();
    assert.ok(await tab.view.getByRole('button',{name:'Save',exact:true}).isDisabled());
    assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
    await tab.page.close();
  });
  const blob=text=>({blob:Buffer.from(text).toString('base64')});
  const other=rich.replace('Original','OTHER_NOTEBOOK');
  const wrong={uri:'host-resource://foreign',text:other};
  const checkRejected=async({view,page})=>{
    assert.equal(await view.locator('section,header,dialog,.cm-content').count(),0);
    const notice=await view.getByRole('status').innerText();
    assert.match(notice,/reopen/i);
    assert.doesNotMatch(notice,/OTHER_NOTEBOOK|host-resource|Original/);
    await page.keyboard.press('ControlOrMeta+s');await page.keyboard.press('Control+Enter');
    assert.deepEqual(await page.evaluate(()=>[window.writes,window.draftCalls]),[[],[]]);
  };
  await t.test('reject mismatched, multiple or ambiguous resources before mounting a notebook',async()=>{
    for(const payload of [wrong,{uri:wrong.uri,...blob(other)},[],[{text:rich},wrong],[wrong,{text:rich}],
      [{text:rich},{text:rich}],{}, {uri:null,text:other},{text:rich,...blob(rich)},{...blob(rich),text:rich},
      {text:rich,...blob(other)},{...blob(other),text:rich},{text:rich,blob:null},{...blob(other),text:123}]){
      const tab=await open(original,'v1',false,true,'',{invalid:true,payload});
      try {
        await checkRejected(tab);
        assert.deepEqual(await tab.page.evaluate(()=>window.tools),[]);
      } finally {await tab.page.close();}
    }
  });
  await t.test('standard reads stay read-only and validate the same identity and representation',async()=>{
    for(const payload of [{text:rich},blob(rich),wrong,{text:rich,...blob(other)}]){
      const invalid=payload===wrong||('text' in payload && 'blob' in payload);
      const tab=await open(original,'v1',false,true,'',{invalid,payload,noResource:true});
      assert.equal(await tab.page.evaluate(()=>window.reads.some(p=>p._meta?.['openai/resource'])),false);
      if(invalid)await checkRejected(tab);
      else {
        await tab.view.getByText('Read only',{exact:true}).waitFor();
        await tab.view.getByText('Original',{exact:true}).waitFor();
        assert.equal(await tab.options.count(),0);
      }
      await tab.page.close();
    }
  });
  await t.test('a late resource cannot replace a newer rejection, and a fresh open can recover',async()=>{
    const tab=await open();
    const {page,view}=tab;
    await page.evaluate(text=>{window.payload={text};window.holdRead=true;window.loadFile();},other);
    await page.waitForFunction(()=>window.releaseRead);
    await page.evaluate(bad=>{window.holdRead=false;window.payload=bad;window.loadFile();},wrong);
    await view.getByText(/reopen/i).waitFor();
    await page.evaluate(()=>window.releaseRead());
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await checkRejected(tab);
    await page.evaluate(()=>{window.payload=undefined;window.loadFile();});
    await view.getByText('Original',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>window.reads.every(p=>p._meta?.['openai/resource']?.representation==='text')));
    await page.close();
  });
  await t.test('ordinary blob editing preserves the UTF-8 signature and exact numbers',async()=>{
    const raw='\uFEFF'+rich.replace('Original','原文 🧪');
    const tab=await open(raw,'v1',false,true,'',{payload:blob(raw)});
    await tab.view.getByText('原文 🧪',{exact:true}).waitFor();
    await tab.edit('Edited');
    assert.equal(await save(tab),raw.replace('原文 🧪','Edited'));
    await tab.page.close();
  });
  await t.test('precision-only read mode exposes existing drafts on demand without mutations',async t=>{
    const source=await open(rich);
    await source.enable('Keep local drafts');await source.edit('Keep exact numbers');
    await source.view.getByText(/Draft stored locally/).waitFor();
    const {binding,entries}=(await call('list_drafts')).structuredContent;
    const id=entries[0].id;
    const expected=rich.replace('Original','Keep exact numbers');
    assert.equal((await call('read_draft',{binding,id})).structuredContent.text,expected);
    assert.deepEqual(await source.page.evaluate(()=>window.writes),[]);
    await source.page.close();

    const limited=async(host={},etag='v1')=>{
      const tab=await open(rich,etag,false,host.writable!==false,'raw',host);
      const {view,page}=tab;
      await view.getByRole('alert').getByText(/number precision/i).waitFor();
      assert.equal(await tab.options.count(),0);
      assert.deepEqual(await page.evaluate(()=>window.draftCalls),[]);
      await view.locator('body').evaluate(()=>{
        window.copies=[];
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copies.push(text)}});
      });
      const button=view.getByRole('button',{name:'View local drafts'});
      const panel=view.getByRole('dialog',{name:'View local drafts'});
      return {...tab,reviewPanel:tab.panel,button,panel,select:()=>panel.getByLabel('Local drafts',{exact:true}).selectOption(id),
        preview:panel.getByLabel('Draft contents'),copy:panel.getByRole('button',{name:'Copy draft'})};
    };
    const check=async tab=>{
      assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
      assert.deepEqual(await drafts(),entries);
      assert.equal((await call('read_draft',{binding,id})).structuredContent.text,expected);
      await tab.page.close();
    };
    const tab=await limited();
    assert.equal(await tab.button.count(),1);
    await tab.review.press('Enter');
    await tab.reviewPanel.getByText(/Disk matches/).waitFor();
    assert.equal(await tab.reviewPanel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await tab.page.keyboard.press('Escape');
    assert.deepEqual(await tab.page.evaluate(()=>window.draftCalls),[]);
    await tab.button.press('Enter');
    await tab.panel.getByLabel('Local drafts',{exact:true}).waitFor();
    assert.deepEqual(await tab.page.evaluate(()=>window.draftCalls),['list_drafts']);
    await tab.select();
    assert.equal(await tab.preview.inputValue(),expected);
    assert.ok(await tab.preview.evaluate(el=>el.readOnly));
    assert.equal(await tab.panel.locator('input').count(),0);
    assert.equal(await tab.panel.getByText(/Restore to editor|Delete draft/).count(),0);
    assert.equal(await tab.panel.getByText('Confirm draft deletion',{exact:true}).count(),0);
    assert.deepEqual(await tab.preview.evaluate(()=>window.copies),[]);
    await tab.copy.click();await tab.panel.getByText('Copied',{exact:true}).waitFor();
    assert.deepEqual(await tab.preview.evaluate(()=>window.copies),[expected]);
    await tab.preview.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
    await tab.copy.click();await tab.panel.getByText(/Clipboard unavailable/).waitFor();
    assert.equal(await tab.preview.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),expected);
    assert.equal(await tab.panel.getByText('Copied',{exact:true}).count(),0);
    await tab.page.keyboard.press('Escape');
    await tab.view.locator('section.markdown').first().dblclick();
    assert.equal(await tab.editor.count(),0);
    await tab.page.keyboard.press('ControlOrMeta+s');
    assert.deepEqual(await tab.page.evaluate(()=>window.draftCalls),['list_drafts','read_draft']);
    await check(tab);

    const changed=blob(rich.replace('1e-330','0'));
    for(const [stage,payload] of [
      ['list',changed],['preview',changed],['copy',changed],['text',{text:rich+' '}],
      ['signature',blob('\uFEFF'+rich)],['invalid UTF-8',{blob:'/w=='}],['invalid base64',{blob:'!'}],
      ['late-en',changed],['late-zh',changed],['same',blob(rich)],
      ['list-mixed',{text:rich,...changed}],['preview-mixed',{...changed,text:rich}],
      ['late-mixed',{text:rich,...blob(rich)}],['copy-mixed',{...blob(rich),text:rich}],
      ['copy-malformed',{text:rich,blob:'!'}],['copy-multiple',[{text:rich},wrong]]
    ])await t.test('check draft resource at '+stage,async()=>{
      const late=stage.startsWith('late-'),zh=stage==='late-zh';
      const item=await limited({payload:late?{text:rich}:blob(rich)});
      const {page,view}=item;
      if(zh)await view.getByLabel('切换到中文').click();
      const panel=view.locator('dialog.saving');
      const change=()=>page.evaluate(value=>window.payload=value,payload);
      const action=stage.split('-')[0];
      if(action==='list')await change();
      if(late)await page.evaluate(()=>window.hold='read_draft');
      await view.getByRole('button',{name:zh?'查看本机草稿':'View local drafts'}).click();
      if(action!=='list'){
        await panel.locator('select').waitFor();
        if(action==='preview')await change();
        await panel.locator('select').selectOption(id);
        if(late){
          await page.waitForFunction(()=>window.releaseDraft);
          await change();await page.evaluate(()=>window.releaseDraft());
        } else if(action!=='preview'){
          assert.equal(await item.preview.inputValue(),expected);
          await change();await item.copy.click();
        }
      }
      if(stage==='same'){
        await panel.getByText('Copied',{exact:true}).waitFor();
        assert.deepEqual(await view.locator('body').evaluate(()=>window.copies),[expected]);
      } else {
        await panel.getByRole('alert').filter({hasText:zh?/无法确认文件权限/:/Could not verify file/}).waitFor();
        assert.equal(await panel.locator('textarea,select').count(),0);
        assert.equal(await panel.getByRole('button',{name:/Copy draft|复制草稿/}).count(),0);
        assert.deepEqual(await view.locator('body').evaluate(()=>window.copies),[]);
      }
      assert.deepEqual(await page.evaluate(()=>window.draftCalls),
        action==='list'?[]:action==='preview'?['list_drafts']:['list_drafts','read_draft']);
      await check(item);
    });

    for(const opts of [{writable:false},{noResource:true},{noVersion:true}]){
      const denied=await limited(opts,opts.noVersion?null:'v1');
      assert.equal(await denied.button.count(),0);
      assert.equal(await denied.view.getByText(/^This host cannot preserve number precision\./).count(),1);
      await denied.page.evaluate(()=>{window.writable=true;window.changedVersion=true;});
      await denied.review.click();
      await denied.reviewPanel.getByText(/File changed on disk/).waitFor();
      await denied.page.keyboard.press('Escape');
      assert.equal(await denied.button.count(),0);
      assert.deepEqual(await denied.page.evaluate(()=>window.draftCalls),[]);
      await check(denied);
    }
    for(const reason of ['revoked','reuse','invalid-revoked']){
      const locked=await limited();
      await locked.page.evaluate(({reason,rich})=>{
        if(reason==='revoked')window.writable=false;
        else if(reason==='invalid-revoked'){window.writable=false;window.external('{','v2');}
        else window.external(rich.replace('1e-330','0'),'v1');
      },{reason,rich});
      await locked.review.click();
      await locked.reviewPanel.getByText(reason==='invalid-revoked'?/Cannot verify/:/File changed on disk/).waitFor();
      await locked.page.keyboard.press('Escape');
      await locked.page.evaluate(rich=>{window.writable=true;window.external(rich,'v1');},rich);
      await locked.review.click();await locked.reviewPanel.getByText(/Disk matches/).waitFor();
      await locked.page.keyboard.press('Escape');
      assert.equal(await locked.button.count(),0);
      assert.deepEqual(await locked.page.evaluate(()=>window.draftCalls),[]);
      await check(locked);
    }
    const pending=await limited();
    await pending.page.evaluate(()=>{window.holdRead=true;window.writable=false;});
    await pending.review.click();
    await pending.page.waitForFunction(()=>window.releaseRead);
    await pending.page.keyboard.press('Escape');
    await pending.page.evaluate(()=>{window.holdRead=false;window.writable=true;});
    await pending.button.click();await pending.select();
    assert.equal(await pending.preview.inputValue(),expected);
    await pending.page.evaluate(()=>window.releaseRead());
    await pending.panel.getByRole('alert').waitFor();
    assert.equal(await pending.panel.locator('select,textarea').count(),0);
    assert.equal(await pending.copy.count(),0);
    assert.deepEqual(await pending.view.locator('body').evaluate(()=>window.copies),[]);
    await check(pending);
    await mkdir(join(home,'other'));
    const other=join(home,'other','notes.ipynb');await writeFile(other,rich);
    const isolated=await limited({path:other});
    await isolated.button.click();
    await isolated.panel.getByText(/No local drafts/).waitFor();
    assert.equal(await isolated.panel.locator('select,textarea').count(),0);
    await check(isolated);

    for(const stage of ['list_drafts','read_draft','copy','version','switch']){
      const late=await limited();
      await late.page.evaluate(stage=>window.hold=stage==='switch'?'read_draft':stage,stage);
      await late.button.click();
      if(stage!=='list_drafts')await late.select();
      if(stage==='copy' || stage==='version'){
        assert.equal(await late.preview.inputValue(),expected);
        await late.page.evaluate(stage=>{
          if(stage==='copy')window.writable=false;
          else window.changedVersion=true;
        },stage);
        await late.copy.click();
      } else {
        await late.page.waitForFunction(()=>window.releaseDraft);
        await late.page.evaluate(stage=>{
          window.writable=false;
          if(stage==='switch')window.loadFile();
        },stage);
        if(stage==='switch')await late.button.waitFor({state:'detached'});
        await late.page.evaluate(()=>window.releaseDraft());
      }
      if(stage!=='switch')await late.panel.getByRole('alert').waitFor();
      assert.equal(await late.view.locator('dialog.saving select,dialog.saving textarea').count(),0);
      assert.deepEqual(await late.view.locator('body').evaluate(()=>window.copies),[]);
      await check(late);
    }
  });
  async function discard(tab) {
    await tab.view.getByText('Discard and reload',{exact:true}).click();
    await tab.view.getByText('Discard changes',{exact:true}).click();
  }
  async function recovery(tab,source,text) {
    const {page,view}=tab;
    await view.getByRole('alert').filter({hasText:/Reload failed.*unsaved/}).waitFor();
    assert.equal(await view.locator('section').first().locator('pre').textContent(),source);
    assert.equal(await view.locator('header,dialog,.cm-content,.cell-tools').count(),0);
    assert.doesNotMatch(await view.locator('body').innerText(),/OTHER_NOTEBOOK|host-resource/);
    const full=view.getByLabel('Full notebook text');
    await view.locator('summary').click();
    assert.ok(await full.evaluate(el=>el.readOnly));
    await full.press('ControlOrMeta+a');
    assert.equal(await full.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),text);
    await view.locator('section pre').first().dblclick();
    await page.keyboard.press('ControlOrMeta+s');await page.keyboard.press('Shift+Enter');
    assert.equal(await view.locator('.cm-content').count(),0);
    assert.deepEqual(await page.evaluate(()=>[window.writes,window.draftCalls,window.tools]),[[],[],[]]);
  }
  await t.test('discard does not delete the local draft before a valid reload',async()=>{
    const tab=await open();
    await tab.enable('Keep local drafts');await tab.edit('Preserve this draft');
    await tab.view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await tab.page.evaluate(value=>{window.payload=value;window.draftCalls=[];window.tools=[];},wrong);
    await discard(tab);
    await recovery(tab,'Preserve this draft',original.replace('Original','Preserve this draft'));
    assert.deepEqual(await drafts(),before);
    await tab.page.evaluate(()=>{window.payload=undefined;window.holdRead=true;});
    await tab.view.getByRole('button',{name:/Retry and discard/}).evaluate(b=>{b.click();b.click();});
    await tab.page.waitForFunction(()=>window.releaseRead);
    assert.deepEqual(await drafts(),before);
    await tab.page.evaluate(()=>window.releaseRead());
    await tab.view.getByText('Original',{exact:true}).waitFor();
    assert.deepEqual(await tab.page.evaluate(()=>[window.reads.length,window.draftCalls,window.writes]),[3,['delete_draft'],[]]);
    assert.deepEqual(await drafts(),before.slice(1));
    await tab.page.close();
  });
  const latest='x = 222 # 未保存甲-只有本次';
  for(const [kind,payload] of [
    ['wrong URI',wrong],['mixed',{blob:blob(other).blob,text:rich}],['multiple',[{text:rich},wrong]],
    ['bad encoding',{blob:'%%'}],['bad JSON',{text:'{'}],['reused version',{text:other}],
    ['revoked',{text:rich,_meta:{'openai/resource':{etag:'v2',writable:false}}}],
    ['missing version',{text:rich,_meta:{'openai/resource':{writable:true}}}]
  ]) await t.test('failed reload keeps the latest unsaved content without drafts: '+kind,async()=>{
    const tab=await open(rich);
    const before=await drafts();
    await tab.edit(latest);
    await tab.page.evaluate(value=>{window.payload=value;window.tools=[];},payload);
    await discard(tab);
    await recovery(tab,latest,rich.replace('Original',latest));
    assert.deepEqual(await drafts(),before);
    assert.equal(await tab.page.evaluate(()=>window.reads.length),2);
    await tab.page.close();
  });
  await t.test('cancel keeps editing, a late reload cannot replace newer input or clear another draft',async()=>{
    const tab=await open();
    const {page,view}=tab;
    await tab.enable('Keep local drafts');await tab.edit('Earlier');
    await view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await tab.options.click();await tab.dialog.getByLabel('Keep local drafts').uncheck();await tab.finish();
    await tab.edit('Cancel this discard');
    await view.getByText('Discard and reload',{exact:true}).click();
    await view.getByText('Cancel',{exact:true}).click();
    await view.getByText('Cancel this discard',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.reads.length),1);
    await tab.enable('Autosave this notebook');await tab.edit(latest);
    await page.evaluate(()=>{window.tools=[];window.draftCalls=[];window.holdRead=true;});
    await discard(tab);await page.waitForFunction(()=>window.releaseRead);
    await page.evaluate(()=>window.loadFile());
    await view.getByText(/Reload failed/).waitFor();
    await page.evaluate(()=>{window.holdRead=false;window.releaseRead();});
    await page.waitForTimeout(2200);
    await recovery(tab,latest,original.replace('Original',latest));
    assert.deepEqual(await drafts(),before);
    assert.equal(await page.evaluate(()=>window.reads.length),2);
    await page.evaluate(value=>{window.changedVersion=true;window.payload=value;},blob(rich));
    await view.getByRole('button',{name:/Retry and discard/}).click();
    await view.getByText('Original',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.draftCalls),['delete_draft']);
    assert.deepEqual(await drafts(),before.slice(1));
    await page.close();
  });
  await t.test('review waits for an outstanding save, compares its exact baseline and keeps newer typing',async()=>{
    const {page,view,save,edit,review,panel}=await open();
    await edit('First saved');
    await page.evaluate(()=>window.delay=true);
    await save.click();
    await page.waitForFunction(()=>window.resume);
    await edit('Current unsaved');
    await review.press('Enter');
    await panel.getByText(/Waiting for the current save/).waitFor();
    assert.equal(await page.evaluate(()=>window.reads.length),1);
    await page.evaluate(()=>{window.delay=false;window.resume();});
    await panel.getByText(/Disk matches/).waitFor();
    await panel.getByText('Last saved',{exact:true}).click();
    assert.deepEqual(await panel.locator('pre').allTextContents(),['Current unsaved','First saved','First saved']);
    await page.keyboard.press('ControlOrMeta+s');
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});
    assert.ok(await review.evaluate(b=>b===document.activeElement));
    assert.deepEqual(await page.evaluate(()=>window.writes.map(x=>x.ifMatch)),['v1']);
    await view.getByText('Unsaved',{exact:true}).waitFor();
    await save.click();await view.getByText('Saved',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.writes.map(x=>x.ifMatch)),['v1','v2']);
    await page.close();
  });
  await t.test('conflict review is text only, bilingual, keyboard accessible and never overwrites',async()=>{
    const {page,view,save,edit,panel}=await open();
    await edit('Keep local notes');
    const unsafe='<img src="https://invalid.test/x" onerror="window.hit=1">';
    await page.evaluate(text=>{window.conflict=true;window.disk={text};},original.replace('Original',JSON.stringify(unsafe).slice(1,-1)));
    await save.click();
    const entry=view.getByRole('button',{name:'Review disk changes'});
    await entry.press('Enter');
    await panel.getByText('Conflict',{exact:true}).waitFor();
    assert.deepEqual(await panel.locator('.review-pair pre').allTextContents(),['Keep local notes',unsafe]);
    assert.equal(await panel.locator('img,script,a').count(),0);
    assert.equal(await panel.locator('.review-pair').evaluate(el=>el.children[0].offsetTop===el.children[1].offsetTop),true);
    await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});
    assert.ok(await entry.evaluate(b=>b===document.activeElement));
    await page.setViewportSize({width:360,height:720});
    await view.getByLabel('切换到中文').click();
    await view.getByRole('button',{name:'审阅磁盘修改'}).press('Enter');
    const zh=view.getByRole('dialog',{name:'审阅修改'});
    await zh.getByText('冲突',{exact:true}).waitFor();
    assert.ok(await zh.locator('.review-pair').evaluate(el=>el.children[0].offsetTop<el.children[1].offsetTop));
    assert.ok(await zh.evaluate(d=>d.scrollWidth<=d.clientWidth&&document.body.scrollWidth<=innerWidth));
    await zh.getByText('取消',{exact:true}).press('Enter');
    await view.getByText('Keep local notes').waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),1);
    assert.deepEqual(await page.evaluate(()=>window.tools.filter(c=>c!=='list_project_files')),[]);
    assert.ok(await view.getByRole('button',{name:'保存',exact:true}).isDisabled());
    await page.close();
  });
  await t.test('review pauses autosave before debounce and preserves a restored draft after permission loss',async()=>{
    const first=await open();
    await first.enable('Keep local drafts');await first.edit('Recovered');
    await first.view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await first.page.close();
    const {page,view,editor,options,dialog,finish,enable,save,review,panel}=await open();
    await options.click();
    await dialog.getByLabel('Local drafts',{exact:true}).selectOption({index:1});
    await dialog.getByText('Restore to editor').click();
    await enable('Autosave this notebook');
    await view.locator('section.markdown').first().dblclick();
    await editor.press('End');await page.keyboard.insertText(' with tail');
    await page.evaluate(text=>window.disk={text,_meta:{'openai/resource':{etag:'v2',writable:false}}},
      original.replace('Original','External edit'));
    await review.press('Enter');
    await panel.getByText(/Read-only review/).waitFor();
    await panel.getByText('Recovered with tail').waitFor();
    await page.waitForTimeout(3050);
    await page.keyboard.press('Escape');
    await view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    await view.getByText('Recovered with tail',{exact:true}).waitFor();
    assert.ok(await save.isDisabled());
    const reads=await page.evaluate(()=>window.draftCalls);
    await options.click();
    assert.equal(await view.getByRole('button',{name:'View local drafts'}).count(),0);
    assert.equal(await dialog.locator('select,textarea').count(),0);
    assert.ok(await dialog.getByLabel('Keep local drafts').isDisabled());
    assert.deepEqual(await page.evaluate(()=>window.draftCalls),reads);
    assert.ok(!await dialog.getByLabel('Autosave this notebook').isChecked());
    assert.ok(await dialog.getByLabel('Autosave this notebook').isDisabled());
    await finish();
    await page.waitForTimeout(3050);
    assert.deepEqual(await drafts(),before);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.close();
  });
  await t.test('review rejects wrong, empty and corrupt reads, ignores cancelled replies and never grants access',async()=>{
    const {page,view,edit,review,panel,save}=await open();
    await edit('Mine');
    for(const disk of [{uri:'host-resource://different'},{text:'{'},{text:'{"nbformat":4,"cells":[{"source":4}]}'},null]){
      // This recovery control uses distinct versions. Reused tokens are tested below.
      await page.evaluate(d=>{
        window.empty=!d;window.disk=d;
        if(d?.text)d._meta={'openai/resource':{writable:true,etag:'bad'+window.reads.length}};
      },disk);
      await review.click();await panel.getByText(/Cannot verify/).waitFor();
      await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
      assert.ok(await save.isDisabled());
    }
    await page.evaluate(text=>{
      window.empty=false;window.holdRead=true;window.disk={text,_meta:{'openai/resource':{writable:true,etag:'old'}}};
    },original.replace('Original','Stale'));
    await review.click();await page.waitForFunction(()=>window.releaseRead);
    await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    await page.evaluate(()=>{window.holdRead=false;window.disk=null;});
    await review.click();await panel.getByText(/Disk matches/).waitFor();
    await page.evaluate(()=>window.releaseRead());
    await panel.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.doesNotMatch(await panel.innerText(),/Stale/);
    await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    assert.ok(await save.isEnabled());
    await view.getByText('Mine',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.close();
    const ro=await open(original,'v1',false,false);
    await ro.page.evaluate(text=>window.disk={text,_meta:{'openai/resource':{writable:true,etag:'new'}}},
      original.replace('Original','Latest'));
    await ro.review.press('Enter');await ro.panel.getByText('Latest').waitFor();
    await ro.page.keyboard.press('Escape');
    assert.ok(await ro.save.isDisabled());
    assert.deepEqual(await ro.page.evaluate(()=>window.writes),[]);
    await ro.page.close();
  });
  await t.test('deletion impact follows the surviving version and updates on recheck in both languages',async()=>{
    const counts=[0,1,2];
    const pair=(id,n)=>[
      {id:id+'F',cell_type:'code',source:'6 * 7',metadata:{},execution_count:n?1:null,
        outputs:Array.from({length:n},(_,i)=>({output_type:'stream',name:'stdout',text:String(i)}))},
      {id:id+'M',cell_type:'markdown',source:'Notes',metadata:{},
        attachments:Object.fromEntries(Array.from({length:n},(_,i)=>[i+'.txt',{'text/plain':'demo'}]))}
    ];
    const book=cells=>JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells});
    const cases=counts.flatMap(from=>counts.map(to=>({from,to})));
    const group=(side,n)=>cases.flatMap(({from,to})=>pair(side+from+to,n(from,to)));
    const saved=book([...group('local',from=>from),...group('disk',from=>from),...pair('bothDeleted',2),...pair('keep',1)]);
    const local=book([...group('local',(_,to)=>to),...pair('keep',2)]);
    const {binding}=(await call('list_drafts')).structuredContent;
    const {id}=(await call('store_draft',{binding,etag:'v1',base:createHash('sha256').update(saved).digest('hex'),text:local})).structuredContent;
    const {page,view,options,dialog}=await open(saved);
    await options.click();
    await dialog.getByLabel('Local drafts',{exact:true}).selectOption(id);
    await dialog.getByText('Restore to editor').click();
    await view.getByText('Unsaved',{exact:true}).waitFor();
    const before=await drafts();
    for(const zh of [false,true]){
      if(zh){
        await page.setViewportSize({width:360,height:720});
        await view.getByLabel('切换到中文').click();
      }
      const panel=view.getByRole('dialog',{name:zh?'审阅修改':'Review changes'});
      for(const pass of [0,1]){
        const text=book([...group('disk',(_,to)=>(to+pass)%3),...pair('keep',1),...pair('added'+pass,2)]);
        await page.evaluate(({text,etag})=>window.disk={text,_meta:{'openai/resource':{etag,writable:true}}},
          {text,etag:'disk'+pass});
        if(pass)await panel.getByRole('button',{name:zh?'重新核对':'Check again'}).press('Enter');
        else await view.getByRole('button',{name:zh?'审阅修改':'Review changes',exact:true}).press('Enter');
        await panel.getByText('added'+pass+'F',{exact:true}).waitFor();
        const impact=await panel.locator('article').evaluateAll(rows=>Object.fromEntries(rows.map(row=>
          [row.querySelector('bdi').textContent,row.querySelector(':scope > p')?.textContent??null])));
        for(const {from,to} of cases)for(const side of ['local','disk']){
          const n=side==='local'?to:(to+pass)%3;
          const version=side==='local'?(zh?'我的编辑':'my edits'):(zh?'磁盘版本':'the disk version');
          const loss=zh?'删除将移除「'+version+'」中的内容':'Deletion would remove content from '+version;
          const key=side+from+to;
          assert.equal(impact[key+'F'],n?loss+' · '+(zh?'输出 ':'Outputs ')+n:null,key+' outputs');
          assert.equal(impact[key+'M'],n?loss+' · '+(zh?'附件 ':'Attachment ')+n:null,key+' attachments');
        }
        for(const key of ['bothDeleted','keep','added'+pass]){
          assert.equal(impact[key+'F'],null);
          assert.equal(impact[key+'M'],null);
        }
        const pick=async(key,side)=>panel.locator('article').filter({hasText:key})
          .locator('.review-choices button').nth(side).press('Enter');
        for(const suffix of ['F','M']){
          await pick('local12'+suffix,1);
          await pick('disk12'+suffix,0);
        }
        const summary=panel.locator('.review-summary');
        const mine=zh?'将从我的编辑中移除或替换':'Removed or replaced in my edits';
        const disk=zh?'将从磁盘版本中移除或替换':'Removed or replaced on disk when saved';
        const two=zh?' · 删除单元格 2':' · Cells removed 2';
        const details=zh?' · 输出 2 · 附件 2':' · Outputs 2 · Attachment 2';
        assert.equal(await summary.locator('div').filter({hasText:mine}).textContent(),mine+two+details);
        // Each side has three unchanged pairs at counts 0, 1, 2. Local-only deletions
        // are already selected, in addition to the pair just chosen above.
        const n=pass?3:5;
        assert.equal(await summary.locator('div').filter({hasText:disk}).textContent(),disk+
          (zh?' · 删除单元格 8 · 输出 '+n+' · 附件 '+n:' · Cells removed 8 · Outputs '+n+' · Attachment '+n));
        assert.ok(await panel.evaluate(d=>d.scrollWidth<=d.clientWidth&&document.body.scrollWidth<=innerWidth));
      }
      await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    }
    assert.deepEqual(await page.evaluate(()=>[window.reads.length,window.writes,
      window.tools.filter(c=>!['list_project_files','list_drafts','read_draft'].includes(c))]),[5,[],[]]);
    assert.deepEqual(await drafts(),before);
    await page.close();
  });
  await t.test('review revalidates twice, applies once, and keeps the latest baseline through undo and redo',async()=>{
    const notebook=(...values)=>JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:
      values.map((source,i)=>({id:'c'+i,cell_type:'markdown',metadata:{},source}))});
    const {page,view,edit,review,panel,save}=await open(notebook('a','b','c'));
    await edit('local');
    const external=(b,v)=>page.evaluate(([text,version])=>window.external(text,version),[notebook('a',b,'disk c'),v]);
    await external('disk b','v2');
    await review.click();
    const apply=panel.getByRole('button',{name:'Apply to editor'});
    const choose=async()=>{
      await panel.getByText('c1',{exact:true}).waitFor();
      assert.ok(await apply.isDisabled());
      await panel.getByRole('button',{name:/Next decision/}).press('Enter');
      const row=i=>panel.locator('article').filter({hasText:'c'+i});
      assert.ok(await row(1).evaluate(el=>el.contains(document.activeElement)));
      await row(1).getByRole('button',{name:'Use disk version'}).press('Enter');
      assert.ok(await apply.isDisabled());
      await row(2).getByRole('button',{name:'Keep my version'}).press('Enter');
      assert.ok(await apply.isEnabled());
    };
    await choose();await external('new b','v3');await apply.click();
    await panel.getByText(/changed again/).waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),0);
    await panel.getByRole('button',{name:'Check again'}).click();
    await choose();await apply.click();await panel.waitFor({state:'hidden'});
    const content=()=>view.locator('section.markdown p').allTextContents();
    assert.deepEqual(await content(),['local','new b','c']);
    await view.getByRole('button',{name:'Undo',exact:true}).click();
    assert.deepEqual(await content(),['local','b','c']);
    await view.getByRole('button',{name:'Redo',exact:true}).click();
    assert.deepEqual(await content(),['local','new b','c']);
    assert.deepEqual(await page.evaluate(()=>[window.reads.length,window.writes]),[5,[]]);
    await save.click();await view.getByText('Saved',{exact:true}).waitFor();
    const writes=await page.evaluate(()=>window.writes);
    assert.deepEqual(writes.map(x=>x.ifMatch),['v3']);
    assert.deepEqual(JSON.parse(writes[0].text),JSON.parse(notebook('local','new b','c')));
    assert.equal(await page.evaluate(()=>window.reads.length),6);
    await page.close();
  });
  await t.test('confirmed top-level fields survive undo and a second disk change blocks saving',async()=>{
    const {page,view,edit,review,panel,save}=await open();
    await edit('keep');
    const rich=original.replace('"metadata":{}','"metadata":{"n":9007199254740993},"custom":true');
    await page.evaluate(text=>window.external(text,'v2'),rich);
    await review.click();
    const apply=panel.getByRole('button',{name:'Apply to editor'});
    await panel.getByText('Notebook changes').waitFor();
    assert.ok(await apply.isDisabled());
    await panel.getByRole('checkbox').check();await apply.click();await panel.waitFor({state:'hidden'});
    await view.getByRole('button',{name:'Undo',exact:true}).click();
    await page.evaluate(()=>window.large=true);
    await save.click();await view.getByText(/host limit/i).waitFor();
    const writes=await page.evaluate(()=>window.writes);
    assert.deepEqual(writes.map(x=>x.ifMatch),['v2']);
    assert.equal(writes[0].text,rich.replace('Original','keep'));
    await page.evaluate(text=>{window.large=false;window.external(text,'v3');},original);
    await save.click();await view.getByRole('button',{name:'Review disk changes'}).waitFor();
    assert.ok(await save.isDisabled());
    assert.equal(await page.evaluate(()=>window.writes.length),1);
    await view.getByText('keep',{exact:true}).waitFor();
    await page.close();
  });
  await t.test('failed discard after review and undo keeps exact disk metadata, edits and version history',async()=>{
    const tab=await open();
    const {page,view,panel}=tab;
    const before=await drafts();
    const reviewed=original.replace('"metadata":{}','"metadata":{"n":1.0000000000000001,"tiny":1e-330},"custom":true');
    await tab.edit(latest);
    await page.evaluate(text=>window.external(text,'v2'),reviewed);
    await tab.review.click();
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button',{name:'Apply to editor'}).click();
    await panel.waitFor({state:'hidden'});
    await view.getByRole('button',{name:'Undo',exact:true}).click();
    await page.evaluate(value=>{window.payload=value;window.tools=[];},wrong);
    await discard(tab);
    await recovery(tab,latest,reviewed.replace('Original',latest));
    await page.evaluate(text=>{window.payload=undefined;window.external(text,'v2');},reviewed.replace('1e-330','0'));
    await view.getByRole('button',{name:/Retry and discard/}).click();
    await view.getByText(/same version ID/).waitFor();
    assert.equal(await view.getByRole('button').count(),0);
    assert.equal(await view.getByLabel('Full notebook text').inputValue(),reviewed.replace('Original',latest));
    assert.deepEqual(await drafts(),before);
    assert.deepEqual(await page.evaluate(()=>[window.writes,window.draftCalls,window.tools]),[[],[],[]]);
    await page.close();
  });
  await t.test('a delayed draft receipt cannot replace or delete earlier snapshots on reload failure',async()=>{
    const tab=await open();
    const {page,view}=tab;
    await tab.enable('Keep local drafts');await tab.edit('Earlier');
    await view.getByText(/Draft stored locally/).waitFor();
    const previous=await drafts();
    await page.evaluate(()=>window.hold='store_draft');
    await tab.edit(latest);
    await page.waitForFunction(()=>window.releaseDraft);
    const pending=await drafts();
    assert.deepEqual(pending.slice(1),previous);
    await page.evaluate(value=>{window.payload=value;window.tools=[];window.draftCalls=[];},wrong);
    await discard(tab);await view.getByText(/Reload failed/).waitFor();
    await page.evaluate(()=>window.releaseDraft());
    await recovery(tab,latest,original.replace('Original',latest));
    assert.deepEqual(await drafts(),pending);
    await page.close();
  });
  await t.test('a cancelled confirmation or revoked write permission cannot apply a selection',async()=>{
    const {page,view,edit,review,panel,save}=await open();
    await edit('unsaved text');
    await page.evaluate(text=>window.external(text,'v2'),original.replace('Original','external'));
    await review.click();
    const select=panel.getByRole('button',{name:'Use disk version'});
    const apply=panel.getByRole('button',{name:'Apply to editor'});
    await select.waitFor();assert.ok(await apply.isDisabled());
    await select.click();await page.evaluate(()=>window.holdRead=true);
    await apply.click();await page.waitForFunction(()=>window.releaseRead);
    await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    await page.evaluate(()=>window.holdRead=false);
    await review.click();await select.click();
    await page.evaluate(()=>{window.releaseRead();window.disk={_meta:{'openai/resource':{etag:'v2',writable:false}}};});
    await apply.click();await panel.getByText(/Read-only review/).waitFor();
    await page.keyboard.press('Escape');
    await view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    await view.getByText('unsaved text',{exact:true}).waitFor();
    assert.ok(await save.isDisabled());
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.close();
  });
  await t.test('the same host version on different bytes cannot authorize a review or a write',async()=>{
    const {page,view,edit,review,panel,save}=await open();
    await edit('keep local');
    await page.evaluate(text=>window.external(text,'v1'),original.replace('Original','different with same tag'));
    await review.click();await panel.getByText(/Read-only review/).waitFor();
    assert.equal(await panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await page.keyboard.press('Escape');
    await view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    assert.ok(await save.isDisabled());
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.close();
  });
  await t.test('a new review cancels an unsent write, and undo after saving requires a fresh manual save',async()=>{
    const {page,view,edit,review,panel,save,enable,options,dialog,finish}=await open();
    await edit('before review');
    await page.evaluate(text=>window.external(text,'v2'),original.replace('Original','from disk'));
    await review.click();
    await panel.getByRole('button',{name:'Use disk version'}).click();
    await panel.getByRole('button',{name:'Apply to editor'}).click();
    await panel.waitFor({state:'hidden'});
    await page.evaluate(()=>window.holdRead=true);
    await save.click();await page.waitForFunction(()=>window.releaseRead);
    await review.click();await panel.getByText(/Waiting for the current save/).waitFor();
    await page.evaluate(()=>{window.holdRead=false;window.releaseRead();});
    await panel.getByText('No changes found.').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    await save.click();await view.getByText('Saved',{exact:true}).waitFor();
    await enable('Autosave this notebook');
    await view.getByRole('button',{name:'Undo',exact:true}).click();
    await view.getByText('before review',{exact:true}).waitFor();
    await options.click();
    const auto=dialog.getByLabel('Autosave this notebook');
    assert.ok(!await auto.isChecked()&&await auto.isDisabled());
    await finish();await save.click();await view.getByText('Saved',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.writes.map(w=>w.ifMatch)),['v2','v3']);
    assert.equal(await page.evaluate(()=>window.reads.length),7);
    await page.close();
  });
  await t.test('reopening a merged draft uses the reviewed disk version and leaves the recovered draft intact',async()=>{
    const {binding}=(await call('list_drafts')).structuredContent;
    const local=original.replace('Original','Recovered notes');
    const disk=original.replace('Original','New disk notes');
    const {id}=(await call('store_draft',{binding,etag:'v1',
      base:createHash('sha256').update(original).digest('hex'),text:local})).structuredContent;
    const before=await drafts();
    const a=await open();
    await a.options.click();await a.dialog.getByLabel('Local drafts',{exact:true}).selectOption(id);
    await a.dialog.getByText('Restore to editor').click();
    await a.page.evaluate(text=>window.external(text,'v2'),disk);
    await a.review.click();
    await a.panel.getByRole('button',{name:'Keep my version'}).click();
    await a.panel.getByRole('button',{name:'Apply to editor'}).click();
    await a.panel.waitFor({state:'hidden'});
    await a.enable('Keep local drafts');
    await a.page.waitForFunction(()=>window.stored);
    const stored=await a.page.evaluate(()=>window.stored);
    assert.notEqual(stored,id);
    assert.deepEqual(await a.page.evaluate(()=>window.writes),[]);
    await a.page.close();
    const b=await open(disk,'v2');
    await b.options.click();
    const list=b.dialog.getByLabel('Local drafts',{exact:true});
    await list.selectOption(id);
    await b.dialog.getByText('File version changed. View or copy this draft only.').waitFor();
    assert.equal(await b.dialog.getByText('Restore to editor').count(),0);
    await list.selectOption(stored);await b.dialog.getByText('Restore to editor').click();
    await b.view.getByText('Recovered notes',{exact:true}).waitFor();
    await b.save.click();await b.view.getByText('Saved',{exact:true}).waitFor();
    assert.deepEqual(await b.page.evaluate(()=>window.writes.map(w=>[w.ifMatch,w.text])),[['v2',local]]);
    assert.deepEqual(await drafts(),before);
    await b.page.close();
  });
  const external=(tab,source,version)=>tab.page.evaluate(([text,v])=>window.external(text,v),
    [original.replace('Original',source),version]);
  const cancel=async tab=>{
    await tab.page.keyboard.press('Escape');await tab.panel.waitFor({state:'hidden'});
  };
  const disk=rich.replace('Original','Disk change');
  for(const [kind,bad] of [
    ['wrong text URI',wrong],['wrong blob URI',{uri:wrong.uri,...blob(other)}],
    ['text then blob',{text:disk,...blob(other)}],['blob then text',{...blob(disk),text:disk}],
    ['multiple items',[{text:disk},wrong]],['bad UTF-8',{blob:'/w=='}]
  ]) await t.test('review, apply, save and reload reject '+kind,async()=>{
    const tab=await open(rich);
    const {page,view,panel,review}=tab;
    const payload=value=>page.evaluate(value=>window.payload=value,value);
    const rejected=async()=>{
      await panel.getByText(/Cannot verify/).waitFor();
      assert.doesNotMatch(await panel.innerText(),/OTHER_NOTEBOOK|Disk change/);
      assert.equal(await panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    };
    const choose=async()=>{
      await payload(blob(disk));
      await panel.getByRole('button',{name:'Check again'}).click();
      await panel.getByRole('button',{name:'Keep my version'}).click();
    };
    const apply=panel.getByRole('button',{name:'Apply to editor'});
    await tab.edit('Local change');
    await page.evaluate(raw=>window.external(raw,'v2'),disk);
    await payload(bad);await review.click();await rejected();
    await choose();await payload(bad);await apply.click();await rejected();
    await choose();await payload({text:disk});await apply.click();
    await panel.waitFor({state:'hidden'});
    await payload(bad);await tab.save.click();
    await view.getByText(/Saving paused\. Review again/).waitFor();
    assert.ok(await tab.save.isDisabled());
    await page.keyboard.press('ControlOrMeta+s');
    await view.getByText('Local change',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>[window.writes,window.draftCalls]),[[],[]]);
    await payload(blob(disk));await review.click();await panel.getByText(/Disk matches/).waitFor();
    await cancel(tab);
    assert.equal(await save(tab),rich.replace('Original','Local change'));
    assert.deepEqual(await page.evaluate(()=>window.writes.map(w=>w.ifMatch)),['v2']);
    await tab.edit('Unsaved');await payload(bad);
    await view.getByText('Discard and reload',{exact:true}).click();
    await view.getByText('Discard changes',{exact:true}).click();
    await view.getByText(/Reload failed.*unsaved/).waitFor();
    assert.equal(await view.locator('header,dialog,.cm-content,.cell-tools').count(),0);
    assert.equal(await view.locator('section pre').first().textContent(),'Unsaved');
    await view.locator('summary').click();
    assert.equal(await view.getByLabel('Full notebook text').inputValue(),rich.replace('Original','Unsaved'));
    assert.doesNotMatch(await view.locator('body').innerText(),/OTHER_NOTEBOOK|Disk change/);
    assert.deepEqual(await page.evaluate(()=>[window.writes.length,window.draftCalls]),[1,[]]);
    await page.close();
  });
  for(const reason of ['revocation','late revocation','reused version']) await t.test('discard keeps edits and draft on '+reason,async()=>{
    const tab=await open();
    await tab.enable('Keep local drafts');await tab.edit('Keep these edits');
    await tab.view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await tab.page.evaluate(({reason,changed})=>{
      if(reason==='late revocation'){window.holdRead=true;window.writable=false;}
      else if(reason==='revocation')window.writable=false;
      else window.payload=changed;
    },{reason,changed:blob(original.replace('Original','Same token'))});
    if(reason==='late revocation'){
      await tab.review.click();await tab.page.waitForFunction(()=>window.releaseRead);
      await cancel(tab);
      await tab.page.evaluate(()=>{
        window.releaseReview=window.releaseRead;window.releaseRead=null;window.writable=true;
      });
    }
    await tab.view.getByText('Discard and reload',{exact:true}).click();
    await tab.view.getByText('Discard changes',{exact:true}).click();
    if(reason==='late revocation'){
      await tab.page.waitForFunction(()=>window.releaseRead);
      await tab.page.evaluate(()=>window.releaseReview());
      await tab.view.getByText(/Write access or version unavailable/).waitFor();
      await tab.page.evaluate(()=>window.releaseRead());
      await tab.view.locator('dialog[open]').waitFor({state:'hidden'});
    }
    await tab.view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    await tab.view.getByText('Keep these edits',{exact:true}).waitFor();
    const warning=await tab.view.getByRole('alert').innerText();
    assert.match(warning,/Copy your edits before reopening/);
    assert.doesNotMatch(warning,/retry/i);
    assert.equal(await tab.save.count(),0);
    assert.equal(await tab.view.getByRole('button').count(),0);
    await tab.page.keyboard.press('ControlOrMeta+s');
    assert.deepEqual(await drafts(),before);
    assert.deepEqual(await tab.page.evaluate(()=>[window.writes,window.draftCalls.includes('delete_draft')]),[[],false]);
    await tab.page.close();
  });
  for(const route of ['recheck','reopen','confirmation','nonconsecutive']) await t.test('reused disk token stays blocked after '+route,async()=>{
    const tab=await open();
    const {view,page,review,panel,options,dialog}=tab;
    await tab.enable('Keep local drafts');await tab.edit('local notes');
    await view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await tab.enable('Autosave this notebook');
    await external(tab,'first disk','v2');await review.click();await panel.getByText('first disk').waitFor();
    const again=panel.getByRole('button',{name:'Check again'});
    if(route==='reopen')await cancel(tab);
    if(route==='nonconsecutive'){
      await external(tab,'between','v3');await again.click();await panel.getByText('between').waitFor();
    }
    if(route==='confirmation')await panel.getByRole('button',{name:'Use disk version'}).click();
    await external(tab,'second disk','v2');
    if(route==='confirmation')await panel.getByRole('button',{name:'Apply to editor'}).click();
    else await (route==='reopen'?review:again).click();
    await panel.getByText(/same version ID/).waitFor();
    assert.equal(await panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await cancel(tab);
    await view.locator('.feedback').getByText(/Copy your edits before reopening/).waitFor();
    await view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    await view.getByText('local notes',{exact:true}).waitFor();
    assert.ok(await tab.save.isDisabled());
    await tab.save.evaluate(button=>button.click());
    assert.ok(await tab.save.evaluate(button=>['ctrlKey','metaKey'].every(mod=>
      !button.dispatchEvent(new KeyboardEvent('keydown',{key:'s',[mod]:true,bubbles:true,cancelable:true})))));
    await page.keyboard.press('ControlOrMeta+s');await page.keyboard.press('ControlOrMeta+z');
    const attempts=await page.evaluate(()=>window.draftCalls);
    await options.click();
    assert.equal(await view.getByRole('button',{name:'View local drafts'}).count(),0);
    assert.equal(await dialog.locator('select,textarea').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.draftCalls),attempts);
    const auto=dialog.getByLabel('Autosave this notebook');
    assert.ok(await auto.isDisabled()&&!await auto.isChecked());
    await tab.finish();
    await external(tab,'Original','v4');await review.click();await panel.getByText('Original',{exact:true}).first().waitFor();
    await panel.getByText(/same version ID/).waitFor();
    assert.equal(await panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await cancel(tab);
    if(route==='recheck')await page.waitForTimeout(2200);
    assert.ok(await tab.save.isDisabled());
    assert.deepEqual(await drafts(),before);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.close();
  });
  await t.test('a cancelled read revealing token reuse protects the draft even with a write in flight',async()=>{
    const tab=await open();
    const {page,view,review,panel}=tab;
    await tab.enable('Keep local drafts');await tab.edit('local draft');
    await view.getByText(/Draft stored locally/).waitFor();
    const before=await drafts();
    await page.evaluate(text=>{window.holdRead=true;window.disk={text};},original+'\n');
    await review.click();await page.waitForFunction(()=>window.releaseRead);await cancel(tab);
    await page.evaluate(()=>{window.holdRead=false;window.disk=null;window.delay=true;});
    await review.click();await panel.getByText(/Disk matches/).waitFor();await cancel(tab);
    await tab.save.click();await page.waitForFunction(()=>window.resume);
    await page.evaluate(()=>window.releaseRead());
    await view.locator('.feedback').getByText(/same version ID/).waitFor();
    await page.evaluate(()=>window.resume());
    await tab.options.click();await tab.finish();
    await view.getByText('Read only · Unsaved',{exact:true}).waitFor();
    await view.getByText('local draft',{exact:true}).waitFor();
    await page.keyboard.press('ControlOrMeta+s');
    assert.ok(await tab.save.isDisabled());
    assert.deepEqual(await drafts(),before);
    assert.deepEqual(await page.evaluate(()=>window.writes.map(w=>w.ifMatch)),['v1']);
    await page.close();
  });
  await t.test('reused acknowledgement and invalid JSON cannot erase version history',async()=>{
    for(const mode of ['ack','invalid']){
      const tab=await open();
      await tab.edit('first');await save(tab);
      await tab.edit('second');await save(tab);
      await tab.edit('third');
      if(mode==='ack'){
        await tab.page.evaluate(()=>window.nextTag='v2');
        await tab.save.click();
      }else{
        await tab.page.evaluate(()=>window.external('{','v2'));await tab.review.click();
        await tab.panel.getByText(/Cannot verify/).waitFor();await cancel(tab);
      }
      await tab.view.locator('.feedback').getByText(/same version ID/).waitFor();
      assert.ok(await tab.save.isDisabled());
      await tab.view.getByText('third',{exact:true}).waitFor();
      assert.equal(await tab.page.evaluate(()=>window.writes.length),mode==='ack'?3:2);
      await tab.page.close();
    }
  });
  await t.test('reused token in a save preflight survives cancellation by a newer review',async()=>{
    const tab=await open();
    await tab.edit('my edit');
    await external(tab,'reviewed','v2');await tab.review.click();
    await tab.panel.getByRole('button',{name:'Keep my version'}).click();
    await tab.panel.getByRole('button',{name:'Apply to editor'}).click();
    await tab.panel.waitFor({state:'hidden'});
    await external(tab,'replaced','v2');
    await tab.page.evaluate(()=>window.holdRead=true);
    await tab.save.click();await tab.page.waitForFunction(()=>window.releaseRead);
    await tab.review.click();await tab.panel.getByText(/Waiting for the current save/).waitFor();
    await cancel(tab);
    await tab.page.evaluate(()=>{window.holdRead=false;window.releaseRead();});
    await tab.view.locator('.feedback').getByText(/same version ID/).waitFor();
    await tab.review.click();await tab.panel.getByText('replaced',{exact:true}).waitFor();
    assert.equal(await tab.panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await cancel(tab);
    await tab.view.getByText('my edit',{exact:true}).waitFor();
    assert.ok(await tab.save.isDisabled());
    assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
    await tab.page.close();
  });
  await t.test('without digests fresh versions still save and reused snapshots cannot authorize a merge',async()=>{
    const tab=await open(original,'v1',false,true,'noDigest');
    await tab.edit('One');await save(tab);await tab.edit('Two');await save(tab);
    await external(tab,'Disk one','v4');await tab.review.click();await tab.panel.getByText('Disk one').waitFor();
    await external(tab,'Disk two','v4');await tab.panel.getByRole('button',{name:'Check again'}).click();
    await tab.panel.getByText(/same version ID/).waitFor();await cancel(tab);
    assert.deepEqual(await tab.page.evaluate(()=>window.writes.map(w=>w.ifMatch)),['v1','v2']);
    await tab.page.close();
  });
  await t.test('review freezes unsafe disk numbers even when the initial document was safe',async()=>{
    const tab=await open(original,'v1',false,true,'source');
    await tab.edit('Safe local change');
    await tab.page.evaluate(text=>window.external(text,'v2'),rich);
    await tab.review.click();await tab.panel.getByText(/number precision/i).first().waitFor();
    assert.equal(await tab.panel.getByRole('button',{name:'Apply to editor'}).count(),0);
    await cancel(tab);assert.ok(await tab.save.isDisabled());
    assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
    await tab.page.close();
  });
  assert.deepEqual(errors,[]);
});
