import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const chrome=process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const html=await readFile('plugin/dist/viewer.html','utf8');
const original=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[
  {id:'a',cell_type:'markdown',source:'Original',metadata:{}}
]});

test('save options in isolated viewer tabs',async t=>{
  const home=await mkdtemp(join(tmpdir(),'viewer drafts-'));
  const path=join(home,'notes.ipynb');
  await writeFile(path,original);
  const client=new Client({name:'saving',version:'1'});
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  t.after(async()=>{await browser.close();await client.close();await rm(home,{recursive:true,force:true});});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs'],
    env:{HOME:home,USERPROFILE:home}}));
  const call=(name,args={})=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
  const drafts=async()=> (await call('list_drafts')).structuredContent.entries;
  const errors=[];
  async function open(text=original,etag='v1',blocked=false) {
    const page=await browser.newPage({viewport:{width:900,height:740}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('https://viewer.test/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.goto('https://viewer.test/');
    await page.exposeFunction('tool',({name,arguments:args})=>blocked&&name.endsWith('_drafts')?
      {isError:true,content:[]}:call(name,args));
    await page.evaluate(({html,text,etag})=>{
      window.writes=[];
      const panel=document.createElement('iframe');
      panel.name='viewer';panel.style='position:fixed;inset:0;width:100%;height:100%;border:none';
      const send=(method,params)=>panel.contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
      window.addEventListener('message',async event=>{
        if(event.source!==panel.contentWindow)return;
        const {method,id,params}=event.data;
        const reply=result=>panel.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*');
        if(method==='ui/initialize')reply({protocolVersion:params.protocolVersion,hostInfo:{name:'test',version:'1'},
          hostCapabilities:{serverTools:{},experimental:{'openai/resource':{}}},hostContext:{locale:'en-US'}});
        if(method==='ui/notifications/initialized')send('ui/notifications/tool-input',
          {arguments:{file:{name:'notes.ipynb',resourceUri:'host-resource://'+Math.random()}}});
        if(method==='tools/call')reply(await window.tool(params));
        if(method==='resources/read')reply({contents:[{uri:params.uri,text,_meta:{'openai/resource':{etag,writable:true}}}]});
        if(method==='openai/resources/write'){
          window.writes.push(params);
          if(window.delay)await new Promise(resolve=>window.resume=resolve);
          if(window.conflict || params.ifMatch!==etag)return reply({outcome:'conflict',etag:'external'});
          if(window.large)return reply({outcome:'too-large',maxBytes:10});
          text=params.text;etag='v'+(Number(etag.slice(1))+1);reply({outcome:'saved',etag});
        }
      });
      panel.srcdoc=html;document.body.append(panel);
    },{html,text,etag});
    const view=page.frameLocator('iframe');
    await view.getByText('Saved',{exact:true}).waitFor();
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
    return {page,view,options,dialog,finish,enable,editor,edit};
  }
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
  assert.deepEqual(errors,[]);
});
