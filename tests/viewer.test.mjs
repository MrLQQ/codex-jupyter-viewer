import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { mkdir, mkdtemp, writeFile, realpath, rm, symlink, readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const chrome=process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('bundled viewer inside a simulated MCP host',async t=>{
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1050,height:850}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>{errors.push('unexpected network access');return route.abort();});
  const client=new Client({name:'viewer-test',version:'1'});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs']}));
  const temp=await realpath(await mkdtemp(join(tmpdir(),'viewer-tree-')));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const project=join(temp,'项目');
  for (const name of ['.git','课件','示例']) await mkdir(join(project,name),{recursive:true});
  for (const name of ['课件/example.ipynb','示例/example.ipynb','示例/a.py','README.md','.env']) {
    await writeFile(join(project,name),'unique-private-content');
  }
  await symlink(temp,join(project,'链接'));
  await writeFile(join(temp,'outside.md'),'');
  const fixturePath=join(project,'课件/example.ipynb');
  // Synthetic notebook, including attachments. No external course files required.
  const path=join(project,'课件/fixture.ipynb');
  const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const cells=Array.from({length:42},(_,i)=>{
    if(i===2 || i>=34) return {cell_type:'code',metadata:{},source:['x = 1'],outputs:[],execution_count:null};
    if(i<19) return {cell_type:'markdown',metadata:{},source:'![pixel](attachment:pixel.png)',attachments:{'pixel.png':{'image/png':pixel}}};
    return {cell_type:'markdown',metadata:{},source:i===19?'|x|y|\n|-|-|\n|1|2|':'# Sample'};
  });
  await writeFile(path,JSON.stringify({nbformat:4,nbformat_minor:4,metadata:{},cells}));
  const listFiles=(path,args)=>client.callTool({name:'list_project_files',arguments:args,_meta:{'openai/resource':{path}}});
  const result=await listFiles(fixturePath,{expanded:['../','链接','示例','/']});
  assert.equal(result.structuredContent.root,project);
  assert.ok(!JSON.stringify(result).includes('unique-private-content'));
  assert.ok(!JSON.stringify(result).includes('outside.md'));
  const kernelPath=join(project,'课件/test-kernel.ipynb');
  const events=[];
  const diagnostics=[];
  let variableGate,executionGate;
  let progress=0;
  let setupFailure;
  await page.exposeFunction('serverTool',async({name,arguments:args},file,id)=>{
    if(name!=='list_project_files' && file==='missing.ipynb'){
      diagnostics.push(name);
      const ok=structuredContent=>({content:[],structuredContent});
      if(name==='prepare_kernel')return ok({session:'empty',choices:[],cwd:'/demo',unavailable:false});
      if(name==='close_kernel')return ok({closed:true});
      if(name==='inspect_python')return ok({candidate:{id:args.path,path:args.path,target:'/resolved/python',source:'手动指定'}});
      if(name==='check_python' && args.candidate==='/base/python')
        return ok({version:'3.12',executable:args.candidate,venv:true,checked:['ipykernel','jupyter_client'],missing:['ipykernel'],
          plan:{token:'approved',base:args.candidate,target:'/demo/env',source:'https://pypi.org/simple',packages:['jupyter_client','ipykernel']}});
      if(name==='create_python'){
        assert.equal(args.approved,true);
        assert.equal(args.plan.token,'approved');
        progress=0;
        return ok({started:true});
      }
      if(name==='environment_status'){
        if(setupFailure)return ok({phase:setupFailure==='install'?'install':'create',done:true,error:setupFailure});
        if(progress<3)return ok({phase:['create','install','verify'][progress++],done:false});
        return ok({phase:'verify',done:true,entry:{id:'/demo/env/python',path:'/demo/env/python',target:'/demo/env/python',source:'专用环境'}});
      }
      if(name==='check_python' && args.candidate==='/broken/python')
        return {isError:true,content:[{type:'text',text:'启动 Python 超时，请重试或更换解释器。'}]};
      if(name==='check_python' && args.candidate==='/uncertain/python')
        return ok({version:'3.12',executable:args.candidate,venv:false,
          checked:['ipykernel','jupyter_client','demo'],missing:[],unverified:['demo']});
      if(name==='check_python')return ok({version:'3.12',executable:args.candidate,venv:false,
        checked:['ipykernel','jupyter_client','demo'],missing:args.candidate==='/core/python'?['ipykernel']:['demo']});
      throw Error('unexpected '+name);
    }
    if(name!=='list_project_files' && file==='test-kernel.ipynb' && process.env.VIEWER_KERNEL_TESTS==='1'){
      events.push(name);
      if(variableGate?.name===name){
        const held=variableGate;
        variableGate=undefined;
        await view.evaluate(id=>{
          window.variableHeld=true;
          const receive=e=>{
            if(e.source!==parent || e.data?.id!==id || !e.data.result)return;
            window.removeEventListener('message',receive);
            window.variableReply=e.data.result;
          };
          window.addEventListener('message',receive);
        },id);
        const mock=await held.promise;
        if(mock)return mock;
      }
      const gate=executionGate;
      if(name==='run_cell' && gate?.beforeRun){
        await page.evaluate(()=>window.held='run');
        await gate.promise;
      }
      const reply=await client.callTool({name,arguments:args,_meta:{'openai/resource':{path:kernelPath}}});
      if(gate && name==='interrupt_kernel' && reply.structuredContent?.requested)
        await page.evaluate(()=>window.held='stop');
      if(gate?.verify && name==='check_python' && args.verifySwitch){
        await page.evaluate(()=>window.held='switch');
        await gate.promise;
      }
      if(gate && name==='kernel_result' && reply.structuredContent?.done){
        await page.evaluate(()=>window.held='result');
        await gate.promise;
      }
      return reply;
    }
    assert.equal(name,'list_project_files');
    if(file==='test-kernel.ipynb') return listFiles(kernelPath,args);
    return listFiles(file==='fixture.ipynb'?resolve(path):fixturePath,args);
  });
  const copy=join(temp,'saved-copy.ipynb');
  await page.exposeFunction('saveCopy',text=>writeFile(copy,text));
  const html=await readFile('plugin/dist/viewer.html','utf8');
  await page.evaluate(html=>{
    window.writes=[];
    const panel=document.createElement('iframe');
    panel.style.cssText='border:0;position:fixed;inset:0;width:100%;height:100%';
    panel.name='viewer';
    window.addEventListener('message',async event=>{
      if(event.source!==panel.contentWindow)return;
      const {method,id,params}=event.data;
      const reply=result=>panel.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*');
      if(method==='ui/initialize')reply({
        protocolVersion:params.protocolVersion,hostInfo:{name:'Test host',version:'1.0'},
        hostCapabilities:{serverTools:{},experimental:{'openai/resource':{},'openai/files':{}}},hostContext:{theme:'light',locale:'zh-CN'}
      });
      if(method==='ui/notifications/initialized')window.ready=true;
      if(id==='end-variables' && event.data.result)window.ended=true;
      if(method==='tools/call')window.serverTool(params,window.file,id).then(reply);
      if(method==='openai/files/open'){window.opened=params.path;reply({});}
      if(method==='openai/resources/write'){
        const meta=window.data._meta['openai/resource'];
        window.writes.push(params.ifMatch);
        if (params.uri!=='host-resource://sample'||params.ifMatch!==meta.etag) return reply({outcome:'conflict',etag:meta.etag});
        if (window.mode==='too-large') return reply({outcome:'too-large',maxBytes:100});
        if (window.mode==='delay') await new Promise(resolve=>window.resumeWrite=resolve);
        await window.saveCopy(params.text);
        window.data.text=params.text;
        meta.etag='v'+(Number(meta.etag.slice(1))+1);
        reply({outcome:'saved',etag:meta.etag});
      }
      if(method==='resources/read')reply({contents:[{uri:params.uri,...window.data}]});
    });
    window.send=(method,params)=>panel.contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
    panel.srcdoc=html;document.body.append(panel);
  },html);
  await page.waitForFunction(()=>window.ready);
  const view=page.frame({name:'viewer'});
  const send=(data,name='example.ipynb')=>page.evaluate(({data,name})=>{
    window.data=data;window.file=name;
    window.send('ui/notifications/tool-input',{arguments:{file:{name,resourceUri:'host-resource://sample'}}});
  },{data,name});
  const load=cells=>send({text:JSON.stringify({nbformat:4,cells})});
  await t.test('weekly orders demo renders its local chart, formula and saved result without Python',async()=>{
    await page.setViewportSize({width:1040,height:880});
    const demo=await readFile('examples/weekly-orders.ipynb','utf8');
    const before=events.length;
    await send({text:demo,_meta:{'openai/resource':{etag:'v1',writable:true}}},'weekly-orders.ipynb');
    await view.getByRole('heading',{name:/Weekly orders ·/}).waitFor();
    const tree=view.getByLabel('项目文件',{exact:true});
    if (await tree.getAttribute('aria-expanded')==='true') await tree.click();
    await view.waitForFunction(()=>document.images[0]?.naturalWidth===840);
    await view.locator('math').waitFor();
    await view.getByText('Saturday: 22.6%',{exact:true}).waitFor();
    assert.equal(events.length,before);
    if (process.env.ASK_EXAMPLE_SCREENSHOT) {
      await view.getByLabel('Switch to English').click();
      await view.locator('section.code .input pre').click();
      const calculation=JSON.parse(demo).cells.find(c=>c.cell_type==='code').source.split('\n').slice(0,2).join('\n');
      await selectText(view.locator('section.code .input pre'),0,calculation.length);
      await view.getByRole('button',{name:'Add to chat',exact:true}).click();
      const dialog=view.getByRole('dialog',{name:'Add to chat'});
      const question='How can I include Sunday in this share?';
      await dialog.getByLabel('Your question').fill(question);
      assert.ok((await dialog.getByLabel('Copy preview').inputValue()).endsWith(question+'\n\n'+calculation));
      await view.evaluate(()=>document.fonts.ready);
      await page.mouse.move(0,0);
      await dialog.screenshot({path:process.env.ASK_EXAMPLE_SCREENSHOT});
      await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
      await view.getByLabel('切换到中文').click();
      assert.equal(events.length,before);
    }
    if (process.env.FIND_SCREENSHOT) {
      await view.getByLabel('Switch to English').click();
      await view.getByLabel('Find',{exact:true}).click();
      const bar=view.getByRole('search');
      await bar.getByLabel('Find text').fill('Saturday');
      await bar.getByLabel('Show replace').click();
      await bar.getByLabel('Replace with').fill('Sat');
      await bar.getByText('1 / 5').waitFor();
      await view.evaluate(()=>document.fonts.ready);
      await page.mouse.move(0,0);
      await page.screenshot({path:process.env.FIND_SCREENSHOT});
      await bar.getByLabel('Close').click();
      await view.getByLabel('切换到中文').click();
    }
    if (process.env.PREVIEW_SCREENSHOT) {
      await view.getByLabel('Switch to English').click();
      await view.getByText('Kernel off',{exact:true}).waitFor();
      await view.evaluate(()=>document.fonts.ready);
      await page.mouse.move(0,0);
      await page.screenshot({path:process.env.PREVIEW_SCREENSHOT});
      await view.getByLabel('切换到中文').click();
    }
    await view.getByRole('navigation',{name:'标题目录'}).waitFor();
    if (process.env.OUTLINE_SCREENSHOT) {
      await view.getByLabel('Switch to English').click();
      await view.evaluate(()=>document.fonts.ready);
      await view.getByRole('navigation').getByText(/Saturday/).click();
      await page.mouse.move(0,0);
      await view.waitForFunction(()=>{
        const heading=document.querySelector('h2.outline-flash');
        return heading && Number(getComputedStyle(heading,'::after').opacity)>=.19;
      });
      await page.screenshot({path:process.env.OUTLINE_SCREENSHOT});
      await view.getByLabel('切换到中文').click();
    }
    const filter=view.getByLabel('筛选标题');
    await filter.fill('Saturday');
    await filter.press('Enter');
    await view.locator('h2:focus').filter({hasText:'Saturday'}).waitFor();
  });
  await t.test('generated sample: 42 cells and 18 decoded images, collapse and zoom',
    async()=>{
    const text=await readFile(path,'utf8');
    await send({text},'fixture.ipynb');
    await view.waitForFunction(()=>document.images.length===18 && [...document.images].every(i=>i.naturalWidth>0));
    assert.equal(await view.locator('section.markdown').count(),33);
    assert.equal(await view.locator('section.code').count(),9);
    assert.equal(await view.locator('table').count(),1);
    assert.deepEqual(await view.locator('.actions > button:enabled').evaluateAll(buttons=>buttons.map(b=>b.ariaLabel||b.textContent)),['查找','标题目录','单元格操作','审阅修改','全部运行']);
    assert.ok(await view.getByRole('button',{name:'保存',exact:true}).isDisabled());
    await view.locator('section.code .input pre').first().click();
    await view.getByRole('button',{name:'单元格操作'}).click();
    const menu=view.getByRole('dialog',{name:'单元格操作'});
    assert.equal(await menu.getByRole('button',{name:/剪切|粘贴|清除/}).count(),0);
    assert.ok(await menu.getByRole('button',{name:'从当前格运行到末尾'}).isEnabled());
    await page.keyboard.press('Escape');
    await view.locator('[aria-current][title$="fixture.ipynb"]').waitFor();
    await page.evaluate(()=>window.send('ui/notifications/host-context-changed',{theme:'dark'}));
    await view.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    if (process.env.COURSE_SCREENSHOT) await page.screenshot({path:process.env.COURSE_SCREENSHOT});
    await view.getByLabel('项目文件',{exact:true}).click();
    await page.setViewportSize({width:360,height:780});
    assert.equal(await view.evaluate(()=>document.body.scrollWidth<=window.innerWidth),true);
    await page.setViewportSize({width:1050,height:850});
    await view.locator('.photo').first().click();
    await view.locator('dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await view.locator('dialog[open]').waitFor({state:'hidden'});
    await view.locator('.fold').first().click();
    await view.locator('section.folded').waitFor();
    await view.locator('.fold').first().click();
    await view.waitForFunction(()=>document.images.length===18);
  });
  await t.test('empty file, malformed JSON, missing attachments and unknown layout',async()=>{
    for(const text of ['','{']) {
      await send({text});
      await view.getByText(/JSON 格式损坏/).waitFor();
    }
    await send({text:'{}'});await view.getByText(/nbformat 4/).waitFor();
    await load([]);await view.getByText(/暂无单元格/).waitFor();
    await load([{cell_type:'markdown',source:'![oops](attachment:bad.png)'}]);
    await view.getByText(/图片不可用/).waitFor();
  });
  await t.test('blob, formulas, output, disabled HTML, host dark mode and narrow layout',async()=>{
    const fixture={nbformat:4,cells:[
      {cell_type:'markdown',source:['# 公式\n\n','$x^2$\n\n![blocked](https://invalid.local/px)\n\n<script>alert(1)</script>']},
      {cell_type:'code',execution_count:1,source:'print("中文")',outputs:[
        {output_type:'stream',text:'中文'},
        {output_type:'display_data',data:{'image/png':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}},
        {output_type:'display_data',data:{'text/html':'<script>alert(2)</script>'}}]},
      {cell_type:'code',source:'x'.repeat(60000)}]};
    await send({blob:Buffer.from(JSON.stringify(fixture)).toString('base64')});
    await view.locator('math').waitFor();
    await view.locator('.output img').waitFor();
    assert.equal(await view.locator('.output pre').first().textContent(),'中文');
    assert.equal(await view.locator('.hljs-built_in').count(),1);
    assert.equal(await view.locator('main script').count(),0);
    await view.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>{window.copied=text;}
    }}));
    await view.locator('.copy').first().click();
    await view.getByLabel('已复制').waitFor();
    assert.equal(await view.evaluate(()=>window.copied),'print("中文")');
    await page.evaluate(()=>window.send('ui/notifications/host-context-changed',{theme:'dark'}));
    await view.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    for(const width of [360,720,1400]) {
      await page.setViewportSize({width,height:780});
      assert.equal(await view.evaluate(()=>document.body.scrollWidth<=window.innerWidth),true);
    }
    if (process.env.UI_SCREENSHOT) await page.screenshot({path:process.env.UI_SCREENSHOT});
  });
  await t.test('project tree, search, keyboard, same-name files, native open and narrow mode',async()=>{
    await load([]);
    const toggle=view.getByLabel('项目文件',{exact:true});
    await view.getByText('这个 Notebook 暂无单元格。').waitFor();
    const active=view.locator('aside [aria-current=page]');
    await active.waitFor();
    assert.equal(await active.getAttribute('title'),'课件/example.ipynb');
    const resize=view.getByRole('separator');
    await resize.press('ArrowLeft');
    assert.equal((await view.locator('aside').boundingBox()).width,336);
    await resize.dblclick();
    assert.equal((await view.locator('aside').boundingBox()).width,320);
    await view.getByTitle('课件',{exact:true}).click();
    await active.waitFor({state:'hidden'});
    await view.getByLabel('定位当前文件').click();
    await active.waitFor();
    const folder=view.getByTitle('示例',{exact:true});
    await folder.press('ArrowRight');
    await view.getByTitle('示例/a.py').click();
    await page.waitForFunction(p=>window.opened===p,join(project,'示例/a.py'));
    const input=view.getByLabel('筛选文件');
    await input.fill('EXAMPLE');
    await view.locator('.tree-list[aria-busy=false] small').first().waitFor();
    assert.equal(await view.locator('.tree-list button').count(),2);
    await view.getByTitle('示例/example.ipynb').click();
    await page.waitForFunction(p=>window.opened===p,join(project,'示例/example.ipynb'));
    assert.equal(await active.getAttribute('title'),'课件/example.ipynb');
    await input.fill('outside.md');
    await view.getByText('没有匹配的文件').waitFor();
    await view.getByLabel('清空筛选').click();
    await active.waitFor();
    await toggle.click();
    await page.setViewportSize({width:360,height:780});
    await toggle.click();
    await active.waitFor();
    assert.equal(await view.evaluate(()=>document.body.scrollWidth<=window.innerWidth),true);
    await input.press('Escape');
    await active.waitFor({state:'hidden'});
  });
  await page.setViewportSize({width:1050,height:820});
  const editable=(text,name='example.ipynb')=>send({text,_meta:{'openai/resource':{etag:'v1',writable:true}}},name);
  const save=view.getByRole('button',{name:'保存',exact:true});
  const source=view.locator('.cm-content');
  const saved=()=>view.getByText('已保存',{exact:true}).waitFor();
  const textInEditor=async text=>{
    await source.waitFor();
    await source.press('Meta+a');
    await page.keyboard.insertText(text);
    await view.getByText('未保存',{exact:true}).waitFor();
  };
  await t.test('manual save of sample copy preserves all unedited cells and attachments',
    async()=>{
    await page.setViewportSize({width:1050,height:820});
    const raw=await readFile(path,'utf8');
    const expected=JSON.parse(raw);
    await editable(raw,'fixture.ipynb');
    await saved();
    await view.locator('section.code').first().locator('pre').dblclick();
    await source.waitFor();
    await source.press('Meta+Home');
    await page.keyboard.insertText('print("MCP")');
    await source.press('Enter');
    const visibleLines=await source.locator('.cm-line').allTextContents();
    assert.equal(visibleLines.join('\n'),'print("MCP")\n'+[expected.cells[2].source].flat().join(''));
    await view.getByText('未保存',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),0);
    if (process.env.EDITOR_SCREENSHOT) await page.screenshot({path:process.env.EDITOR_SCREENSHOT});
    await source.press('Meta+s');
    await saved();
    const after=JSON.parse(await readFile(copy,'utf8'));
    const old=expected.cells[2].source;
    const edited=after.cells[2].source;
    assert.equal([edited].flat().join(''),'print("MCP")\n'+[old].flat().join(''));
    assert.equal(Array.isArray(old),Array.isArray(edited));
    after.cells[2].source=old;
    assert.ok(JSON.stringify(after)===JSON.stringify(expected),'only the selected source should change');
    assert.ok(await readFile(path,'utf8')===raw);
    await source.press('Escape');
    await view.locator('section.code').first().getByText('print',{exact:true}).waitFor();
  });
  const sample={nbformat:4,nbformat_minor:5,metadata:{custom:{value:'test'}},extra:true,cells:[
    {id:'first',cell_type:'markdown',source:['# 标题'],metadata:{tags:['a']},attachments:{a:{'image/png':'AA=='}},custom:5},
    {id:'second',cell_type:'code',source:'1',metadata:{},outputs:[{output_type:'stream',name:'stdout',text:'1'}],execution_count:2}
  ]};
  await t.test('find follows folded cells and saved text outputs without write permission',async()=>{
    await load([{cell_type:'markdown',source:'## First Zebra'},
      {cell_type:'code',source:'value = 1',outputs:[{output_type:'stream',text:'zebra!'}]}]);
    await view.getByRole('heading',{name:'First Zebra',exact:true}).waitFor();
    await view.getByLabel('折叠单元格 1',{exact:true}).click();
    await view.getByRole('button',{name:'查找',exact:true}).click();
    const find=view.getByRole('search');
    const input=find.getByLabel('查找内容');
    await input.fill('zebra');
    await find.getByText('1 / 2').waitFor();
    await view.locator('section.selected h2').waitFor();
    assert.equal(await find.getByRole('button',{name:'显示替换'}).count(),0);
    await input.press('Enter');
    await find.getByText('2 / 2').waitFor();
    await view.locator('section.code.selected').waitFor();
    await input.press('Shift+Enter');
    await find.getByText('1 / 2').waitFor();
    await find.getByLabel('区分大小写').click();
    await find.getByText('1 / 1').waitFor();
    await view.getByLabel('Switch to English').click();
    await find.getByLabel('Find text').fill('missing');
    await find.getByText('No matches').waitFor();
    await find.getByLabel('Find text').press('Escape');
    await find.waitFor({state:'hidden'});
    await view.getByLabel('切换到中文').click();
  });
  await t.test('literal replacements use unsaved source, preserve outputs and undo in one step',async()=>{
    const nb=structuredClone(sample);
    nb.cells[0].source=['# 标题\r\n','a.b A.b'];
    nb.cells[1].source='a.b + aXb';
    nb.cells[1].outputs[0].text='a.b';
    await editable(JSON.stringify(nb));
    await view.locator('section.code .input pre').dblclick();
    await textInEditor('a.b + aXb + 2');
    await source.press('Control+f');
    const find=view.getByRole('search');
    await find.getByLabel('查找内容').fill('a.b');
    await find.getByText('1 / 4').waitFor();
    await find.getByLabel('显示替换').click();
    await find.getByLabel('替换为').fill('$&');
    await find.getByRole('button',{name:'替换',exact:true}).click();
    await find.getByText('1 / 3').waitFor();
    await find.getByRole('button',{name:'全部替换'}).click();
    const dialog=view.getByRole('dialog',{name:'确认替换'});
    await dialog.getByText('取消').click();
    await find.getByText('1 / 3').waitFor();
    await find.getByRole('button',{name:'全部替换'}).click();
    await dialog.getByText('确认替换').click();
    await find.getByText('1 / 1').waitFor();
    assert.ok(await find.getByRole('button',{name:'替换',exact:true}).isDisabled());
    await view.getByLabel('撤销',{exact:true}).click();
    await find.getByText('1 / 3').waitFor();
    await view.getByLabel('重做',{exact:true}).click();
    await save.click();await saved();
    nb.cells[0].source[1]='$& $&';
    nb.cells[1].source='$& + aXb + 2';
    assert.deepEqual(JSON.parse(await readFile(copy,'utf8')),nb);
    await find.getByLabel('查找内容').fill('$&');
    await find.getByLabel('下一个匹配').click();
    await find.getByLabel('编辑匹配项').click();
    await find.waitFor({state:'hidden'});
    await source.waitFor();
    await page.keyboard.insertText('完成');
    await source.press('Escape');
    await save.click();await saved();
    nb.cells[0].source[1]='$& 完成';
    assert.deepEqual(JSON.parse(await readFile(copy,'utf8')),nb);
  });
  await t.test('Python suggests prefixes as you type, Tab accepts and Escape dismisses locally',async()=>{
    const before=events.length;
    await editable(JSON.stringify({nbformat:4,cells:[{cell_type:'code',source:'order_total = 42',outputs:[]}]}));
    await view.locator('section.code .input pre').filter({hasText:'order_total'}).dblclick();
    await source.press('End');
    await source.press('Enter');
    const menu=view.locator('.cm-tooltip-autocomplete');
    const active=menu.locator('[aria-selected=true]');
    await page.keyboard.type('pr');
    await menu.getByText('property',{exact:true}).waitFor();
    if(process.env.COMPLETION_SCREENSHOT) {
      await page.mouse.move(0,0);
      const cell=await view.locator('section.editing').boundingBox();
      const popup=await menu.boundingBox();
      await page.screenshot({path:process.env.COMPLETION_SCREENSHOT,clip:{
        x:cell.x-12,y:cell.y-12,width:cell.width+24,height:popup.y+popup.height-cell.y+32
      }});
    }
    await source.press('ArrowDown');
    await active.filter({hasText:'property'}).waitFor();
    await page.keyboard.type('i');
    await active.filter({hasText:'print'}).waitFor();
    assert.equal(await menu.getByText('PermissionError').count(),0);
    assert.equal(await view.getByRole('button',{name:'代码补全'}).count(),0);
    await source.press('Tab');
    assert.equal(await source.locator('.cm-line').last().textContent(),'print');
    await source.press('Enter');
    await page.keyboard.type('ord');
    await menu.getByText('order_total',{exact:true}).waitFor();
    await source.press('Escape');
    await menu.waitFor({state:'hidden'});
    assert.equal(await source.locator('.cm-line').last().textContent(),'ord');
    await page.keyboard.type('er_');
    await active.filter({hasText:'order_total'}).waitFor();
    await source.press('Enter');
    assert.deepEqual(await source.locator('.cm-line').allTextContents(),['order_total = 42','print','order_','']);
    await source.press('Escape');
    await save.click();await saved();
    assert.equal(events.length,before);
  });
  await t.test('Python completion leaves IME composition and normal indentation alone',async()=>{
    await editable(JSON.stringify({nbformat:4,cells:[{cell_type:'code',source:'value = 1',outputs:[]}]}));
    await view.locator('section.code .input pre').filter({hasText:'value'}).dblclick();
    await source.press('End');
    await source.press('Enter');
    await source.press('Tab');
    assert.match(await source.locator('.cm-line').last().textContent(),/^\s+$/);
    await page.keyboard.type('pr');
    const menu=view.locator('.cm-tooltip-autocomplete');
    await menu.waitFor();
    const session=await page.context().newCDPSession(page);
    await session.send('Input.imeSetComposition',{text:'i',selectionStart:1,selectionEnd:1});
    await menu.waitFor({state:'hidden'});
    await session.send('Input.insertText',{text:'中文'});
    await session.detach();
    await view.waitForFunction(()=>document.querySelector('.cm-content')?.textContent.endsWith('pr中文'));
    await source.press('Enter');
    await page.keyboard.type('pri');
    await menu.getByText('print',{exact:true}).waitFor();
    await source.press('Escape');
    await source.press('Escape');
    await save.click();await saved();
  });
  await t.test('find skips generated matches and permits empty replacements in raw cells',async()=>{
    await editable(JSON.stringify({nbformat:4,cells:[{cell_type:'raw',source:'你你'}]}));
    await view.locator('section.raw').waitFor();
    await view.getByLabel('查找',{exact:true}).click();
    const bar=view.getByRole('search');
    await bar.getByLabel('查找内容').fill('你');
    await bar.getByLabel('显示替换').click();
    await bar.getByLabel('替换为').fill('你好');
    await bar.getByRole('button',{name:'替换',exact:true}).click();
    await bar.getByText('2 / 2').waitFor();
    await bar.getByLabel('替换为').fill('');
    await bar.getByRole('button',{name:'替换',exact:true}).click();
    await view.locator('section.raw pre').filter({hasText:/^你好$/}).waitFor();
    await bar.getByLabel('关闭').click();
    await save.click();await saved();
    assert.equal(JSON.parse(await readFile(copy,'utf8')).cells[0].source,'你好');
  });
  await t.test('edit Markdown, insert/move/convert/delete, undo/redo and serial saves',async()=>{
    await editable(JSON.stringify(sample));
    const title=view.getByRole('heading',{name:'标题',exact:true});
    await title.dblclick();
    await textInEditor('# 修改后');
    await source.press('Escape');
    await view.getByRole('heading',{name:'修改后'}).waitFor();
    await view.getByLabel('单元格类型').selectOption('code');
    await view.getByText(/丢失附件/).waitFor();
    await view.getByRole('button',{name:'代码',exact:true}).click();
    await textInEditor('print(42)');
    await view.getByLabel('完成编辑').click();
    await view.getByLabel('下移',{exact:true}).click();
    await view.getByLabel('单元格类型').selectOption('raw');
    await view.getByLabel('删除',{exact:true}).click();
    await view.getByText('确认删除').click();
    assert.equal(await view.locator('main section').count(),2);
    await view.getByLabel('撤销').click();
    assert.equal(await view.locator('section.raw').count(),1);
    await view.getByLabel('重做').click();
    await view.getByLabel('撤销').click();
    await save.click();await saved();
    const savedDoc=JSON.parse(await readFile(copy,'utf8'));
    assert.deepEqual(savedDoc.cells[0],{...sample.cells[0],source:['# 修改后']});
    assert.deepEqual(savedDoc.cells[1],sample.cells[1]);
    assert.match(savedDoc.cells[2].id,/^[a-f0-9]{16}$/);
    assert.deepEqual(savedDoc.cells[2],{cell_type:'raw',id:savedDoc.cells[2].id,source:['print(42)'],metadata:{}});
    assert.deepEqual(savedDoc.metadata,sample.metadata);assert.equal(savedDoc.extra,true);
    await view.locator('section.code pre').first().dblclick();
    await textInEditor('2');
    await view.getByLabel('单元格类型').selectOption('markdown');
    await view.getByText(/丢失记录/).waitFor();
    await save.click();await saved();
    assert.deepEqual(JSON.parse(await readFile(copy,'utf8')).cells[1],{...sample.cells[1],source:'2'});
    assert.deepEqual(await page.evaluate(()=>window.writes.slice(-2)),['v1','v2']);
  });
  await t.test('dirty navigation, failed save, concurrent typing, conflict and discard',async()=>{
    await editable(JSON.stringify(sample));
    await view.getByRole('heading',{name:'标题',exact:true}).dblclick();
    await textInEditor('draft');
    await page.evaluate(()=>{window.opened=null;window.mode='too-large';});
    await view.getByTitle('README.md').click();
    await view.getByText(/先保存或放弃/).waitFor();
    assert.equal(await page.evaluate(()=>window.opened),null);
    await save.click();
    await view.getByText(/超出宿主/).waitFor();
    await page.evaluate(()=>window.mode='delay');
    await save.click();await view.getByText('保存中…').waitFor();
    await page.waitForFunction(()=>typeof window.resumeWrite==='function');
    await source.press('End');await page.keyboard.insertText(' 2');
    await page.evaluate(()=>window.resumeWrite());
    await view.getByText('未保存',{exact:true}).waitFor();
    assert.deepEqual(JSON.parse(await readFile(copy,'utf8')).cells[0].source,['draft']);
    await page.evaluate(()=>{
      window.mode=null;
      window.data._meta['openai/resource'].etag='external';
      window.data.text=JSON.stringify({nbformat:4,cells:[{cell_type:'markdown',source:'磁盘版本'}]});
    });
    await save.click();
    await view.getByText(/阻止覆盖/).waitFor();
    assert.equal(await source.textContent(),'draft 2');
    assert.equal(await save.isDisabled(),true);
    await view.getByText('放弃并重新加载').click();
    await view.getByText('放弃修改',{exact:true}).click();
    await view.getByText('磁盘版本',{exact:true}).waitFor();
    assert.equal(await save.isDisabled(),true);
  });
  await t.test('empty v4.4 notebook, keyboard undo, multiline source and large metadata numbers',async()=>{
    await editable('{"nbformat":4,"nbformat_minor":4,"metadata":{"token":9876543210123456789},"cells":[]}');
    await view.getByText(/暂无单元格/).waitFor();
    await view.getByRole('button',{name:'Markdown',exact:true}).click();
    await source.waitFor();
    await page.keyboard.insertText('标题');
    await source.press('Meta+z');
    await view.waitForFunction(()=>document.querySelector('.cm-content')?.textContent==='');
    await source.press('Meta+Shift+z');
    await view.waitForFunction(()=>document.querySelector('.cm-content')?.textContent==='标题');
    await source.press('Enter');
    await source.press('Enter');
    await source.press('Escape');
    await save.click();await saved();
    const text=await readFile(copy,'utf8');
    assert.ok(text.includes('9876543210123456789'));
    assert.deepEqual(JSON.parse(text).cells,[{cell_type:'markdown',source:['标题\n','\n'],metadata:{}}]);
  });
  await t.test('language switch preserves edits and command keys respect editor focus',async()=>{
    const cells=['first','second'].map(source=>({cell_type:'markdown',metadata:{},source}));
    await editable(JSON.stringify({nbformat:4,nbformat_minor:4,cells}));
    await view.getByText('first',{exact:true}).dblclick();
    await textInEditor('保存');
    await view.getByLabel('Switch to English').click();
    await view.getByText('Unsaved',{exact:true}).waitFor();
    await view.getByLabel('Cell source',{exact:true}).press('End');
    await page.keyboard.type('abmyjk');
    assert.equal(await source.textContent(),'保存abmyjk');
    await source.press('Escape');
    await page.keyboard.press('j');
    await view.getByLabel('Cell 2',{exact:true}).locator('select').waitFor();
    await page.keyboard.press('y');
    await view.locator('section.code.selected').waitFor();
    await page.keyboard.press('m');
    await view.locator('section.markdown.selected').waitFor();
    await page.keyboard.press('a');
    await source.waitFor();
    assert.equal(await view.locator('section').count(),3);
    await source.press('Escape');
    await page.keyboard.press('b');
    await source.waitFor();
    assert.equal(await view.locator('section').count(),4);
    await source.press('Escape');
    await page.keyboard.press('k');
    await page.keyboard.press('Enter');
    await view.locator('section:nth-child(2) .cm-content').waitFor();
    await source.press('Escape');
    await view.getByRole('button',{name:'Save',exact:true}).click();
    await view.getByText('Saved',{exact:true}).waitFor();
    assert.equal([JSON.parse(await readFile(copy,'utf8')).cells[0].source].flat().join(''),'保存abmyjk');
    await view.getByLabel('切换到中文').click();
    await saved();
  });
  async function action(name) {
    await view.getByRole('button',{name:'单元格操作',exact:true}).click();
    const menu=view.getByRole('dialog',{name:'单元格操作'});
    if (process.env.ACTIONS_SCREENSHOT && name==='运行上方所有格')
      await menu.screenshot({path:process.env.ACTIONS_SCREENSHOT});
    await menu.getByRole('button',{name}).click();
  }
  await t.test('outline unfolds and focuses headings, cell clipboard and undoable output clearing',async()=>{
    const first={...sample.cells[0],source:'# Start\n\n~~~\n# not a heading\n~~~\n\n## **Deep** link'};
    await editable(JSON.stringify({...sample,cells:[first,sample.cells[1]]}));
    await view.getByRole('heading',{name:'Start'}).waitFor();
    await view.locator('section.markdown .fold').click();
    await view.getByRole('button',{name:'标题目录'}).click();
    assert.deepEqual(await view.locator('nav .outline-link').allTextContents(),['Start','Deep link']);
    await view.getByLabel('筛选标题').fill('deep');
    await view.getByLabel('筛选标题').press('Enter');
    await view.locator('section.selected h2:focus').waitFor();
    await page.keyboard.press('c');
    await page.keyboard.press('v');
    await view.locator('section.markdown:nth-child(2)').waitFor();
    await page.keyboard.press('x');
    await view.locator('section.code:nth-child(2).selected').waitFor();
    await action('粘贴到下方');
    await view.locator('section.markdown:nth-child(3)').waitFor();
    await view.locator('section.code .input pre').click();
    await action('复制单元格');
    await action('粘贴到下方');
    await view.locator('section.code.selected .output').waitFor();
    await action('清除当前格输出');
    assert.deepEqual(await view.locator('.count').allTextContents(),['[2]','[ ]']);
    await action('清除全部输出');
    await view.getByText('确认清除').click();
    assert.equal(await view.locator('.output').count(),0);
    await view.getByLabel('撤销').click();
    await save.click();await saved();
    const {cells}=JSON.parse(await readFile(copy,'utf8'));
    assert.equal(new Set(cells.map(c=>c.id)).size,4);
    assert.deepEqual(cells[1],sample.cells[1]);
    assert.deepEqual(cells[2].outputs,[]);
    assert.equal(cells[2].execution_count,null);
    assert.deepEqual({...cells[3],id:first.id},first);
  });
  await t.test('outline docks in the available reader space and floats without moving narrow content',async()=>{
    await page.setViewportSize({width:1210,height:760});
    await load([{cell_type:'markdown',source:'# Overview\n\n## Details\n\n### Notes\n\n# End'}]);
    const nav=view.getByRole('navigation',{name:'标题目录'});
    const toggle=view.getByRole('button',{name:'标题目录',exact:true});
    const tree=view.getByRole('button',{name:'项目文件',exact:true});
    await nav.waitFor();
    await view.waitForFunction(()=>document.querySelector('.reader').getBoundingClientRect().left>=200);
    const resize=view.getByRole('separator');
    await resize.press('ArrowLeft');
    await nav.waitFor({state:'hidden'});
    await view.waitForFunction(()=>document.querySelector('.reader').getBoundingClientRect().left===0);
    await toggle.click();
    await nav.waitFor();
    assert.equal(await view.locator('dialog[open]').count(),0);
    assert.equal((await view.locator('.reader').boundingBox()).x,0);
    await nav.getByText('Details',{exact:true}).click();
    await view.locator('h2:focus').waitFor();
    await nav.waitFor({state:'hidden'});
    await tree.click();
    await nav.waitFor();
    await toggle.click();
    await nav.waitFor({state:'hidden'});
    await page.mouse.move(450,250);
    await toggle.hover();
    await nav.waitFor();
    await page.mouse.move(450,250);
    await nav.waitFor({state:'hidden'});
    await page.setViewportSize({width:879,height:760});
    await view.locator('nav.docked').waitFor({state:'detached'});
    await page.setViewportSize({width:880,height:760});
    await view.locator('nav.docked').waitFor({state:'attached'});
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await toggle.click();
    await nav.waitFor();
    await view.waitForFunction(()=>document.querySelector('.reader').getBoundingClientRect().left>=200);
    await page.setViewportSize({width:879,height:760});
    await nav.waitFor({state:'hidden'});
    await toggle.click();
    await nav.getByLabel('筛选标题').press('Escape');
    await nav.waitFor({state:'hidden'});
    await page.setViewportSize({width:360,height:650});
    await tree.click();await toggle.click();
    await nav.waitFor();
    assert.equal(await tree.getAttribute('aria-expanded'),'false');
    assert.equal(await view.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
    await view.locator('.reader').click({position:{x:330,y:340}});
    await nav.waitFor({state:'hidden'});
    await page.setViewportSize({width:1050,height:820});
  });
  await t.test('outline handles empty documents and reduced motion in read-only previews',async()=>{
    await page.setViewportSize({width:1340,height:740});
    await page.emulateMedia({reducedMotion:'reduce'});
    try {
      await load([{cell_type:'markdown',source:'No headings here'}]);
      await view.getByText('No headings here').waitFor();
      const nav=view.getByRole('navigation');
      const toggle=view.getByRole('button',{name:'标题目录',exact:true});
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      await toggle.click();
      await nav.getByText('没有 Markdown 标题').waitFor();
      await nav.getByLabel('筛选标题').press('Escape');
      await nav.waitFor({state:'hidden'});
      await load([{cell_type:'markdown',source:'# Read only\n\n## Destination'}]);
      const search=nav.getByLabel('筛选标题');
      await search.fill('missing');
      await nav.getByText('没有匹配的 Markdown 标题').waitFor();
      await nav.getByLabel('清空标题筛选').click();
      await nav.getByText('Destination',{exact:true}).click();
      await view.locator('h2:focus.outline-flash').waitFor();
      assert.equal(await nav.evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
      assert.equal(await view.locator('h2:focus').evaluate(el=>getComputedStyle(el,'::after').opacity),'0.2');
    } finally {
      await page.emulateMedia({reducedMotion:'no-preference'});
    }
  });
  await t.test('outline tracks scroll, folds subtrees, reveals filtered duplicate headings and replays a single flash',async()=>{
    await page.setViewportSize({width:1340,height:740});
    const chapters=Array.from({length:9},(_,i)=>({cell_type:'markdown',
      source:'# Chapter '+i+'\n\n## Repeat\n\n#### Note '+i+'\n\n'+('Paragraph\n\n').repeat(6)}));
    await editable(JSON.stringify({nbformat:4,cells:chapters}));
    const nav=view.getByRole('navigation');
    const active=nav.locator('[aria-current=location]');
    await nav.getByText('Chapter 0',{exact:true}).waitFor();
    await nav.getByRole('button',{name:'折叠章节 Chapter 0',exact:true}).click();
    assert.equal(await nav.getByText('Repeat',{exact:true}).count(),8);
    const filter=nav.getByLabel('筛选标题');
    await filter.fill('Note 0');await filter.press('Enter');
    await view.locator('h4:focus').waitFor();
    await filter.fill('');
    await nav.getByText('Chapter 1',{exact:true}).click();
    await nav.getByText('Repeat',{exact:true}).first().click();
    const flash=view.locator('main :is(h1,h2,h3,h4,h5,h6).outline-flash');
    await view.locator('main > section:nth-child(2) h2.outline-flash:focus').waitFor();
    assert.equal(await flash.count(),1);
    assert.deepEqual(await flash.evaluate(el=>{
      const s=getComputedStyle(el,'::after');
      return [s.animationDuration,s.borderRadius,s.pointerEvents,s.left,s.right];
    }),['2s','6px','none','-2px','-2px']);
    await view.waitForFunction(()=>Number(getComputedStyle(document.querySelector('h2:focus'),'::after').opacity)>=.19);
    await flash.evaluate(el=>el.addEventListener('animationstart',()=>el.dataset.replayed='yes',{once:true}));
    await nav.getByText('Repeat',{exact:true}).first().click();
    await view.locator('h2:focus[data-replayed=yes]').waitFor();
    await flash.waitFor({state:'detached'});
    assert.equal(await active.textContent(),'Repeat');
    await view.locator('main > section:nth-child(6) h4').evaluate(el=>el.scrollIntoView({block:'start'}));
    await view.waitForFunction(()=>document.querySelector('nav [aria-current]')?.textContent==='Note 5');
    assert.equal(await flash.count(),0);
    await view.locator('main > section:nth-child(6) h4').dblclick();
    await textInEditor('# New section');
    await nav.getByText('New section',{exact:true}).click();
    await view.locator('h1:focus').filter({hasText:'New section'}).waitFor();
    await view.getByLabel('撤销',{exact:true}).click();
    await nav.getByText('Note 5',{exact:true}).waitFor();
    await saved();
    await page.setViewportSize({width:1050,height:820});
  });
  await t.test('missing Python does not block editing or saving',async()=>{
    const cells=[{cell_type:'code',metadata:{},source:'x=1',outputs:[],execution_count:null}];
    await editable(JSON.stringify({nbformat:4,nbformat_minor:4,cells,metadata:{}}),'missing.ipynb');
    await view.locator('section.code .input pre').filter({hasText:'x=1'}).waitFor();
    const variables=view.getByRole('button',{name:'变量',exact:true});
    await variables.press('Enter');
    await view.getByRole('dialog',{name:'变量'}).getByText(/请先运行可信/).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await variables.evaluate(button=>button===document.activeElement),true);
    assert.deepEqual(diagnostics,[]);
    await view.getByRole('button',{name:'查找',exact:true}).click();
    const find=view.getByRole('search');
    await find.getByLabel('查找内容').fill('x=1');
    await find.getByText('1 / 1').waitFor();
    await find.getByLabel('查找内容').press('Escape');
    await view.locator('section.code .input pre').click();
    await view.getByRole('button',{name:'引用当前单元格',exact:true}).click();
    assert.equal(await view.getByLabel('复制预览').inputValue(),'missing.ipynb · 单元格 1 · 代码 · 整格源码\n\nx=1');
    await page.keyboard.press('Escape');
    assert.deepEqual(diagnostics,[]);
    await view.getByRole('button',{name:'运行单元格',exact:true}).click();
    const dialog=view.getByRole('dialog',{name:'运行本机 Python'});
    await dialog.getByText(/未找到可用的 Python/).waitFor();
    await dialog.getByText('重新检查',{exact:true}).click();
    await dialog.getByText('复制检查请求',{exact:true}).click();
    await dialog.getByText(/已复制，请粘贴/).waitFor();
    assert.equal(await view.evaluate(()=>window.copied),'请帮我检查本机是否有适合 Jupyter Viewer 的 Python，说明可选环境和缺少的依赖。先不要安装、改配置或运行 Notebook。');
    const manual=async value=>{
      await dialog.getByText('手动指定 Python',{exact:true}).click();
      await dialog.getByLabel('解释器绝对路径').fill(value);
      await dialog.getByText('核对路径',{exact:true}).click();
      await dialog.getByText('/resolved/python',{exact:true}).waitFor();
    };
    await manual('/untrusted/python');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(diagnostics.filter(n=>n==='prepare_kernel').length,2);
    assert.ok(!diagnostics.includes('check_python'));
    for(const [value,message,ready] of [['broken',/启动 Python 超时/,false],['core',/缺少内核依赖.*ipykernel/,false],
      ['business',/未找到模块.*demo/,true],['uncertain',/无法确认模块.*demo/,true]]){
      await view.getByRole('button',{name:'运行单元格',exact:true}).click();
      await manual('/'+value+'/python');
      const confirm=dialog.getByText('确认运行',{exact:true});
      assert.equal(await confirm.isDisabled(),true);
      await dialog.getByText('信任并检查',{exact:true}).click();
      await dialog.getByText(message).waitFor();
      if(value==='uncertain')assert.doesNotMatch(await dialog.textContent(),/未找到模块/);
      assert.equal(await confirm.isEnabled(),ready);
      if(ready)await dialog.getByText(/不支持创建/).waitFor();
      assert.equal(await dialog.getByRole('button',{name:'创建专用环境'}).count(),0);
      await dialog.getByText('取消',{exact:true}).click();
    }
    assert.ok(!diagnostics.includes('run_cell'));
    for (const confirm of [false,true]) {
      await view.getByRole('button',{name:'Python 环境'}).click();
      assert.equal(await dialog.getByText('使用此环境',{exact:true}).count(),0);
      await manual('/base/python');
      await dialog.getByText('信任并检查').click();
      await dialog.getByText('创建专用环境',{exact:true}).click();
      await dialog.getByText('/demo/env',{exact:true}).waitFor();
      await dialog.getByText(/未完成的目录可能占用空间/).waitFor();
      assert.match(await dialog.textContent(),/https:\/\/pypi.org\/simple/);
      assert.match(await dialog.textContent(),/jupyter_client.*ipykernel/);
      assert.ok(!diagnostics.includes('create_python'));
      if(confirm) {
        await dialog.getByText('同意创建并下载',{exact:true}).click();
        await dialog.getByText('内核依赖已就绪',{exact:true}).waitFor();
        assert.equal(await dialog.getByText(/未完成的目录可能占用空间/).count(),0);
        assert.equal(diagnostics.filter(n=>n==='create_python').length,1);
        assert.equal(await dialog.getByText('使用此环境',{exact:true}).isEnabled(),true);
        assert.ok(!diagnostics.includes('run_cell'));
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    await view.locator('section.code .input pre').dblclick();
    await textInEditor('x=2');
    await source.press('Escape');
    await save.click();await saved();
    assert.equal(JSON.parse(await readFile(copy,'utf8')).cells[0].source,'x=2');
    const before=diagnostics.filter(n=>n==='check_python').length;
    await view.getByLabel('Switch to English').click();
    await page.setViewportSize({width:360,height:710});
    await view.getByRole('button',{name:'Python environment'}).press('Enter');
    const en=view.getByRole('dialog',{name:'Run local Python'});
    await en.getByText(/No usable Python found/).waitFor();
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await en.getByText('Specify Python manually').press('Enter');
    const input=en.getByLabel('Absolute interpreter path');
    await input.fill('/demo/中文 路径/python');
    await en.getByText('Review path').press('Enter');
    await en.getByText('Trust and check').waitFor();
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await input.fill('/different/python');
    assert.equal(await en.getByText('Trust and check').count(),0);
    await page.keyboard.press('Escape');
    await en.waitFor({state:'hidden'});
    assert.equal(diagnostics.filter(n=>n==='check_python').length,before);
    await view.getByRole('button',{name:'Python environment'}).press('Enter');
    await en.getByText('Specify Python manually').press('Enter');
    await input.fill('/uncertain/python');
    await en.getByText('Review path').press('Enter');
    await en.getByText('Trust and check').press('Enter');
    await en.getByText(/Could not verify module availability.*demo/).waitFor();
    assert.doesNotMatch(await en.textContent(),/Missing modules/);
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.keyboard.press('Escape');
    await en.waitFor({state:'hidden'});
    await view.getByRole('button',{name:'Python environment'}).press('Enter');
    await en.getByText('Specify Python manually').press('Enter');
    await input.fill('/base/python');
    await en.getByText('Review path').press('Enter');
    await en.getByText('Trust and check').press('Enter');
    await en.getByText('Create dedicated environment',{exact:true}).press('Enter');
    await en.getByText(/Incomplete directories may use disk space/).waitFor();
    setupFailure='install';
    await en.getByText('Approve creation and download').press('Enter');
    await en.getByRole('alert').filter({hasText:/Installation failed/}).waitFor();
    await en.getByText('/demo/env',{exact:true}).waitFor();
    await en.getByText(/Keep the parent folder/).waitFor();
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.equal(diagnostics.filter(n=>n==='create_python').length,2);
    assert.ok(!diagnostics.includes('run_cell'));
    await page.keyboard.press('Escape');
    await en.waitFor({state:'hidden'});
    setupFailure='protection';
    await view.getByRole('button',{name:'Python environment'}).press('Enter');
    await en.getByText('Specify Python manually').press('Enter');
    await input.fill('/base/python');
    await en.getByText('Review path').press('Enter');
    await en.getByText('Trust and check').press('Enter');
    await en.getByText('Create dedicated environment',{exact:true}).press('Enter');
    await en.getByText('Approve creation and download').press('Enter');
    await en.getByRole('alert').filter({hasText:/Windows could not protect/}).waitFor();
    assert.equal(await en.getByText('/demo/env',{exact:true}).count(),0);
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await en.getByText('Specify Python manually').press('Enter');
    assert.equal(await input.isEditable(),true);
    assert.equal(diagnostics.filter(n=>n==='create_python').length,3);
    assert.ok(!diagnostics.includes('run_cell'));
    await page.keyboard.press('Escape');
    await en.waitFor({state:'hidden'});
    setupFailure=undefined;
    await page.setViewportSize({width:1050,height:820});
    await view.getByLabel('切换到中文').click();
  });
  await t.test('run only explicitly confirmed, unsaved source through real Python',
    {skip:process.env.VIEWER_KERNEL_TESTS!=='1'},async()=>{
    const cells=['a=1','a * 7'].map(source=>({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}));
    const initial=JSON.stringify({nbformat:4,nbformat_minor:4,cells,metadata:{}})
      .replace('"metadata":{}','"metadata":{"precise":1.0000000000000001}');
    await writeFile(kernelPath,initial);
    await editable(initial,'test-kernel.ipynb');
    const run=view.getByRole('button',{name:'运行单元格',exact:true});
    const confirm=view.getByRole('dialog',{name:'运行本机 Python'});
    await view.locator('section.code pre').first().dblclick();
    await textInEditor('a=6');
    assert.deepEqual(events,[]);
    await source.press('Control+Enter');
    await confirm.waitFor();
    assert.equal(await view.locator('section.selected').getAttribute('aria-label'),'单元格 1');
    assert.deepEqual(events,['prepare_kernel']);
    await confirm.getByText('取消').click();
    await confirm.waitFor({state:'hidden'});
    assert.ok(!events.includes('run_cell'));
    await run.first().click();
    assert.equal(await confirm.getByText('确认运行').isDisabled(),true);
    await confirm.getByText('信任并检查',{exact:true}).click();
    await confirm.getByText('内核依赖已就绪',{exact:true}).waitFor();
    assert.ok(!events.includes('run_cell'));
    await confirm.getByText('确认运行').click();
    await view.getByText('Python 空闲',{exact:true}).waitFor({timeout:20000});
    assert.equal(await view.locator('.count').first().textContent(),'[1]');
    await run.nth(1).click();
    await view.locator('.output pre').filter({hasText:/^42$/}).waitFor();
    assert.equal(events.filter(n=>n==='run_cell').length,2);
    assert.equal(events.filter(n=>n==='prepare_kernel').length,2);
    assert.equal(await readFile(kernelPath,'utf8'),initial);

    await view.locator('section.code .input pre').nth(1).dblclick();
    await textInEditor('import time; time.sleep(1); print(999)');
    await run.nth(1).click();
    await view.locator('section.code .input pre').nth(1).dblclick();
    await textInEditor('a*9');
    await view.getByText(/未写入旧结果/).waitFor();
    await source.press('Escape');
    assert.equal(await view.locator('.output pre').filter({hasText:/999/}).count(),0);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await view.getByText('内核未启动',{exact:true}).waitFor();
    assert.ok(!await save.isDisabled());
    await save.click();await saved();
    const written=await readFile(copy,'utf8');
    assert.ok(written.includes('"precise":1.0000000000000001'));
    const [first,second]=JSON.parse(written).cells;
    assert.equal(first.source,'a=6');
    assert.equal(first.execution_count,1);
    assert.equal(second.source,'a*9');
  });
  const runAll=view.getByRole('button',{name:'全部运行',exact:true});
  const idle=()=>view.getByText('Python 空闲',{exact:true}).waitFor({timeout:20000});
  const approve=async()=>{
    const button=view.getByText('确认运行',{exact:true});
    await button.waitFor();
    if(await button.isDisabled())await view.getByText('信任并检查',{exact:true}).click();
    await button.click();
  };
  const runCell=view.getByRole('button',{name:'运行单元格',exact:true});
  const openFixture=async nb=>{
    const text=JSON.stringify(nb);
    await writeFile(kernelPath,text);
    await editable(text,'test-kernel.ipynb');
    await saved();
    await view.locator('section.code').first().waitFor();
  };
  const kernelOnly={skip:process.env.VIEWER_KERNEL_TESTS!=='1'};
  await t.test('variables open on demand, discard late lists and preserve edits, outputs and focus',kernelOnly,async t=>{
    let pending;
    const defer=async name=>{
      await view.evaluate(()=>{window.variableHeld=false;window.variableReply=undefined;});
      return pending=variableGate={name,...Promise.withResolvers()};
    };
    t.after(async()=>{
      variableGate=undefined;
      pending?.resolve({isError:true,content:[]});
      // Even a failed English preview must not leave a modal or kernel for the next file.
      await page.setViewportSize({width:1050,height:820});
      try {
        await page.evaluate(()=>{
          const panel=document.querySelector('iframe');
          window.ended=false;
          panel.contentWindow.postMessage({jsonrpc:'2.0',id:'end-variables',method:'ui/resource-teardown',params:{}},'*');
        });
        await page.waitForFunction(()=>window.ended);
      } finally {
        await page.evaluate(()=>{
          window.ready=false;
          try { localStorage.removeItem('codex-jupyter-viewer.language'); } catch { /* Opaque test frame. */ }
          const panel=document.querySelector('iframe');
          panel.srcdoc=panel.srcdoc;
        });
        await page.waitForFunction(()=>window.ready);
      }
    });
    const sourceText=`orders=6
首项='A'*600000
超额='B'*500000
单项='中'*1048576
小项=67
unsupported=[]
globals()['<img src="https://invalid.test/"/>']='SECRET_VALUE'
orders*7`;
    await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells:[
      {cell_type:'code',metadata:{},source:sourceText,outputs:[],execution_count:null}
    ]});
    const before=await readFile(kernelPath,'utf8');
    const writes=await page.evaluate(()=>window.writes.length);
    const count=()=>events.filter(name=>name==='list_variables').length;
    const previews=()=>events.filter(name=>name==='preview_variable').length;
    const originalPreviews=previews();
    const prior=count();
    await runCell.first().click();await approve();await idle();
    const executes=events.filter(n=>n==='run_cell').length;
    assert.equal(count(),prior);
    const button=view.getByRole('button',{name:'变量',exact:true});
    const dialog=view.getByRole('dialog',{name:'变量',exact:true});
    await button.press('Enter');
    await dialog.getByRole('cell',{name:'orders',exact:true}).waitFor();
    assert.equal(await dialog.locator('img').count(),0);
    assert.doesNotMatch(await dialog.textContent(),/SECRET_VALUE/);
    assert.equal(count(),prior+1);
    assert.equal(previews(),originalPreviews);
    const orders=dialog.getByRole('button',{name:'orders',exact:true});
    await orders.press('Enter');
    await dialog.locator('.variable-value').filter({hasText:/^6$/}).waitFor();
    assert.equal(previews(),originalPreviews+1);
    assert.doesNotMatch(await dialog.textContent(),/SECRET_VALUE/);
    const back=dialog.getByRole('button',{name:'返回列表'});
    assert.equal(await back.evaluate(b=>b===document.activeElement),true);
    await back.press('Enter');
    assert.equal(await orders.evaluate(b=>b===document.activeElement),true);
    assert.equal(count(),prior+1);
    assert.equal(await dialog.locator('.variable-value').count(),0);
    const checkCapacity=async(panel,back,en)=>{
      const lists=count();
      const pick=name=>panel.getByRole('button',{name,exact:true}).press('Enter');
      const value=panel.locator('.variable-value');
      await pick('首项');
      await panel.getByText(en?'Preview truncated.':'预览已截断。').waitFor();
      assert.equal(await value.textContent(),'A'.repeat(199)+'…');
      await back.press('Enter');
      for(const name of ['超额','单项']){
        await pick(name);
        const status=panel.getByRole('status');
        await status.filter({hasText:/1 MiB|引用已失效|reference expired/}).waitFor();
        assert.match(await status.textContent(),en?/1 MiB.*select a smaller value/:/1 MiB.*选择较小的值/);
        assert.doesNotMatch(await status.textContent(),/刷新|Refresh|截断|truncated/);
        assert.equal(await value.count(),0);
        assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
        await back.press('Enter');
        assert.equal(await panel.getByRole('button',{name,exact:true}).evaluate(el=>el===document.activeElement),true);
      }
      await pick('unsupported');
      await value.getByText(en?'Preview unavailable':'不支持预览').waitFor();
      await back.press('Enter');
      await pick('小项');
      await value.filter({hasText:/^67$/}).waitFor();
      await back.press('Enter');
      assert.equal(count(),lists);
    };
    await checkCapacity(dialog,back,false);
    await dialog.getByRole('button',{name:'刷新'}).press('Enter');
    await dialog.getByRole('row',{name:'orders int'}).getByRole('cell',{name:'int',exact:true}).waitFor();
    assert.equal(count(),prior+2);
    await dialog.getByRole('button',{name:'关闭'}).press('Enter');
    assert.equal(await button.evaluate(el=>document.activeElement===el),true);
    const held=await defer('list_variables');
    await button.press('Enter');
    await dialog.getByText(/正在读取变量/).waitFor();
    await view.waitForFunction(()=>window.variableHeld);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await view.getByLabel('Switch to English').click();
    await page.setViewportSize({width:360,height:710});
    await view.getByRole('button',{name:'Variables',exact:true}).press('Enter');
    const en=view.getByRole('dialog',{name:'Variables',exact:true});
    await en.getByRole('cell',{name:'orders',exact:true}).waitFor();
    held.resolve({content:[],structuredContent:{items:[{name:'STALE',type:'int'}],truncated:false}});
    await view.waitForFunction(()=>window.variableReply);
    await view.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.doesNotMatch(await en.textContent(),/STALE/);
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth && document.body.scrollWidth<=innerWidth),true);
    const refresh=en.getByRole('button',{name:'Refresh',exact:true});
    const failure=await defer('list_variables');
    failure.resolve({isError:true,content:[{type:'text',text:'SYNTHETIC_DIAGNOSTIC'}]});
    await refresh.press('Enter');
    await en.getByText(/Cannot read variables/).waitFor();
    assert.doesNotMatch(await en.textContent(),/orders|SYNTHETIC_DIAGNOSTIC/);
    await refresh.press('Enter');
    await en.getByRole('cell',{name:'orders',exact:true}).waitFor();
    const pick=en.getByRole('button',{name:'orders',exact:true});
    const enBack=en.getByRole('button',{name:'Back to list'});
    await checkCapacity(en,enBack,true);
    const table=await defer('preview_variable');
    const literal='<img src="https://invalid.test/">';
    table.resolve({content:[],structuredContent:{kind:'table',truncated:true,rows:200,columns:14,
      head:['City','City','Status','Notes','Notes'],data:[['上海','',null,false,literal]]}});
    await pick.press('Enter');
    await en.getByText('Rows shown 1 / 200 · Columns shown 5 / 14').waitFor();
    await en.getByText(/limited sample of its current contents/).waitFor();
    await en.getByText('Preview truncated.').waitFor();
    const sample=en.getByRole('region',{name:'Table preview'});
    assert.deepEqual(await sample.locator('td').allTextContents(),['上海','Empty string','Missing','Preview unavailable',literal]);
    assert.equal(await sample.locator('img').count(),0);
    assert.equal(await sample.evaluate(el=>el.scrollWidth>el.clientWidth),true);
    assert.equal(await en.evaluate(el=>el.scrollWidth<=el.clientWidth && document.body.scrollWidth<=innerWidth),true);
    await enBack.press('Enter');
    const malformed=await defer('preview_variable');
    malformed.resolve({content:[],structuredContent:{kind:'table',rows:1,columns:1,head:['x'],data:[{}]}});
    await pick.press('Enter');
    await en.getByText(/Cannot read variables/).waitFor();
    await en.getByText(/Refresh and select it again/).waitFor();
    assert.equal(await pick.count(),0);
    assert.equal(await en.locator('.variable-value').count(),0);
    assert.equal(await en.locator('.variable-table').count(),0);
    await refresh.press('Enter');
    await pick.waitFor();
    const late=await defer('preview_variable');
    await pick.press('Enter');
    await en.getByText(/Reading variables/).waitFor();
    await view.waitForFunction(()=>window.variableHeld);
    await enBack.press('Enter');
    await pick.press('Enter');
    await en.locator('.variable-value').filter({hasText:/^6$/}).waitFor();
    late.resolve({content:[],structuredContent:{kind:'scalar',value:'STALE_DETAIL',truncated:false}});
    await view.waitForFunction(()=>window.variableReply);
    await view.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await en.locator('.variable-value').textContent(),'6');
    await enBack.press('Enter');
    // Send both real requests, forwarding the first only after the second succeeded.
    const reversed=await defer('preview_variable');
    const sent=previews();
    await en.getByRole('button',{name:'小项',exact:true}).press('Enter');
    await view.waitForFunction(()=>window.variableHeld);
    await enBack.press('Enter');
    await pick.press('Enter');
    await en.locator('.variable-value').filter({hasText:/^6$/}).waitFor();
    reversed.resolve();
    await view.waitForFunction(()=>window.variableReply);
    assert.equal(await view.evaluate(()=>window.variableReply.isError),true);
    assert.equal(previews(),sent+2);
    assert.equal(await en.locator('.variable-value').textContent(),'6');
    await enBack.press('Enter');
    const closed=await defer('preview_variable');
    await pick.press('Enter');
    await en.getByText(/Reading variables/).waitFor();
    await view.waitForFunction(()=>window.variableHeld);
    await page.keyboard.press('Escape');
    await en.waitFor({state:'hidden'});
    await view.getByRole('button',{name:'Variables',exact:true}).press('Enter');
    await pick.waitFor();
    closed.resolve({content:[],structuredContent:{kind:'scalar',value:'CLOSED_DETAIL',truncated:false}});
    await view.waitForFunction(()=>window.variableReply);
    await view.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.doesNotMatch(await en.textContent(),/CLOSED_DETAIL|STALE_DETAIL/);
    await page.keyboard.press('Escape');
    await view.getByLabel('切换到中文').click();
    await page.setViewportSize({width:1050,height:820});
    assert.equal(events.filter(n=>n==='run_cell').length,executes);
    assert.equal(await view.locator('.count').first().textContent(),'[1]');
    assert.equal(await view.locator('.output pre').first().textContent(),'42');
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
    assert.equal(await readFile(kernelPath,'utf8'),before);
    await view.getByLabel('重启内核',{exact:true}).click();
    await view.getByText('确认重启').click();await idle();
    await button.click();
    await dialog.getByText(/暂无可显示的变量/).waitFor();
    await page.keyboard.press('Escape');
    await view.getByLabel('关闭内核',{exact:true}).click();
    await save.click();await saved();
  });
  await t.test('manual selection stays prepared until a separate first run confirmation',kernelOnly,async()=>{
    await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells:[
      {cell_type:'code',metadata:{},source:'6 * 7',outputs:[],execution_count:null}
    ]});
    const before=events.length;
    await view.getByRole('button',{name:'Python 环境'}).click();
    const dialog=view.getByRole('dialog',{name:'运行本机 Python'});
    const python=await dialog.locator('.python-check code').first().textContent();
    await dialog.getByText('手动指定 Python').click();
    await dialog.getByLabel('解释器绝对路径').fill(python);
    await dialog.getByText('核对路径').click();
    await dialog.getByText('信任并检查').waitFor();
    assert.deepEqual(events.slice(before),['prepare_kernel','inspect_python']);
    await dialog.getByText('信任并检查').click();
    await dialog.getByText('使用此环境').click();
    await dialog.waitFor({state:'hidden'});
    await runCell.first().click();
    await dialog.getByText('内核依赖已就绪').waitFor();
    assert.deepEqual(events.slice(before),['prepare_kernel','inspect_python','check_python']);
    assert.equal(await dialog.locator('.python-check code').first().textContent(),python);
    await dialog.getByText('确认运行').click();
    await idle();
    await view.locator('.output pre').filter({hasText:/^42$/}).waitFor();
    assert.equal(events.slice(before).filter(name=>name==='run_cell').length,1);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await save.click();await saved();
  });
  await t.test('both __main__ import forms keep the first-run confirmation',kernelOnly,async()=>{
    for(const code of ['import __main__\n42','x=42\nfrom __main__ import x\nx']){
      await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells:[
        {cell_type:'code',metadata:{},source:code,outputs:[],execution_count:null}
      ]});
      const before=events.length;
      await runCell.first().click();
      const dialog=view.getByRole('dialog',{name:'运行本机 Python'});
      const confirm=dialog.getByText('确认运行',{exact:true});
      assert.equal(await confirm.isDisabled(),true);
      await dialog.getByText('信任并检查',{exact:true}).click();
      await dialog.getByText('内核依赖已就绪',{exact:true}).waitFor();
      assert.match(await dialog.textContent(),/已检查 3/);
      assert.doesNotMatch(await dialog.textContent(),/未找到模块|无法确认模块/);
      assert.deepEqual(events.slice(before),['prepare_kernel','check_python']);
      await confirm.click();await idle();
      await view.locator('.output pre').filter({hasText:/^42$/}).waitFor();
      assert.equal(events.slice(before).filter(n=>n==='run_cell').length,1);
      await view.getByLabel('关闭内核',{exact:true}).click();
      await save.click();await saved();
    }
  });
  await t.test('explicit dependency probe, run ranges and transient timings',kernelOnly,async()=>{
    const cells=['import os as x, math\nprint(11)',
      'if False:\n    from viewer_definitely_missing import test\nprint(22)',
      '# import ignored_comment\nprint(33)'].map(source=>({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}));
    await openFixture({nbformat:4,nbformat_minor:4,cells,metadata:{}});
    const before=events.length;
    await view.getByRole('button',{name:'Python 环境'}).click();
    await view.getByText('信任并检查',{exact:true}).click();
    await view.locator('.python-check').getByText(/未找到模块.*viewer_definitely_missing$/).waitFor();
    assert.match(await view.locator('.python-check').textContent(),/已检查 5/);
    assert.deepEqual(events.slice(before),['prepare_kernel','check_python']);
    await view.getByText('使用此环境',{exact:true}).click();
    await view.locator('section.code .input pre').nth(1).click();
    for (const [name,counts] of [['运行上方所有格',['[1]','[ ]','[ ]']],['运行下方所有格',['[1]','[ ]','[2]']],
      ['从当前格运行到末尾',['[1]','[3]','[4]']]]) {
      await action(name);await approve();await idle();
      assert.deepEqual(await view.locator('.count').allTextContents(),counts);
    }
    assert.equal(await view.locator('section .elapsed').count(),3);
    await view.getByRole('button',{name:'Python 环境'}).click();
    await view.getByText('取消',{exact:true}).filter({visible:true}).click();
    await idle();
    await runCell.last().click();await idle();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[1]','[3]','[5]']);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await save.click();await saved();
    assert.doesNotMatch(await readFile(copy,'utf8'),/duration_ms|elapsed/);
  });
  await t.test('Shift+Enter, live output, run all, safe table and PNG, save/reload',kernelOnly,async()=>{
    const demo=JSON.parse(await readFile('tests/运行验收.ipynb','utf8'));
    demo.cells[0].attachments={keep:{'image/png':'AA=='}};
    await openFixture(demo);
    await view.locator('section.code .input pre').first().dblclick();
    await source.press('Shift+Enter');
    await approve();
    await view.locator('.output pre').filter({hasText:/^准备计算…\s*$/}).waitFor({timeout:15000});
    assert.ok(await runAll.isDisabled());
    await idle();
    assert.equal(await view.locator('.selected').getAttribute('aria-label'),'单元格 3');
    await runAll.click();
    await view.getByText('取消',{exact:true}).filter({visible:true}).click();
    await idle();
    await view.getByLabel('Switch to English').click();
    await view.getByText('Python idle',{exact:true}).waitFor();
    await view.getByRole('button',{name:'Run all',exact:true}).click();
    await view.getByText(/Only run trusted code/).waitFor();
    await view.getByText('Confirm run',{exact:true}).click();
    await view.getByLabel('切换到中文').click();
    await view.locator('.output td').filter({hasText:'42'}).waitFor({timeout:15000});
    await idle();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[2]','[3]','[4]']);
    if (process.env.KERNEL_SCREENSHOT) {
      await page.setViewportSize({width:1260,height:1040});
      await view.locator('.reader').evaluate(node=>node.scrollTop=0);
      await page.screenshot({path:process.env.KERNEL_SCREENSHOT});
    }
    assert.deepEqual(JSON.parse(await readFile(kernelPath,'utf8')),demo);
    await save.click();await saved();
    const reread=JSON.parse(await readFile(copy,'utf8'));
    assert.deepEqual(reread.metadata,demo.metadata);
    assert.deepEqual(reread.cells[0],demo.cells[0]);
    assert.equal(reread.cells[2].outputs[0].data['text/plain'],'42');
    assert.equal(reread.cells[2].execution_count,3);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await view.getByText('内核未启动',{exact:true}).waitFor();
    await editable(JSON.stringify(reread),'test-kernel.ipynb');
    await view.locator('.output td').last().waitFor();
    const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    await view.locator('section.code .input pre').last().dblclick();
    await textInEditor("from IPython.display import display\ndisplay({'image/png':'"+png+"'},raw=True)\ndisplay({'text/html':'<table><tr><td onclick=alert(1)>OK<img src=https://invalid.local/></td></tr></table><script>alert(2)</script>'},raw=True)");
    await runCell.last().click();await approve();await idle();
    await view.waitForFunction(()=>document.querySelector('.output img')?.naturalWidth===1);
    assert.equal(await view.locator('td').textContent(),'OK');
    await save.click();await saved();
    const outputs=JSON.parse(await readFile(copy,'utf8')).cells.at(-1).outputs;
    assert.equal(outputs[0].data['image/png'],png);
    assert.doesNotMatch(outputs[1].data['text/html'],/onclick|img|script/);
    await view.getByLabel('关闭内核',{exact:true}).click();
  });
  const stop=view.getByLabel('停止',{exact:true});
  const hold=async(beforeRun,close=false)=>{
    await page.evaluate(()=>window.held='');
    const gate=executionGate={...Promise.withResolvers(),beforeRun};
    try {
      await runAll.click();await approve();
      await page.waitForFunction(state=>window.held===state,beforeRun?'run':'result');
      if(close)await view.getByLabel('关闭内核',{exact:true}).click();
      else {
        await stop.press('Enter');
        await page.waitForFunction(()=>window.held==='stop');
      }
    } finally {
      executionGate=undefined;
      gate.resolve();
    }
  };
  await t.test('stop before relay, after completion and discard a closed session result',kernelOnly,async()=>{
    const cells=['n=99\nprint("ran")','globals().get("n",6)*7'].map(source=>
      ({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}));
    cells[0].execution_count=17;
    cells[0].outputs=[{output_type:'stream',name:'stdout',text:'saved output'}];
    await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells});
    const counts=()=>view.locator('.count').allTextContents();
    const runs=()=>events.filter(name=>name==='run_cell').length;
    const before=runs();
    const writes=await page.evaluate(()=>window.writes.length);
    await hold(true);await idle();
    await view.getByText(/当前格未提交给内核。 已完成 0 格，未运行 2 格/).waitFor();
    assert.equal(runs(),before+1);
    assert.deepEqual(await counts(),['[17]','[ ]']);
    await view.getByText('saved output',{exact:true}).waitFor();
    await saved();
    await view.getByLabel('Switch to English').click();
    await page.setViewportSize({width:390,height:840});
    await view.getByText(/Cancelled before sending.*Completed 0, not run 2/).waitFor();
    assert.equal(await view.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
    await page.setViewportSize({width:1050,height:820});
    await view.getByLabel('切换到中文').click();
    await runCell.last().click();await idle();
    await view.locator('.output pre').filter({hasText:/^42$/}).waitFor();
    assert.deepEqual(await counts(),['[17]','[1]']);
    await hold(false,true);
    await view.getByText('内核未启动',{exact:true}).waitFor();
    await runCell.last().click();await approve();await idle();
    assert.deepEqual(await counts(),['[17]','[1]']);
    await view.getByText('saved output',{exact:true}).waitFor();
    await hold(false);await idle();
    await view.getByText(/当前格已完成，已停止队列。 已完成 1 格，未运行 1 格/).waitFor();
    assert.equal(runs(),before+5);
    assert.deepEqual(await counts(),['[2]','[1]']);
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await save.click();await saved();
  });
  await t.test('switch after stop before relay, ignore a late verification and confirm the first run in B',kernelOnly,async()=>{
    const cells=['unexpected=True','import sys\nprint(sys.executable)\nn=globals().get("n",5)+1\nn*7'].map(source=>
      ({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}));
    cells[0].execution_count=17;
    cells[0].outputs=[{output_type:'stream',name:'stdout',text:'saved output'}];
    await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells});
    const runs=()=>events.filter(name=>name==='run_cell').length;
    const before=runs(),writes=await page.evaluate(()=>window.writes.length);
    await hold(true);await idle();
    await view.getByText(/当前格未提交给内核/).waitFor();
    const status=view.getByRole('button',{name:'Python 环境'});
    const dialog=view.getByRole('dialog',{name:'运行本机 Python'});
    const original=await status.getAttribute('title');
    // A separate offline environment using the trusted test interpreter's kernel packages.
    const folder=join(temp,'环境 B');
    const python=(exe,args)=>execFileSync(exe,['-I','-B','-X','utf8',...args],{encoding:'utf8'}).trim();
    python(original,['-m','venv','--without-pip',folder]);
    const other=join(folder,process.platform==='win32'?'Scripts/python.exe':'bin/python');
    const packages=python(other,['-c','import sysconfig;print(sysconfig.get_path("purelib"))']);
    await writeFile(join(packages,'fixture.pth'),python(original,['-c','import site;print("\\n".join(site.getsitepackages()))'])+'\n');
    const choose=async path=>{
      await status.click();
      await dialog.getByText('手动指定 Python').click();
      await dialog.getByLabel('解释器绝对路径').fill(path);
      await dialog.getByText('核对路径').click();
      await dialog.getByText('信任并检查').click();
      await dialog.getByText('内核依赖已就绪').waitFor();
      return dialog.getByText('确认切换',{exact:true});
    };
    const confirm=await choose(other);
    const gate=executionGate={...Promise.withResolvers(),verify:true};
    try {
      await confirm.click();
      await page.waitForFunction(()=>window.held==='switch');
      await page.keyboard.press('Escape');await idle();
    } finally {
      executionGate=undefined;
      gate.resolve();
    }
    assert.equal(await status.getAttribute('title'),original);
    await (await choose(other)).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await status.getAttribute('title'),other);
    await view.getByText('内核未启动',{exact:true}).waitFor();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[17]','[ ]']);
    await view.getByText('saved output',{exact:true}).waitFor();
    await saved();
    await runCell.last().click();
    await dialog.getByText('确认运行',{exact:true}).waitFor();
    assert.equal(await dialog.locator('.python-check code').first().textContent(),other);
    assert.equal(runs(),before+1);
    await approve();await idle();
    assert.equal(runs(),before+2);
    assert.deepEqual(await view.locator('.count').allTextContents(),['[17]','[1]']);
    const output=view.locator('section.code').last().locator('.output pre');
    assert.deepEqual((await output.allTextContents()).map(s=>s.trim()),[other,'42']);
    await choose(original);
    await dialog.getByText('取消',{exact:true}).click();await idle();
    await runCell.last().click();await idle();
    assert.deepEqual((await output.allTextContents()).map(s=>s.trim()),[other,'49']);
    assert.deepEqual(await view.locator('.count').allTextContents(),['[17]','[2]']);
    assert.equal(runs(),before+3);
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
    await view.getByLabel('关闭内核',{exact:true}).click();
    await save.click();await saved();
  });
  await t.test('interrupt live queue, keep state, restart and stop on error',kernelOnly,async()=>{
    const cells=['import time\nx=21\nprint("started",flush=True)\ntime.sleep(30)','x*2','print(333)']
      .map(source=>({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}));
    await openFixture({nbformat:4,nbformat_minor:4,metadata:{},cells});
    await view.locator('section.code .input pre').filter({hasText:'time.sleep'}).waitFor();
    await runAll.click();await approve();
    await view.locator('.output pre').filter({hasText:'started'}).waitFor({timeout:15000});
    const lists=events.filter(n=>n==='list_variables').length;
    await view.getByRole('button',{name:'变量',exact:true}).click();
    await view.getByRole('dialog',{name:'变量'}).getByText(/内核忙碌/).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(events.filter(n=>n==='list_variables').length,lists);
    await view.getByLabel('停止',{exact:true}).click();
    await idle();
    await view.getByText(/当前格已中断，部分代码可能已执行。 已完成 0 格，未运行 2 格/).waitFor();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[1]','[ ]','[ ]']);
    await runCell.nth(1).click();
    await view.locator('.output pre').filter({hasText:/^42$/}).waitFor();
    await view.getByLabel('重启内核',{exact:true}).click();
    await view.getByText('确认重启').click();await idle();
    await view.locator('section.code .input pre').first().dblclick();
    await textInEditor('y=1');
    await source.press('Escape');
    await runAll.click();await approve();
    await view.getByText(/执行失败，已停止队列/).waitFor();
    await view.getByText(/已完成 1 格，未运行 1 格/).waitFor();
    await view.locator('.output .error').filter({hasText:'NameError'}).waitFor();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[1]','[2]','[ ]']);
    await save.click();await saved();
    await view.getByLabel('关闭内核',{exact:true}).click();
  });
  await t.test('code and output follow review, undo, move and the current run target',kernelOnly,async()=>{
    const nb={nbformat:4,nbformat_minor:5,metadata:{},cells:['print(10)','print(20)'].map((source,i)=>({
      id:'code-'+i,cell_type:'code',metadata:{},source,execution_count:null,
      outputs:[{output_type:'display_data',data:{},metadata:{}}]
    }))};
    const before=events.filter(n=>n==='run_cell').length;
    const writes=await page.evaluate(()=>window.writes.length);
    await openFixture(nb);
    const cells=view.locator('section.code');
    const first=cells.first();
    await first.getByText('该输出没有可预览的静态内容。').waitFor();
    await view.getByLabel('Switch to English').click();
    await first.getByText('No static preview available.').waitFor();
    await view.getByLabel('切换到中文').click();
    await page.evaluate(()=>{
      const disk=JSON.parse(window.data.text);
      disk.cells[0].source='print(35)';
      disk.cells[0].outputs=[{output_type:'stream',name:'stdout',text:'disk output'}];
      window.data.text=JSON.stringify(disk);
      window.data._meta['openai/resource'].etag='v2';
    });
    await view.getByRole('button',{name:'审阅修改',exact:true}).click();
    const review=view.getByRole('dialog',{name:'审阅修改'});
    await review.getByRole('button',{name:'使用磁盘版本',exact:true}).click();
    await review.getByRole('button',{name:'应用到编辑器',exact:true}).click();
    await first.getByText('disk output').waitFor();
    await view.getByLabel('撤销',{exact:true}).click();
    await first.getByText('该输出没有可预览的静态内容。').waitFor();
    assert.equal(await first.locator('.input pre').textContent(),'print(10)');
    await view.getByLabel('重做',{exact:true}).click();
    await first.getByText('disk output').waitFor();
    await first.locator('.input pre').click();
    await view.getByLabel('下移',{exact:true}).click();
    await cells.last().getByText('disk output').waitFor();
    await cells.last().locator('.input pre').dblclick();
    await textInEditor('print(6*7)');
    await source.press('Escape');
    await cells.last().locator('.input pre').filter({hasText:'print(6*7)'}).waitFor();
    assert.equal(events.filter(n=>n==='run_cell').length,before);
    await runCell.last().click();await approve();await idle();
    await cells.last().locator('.output pre').filter({hasText:/^42\s*$/}).waitFor();
    assert.equal(await first.locator('.input pre').textContent(),'print(20)');
    await first.getByText('该输出没有可预览的静态内容。').waitFor();
    assert.deepEqual(await view.locator('.count').allTextContents(),['[ ]','[1]']);
    assert.equal(events.filter(n=>n==='run_cell').length,before+1);
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
    await save.click();await saved();
    const written=JSON.parse(await readFile(copy,'utf8')).cells;
    assert.deepEqual(written.map(c=>[c.id,c.source]),[['code-1','print(20)'],['code-0','print(6*7)']]);
    assert.equal(written[1].outputs[0].text.trim(),'42');
    await view.getByLabel('关闭内核',{exact:true}).click();
    await view.getByText('内核未启动',{exact:true}).waitFor();
  });
  await t.test('move current cell, edit queued code and prevent a conflicting write',kernelOnly,async()=>{
    const before=events.filter(n=>n==='run_cell').length;
    const nb={nbformat:4,nbformat_minor:4,metadata:{},cells:[
      // Let the browser commit the edit before the kernel advances the queue.
      `import time
from pathlib import Path
print("live", flush=True)
deadline = time.monotonic() + 30
while not Path("edit-ready").exists():
    if time.monotonic() > deadline:
        raise TimeoutError("Browser did not finish editing")
    time.sleep(0.05)
123`, 'print(999)'
    ].map(source=>({cell_type:'code',metadata:{},source,outputs:[],execution_count:null}))};
    await openFixture(nb);
    await view.locator('section.code .input pre').filter({hasText:'live'}).waitFor();
    await runAll.dblclick();await approve();
    await view.locator('.output pre').filter({hasText:'live'}).waitFor({timeout:15000});
    await view.locator('.input pre').first().click();
    await view.getByLabel('下移',{exact:true}).click();
    await view.locator('.input pre').first().dblclick();
    await textInEditor('print(555)');
    await source.press('Escape');
    await view.locator('.input pre').first().filter({hasText:'print(555)'}).waitFor();
    const writes=await page.evaluate(()=>window.writes.length);
    await view.getByRole('button',{name:'审阅修改',exact:true}).press('Enter');
    const review=view.getByRole('dialog',{name:'审阅修改'});
    await review.getByText(/运行中，请在结束后重新检查/).waitFor();
    await writeFile(join(project,'课件','edit-ready'),'');
    await review.getByText(/我的编辑已变化/).waitFor();
    await review.getByRole('button',{name:'重新核对'}).press('Enter');
    await review.getByText(/磁盘与上次保存一致/).waitFor();
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
    await page.keyboard.press('Escape');
    await review.waitFor({state:'hidden'});
    await view.getByText(/待运行单元格已更改/).waitFor();
    assert.equal(events.filter(n=>n==='run_cell').length,before+1);
    assert.deepEqual(await view.locator('.count').allTextContents(),['[ ]','[1]']);
    assert.equal(await view.locator('section.code').last().locator('.output pre').last().textContent(),'123');
    const old=await readFile(copy,'utf8');
    await page.evaluate(()=>window.data._meta['openai/resource'].etag='external');
    await save.click();await view.getByText(/阻止覆盖/).waitFor();
    assert.equal(await readFile(copy,'utf8'),old);
    await view.getByLabel('关闭内核',{exact:true}).click();
  });
  assert.deepEqual(errors,[]);
});

async function selectText(locator,from,to,shortcut=false) {
  return locator.evaluate((root,[from,to,shortcut])=>{
    root.scrollIntoView({block:'nearest'});
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    function position(n) {
      walker.currentNode=root;
      while (walker.nextNode()) {
        if (n<=walker.currentNode.length) return [walker.currentNode,n];
        n-=walker.currentNode.length;
      }
      throw Error('offset outside text');
    }
    window.focus();
    window.getSelection().removeAllRanges();
    window.getSelection().setBaseAndExtent(...position(from),...position(to));
    // Capture the shortcut before the browser can deliver selectionchange.
    if (shortcut) {
      const text=getSelection().toString();
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
        key:'F10',altKey:true,bubbles:true,cancelable:true
      }));
      return text;
    }
  },[from,to,shortcut]);
}

async function selectEditorEnd(view,menu) {
  const editor=view.locator('.cm-content');
  await editor.press('ControlOrMeta+End');
  for (let i=0;i<4;i++) await editor.press('Shift+ArrowLeft');
  await menu.waitFor();
  const row=editor.locator('.cm-line').last();
  const text=await row.textContent();
  assert.equal(await view.evaluate(()=>getSelection().toString()),text.slice(-4));
  return {row,end:text.length};
}

test('selection fallback previews one local reference and copies only on request',async t=>{
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:670,height:810}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>{errors.push('unexpected network access');return route.abort();});
  const raw=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{marker:'META_810'},cells:[
    {cell_type:'code',source:['OLD_803'],outputs:[]},
    {cell_type:'code',source:'OTHER_805',outputs:[
      {output_type:'stream',name:'stderr',text:'OUTPUT_806'},
      {output_type:'error',ename:'TypeError',evalue:'ERROR_807',traceback:['TRACE_809','TypeError: ERROR_807']},
      {output_type:'error',ename:'ValueError',evalue:'ERROR_808\nTRACE_809',traceback:['TRACE_809','ValueError: ERROR_808']}
    ]},
    {cell_type:'markdown',source:['# Demo\r\n','Line two']}
  ]});
  const composer={text:'DRAFT_812',attachments:['ATTACH_813.txt']};
  const html=await readFile('plugin/dist/viewer.html','utf8');
  await page.evaluate(({raw,composer,html})=>{
    const panel=document.createElement('iframe');
    panel.name='viewer';panel.style='position:fixed;inset:0;width:100%;height:100%;border:none';
    window.composer=composer;window.notebook=raw;window.requests=[];
    window.openSample=writable=>{
      window.writable=writable;
      panel.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',
        params:{arguments:{file:{name:'QA_FILE_802.ipynb',resourceUri:'host-resource://sample'}}}},'*');
    };
    window.addEventListener('message',event=>{
      if (event.source!==panel.contentWindow) return;
      const {method,params,id}=event.data;
      const reply=result=>panel.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*');
      if(method==='ui/initialize')reply({protocolVersion:params.protocolVersion,hostInfo:{name:'Test',version:'1'},
        hostCapabilities:{serverTools:{},message:{text:{}},updateModelContext:{text:{}},
          experimental:{'openai/resource':{}}},hostContext:{locale:'zh-CN',theme:'light'}});
      else if(method==='ui/notifications/initialized')window.openSample(true);
      else if(method==='resources/read')reply({contents:[{uri:params.uri,text:window.notebook,
        _meta:{'openai/resource':{etag:'v1',writable:window.writable}}}]});
      else if(method!=='ui/notifications/size-changed') window.requests.push(event.data);
    });
    panel.srcdoc=html;document.body.append(panel);
  },{raw,composer,html});
  await page.waitForFunction(()=>window.writable);
  const view=page.frame({name:'viewer'});
  await view.getByText('已保存',{exact:true}).waitFor();
  const mockClipboard=()=>view.evaluate(()=>{
    window.copies=[];
    window.clipMode='ok';
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{
      window.copies.push(value);
      if(window.clipMode==='deny') throw Error('denied');
      if(window.clipMode==='delay') await new Promise(resolve=>window.late=resolve);
    }}});
  });
  await mockClipboard();
  const copies=()=>view.evaluate(()=>window.copies);
  const first=view.locator('section').first();
  const editor=first.locator('.cm-content');
  const ask=first.getByRole('button',{name:'引用当前单元格',exact:true});
  const dialog=view.getByRole('dialog',{name:'添加到对话'});
  const preview=dialog.getByLabel('复制预览');
  const copy=dialog.getByRole('button',{name:'复制引用与问题'});
  const question=dialog.getByLabel('你的问题');
  const cancel=()=>dialog.getByRole('button',{name:'取消',exact:true}).click();
  const prefix='QA_FILE_802.ipynb · 单元格 1 · 代码 · 整格源码';
  const edited=prefix+' · 未保存\n\n中文_NEW_804';
  await first.locator('.input pre').dblclick();
  await editor.press('ControlOrMeta+a');
  await page.keyboard.insertText('中文_NEW_804');
  await ask.press('Enter');
  assert.equal(await preview.inputValue(),edited);
  await question.press('ControlOrMeta+s');
  await question.press('Control+Enter');
  await question.fill('这个变量从哪里来？');
  assert.equal(await preview.inputValue(),prefix+' · 未保存\n\n这个变量从哪里来？\n\n中文_NEW_804');
  if(process.env.ASK_SCREENSHOT) await page.screenshot({path:process.env.ASK_SCREENSHOT});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await editor.textContent(),'中文_NEW_804');
  assert.deepEqual(await copies(),[]);
  await ask.click();
  assert.equal(await question.inputValue(),'');
  assert.equal(await preview.inputValue(),edited);
  await copy.click();
  await dialog.getByRole('button',{name:'完成',exact:true}).click();
  assert.deepEqual(await copies(),[edited]);
  await editor.press('ControlOrMeta+z');
  await ask.click();
  assert.equal(await preview.inputValue(),prefix+'\n\nOLD_803');
  await cancel();
  await view.getByLabel('查找',{exact:true}).click();
  const find=view.getByRole('search');
  await find.getByLabel('查找内容').fill('OLD_803');
  await find.getByLabel('显示替换').click();
  await find.getByLabel('替换为').fill('替换_NEW');
  await find.getByRole('button',{name:'替换',exact:true}).click();
  await ask.click();
  await question.fill('解释这段');
  assert.equal(await preview.inputValue(),prefix+' · 未保存\n\n解释这段\n\n替换_NEW');
  await view.evaluate(()=>document.querySelector('button[aria-label="撤销"]').click());
  await dialog.waitFor({state:'detached'});
  assert.equal(await copy.count(),0);
  await view.getByText('已保存',{exact:true}).waitFor();
  await page.evaluate(()=>window.openSample(false));
  await view.getByText('只读',{exact:true}).waitFor();
  assert.equal(await view.locator('.ask-error').count(),2);
  await view.locator('.ask-error').first().click();
  const errorPrefix='QA_FILE_802.ipynb · 单元格 2 · 代码 · 报错摘要 ';
  assert.equal(await preview.inputValue(),errorPrefix+'2\n\nTypeError: ERROR_807');
  await cancel();
  await view.locator('section.code .fold').last().click();
  await view.locator('.folded .ask-error').last().click();
  assert.equal(await preview.inputValue(),errorPrefix+'3\n\nValueError: ERROR_808');
  await question.fill('如何修复？');
  const expected=errorPrefix+'3\n\n如何修复？\n\nValueError: ERROR_808';
  assert.equal(await preview.inputValue(),expected);
  await copy.press('Enter');
  await dialog.getByRole('button',{name:'完成',exact:true}).click();
  assert.deepEqual(await copies(),[edited,expected]);

  await page.setViewportSize({width:360,height:700});
  await view.getByLabel('Switch to English').click();
  const en=view.getByRole('dialog',{name:'Add to chat'});
  const manual=en.getByLabel('Copy preview');
  const opener=view.locator('section.markdown').getByRole('button',{name:'Quote current cell'});
  const submit=en.getByRole('button',{name:'Copy quote and question'});
  const full='QA_FILE_802.ipynb · Cell 3 · Markdown · Full source\n\n# Demo\nLine two';
  for (const mode of ['deny','delay','missing']) {
    await view.evaluate(mode=>{
      window.clipMode=mode;
      if(mode==='missing')Object.defineProperty(navigator,'clipboard',{value:undefined});
    },mode);
    await opener.press('Enter');
    assert.equal(await manual.inputValue(),full);
    assert.ok(await en.evaluate(d=>d.scrollWidth<=d.clientWidth));
    await submit.click();
    if(mode==='delay') {
      assert.ok(await submit.isDisabled());
      await en.getByText(/Copy timed out/).waitFor();
      await view.evaluate(()=>window.late());
    } else await en.getByText(/Clipboard unavailable/).waitFor();
    assert.equal(await manual.inputValue(),full);
    assert.equal(await en.getByText(/Copied/).count(),0);
    await en.getByText('Select all',{exact:true}).click();
    assert.equal(await manual.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),await manual.inputValue());
    await en.getByRole('button',{name:'Cancel',exact:true}).click();
  }
  assert.deepEqual(await copies(),[edited,expected,full,full]);
  await t.test('one Enter reopens a fresh question even with delayed copy or close',async()=>{
    await mockClipboard();
    const input=en.getByLabel('Your question');
    await opener.press('Enter');
    for (const action of ['Cancel','Done','Escape']) {
      await input.fill(action);
      if (action!=='Escape') {
        await view.evaluate(mode=>window.clipMode=mode,action==='Cancel'?'delay':'ok');
        await submit.click();
        if (action==='Cancel') await en.getByText('Copying…').waitFor();
      }
      const previous=await en.elementHandle();
      if (action==='Escape') await page.keyboard.press('Escape');
      else await en.getByRole('button',{name:action,exact:true}).press('Enter');
      assert.ok(await opener.evaluate(b=>b===document.activeElement),action);
      await page.keyboard.press('Enter');
      assert.ok(await en.isVisible(),action+' lost the next Enter');
      await previous.evaluate(d=>d.dispatchEvent(new Event('close')));
      await previous.dispose();
      if (action==='Cancel') await view.evaluate(()=>window.late());
      assert.ok(await input.evaluate(el=>el===document.activeElement));
      assert.equal(await input.inputValue(),'');
      assert.equal(await manual.inputValue(),full);
      assert.ok(await submit.isEnabled());
      assert.match(await en.getByRole('status').textContent(),/Attachments unavailable/);
    }
    await page.keyboard.press('Escape');
    assert.deepEqual(await copies(),['Cancel','Done'].map(q=>full.replace('# Demo',q+'\n\n# Demo')));
  });
  assert.deepEqual(await page.evaluate(()=>[window.requests,window.notebook,window.composer]),[[],raw,composer]);
  assert.deepEqual(errors,[]);
});

test('selection actions inside a simulated attachment host',async t=>{
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:660,height:760}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>{errors.push('unexpected network access');return route.abort();});
  const line='  total = 42';
  const source=['# 前文_PRIVATE',line,line,'print("你好 e\u0301 🌳")','# 后文_PRIVATE'].join('\r\n');
  const raw=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{secret:'META_PRIVATE'},cells:[
    {cell_type:'code',id:'compute',source,outputs:[
      {output_type:'stream',text:'OUT_PRIVATE 22.6% TRAILING_PRIVATE'},
      {output_type:'error',ename:'TypeError',evalue:'bad value\nSECRET_PRIVATE',traceback:['TRACE_PRIVATE']}
    ]},
    {cell_type:'markdown',id:'words',source:'# **每周**订单 _Weekly_\n\n$z=1$\n\n![image](attachment:pixel.png)',
      attachments:{'pixel.png':{'image/png':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}}},
    ...Array.from({length:12},(_,i)=>({cell_type:'markdown',id:'end'+i,source:'End_PRIVATE'}))
  ]});
  const html=await readFile('plugin/dist/viewer.html','utf8');
  const unrelated={type:'text',text:'Existing context',_meta:{'openai/title':'Separate'}};
  const draft={text:'Original draft',files:['existing.txt']};
  await page.evaluate(({raw,html,unrelated,draft})=>{
    const panel=document.createElement('iframe');
    panel.name='viewer';panel.style='position:fixed;inset:0;width:100%;height:100%;border:none';
    const send=data=>panel.contentWindow.postMessage({jsonrpc:'2.0',...data},'*');
    const key='openai/modelContext';
    let serial=0;
    window.updates=[];window.unexpected=[];window.draft=draft;
    window.context={updateId:'original',content:[unrelated]};
    window.openFile=(writable=true,name='C:\\private\\orders.ipynb')=>{
      window.writable=writable;
      send({method:'ui/notifications/tool-input',params:{arguments:{file:{name,resourceUri:'host-resource://private/'+name}}}});
    };
    window.notice=state=>send({method:'ui/notifications/host-context-changed',params:{[key]:state}});
    window.change=state=>{window.context=state;window.notice(state);};
    window.addEventListener('message',e=>{
      if (e.source!==panel.contentWindow) return;
      const {method,id,params}=e.data;
      const reply=result=>send({id,result});
      if (method==='ui/initialize') reply({protocolVersion:params.protocolVersion,hostInfo:{name:'Test',version:'1'},
        hostCapabilities:{serverTools:{},message:{text:{}},updateModelContext:{text:{}},
          experimental:{'openai/resource':{},'openai/message':{},[key]:{}}},
        hostContext:{theme:'light',locale:'zh-CN',[key]:window.context}});
      else if (method==='ui/notifications/initialized') window.openFile();
      else if (method==='resources/read') reply({contents:[{uri:params.uri,text:raw,
        _meta:{'openai/resource':{etag:'v1',writable:window.writable}}}]});
      else if (method==='ui/update-model-context') {
        window.updates.push(params);
        const updateId='version-'+ ++serial;
        const ack=()=>reply({_meta:{[key]:{updateId}}});
        const changed=()=>window.change({...params,updateId});
        if (window.mode==='deny') send({id,error:{code:-32602,message:'synthetic refusal'}});
        else if (window.mode==='withhold') {
          const accepted=window.context={...params,updateId};
          window.deliver=()=>window.notice(accepted);
          window.finish=ack;
        }
        else if (window.mode==='late') window.finish=()=>{changed();ack();};
        else if (window.mode==='receipt') {ack();window.finish=changed;}
        else if (window.mode==='delay') {changed();window.finish=ack;}
        else {changed();ack();}
      } else if (method!=='ui/notifications/size-changed' && method!=='notifications/cancelled')
        window.unexpected.push(method);
    });
    panel.srcdoc=html;document.body.append(panel);
  },{html,raw,unrelated,draft});
  await page.waitForFunction(()=>window.writable);
  const view=page.frame({name:'viewer'});
  const pre=view.locator('.input pre').first();
  const menu=view.getByRole('toolbar',{name:'选区操作'});
  const add=menu.getByRole('button',{name:'添加到对话'});
  const edit=menu.getByRole('button',{name:'编辑'});
  const dialog=view.getByRole('dialog',{name:'添加到对话'});
  const confirm=dialog.getByRole('button',{name:'确认添加到对话'});
  const question=dialog.getByLabel('你的问题');
  const status=dialog.getByRole('status');
  const escape=async()=>{
    await page.keyboard.press('Escape');
    await view.locator('.quotation').waitFor({state:'detached'});
  };
  const updated=()=>page.evaluate(()=>window.updates);
  const added=()=>view.locator('.quotation').waitFor({state:'detached'});
  const mode=name=>page.evaluate(name=>{window.mode=name;delete window.finish;},name);
  const fresh=async(writable=true)=>{
    const old=await view.locator('main').elementHandle();
    await page.evaluate(w=>window.openFile(w),writable);
    await old.waitForElementState('hidden');await old.dispose();
    await pre.waitFor();
  };
  const normalized=source.replace(/\r\n/g,'\n');
  const a=normalized.indexOf(line),b=normalized.lastIndexOf('42');
  await pre.waitFor();
  await t.test('blank, cross-cell, formula, graphic, outside and scrolled-out selections stay local',async()=>{
    const check=async()=>{
      await view.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.equal(await view.locator('.quotation').count(),0);
    };
    await selectText(pre,a,a+2);await check();
    await view.evaluate(()=>{
      const start=document.querySelector('.input pre').firstChild;
      const end=document.querySelector('h1 strong').firstChild;
      getSelection().setBaseAndExtent(start,0,end,1);
    });
    await check();
    for (const selector of ['math','.photo']) {
      await view.locator(selector).first().evaluate(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        getSelection().removeAllRanges();getSelection().addRange(range);
      });
      await check();
    }
    await selectText(pre,b,b+2);
    await menu.waitFor();
    await view.locator('.reader').evaluate(el=>el.scrollTop=el.scrollHeight);
    await view.locator('.quotation').waitFor({state:'hidden'});
    await view.locator('.reader').evaluate(el=>el.scrollTop=0);
    await check();
    assert.deepEqual(await updated(),[]);
  });
  await t.test('narrow English pointer selection stays visible, cancels and never changes the composer',async()=>{
    await page.setViewportSize({width:350,height:660});
    await view.getByLabel('Switch to English').click();
    const item=pre.locator('.hljs-number').last();
    const box=await item.boundingBox();
    await page.mouse.move(box.x+1,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width-1,box.y+box.height/2,{steps:6});
    await page.mouse.up();
    const bar=view.getByRole('toolbar',{name:'Selection actions'});
    await bar.waitFor();
    assert.equal(await view.evaluate(()=>getSelection().toString()),'42');
    assert.ok(await bar.evaluate(el=>{
      const a=el.getBoundingClientRect(), b=getSelection().getRangeAt(0).getBoundingClientRect();
      return a.left>=0 && a.right<=innerWidth && (a.bottom<=b.top || a.top>=b.bottom);
    }));
    if (process.env.MENU_SCREENSHOT) await page.screenshot({path:process.env.MENU_SCREENSHOT});
    await bar.getByRole('button',{name:'Add to chat'}).click();
    const form=view.getByRole('dialog',{name:'Add to chat'});
    assert.equal(await form.locator('pre').textContent(),'42');
    assert.equal(await form.locator('pre').isVisible(),false);
    assert.equal(await view.evaluate(()=>CSS.highlights.has('quotation')),true);
    await form.locator('summary').press('Enter');
    assert.equal(await form.locator('pre').isVisible(),true);
    await form.locator('summary').press('Enter');
    await form.getByLabel('Your question').fill('Which day?');
    await form.getByText('orders.ipynb · Cell 1 · Code · Line 3').waitFor();
    assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
    if (process.env.NARROW_SCREENSHOT) await page.screenshot({path:process.env.NARROW_SCREENSHOT});
    await form.getByRole('button',{name:'Cancel'}).click();
    await selectText(view.locator('h1'),0,4);
    await bar.getByRole('button',{name:'Edit'}).click();
    await view.getByText(/Cannot locate this rendered text/).waitFor();
    await escape();
    await selectText(view.locator('.output pre').first(),12,17);
    await bar.getByRole('button',{name:'Edit'}).click();
    await view.getByText(/Outputs are read-only/).waitFor();
    await escape();
    await view.getByLabel('切换到中文').click();
    await page.setViewportSize({width:660,height:760});
    assert.deepEqual(await updated(),[]);
    await fresh();
  });
  await t.test('highlight spans, repeated text and exact editor selection without writing',async()=>{
    await selectText(pre,b,b+2);
    await menu.waitFor();
    assert.ok(await view.evaluate(()=>document.activeElement===document.body));
    await page.keyboard.press('Tab');
    assert.ok(await add.evaluate(b=>document.activeElement===b));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await view.getByText(/无法确保 AI/).waitFor();
    await view.getByRole('button',{name:'手动编辑源码',exact:true}).click();
    const editor=view.locator('.cm-content');
    await editor.waitFor();
    await view.waitForFunction(()=>getSelection().toString()==='42');
    assert.equal(await view.evaluate(()=>getSelection().anchorNode.parentElement.closest('.cm-line').previousSibling.textContent),line);
    await page.keyboard.insertText('43');
    assert.equal(await editor.locator('.cm-line').nth(1).textContent(),line);
    assert.equal(await editor.locator('.cm-line').nth(2).textContent(),'  total = 43');
    await page.keyboard.press('Shift+ArrowLeft');await page.keyboard.press('Shift+ArrowLeft');
    await menu.waitFor();
    await page.keyboard.press('Alt+F10');await page.keyboard.press('Enter');
    await dialog.getByText(/第 3 行 · 未保存/).waitFor();
    assert.equal(await dialog.locator('pre').textContent(),'43');
    await question.fill('取消');
    await question.dispatchEvent('compositionstart');
    await question.dispatchEvent('keydown',{key:'Escape',isComposing:true});
    await question.dispatchEvent('compositionend');
    assert.ok(await dialog.isVisible());
    await escape();
    assert.ok(await editor.evaluate(e=>document.activeElement===e));
    // Restoring editor focus can deliver selectionchange after the popover closes.
    await view.evaluate(async()=>{
      document.dispatchEvent(new Event('selectionchange'));
      await new Promise(resolve=>requestAnimationFrame(resolve));
    });
    assert.equal(await view.locator('.quotation').count(),0);
    await editor.press('ControlOrMeta+z');
    await view.getByText('已保存',{exact:true}).waitFor();
    await view.getByLabel('完成编辑',{exact:true}).click();
    assert.deepEqual(await updated(),[]);
    await fresh();
  });
  await t.test('A, B, remove B then C preserve the active draft, exact quote, position and order',async()=>{
    await mode('delay');
    await selectText(pre,a,b+2);
    await add.click();
    await question.fill('为什么求和？');
    const exact=line+'\r\n'+line;
    assert.equal(await dialog.locator('pre').textContent(),exact);
    if (process.env.QUOTE_SCREENSHOT) await page.screenshot({path:process.env.QUOTE_SCREENSHOT});
    await confirm.dblclick();
    await page.waitForFunction(()=>!!window.finish);
    assert.ok(await confirm.isDisabled());
    assert.equal((await updated()).length,1);
    await page.evaluate(()=>window.finish());
    await added();
    const first=(await updated())[0].content;
    assert.deepEqual(first[0],unrelated);
    const description='orders.ipynb · 单元格 1 · 代码 · 第 2–3 行';
    assert.deepEqual(first[1],{type:'text',text:description+'\n\n为什么求和？\n\n'+exact,_meta:{
      'openai/title':'为什么求和？','openai/description':description,'openai/group':{title:'Jupyter Viewer'}
    }});
    assert.equal(first.length,2);
    await mode('receipt');
    const heading=view.locator('h1');
    await selectText(heading,0,4);
    await add.click();
    assert.equal(await dialog.locator('pre').textContent(),'每周订单');
    await confirm.click();
    await page.waitForFunction(()=>!!window.finish);
    assert.match(await status.textContent(),/正在添加/);
    await page.evaluate(()=>window.finish());await added();
    assert.equal((await updated())[1].content[2].text,'orders.ipynb · 单元格 2 · Markdown · 渲染文本\n\n每周订单');
    await mode('normal');
    await page.evaluate(()=>window.change({updateId:'removed',content:window.context.content.slice(0,2)}));
    const output=view.locator('.output pre').first();
    await selectText(output,12,17);
    await add.click();await confirm.click();await added();
    const all=await updated();
    assert.equal(all.length,3);
    assert.deepEqual(all[2].content.slice(0,2),first);
    assert.equal(all[2].content.length,3);
    assert.equal(all[2].content[2].text,'orders.ipynb · 单元格 1 · 代码 · 文本输出 1\n\n22.6%');
    assert.doesNotMatch(JSON.stringify(all),/PRIVATE|private|host-resource|traceback/);
    assert.deepEqual(await page.evaluate(()=>window.draft),draft);
  });
  await t.test('clear, same text on a new selection, readonly, keyboard menu and failure fallback',async()=>{
    await page.evaluate(()=>window.change(null));
    await fresh(false);
    await selectText(pre,b,b+2);
    await edit.click();
    await view.getByText(/文件为只读/).waitFor();
    assert.equal(await view.getByRole('button',{name:'手动编辑源码',exact:true}).count(),0);
    await escape();
    await selectText(pre,a,b+2);
    await add.click();await confirm.click();await added();
    assert.equal((await updated()).at(-1).content.length,1);
    await pre.click();
    const trigger=view.getByRole('button',{name:'单元格操作'});
    await trigger.press('Enter');
    await view.getByRole('dialog',{name:'单元格操作'}).getByRole('button',{name:'引用当前单元格'}).press('Enter');
    assert.equal(await dialog.locator('pre').textContent(),source);
    await escape();
    assert.ok(await trigger.evaluate(b=>b===document.activeElement));
    await mode('deny');
    await view.locator('.ask-error').click();
    await confirm.click();
    await dialog.getByText(/宿主拒绝/).waitFor();
    assert.equal(await dialog.getByLabel('复制预览').inputValue(),'orders.ipynb · 单元格 1 · 代码 · 报错摘要 2\n\nTypeError: bad value');
    assert.equal((await updated()).length,5);
    await escape();
  });
  await t.test('a context clear expires the pending selection and a stale host snapshot cannot resurrect B',async()=>{
    await selectText(pre,b,b+2);await add.click();
    await question.fill('Will not travel');
    await page.evaluate(()=>window.change(null));
    await dialog.waitFor({state:'detached'});
    // An empty group can also be cleared when the composer is sent or switched.
    await selectText(pre,b,b+2);await add.click();
    await question.fill('Same empty state, different composer');
    await page.evaluate(()=>window.change(null));
    await dialog.waitFor({state:'detached'});
    await page.evaluate(()=>window.change({...window.updates[1],updateId:'version-2'}));
    await selectText(pre,a,b+2);await add.click();
    await dialog.getByText('添加结果未知，检查当前草稿').waitFor();
    assert.ok(await confirm.isDisabled());
    assert.equal((await updated()).length,5);
    await escape();
    await page.evaluate(()=>window.change(null));
    await fresh();
    await pre.dblclick();
    const editor=view.locator('.cm-content');
    await editor.press('ControlOrMeta+a');
    await page.keyboard.insertText('NEW_UNSAVED');
    await editor.press('ControlOrMeta+a');
    await add.click();
    await question.fill('File change pending');
    await page.evaluate(()=>window.openFile(true,'other.ipynb'));
    await dialog.waitFor({state:'detached'});
    assert.equal(await editor.textContent(),'NEW_UNSAVED');
    await view.locator('section.code').getByRole('button',{name:'引用当前单元格'}).click();
    assert.equal(await confirm.count(),0);
    assert.match(await dialog.getByLabel('复制预览').inputValue(),/^orders.ipynb .*未保存\n\nNEW_UNSAVED$/);
    await escape();
    await editor.press('ControlOrMeta+z');
    await view.getByText('已保存',{exact:true}).waitFor();
    await fresh(false);
  });
  await t.test('clear after timeout beats a delayed attachment receipt, even on the next add',async()=>{
    await fresh();
    await mode('delay');
    await selectText(pre,b,b+2);await add.click();await question.fill('expired item');
    await confirm.click();
    await dialog.getByText('添加结果未知，检查当前草稿').waitFor();
    const before=(await updated()).length;
    await page.evaluate(()=>window.change(null));
    await dialog.waitFor({state:'detached'});
    await page.evaluate(()=>window.finish());
    await mode('normal');
    await selectText(view.locator('h1'),0,4);await add.click();await confirm.click();await added();
    const all=await updated();
    assert.equal(all.length,before+1);
    assert.equal(all.at(-1).content.length,1);
    assert.equal(all.at(-1).content[0].text,'orders.ipynb · 单元格 2 · Markdown · 渲染文本\n\n每周订单');
    assert.deepEqual(await page.evaluate(()=>window.draft),draft);
  });
  await t.test('code, Markdown and text output each take two activations, no clipboard or chat turn',async()=>{
    await fresh();
    await view.evaluate(()=>{
      window.actions=[];
      // Capture before the action unmounts the menu button.
      document.addEventListener('click',e=>{
        const button=e.target.closest('.quotation button');
        if (button) window.actions.push(button.ariaLabel||button.textContent);
      },true);
      Object.defineProperty(navigator,'clipboard',{value:{
        readText:()=>window.actions.push('read'),writeText:()=>window.actions.push('write')
      }});
    });
    for (const [element,from,to,expected] of [[pre,b,b+2,'42'],[view.locator('h1'),0,4,'每周订单'],
      [view.locator('.output pre').first(),12,17,'22.6%']]) {
      const before=await updated();
      await selectText(element,from,to);await add.click();await confirm.click();await added();
      assert.deepEqual(await view.evaluate(()=>window.actions.splice(0)),['添加到对话','确认添加到对话']);
      const all=await updated();
      assert.equal(all.length,before.length+1);
      assert.deepEqual(all.at(-1).content.slice(0,-1),before.at(-1).content);
      assert.equal(all.at(-1).content.at(-1).text.split('\n\n').at(-1),expected);
      assert.deepEqual(await page.evaluate(()=>window.draft),draft);
    }
  });
  await t.test('a timeout blocks resubmission and never triggers fallback or a late success',async()=>{
    const before=(await updated()).length;
    assert.equal(before,10);
    await mode('late');
    await selectText(pre,normalized.indexOf('你好'),normalized.indexOf('🌳')+2);
    await add.click();await confirm.click();
    await dialog.getByText('添加结果未知，检查当前草稿').waitFor();
    assert.ok(await confirm.isDisabled());
    assert.equal(await dialog.getByLabel('复制预览').count(),0);
    assert.equal((await updated()).at(-1).content.at(-1).text,'orders.ipynb · 单元格 1 · 代码 · 第 4 行\n\n你好 e\u0301 🌳');
    await page.evaluate(()=>window.finish());
    await view.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
    assert.ok(await confirm.isDisabled());
    assert.match(await status.textContent(),/结果未知/);
    await escape();
    await page.evaluate(()=>window.change(null));
    await fresh(false);
    await mode('delay');
    await selectText(pre,b,b+2);await add.click();await confirm.click();
    await page.waitForFunction(()=>!!window.finish);
    await fresh(false);
    await page.evaluate(()=>{window.change(null);window.finish();});
    assert.equal(await view.locator('.quotation').count(),0);
    assert.equal((await updated()).length,before+2);
  });
  // Use a new app instance after the deliberately unanswered request above.
  await page.evaluate(()=>{
    window.writable=undefined;
    const frame=document.querySelector('iframe');
    frame.srcdoc=frame.srcdoc;
  });
  await page.waitForFunction(()=>window.writable);
  await pre.waitFor();
  for (const scenario of ['remove','clear','switch','remount','late receipt','timeout']) {
    await t.test('first snapshot of B arrives after '+scenario+' and cannot be reused for C',async()=>{
      await page.evaluate(({scenario,unrelated})=>window.change({
        updateId:'start-'+scenario,content:[unrelated,{type:'text',text:'A'}]
      }),{scenario,unrelated});
      await fresh();
      await mode('withhold');
      const before=(await updated()).length;
      await selectText(pre,b,b+2);await add.click();await question.fill('B removed');await confirm.click();
      await page.waitForFunction(()=>!!window.finish);
      if (scenario!=='late receipt') await page.evaluate(()=>window.finish());
      if (scenario==='timeout') await dialog.getByText(/添加结果未知/).waitFor();
      const current=await page.evaluate(scenario=>{
        if (scenario!=='remount') window.change(scenario==='clear'?null:{
          updateId:'after-'+scenario,content:scenario==='switch'?[{type:'text',text:'Other group'}]:
            window.context.content.slice(0,-1)
        });
        return window.context;
      },scenario);
      if (scenario==='remount') await fresh();
      await page.evaluate(scenario=>{
        window.deliver();
        if (scenario==='late receipt') window.finish();
      },scenario);
      await view.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      if (await dialog.isVisible()) await escape();
      await mode('normal');
      await selectText(view.locator('h1'),0,4);await add.click();
      await dialog.waitFor();
      assert.ok(await confirm.isDisabled());
      assert.match(await status.textContent(),/添加结果未知/);
      assert.equal((await updated()).length,before+1);
      assert.deepEqual(await page.evaluate(()=>[window.context,window.draft]),[current,draft]);
      await page.evaluate(scenario=>window.change({updateId:'next-'+scenario,content:[]}),scenario);
      await dialog.waitFor({state:'detached'});
    });
  }
  await t.test('Alt+F10 takes the last editor range for attachments and rejects a collapsed range',async()=>{
    await fresh();await pre.dblclick();
    const {row,end}=await selectEditorEnd(view,menu);
    const before=(await updated()).length;
    assert.equal(await selectText(row,end,end-2,true),'TE');
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    assert.equal(await dialog.locator('pre').textContent(),'TE');
    await confirm.click();await added();
    assert.equal((await updated()).length,before+1);
    assert.equal((await updated()).at(-1).content.at(-1).text,'orders.ipynb · 单元格 1 · 代码 · 第 5 行\n\nTE');
    await view.waitForFunction(()=>getSelection().toString()==='TE');
    await selectEditorEnd(view,menu);
    assert.equal(await selectText(row,end,end,true),'');
    await menu.waitFor({state:'detached'});
    assert.equal((await updated()).length,before+1);
  });
  await t.test('confirmed attachment closes only its own window and preserves focus',async()=>{
    await fresh();
    for(const setup of ['delay','receipt']){
      const before=(await updated()).length;
      await mode(setup);
      const same=view.locator('h1');
      await same.click();
      await selectText(same,0,4);
      await add.click();
      if(setup==='delay') await confirm.press('Enter');
      else await confirm.click();
      await page.waitForFunction(()=>!!window.finish);
      await status.filter({hasText:'正在添加'}).waitFor();
      assert.equal((await updated()).length,before+1);
      const outside=view.getByRole('button',{name:'查找',exact:true});
      if(setup==='receipt') await outside.focus();
      await page.evaluate(()=>window.finish());
      await dialog.waitFor({state:'detached'});
      await view.evaluate(async()=>{
        document.dispatchEvent(new Event('selectionchange'));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      });
      assert.equal(await view.locator('.quotation').count(),0);
      if(setup==='receipt') assert.equal(await outside.evaluate(el=>el===document.activeElement),true);
      assert.equal((await updated()).length,before+1);
      assert.deepEqual(await page.evaluate(()=>window.draft),draft);
    }
    const before=(await updated()).length;
    await mode('delay');
    await selectText(pre,a,b+2);await add.click();await confirm.click();
    await page.waitForFunction(()=>!!window.finish);
    await escape();
    await selectText(pre,b,b+2);await add.click();
    assert.equal(await dialog.locator('pre').textContent(),'42');
    await question.focus();
    await page.evaluate(()=>window.finish());
    await view.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await dialog.locator('pre').textContent(),'42');
    assert.equal(await question.evaluate(el=>el===document.activeElement),true);
    assert.equal((await updated()).length,before+1);
    await escape();
  });
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);
  assert.deepEqual(errors,[]);
});

test('selection edits use independent messages and check the bound notebook in place',async t=>{
  const browser=await chromium.launch({executablePath:chrome,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:640,height:760}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url()==='https://fixture.invalid/'?
    route.fulfill({contentType:'text/html',body:'<body></body>'}):route.abort());
  await page.goto('https://fixture.invalid/');
  const source='a = 42\r\nb = 42';
  const raw=JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{value:'precision'},cells:[
    {id:'compute',cell_type:'code',metadata:{},source,outputs:[{output_type:'stream',text:'OUTPUT_PRIVATE'}]},
    {id:'words',cell_type:'markdown',source:'OTHER_PRIVATE',attachments:{'image.png':{'image/png':'abc'}}}
  ]}).replace('"precision"','1.0000000000000001');
  const after=raw.replace('b = 42','b = 43');
  const path='/demo/每周订单/orders.ipynb';
  const draft={text:'UNSENT_PRIVATE',files:['ATTACHMENT_PRIVATE']};
  const context={updateId:'keep',content:[{type:'text',text:'QUOTE_PRIVATE'}]};
  const html=await readFile('plugin/dist/viewer.html','utf8');
  await page.evaluate(({raw,html,draft,context,path})=>{
    const panel=document.createElement('iframe');
    panel.name='edits';panel.style='position:fixed;inset:0;width:100%;height:100%;border:none';
    const send=data=>panel.contentWindow.postMessage({jsonrpc:'2.0',...data},'*');
    const name='orders.ipynb',uri='host-resource://opaque/file';
    window.messages=[];window.writes=[];window.unexpected=[];window.draft=draft;window.context=context;
    window.openFile=(overrides={})=>{
      window.state={text:raw,etag:'v1',writable:true,binding:'a'.repeat(64),uri,...overrides};
      send({method:'ui/notifications/tool-input',params:{arguments:{file:{name,resourceUri:uri}}}});
    };
    window.notify=(file=uri)=>send({method:'notifications/resources/updated',params:{uri:file}});
    window.addEventListener('message',async e=>{
      if (e.source!==panel.contentWindow) return;
      const {id,method,params}=e.data;
      const reply=result=>send({id,result});
      const s=window.state;
      if (method==='ui/initialize') reply({protocolVersion:params.protocolVersion,hostInfo:{name:'Test',version:'1'},
        hostCapabilities:{serverTools:{},serverResources:{},message:{text:{}},updateModelContext:{text:{}},
          experimental:{'openai/resource':{},'openai/message':{},'openai/modelContext':{}}},
        hostContext:{platform:'desktop',theme:'light',locale:'zh-CN','openai/modelContext':context}});
      else if (method==='ui/notifications/initialized') window.openFile();
      else if (method==='resources/read') {
        const item={uri:s.uri,text:s.text,_meta:{'openai/resource':{etag:s.etag,writable:s.writable}}};
        if (s.mixed) item.blob=btoa('{}');
        const done=()=>reply({contents:[item]});
        if (s.delay) window.readDone=done;else done();
      } else if (method==='openai/resources/write' && s.holdSave) {
        window.writes.push(params);
        window.saved=()=>reply({outcome:'saved',etag:'saved'});
      } else if (method==='tools/call' && params.name==='selection_target') {
        const phase=params.arguments.phase;
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s.text));
        const digest=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
        reply({content:[],structuredContent:{binding:s.binding,name,digest:s.wrong?'0'.repeat(64):digest,
          ...(phase==='preview'?{path}:{})}});
      } else if (method==='resources/subscribe'||method==='resources/unsubscribe') reply({});
      else if (method==='ui/message') {
        window.messages.push(params);
        if (s.late) window.replyDone=()=>reply({});
        else reply(s.fail?{isError:true}:{});
      } else if (!['ui/notifications/size-changed','notifications/cancelled'].includes(method))
        window.unexpected.push(method);
    });
    panel.srcdoc=html;document.body.append(panel);
  },{raw,html,draft,context,path});
  await page.waitForFunction(()=>!!window.state);
  const view=page.frame({name:'edits'});
  const pre=view.locator('.input pre').first();
  const dialog=view.locator('.quotation dialog');
  const allow=dialog.getByRole('checkbox');
  const submit=dialog.locator('.question button');
  const result=view.locator('.edit-result');
  const check=result.getByRole('button',{name:'核对改动'});
  const count=()=>page.evaluate(()=>window.messages.length);
  const change=state=>page.evaluate(state=>Object.assign(window.state,state),state);
  const fresh=async state=>{
    const old=await view.locator('main').elementHandle();
    await page.evaluate(state=>window.openFile(state),state);
    await old.waitForElementState('hidden');await old.dispose();
    await pre.waitFor();
  };
  const select=async()=>{
    await selectText(pre,11,13);
    await view.locator('.quote-menu button').last().click();
    await dialog.waitFor();
  };
  const prepare=async()=>{
    await select();
    await allow.waitFor();
    assert.equal(await allow.isChecked(),false);
    assert.equal(await dialog.locator('bdi').textContent(),path);
    await dialog.locator('.question input').fill('Change to 43');
    assert.ok(await submit.isDisabled());
    await allow.check();
  };
  const start=async()=>{
    await prepare();await submit.click();
    await result.filter({hasText:'请求已发起'}).waitFor();
  };
  await pre.waitFor();
  await t.test('compact prompt, exact one-time consent, keyboard review and cancel',async()=>{
    await page.setViewportSize({width:350,height:750});
    await view.getByLabel('Switch to English').click();
    await prepare();
    assert.equal(await dialog.locator('pre').isVisible(),false);
    await dialog.locator('summary').press('Enter');
    assert.equal(await dialog.locator('pre').textContent(),'42');
    await dialog.locator('summary').press('Enter');
    await dialog.getByText(/Chat permissions apply/).waitFor();
    assert.ok(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
    if (process.env.EDIT_NARROW) await page.screenshot({path:process.env.EDIT_NARROW});
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:960,height:760});
    await view.getByLabel('切换到中文').click();
    await prepare();
    if (process.env.EDIT_WIDE) await page.screenshot({path:process.env.EDIT_WIDE});
    await page.keyboard.press('Escape');
    assert.equal(await count(),0);
    await page.setViewportSize({width:640,height:760});
    await fresh();
  });
  await t.test('explicit active/send once, no draft or neighboring data, manual sync keeps the second match',async()=>{
    await prepare();
    await submit.evaluate(b=>{b.click();b.click();});
    await result.filter({hasText:'请求已发起'}).waitFor();
    const [message]=await page.evaluate(()=>window.messages);
    assert.equal(await count(),1);
    assert.deepEqual(message._meta['openai/message'],{target:'active',send:true});
    assert.equal(message.role,'user');assert.equal(message.content.length,1);
    assert.deepEqual(JSON.parse(message.content[0].text.split('\n').at(-1)),
      {path,cell:1,id:'compute',type:'code',from:12,to:14,selection:'42',instruction:'Change to 43'});
    assert.doesNotMatch(JSON.stringify(message),/PRIVATE|opaque|host-resource|image.png|a = 42|b = 42/);
    assert.deepEqual(await page.evaluate(()=>[window.draft,window.context]),[draft,context]);
    await check.click();await result.filter({hasText:'尚未观察到文件变化'}).waitFor();
    assert.match(await result.textContent(),/请求已发起/);
    if (process.env.EDIT_UNCHANGED) await page.screenshot({path:process.env.EDIT_UNCHANGED});
    const old=await pre.elementHandle();
    await change({text:after,etag:'v2'});
    await check.click();
    await result.filter({hasText:'已核对并更新'}).waitFor();
    assert.match(await result.textContent(),/旧输出/);
    assert.equal(await old.textContent(),'a = 42\nb = 43');
    assert.equal(await view.locator('.output pre').textContent(),'OUTPUT_PRIVATE');
    assert.ok(await view.getByLabel('保存',{exact:true}).isDisabled());
    if (process.env.EDIT_RESULT) await page.screenshot({path:process.env.EDIT_RESULT});
    assert.equal(await count(),1);
    assert.match(await result.textContent(),/^已核对并更新正文。/);
    assert.doesNotMatch(await result.textContent(),/请求已发起/);
  });
  await t.test('a same-resource notification triggers readback, other notifications do not',async()=>{
    await fresh();await start();await change({text:after,etag:'v2'});
    await page.evaluate(()=>window.notify('host-resource://other/file'));
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await pre.textContent(),'a = 42\nb = 42');
    await page.evaluate(()=>window.notify());
    await result.filter({hasText:'已自动同步'}).waitFor();
    assert.equal(await pre.textContent(),'a = 42\nb = 43');
    assert.match(await result.textContent(),/^已自动同步正文。/);
    assert.doesNotMatch(await result.textContent(),/请求已发起/);
    if (process.env.EDIT_AUTO) await page.screenshot({path:process.env.EDIT_AUTO});
  });
  await t.test('a newer notification supersedes a delayed read without resurrecting its result',async()=>{
    await fresh();await start();
    await change({text:after,etag:'v2',delay:true});
    await check.click();await page.waitForFunction(()=>!!window.readDone);
    await change({text:after.replace('b = 43','b = 44'),etag:'v3',delay:false});
    await page.evaluate(()=>window.notify());
    await result.filter({hasText:'已自动同步'}).waitFor();
    await page.evaluate(()=>{window.readDone();delete window.readDone;});
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await pre.textContent(),'a = 42\nb = 44');
    assert.match(await result.textContent(),/已自动同步/);
  });
  await t.test('outside changes and stale panel both warn without overwriting content',async()=>{
    const status=view.locator('header [role="status"]');
    const writesBefore=await page.evaluate(()=>window.writes.length);
    for (const text of [after.replace('a = 42','a = 41'),after.replace('1.0000000000000001','1'),
      after.replace('OTHER_PRIVATE','other'),after.replace('OUTPUT_PRIVATE','other'),after.replace('abc','def')]) {
      await fresh();
      assert.equal(await status.textContent(),'已保存');
      await start();await change({text,etag:'v2'});await check.click();
      await result.filter({hasText:'发现选区外改动'}).waitFor();
      assert.match(await result.textContent(),/正文尚未同步/);
      assert.equal(await pre.textContent(),'a = 42\nb = 42');
      assert.ok(await result.getByRole('button',{name:'审阅修改'}).isVisible());
    }
    if (process.env.EDIT_CONFLICT) await page.screenshot({path:process.env.EDIT_CONFLICT});
    const chinese=await status.textContent();
    assert.equal(await view.locator('.feedback').getByRole('button',{name:/审阅/}).count(),1);
    assert.match(await result.textContent(),/目标单元格|其他单元格/);
    assert.doesNotMatch(await result.textContent(),/请求已发起/);
    await view.getByLabel('Switch to English').click();
    await result.getByRole('button',{name:'Review changes',exact:true}).waitFor();
    assert.equal(await view.locator('.feedback').getByRole('button',{name:/Review/}).count(),1);
    if (process.env.EDIT_CONFLICT_EN) await page.screenshot({path:process.env.EDIT_CONFLICT_EN});
    const english=await status.textContent();
    await view.getByLabel('切换到中文').click();
    await result.getByRole('button',{name:'审阅修改'}).click();
    await view.getByRole('dialog',{name:'审阅修改'}).waitFor();
    await page.keyboard.press('Escape');
    await result.getByLabel('关闭').click();
    await view.getByRole('button',{name:'审阅磁盘修改'}).waitFor();
    assert.ok(await view.getByLabel('保存',{exact:true}).isDisabled());
    assert.equal(await status.textContent(),chinese);
    await view.getByRole('button',{name:'放弃并重新加载'}).click();
    await view.getByRole('dialog',{name:'确认操作'}).getByRole('button',{name:'放弃修改',exact:true}).click();
    await view.locator('header').getByText('已保存',{exact:true}).waitFor();
    assert.equal(await pre.textContent(),'a = 42\nb = 43');
    assert.equal(await view.locator('.feedback').getByRole('button',{name:/审阅/}).count(),0);
    assert.equal(await page.evaluate(()=>window.writes.length),writesBefore);
    await view.getByLabel('Switch to English').click();
    assert.equal(await status.textContent(),'Saved');
    await view.getByLabel('切换到中文').click();
    await fresh({writable:false});
    assert.equal(await status.textContent(),'只读');
    assert.deepEqual([chinese,english],['待审阅','Review needed']);
  });
  await t.test('invalid proofs before sending block messages, including delayed selection and page changes',async()=>{
    const before=await count();
    for (const changeTo of [{writable:false},{text:after},{etag:'new'},{binding:'b'.repeat(64)},{uri:'other'},
      {mixed:true},{wrong:true}]) {
      await fresh();await prepare();await change(changeTo);await submit.click();
      await dialog.getByText(/未发送|只读|审阅/).first().waitFor();
      assert.equal(await allow.count(),0);
      await page.keyboard.press('Escape');
    }
    await fresh();await prepare();await change({delay:true});await submit.click();
    await page.waitForFunction(()=>!!window.readDone);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.readDone());
    await fresh();await prepare();await change({delay:true});
    await page.evaluate(()=>{delete window.readDone;});await submit.click();
    await page.waitForFunction(()=>!!window.readDone);
    await fresh();await page.evaluate(()=>window.readDone());
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await count(),before);
    await fresh({writable:false});await select();
    await dialog.getByText(/只读/).waitFor();
    assert.equal(await submit.count(),0);
    await page.keyboard.press('Escape');
    await fresh({text:raw.replace('"words"','"compute"')});await select();
    await dialog.getByText(/无法确认/).waitFor();
    assert.equal(await submit.count(),0);
    assert.equal(await count(),before);
  });
  await t.test('unverifiable responses never count as synced',async()=>{
    for (const override of [{uri:'other'},{mixed:true},{etag:'v1'},{writable:false},{wrong:true},
      {text:after.replace('"compute"','"changed"')},{text:'{'},{binding:'c'.repeat(64)}]) {
      await fresh();await start();await change({text:after,etag:'v2',...override});await check.click();
      await result.filter({hasText:'无法核对改动'}).waitFor();
      assert.doesNotMatch(await result.textContent(),/已核对并更新|已自动同步/);
      assert.equal(await pre.textContent(),'a = 42\nb = 42');
    }
  });
  await t.test('failure, timeout, late ack and page changes do not send a second request',async()=>{
    const before=await count();
    await fresh({fail:true});await prepare();await submit.click();
    await result.filter({hasText:'发送失败'}).waitFor();
    await fresh({late:true});await prepare();await submit.click();
    await result.filter({hasText:'发送结果未知'}).waitFor();
    await page.evaluate(()=>window.replyDone());
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.match(await result.textContent(),/发送结果未知/);
    await fresh({late:true});await prepare();await submit.click();
    await result.filter({hasText:'正在发送'}).waitFor();
    await fresh();await page.evaluate(()=>window.replyDone());
    assert.equal(await result.count(),0);
    assert.equal(await count(),before+3);
  });
  await t.test('an editor range uses original offsets and a single active request',async()=>{
    await fresh();await pre.hover();await view.getByLabel('编辑单元格 1').click();
    const editor=view.locator('.cm-content');
    await editor.press('ControlOrMeta+End');
    await editor.press('Shift+ArrowLeft');await editor.press('Shift+ArrowLeft');
    await view.locator('.quote-menu button').last().click();
    await allow.waitFor();await allow.check();await dialog.locator('.question input').fill('Change to 43');
    await submit.click();
    await result.filter({hasText:'请求已发起'}).waitFor();
    const sent=await page.evaluate(()=>window.messages.at(-1).content[0].text);
    const {from,to,selection}=JSON.parse(sent.split('\n').at(-1));
    assert.deepEqual({from,to,selection},{from:12,to:14,selection:'42'});
    await change({text:after,etag:'v2'});
    await check.click();await result.filter({hasText:'已核对并更新'}).waitFor();
    assert.equal(await pre.textContent(),'a = 42\nb = 43');
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
  });
  await t.test('Alt+F10 binds edits and outside checks to the last range before focus moves',async()=>{
    const before=await count();
    await fresh();await pre.dblclick();
    const {row}=await selectEditorEnd(view,view.locator('.quote-menu'));
    assert.equal(await selectText(row,6,4,true),'42');
    await page.keyboard.press('Tab');await page.keyboard.press('Enter');
    await allow.waitFor();
    assert.equal(await dialog.locator('pre').textContent(),'42');
    assert.equal(await allow.isChecked(),false);
    await dialog.locator('.question input').fill('Change only the number');await allow.check();
    await submit.click();await result.filter({hasText:'请求已发起'}).waitFor();
    const sent=await page.evaluate(()=>window.messages.at(-1).content[0].text);
    const {selection,from,to}=JSON.parse(sent.split('\n').at(-1));
    assert.deepEqual({selection,from,to},{selection:'42',from:12,to:14});
    await change({text:after.replace('b = 43','b 43'),etag:'v2'});
    await check.click();await result.filter({hasText:'发现选区外改动'}).waitFor();
    assert.match(await result.textContent(),/正文尚未同步/);
    assert.equal(await row.textContent(),'b = 42');
    await result.getByRole('button',{name:'审阅修改'}).click();
    await view.getByRole('dialog',{name:'审阅修改'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await count(),before+1);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
  });
  await t.test('unsaved text and a pending explicit save disable sending',async()=>{
    const before=await count();
    await fresh({holdSave:true});await pre.hover();await view.getByLabel('编辑单元格 1').click();
    const editor=view.locator('.cm-content');
    await editor.press('ControlOrMeta+End');await page.keyboard.insertText(' LOCAL');
    for (const saving of [false,true]) {
      if (saving) {
        await view.getByLabel('保存',{exact:true}).click();
        await page.waitForFunction(()=>!!window.saved);
      }
      assert.equal(await view.locator('header [role="status"]').textContent(),saving?'保存中…':'未保存');
      await editor.press('ControlOrMeta+End');await editor.press('Shift+ArrowLeft');
      await view.locator('.quote-menu button').last().click();
      await dialog.getByText(/请先完成保存/).waitFor();
      assert.equal(await submit.count(),0);
      await page.keyboard.press('Escape');
    }
    assert.equal(await count(),before);
    assert.equal(await page.evaluate(()=>window.writes.length),1);
    await page.evaluate(()=>window.saved());
    await view.getByText('已保存',{exact:true}).waitFor();
  });
  await t.test('a panel that loses focus during preflight cannot send to another active chat',async()=>{
    const before=await count();
    await fresh();await prepare();await change({delay:true});
    await page.evaluate(()=>{delete window.readDone;});await submit.click();
    await page.waitForFunction(()=>!!window.readDone);
    await page.evaluate(()=>{document.body.tabIndex=0;document.body.focus();});
    await dialog.getByText(/失去焦点，未发送/).waitFor();
    await view.evaluate(()=>window.focus());
    await page.evaluate(()=>window.readDone());
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await count(),before);
    assert.equal(await allow.count(),0);
  });
  await t.test('a newer revocation prevents a late valid read from updating the original tab',async()=>{
    const before=await count(),writes=await page.evaluate(()=>window.writes.length);
    await fresh();await start();await change({text:after,etag:'v2',delay:true});
    await page.evaluate(()=>{delete window.readDone;});await check.click();
    await page.waitForFunction(()=>!!window.readDone);
    await change({delay:false,writable:false});
    await page.evaluate(()=>window.notify());
    await result.filter({hasText:'无法核对改动'}).waitFor();
    await view.locator('header').getByText('只读',{exact:true}).waitFor();
    await page.evaluate(()=>{window.readDone();delete window.readDone;});
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await pre.textContent(),'a = 42\nb = 42');
    assert.match(await result.textContent(),/无法核对改动/);
    assert.equal(await count(),before+1);
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
  });
  await t.test('a valid update after send timeout preserves unknown delivery and does not resend',async()=>{
    const before=await count(),writes=await page.evaluate(()=>window.writes.length);
    await fresh({late:true});await prepare();await submit.click();
    await result.filter({hasText:'发送结果未知'}).waitFor();
    await change({text:after,etag:'v2'});
    await page.evaluate(()=>window.notify());
    await result.filter({hasText:'已自动同步'}).waitFor();
    await page.evaluate(()=>window.replyDone());
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.equal(await pre.textContent(),'a = 42\nb = 43');
    assert.match(await result.textContent(),/发送结果未知/);
    assert.doesNotMatch(await result.textContent(),/请求已发起/);
    assert.equal(await count(),before+1);
    assert.equal(await page.evaluate(()=>window.writes.length),writes);
  });
  await t.test('exact UTF-16 range is only in keyboard-accessible details in both languages',async()=>{
    const before=await count();
    await fresh();
    for (const english of [false,true]) {
      if (english) await view.getByLabel('Switch to English').click();
      await select();await allow.waitFor();
      const heading=dialog.locator('.quote-heading strong');
      assert.equal(await heading.textContent(),english?'orders.ipynb · Cell 1 · Code · Line 2':'orders.ipynb · 单元格 1 · 代码 · 第 2 行');
      assert.equal(await allow.isChecked(),false);
      assert.ok(await submit.isDisabled());
      const range=dialog.getByText('UTF-16 [12, 14)',{exact:true});
      assert.equal(await range.isVisible(),false);
      await dialog.locator('summary').press('Enter');
      assert.equal(await range.isVisible(),true);
      assert.equal(await dialog.locator('pre').textContent(),'42');
      if (!english && process.env.EDIT_DETAILS) await page.screenshot({path:process.env.EDIT_DETAILS});
      await page.keyboard.press('Escape');
    }
    await view.getByLabel('切换到中文').click();
    assert.equal(await count(),before);
  });
  await t.test('new local input survives an in-flight read, blocks another send and remains reviewable',async()=>{
    await fresh();await start();await change({text:after,etag:'v2',delay:true});
    await page.evaluate(()=>{delete window.readDone;});await check.click();
    await page.waitForFunction(()=>!!window.readDone);
    await pre.hover();
    await view.getByLabel('编辑单元格 1').click();
    const editor=view.locator('.cm-content');
    await editor.press('ControlOrMeta+End');await page.keyboard.insertText(' LOCAL');
    await page.evaluate(()=>window.readDone());
    await result.filter({hasText:'正文尚未同步'}).waitFor();
    assert.match(await editor.textContent(),/LOCAL/);
    assert.equal(await view.locator('header [role="status"]').textContent(),'未保存');
    await view.getByLabel('Switch to English').click();
    assert.equal(await view.locator('header [role="status"]').textContent(),'Unsaved');
    await view.getByLabel('切换到中文').click();
    if (process.env.EDIT_PENDING) await page.screenshot({path:process.env.EDIT_PENDING});
    assert.doesNotMatch(await result.textContent(),/发现选区外改动/);
    assert.equal(await view.locator('.feedback').getByRole('button',{name:/审阅/}).count(),1);
    assert.ok(await view.getByLabel('保存',{exact:true}).isDisabled());
    await result.getByLabel('关闭').click();
    await editor.press('ControlOrMeta+End');await editor.press('Shift+ArrowLeft');
    await view.locator('.quote-menu button').last().click();
    assert.equal(await submit.count(),0);
    await page.keyboard.press('Escape');await change({delay:false});
    await view.getByRole('button',{name:'审阅磁盘修改'}).click();
    await view.locator('dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    assert.match(await editor.textContent(),/LOCAL/);
  });
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);
  assert.deepEqual(errors,[]);
});
