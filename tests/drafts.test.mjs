import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('drafts bind to host paths, work across sessions and isolate snapshots',async t=>{
  const home=await mkdtemp(join(tmpdir(),'viewer drafts-'));
  const clients=[];
  t.after(async()=>{
    for (const client of clients) await client.close();
    await rm(home,{recursive:true,force:true});
  });
  async function connect() {
    const client=new Client({name:'draft',version:'1'});
    clients.push(client);
    await client.connect(new StdioClientTransport({command:process.execPath,args:['plugin/dist/server.mjs'],
      env:{HOME:home,USERPROFILE:home}}));
    return (path,name,args={})=>client.callTool({name,arguments:args,_meta:{'openai/resource':{path}}});
  }
  const call=await connect();
  const a=join(home,'a','示例.ipynb'), b=join(home,'b','示例.ipynb');
  for (const dir of ['a','b']) await mkdir(join(home,dir));
  for (const file of [a,b]) await writeFile(file,'{}');
  const root=join(home,'.codex-jupyter-viewer','drafts');
  const {binding,entries}=(await call(a,'list_drafts')).structuredContent;
  assert.deepEqual(entries,[]);
  await assert.rejects(stat(root),{code:'ENOENT'});
  assert.ok((await call('relative.ipynb','list_drafts')).isError);
  const payload={binding,etag:'v1',base:'a'.repeat(64),text:'{"cells":[],"nbformat":4}'};
  assert.ok((await call(b,'store_draft',payload)).isError);
  const ids=await Promise.all([1,2].map(async()=> (await call(a,'store_draft',payload)).structuredContent.id));
  assert.notEqual(...ids);
  const second=await connect();
  assert.equal((await second(a,'list_drafts')).structuredContent.entries.length,2);
  const other=(await second(b,'list_drafts')).structuredContent;
  assert.deepEqual(other.entries,[]);
  const args={binding,id:ids[0]};
  assert.ok((await second(b,'read_draft',args)).isError);
  assert.ok((await second(b,'read_draft',{...args,binding:other.binding})).isError);
  assert.ok((await second(a,'delete_draft',{binding,id:'../bad'})).isError);
  assert.deepEqual((await second(a,'read_draft',args)).structuredContent,payload);
  if (process.platform!=='win32') assert.equal((await stat(join(root,binding,args.id+'.json'))).mode & 0o777,0o600);
  await second(a,'delete_draft',args);
  assert.ok((await second(a,'read_draft',args)).isError);
  assert.equal((await second(a,'read_draft',{binding,id:ids[1]})).structuredContent.text,payload.text);
  assert.equal(await readFile(a,'utf8'),'{}');
  await rm(root,{recursive:true});
  await writeFile(root,'unavailable');
  assert.ok((await second(a,'store_draft',payload)).isError);
});
