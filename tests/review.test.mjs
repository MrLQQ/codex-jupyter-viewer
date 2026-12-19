import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const {outputFiles}=await build({stdin:{contents:`
  export {reviewChanges} from './src/review';
  export {parseNotebook,serializeNotebook} from './src/notebook';`,resolveDir:process.cwd()},
  write:false,bundle:true,format:'esm',platform:'node'});
const {reviewChanges,parseNotebook,serializeNotebook}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const code=(id,source=id)=>({id,source,cell_type:'code',metadata:{},outputs:[],execution_count:null});
const book=(cells,minor=5)=>({nbformat:4,nbformat_minor:minor,metadata:{},cells});
const A=code('A'),B=code('B'),C=code('C'),base=book([A,B,C]);

test('review distinguishes independent edits, identical edits and whole-cell conflicts',()=>{
  const mine=book([code('A','local'),code('B','keep')]);
  const disk=book([code('A','external'),code('C','external')]);
  const snapshots=JSON.stringify([base,mine,disk]);
  const result=reviewChanges(base,mine,disk);
  assert.deepEqual(result.rows.map(x=>x.conflict),[true,true,true]);
  assert.deepEqual(result.rows[1].disk.changes,['删除']);
  assert.deepEqual(result.rows[2].mine.changes,['删除']);
  assert.equal(JSON.stringify([base,mine,disk]),snapshots);
  const same=reviewChanges(base,book([code('A',['A']),code('B','same'),C]),book([A,code('B','same'),C]));
  assert.equal(same.rows.length,1);
  assert.equal(same.rows[0].conflict,false);
  const separate=reviewChanges(base,book([code('A','mine'),B,C]),book([A,code('B','disk'),C]));
  assert.deepEqual(separate.rows.map(x=>[x.mine.changes,x.disk.changes]),[[['源码'],[]],[[],['源码']]]);
  const cross=reviewChanges(base,book([code('A','mine'),B,C]),book([{...A,outputs:[{output_type:'stream'}]},B,C]));
  assert.equal(cross.rows[0].conflict,true);
});

test('review follows IDs across moves and checks both insertion orders without guessing',()=>{
  const t=code('T','same'),u=code('U','same'),x=code('X');
  const initial=book([A,t,B,u,C]);
  const r=reviewChanges(initial,book([code('A','local'),t,B,u,C]),book([C,A,t,x,code('U','updated')]));
  assert.deepEqual(r.issues,[]);
  const find=id=>r.rows.find(row=>(row.base?.cell??row.disk.at?.cell).id===id);
  assert.ok(find('C').disk.changes.includes('顺序变化'));
  assert.deepEqual(find('A').disk.changes,[]);
  assert.equal(find('A').conflict,false);
  assert.ok(!find('T'));
  assert.ok(find('U').disk.changes.includes('源码'));
  assert.deepEqual(find('X').disk.changes,['新增']);
  assert.deepEqual(find('B').disk.changes,['删除']);
  for(const disk of [book([A,A,C]),book([code('Z')]),book([A,{...B,id:undefined},C]),book([A,B,C],4)]){
    assert.ok(reviewChanges(base,base,disk).issues.length);
  }
  const mine=book([A,x,B,C]);
  assert.ok(reviewChanges(base,mine,book([A,code('X','other'),B,C])).issues.length);
  assert.ok(reviewChanges(base,mine,book([A,code('Y'),B,C])).issues.length);
  assert.deepEqual(reviewChanges(base,mine,book([A,B,code('Y'),C])).issues,[]);
  assert.ok(reviewChanges(base,book([B,A,C]),book([A,C,B])).issues.length);
});

test('legacy matching requires unique ordered context on both sides of an edit',()=>{
  const legacy=(...values)=>book(values.map(v=>code(undefined,v)),4);
  const original=legacy('left','before','right');
  const r=reviewChanges(original,legacy('left','before','right','extra'),legacy('left','changed','right'));
  assert.deepEqual(r.issues,[]);
  assert.equal(r.rows.length,2);
  assert.equal(r.rows[0].base.cell.source,'before');
  assert.equal(r.rows[0].disk.at.cell.source,'changed');
  assert.deepEqual(r.rows[1].mine.changes,['新增']);
  for(const disk of [legacy('right','before','left'),legacy('left','left','right'),
    legacy('left','one','two','right'),legacy('new','before','right'),legacy('left','before','new')]){
    const ambiguous=reviewChanges(original,original,disk);
    assert.ok(ambiguous.issues.length);
    assert.equal(ambiguous.rows.length,0);
  }
});

test('review includes precision, opaque fields, attachments, counts and output changes',()=>{
  const raw='{"nbformat":4,"nbformat_minor":5,"metadata":{"n":9007199254740993},"cells":['+
    '{"cell_type":"code","id":"A","metadata":{"v":0.1234567890123456789123},"source":"42","execution_count":7,"outputs":[{"output_type":"display_data"}],"custom":9007199254740993},'+
    '{"cell_type":"markdown","id":"M","source":"image","attachments":{"p":{}}}]}';
  const saved=parseNotebook(raw);
  const disk=parseNotebook(raw.replaceAll('9007199254740993','9007199254740992')
    .replace('89123','89124').replace(':7,',':8,').replace('display_data','error').replace('"p"','"q"'));
  const r=reviewChanges(saved,saved,disk);
  assert.deepEqual(r.top.disk,['metadata']);
  assert.deepEqual(new Set(r.rows[0].disk.changes),new Set(['输出','执行序号','元数据','扩展字段']));
  assert.deepEqual(r.rows[1].disk.changes,['附件']);
  assert.ok(reviewChanges(saved,{...saved,metadata:{n:3}},disk).issues.length);
  assert.equal(JSON.stringify(saved),raw);
  assert.deepEqual(reviewChanges(saved,saved,parseNotebook(raw)).rows,[]);
});

test('exact decimal changes are visible and only the chosen numeric tokens survive a merge',()=>{
  const text=(top,cell,out)=>'{"nbformat":4,"nbformat_minor":5e0,"metadata":{"n":'+top+'},"cells":['+
    '{"id":"A","cell_type":"code","source":"a","metadata":{"n":'+cell+'},"outputs":['+
    '{"output_type":"display_data","metadata":{"n":'+out+'},"data":{"text/plain":"42"}}]}]}';
  for(const [before,after] of [['1','1.0000000000000001'],['0','1e-330'],['9007199254740991','9007199254740991.1'],['0','-0']]){
    const raw=text(after,after,after),saved=parseNotebook(raw);
    const edited={...saved,cells:[{...saved.cells[0],source:'mine'}]};
    const local=reviewChanges(saved,edited,parseNotebook(raw));
    assert.equal(serializeNotebook(raw,saved,local.merge([]).cells),raw.replace('"source":"a"','"source":"mine"'));
    const initial=parseNotebook(text(before,before,before));
    for(const index of [0,1,2]){
      const values=[before,before,before];values[index]=after;
      const changed=text(...values),disk=parseNotebook(changed);
      const diff=reviewChanges(initial,initial,disk);
      assert.deepEqual(diff.top.disk,index===0?['metadata']:[]);
      assert.deepEqual(diff.rows.map(row=>row.disk.changes),index===0?[]:[index===1?['元数据']:['输出']]);
      assert.equal(diff.merge([]).cells,undefined);
      assert.equal(serializeNotebook(changed,disk,diff.merge(['disk'],true).cells),changed);
      if(index) assert.equal(serializeNotebook(changed,disk,diff.merge(['mine']).cells),text(before,before,before));
    }
  }
});

test('review choices keep whole cells and count only losses on the discarded side',()=>{
  const first=code('A','local'),output={output_type:'stream',text:'42'};
  const mine=book([first,{...B,outputs:[output,output]}]);
  const disk=book([code('A','disk'),{...C,cell_type:'markdown',attachments:{a:{},b:{}}}]);
  const diff=reviewChanges(base,mine,disk);
  assert.equal(diff.merge(['disk','mine']).cells,undefined);
  const mixed=diff.merge(['disk','mine','mine']);
  assert.deepEqual(mixed.cells,[disk.cells[0],mine.cells[1]]);
  assert.deepEqual(mixed.loss.disk,{cells:1,outputs:0,attachments:2});
  assert.deepEqual(mixed.loss.mine,{cells:0,outputs:0,attachments:0});
  const reverse=diff.merge(['mine','disk','disk']);
  assert.deepEqual(reverse.cells,[first,disk.cells[1]]);
  assert.deepEqual(reverse.loss.mine,{cells:1,outputs:2,attachments:0});
  const gone=reviewChanges(book([{...A,outputs:[output]},B]),book([B]),book([B])).merge([]);
  assert.deepEqual(gone.cells,[B]);
  assert.equal(gone.loss.mine.outputs+gone.loss.disk.outputs,0);
  const changed=reviewChanges(base,book([first,B,C]),book([A,code('B','new'),code('C','other')]));
  assert.equal(changed.merge([]).pending,2);
  assert.deepEqual(changed.merge([undefined,'disk','mine']).cells,[first,code('B','new'),C]);
});

test('selected insertions and moves need a single order and never splice outputs',()=>{
  const x=code('X'),y=code('Y'),local=code('A','local');
  const pick=reviewChanges(base,book([local,B,C]),book([C,A,x]));
  assert.deepEqual(pick.merge(['mine','disk','disk','disk']).cells,[C,local,x]);
  const both=reviewChanges(base,book([A,x,B,C]),book([A,B,y,C]));
  assert.deepEqual(both.merge(['mine','disk']).cells,[A,x,B,y,C]);
  assert.equal(reviewChanges(base,book([A,x,B,C]),book([A,y,B,C])).merge(['mine','disk']).cells,undefined);
  const run={...B,outputs:[{output_type:'execute_result',data:{'text/plain':'42'}}],execution_count:1};
  const moved=reviewChanges(base,book([local,run,C]),book([B,A,C]));
  assert.ok(moved.rows[1].conflict);
  assert.deepEqual(moved.merge(['mine','mineAtDisk']).cells,[run,local,C]);
  assert.deepEqual(moved.merge(['mine','disk']).cells,[B,local,C]);
  assert.deepEqual(moved.merge(['mine','mine']).cells,[local,run,C]);
});

test('merging respects legacy anchors, ambiguity and file-level confirmation',()=>{
  const legacy=(...ss)=>book(ss.map(s=>code(undefined,s)),4);
  const initial=legacy('a','b','c'),edited=legacy('a','b','c','local');
  const d=reviewChanges(initial,edited,legacy('a','new','c'));
  assert.deepEqual(d.merge(['disk']).cells,legacy('a','new','c','local').cells);
  assert.equal(reviewChanges(initial,edited,legacy('a','x','x')).merge([]).cells,undefined);
  const meta=reviewChanges(base,base,{...base,extra:1});
  assert.equal(meta.merge([]).cells,undefined);
  assert.deepEqual(meta.merge([],true).cells,base.cells);
  assert.equal(reviewChanges(base,{...base,extra:2},{...base,extra:3}).merge([],true).cells,undefined);
});
