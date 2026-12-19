import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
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
  const call=(name,args={},file=path)=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path:file}}});
  const drafts=async()=> (await call('list_drafts')).structuredContent.entries;
  const errors=[];
  async function open(text=original,etag='v1',blocked=false,fault='',host={}) {
    const page=await browser.newPage({viewport:{width:900,height:740}});
    page.setDefaultTimeout(6000);
    page.on('pageerror',err=>errors.push(err.message));
    if (fault) await page.addInitScript(mode=>{
      if (['source','ignored','rounded'].includes(mode)) {
        const parse=JSON.parse;
        JSON.parse=(text,revive)=>mode==='ignored'||!revive?parse(text):parse(text,(k,v)=>
          revive(k,v,mode==='rounded' && typeof v==='number'?{source:String(v)}:undefined));
      } else if (mode==='broken') JSON.rawJSON=source=>Number(source);
      else if (mode==='throws') JSON.rawJSON=()=>{throw Error('unsupported');};
      else JSON.rawJSON=undefined;
    },fault);
    await page.route('https://viewer.test/',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.goto('https://viewer.test/');
    await page.exposeFunction('tool',({name,arguments:args})=>blocked&&name.endsWith('_drafts')?
      {isError:true,content:[]}:call(name,args,host.path));
    await page.evaluate(({html,text,etag,host})=>{
      window.writes=[];window.draftCalls=[];window.writable=host.writable!==false;
      window.reads=[];window.tools=[];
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
          if(window.hold===params.name)await new Promise(resolve=>window.releaseDraft=resolve);
          reply(result);
        }
        if(method==='resources/read'){
          window.reads.push(params);
          const payload=window.payload??host.payload??{text};
          const contents=(Array.isArray(payload)?payload:[payload]).map(fields=>({uri:params.uri,
            _meta:{'openai/resource':{etag:window.changedVersion?'new':etag,writable:window.writable}},...fields}));
          if(window.holdRead)await new Promise(resolve=>window.releaseRead=resolve);
          reply({contents});
        }
        if(method==='openai/resources/write'){
          window.writes.push(params);
          if(window.delay)await new Promise(resolve=>window.resume=resolve);
          if(window.conflict || params.ifMatch!==etag)return reply({outcome:'conflict',etag:'external'});
          if(window.large)return reply({outcome:'too-large',maxBytes:10});
          text=params.text;etag='v'+(Number(etag.slice(1))+1);reply({outcome:'saved',etag});
        }
      });
      panel.srcdoc=html;document.body.append(panel);
    },{html,text,etag,host});
    const view=page.frameLocator('iframe');
    if(host.invalid)await view.locator('section, p.message[role=status]').filter({hasNotText:/Loading/}).first().waitFor();
    else await view.getByText(fault||host.noResource?/^(Saved|Read only)$/:'Saved',{exact:true}).waitFor();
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
    const tab=await open(risk,'v1',false,fault);
    assert.ok(await tab.view.getByText('Read only',{exact:true}).isVisible());
    await tab.view.getByRole('alert').getByText(/number precision.*original/i).waitFor();
    assert.ok(await tab.view.getByRole('button',{name:'Save',exact:true}).isDisabled());
    assert.equal(await tab.options.count(),0);
    await tab.page.keyboard.press('ControlOrMeta+s');
    assert.deepEqual(await tab.page.evaluate(()=>window.writes),[]);
    await tab.page.close();
    const safe=original.replace('"metadata":{}','"metadata":{"n":0.25,"s":'+JSON.stringify('"-0 \\ 1e-330')+'}');
    const normal=await open(safe,'v1',false,fault);
    await normal.edit('Safe');
    assert.equal(await save(normal),safe.replace('Original','Safe'));
    await normal.page.close();
  });
  await t.test('a risky draft stays available for copying but cannot enter a writable document',async()=>{
    const {binding}=(await call('list_drafts')).structuredContent;
    const base=createHash('sha256').update(original).digest('hex');
    const {id}=(await call('store_draft',{binding,etag:'v1',base,text:rich})).structuredContent;
    const tab=await open(original,'v1',false,'source');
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
      const tab=await open(original,'v1',false,'',{invalid:true,payload});
      try {
        await checkRejected(tab);
        assert.deepEqual(await tab.page.evaluate(()=>window.tools),[]);
      } finally {await tab.page.close();}
    }
  });
  await t.test('standard reads stay read-only and validate the same identity and representation',async()=>{
    for(const payload of [{text:rich},blob(rich),wrong,{text:rich,...blob(other)}]){
      const invalid=payload===wrong||('text' in payload && 'blob' in payload);
      const tab=await open(original,'v1',false,'',{invalid,payload,noResource:true});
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
    const tab=await open(raw,'v1',false,'',{payload:blob(raw)});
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
      const tab=await open(rich,etag,false,'raw',host);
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
      return {...tab,button,panel,select:()=>panel.getByLabel('Local drafts',{exact:true}).selectOption(id),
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
    await tab.button.press('Enter');
    await tab.panel.getByLabel('Local drafts',{exact:true}).waitFor();
    assert.deepEqual(await tab.page.evaluate(()=>window.draftCalls),['list_drafts']);
    await tab.select();
    assert.equal(await tab.preview.inputValue(),expected);
    assert.ok(await tab.preview.evaluate(el=>el.readOnly));
    assert.equal(await tab.panel.locator('input').count(),0);
    assert.equal(await tab.panel.getByText(/Restore to editor|Delete draft/).count(),0);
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
      await check(denied);
    }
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
  assert.deepEqual(errors,[]);
});
