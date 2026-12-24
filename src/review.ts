import { formatNumber, lines, precisionRisk, precisionWarning, type Cell, type Notebook } from './notebook';

export type Position={cell:Cell;index:number};
export type Side={at?:Position;changes:string[]};
export type Change={base?:Position;mine:Side;disk:Side;conflict:boolean};
export type Choice='mine'|'disk'|'mineAtDisk'|'diskAtMine';

// Compare decoded JSON, ignoring object key order but keeping exact numeric tokens.
export function same(a:unknown,b:unknown):boolean {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)) return false;
  const {isRawJSON}=JSON as JSON & {isRawJSON?:(v:unknown)=>boolean};
  if (isRawJSON?.(a)||isRawJSON?.(b)) return JSON.stringify(a)===JSON.stringify(b);
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) &&
    same(Reflect.get(a,k),Reflect.get(b,k)));
}

function changedKeys(a:object,b:object,except?:string) {
  return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>k!==except &&
    (!Object.hasOwn(a,k)||!Object.hasOwn(b,k)||!same(Reflect.get(a,k),Reflect.get(b,k))));
}

const labels=new Map([['cell_type','类型'],['metadata','元数据'],['attachments','附件'],
  ['execution_count','执行序号'],['outputs','输出'],['source','源码']]);
function fields(a:Cell,b:Cell) {
  return [...new Set(changedKeys(a,b).filter(k=>k!=='source'||lines(a.source)!==lines(b.source))
    .map(k=>labels.get(k)??'扩展字段'))];
}

// Legacy keys exist only for this comparison. An edited cell needs two unchanged
// anchors and exactly one unmatched cell between them on each side.
function legacy(base:string[],side:string[],prefix:string) {
  const positions=new Map(base.map((key,i)=>[key,i]));
  const keys=side.map((_,i)=>prefix+i);
  let left=-1,previous=-1;
  for(let right=0;right<=side.length;right++){
    const next=right===side.length?base.length:positions.get(side[right]);
    if(next===undefined) continue;
    if(next<=previous) return;
    if(right-left>1 && next-previous>1){
      if(left<0 || right===side.length || right-left!==2 || next-previous!==2) return;
      keys[left+1]='b'+(previous+1);
    }
    if(right<side.length) keys[right]='b'+next;
    left=right;previous=next;
  }
  return keys;
}

function positions(cells:Cell[],keys:string[]) {
  return new Map(keys.map((key,index)=>[key,{cell:cells[index],index}]));
}
type Index=ReturnType<typeof positions>;

function compareSide(base:Index,current:Index) {
  // Keep a longest subsequence of surviving IDs in their saved order. Moving
  // one cell to the front must not turn every local edit behind it into a conflict.
  const moved=new Set([...current.keys()].filter(k=>base.has(k)));
  const tails:string[]=[],previous=new Map<string,string>();
  for(const key of moved){
    const index=base.get(key)!.index;
    let lo=0,hi=tails.length;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(base.get(tails[mid])!.index<index) lo=mid+1;
      else hi=mid;
    }
    if(lo) previous.set(key,tails[lo-1]);
    tails[lo]=key;
  }
  for(let key=tails.at(-1);key!==undefined;key=previous.get(key)) moved.delete(key);
  return (key:string):Side=>{
    const before=base.get(key),at=current.get(key);
    const changes=!before?(at?['新增']:[]):!at?['删除']:fields(before.cell,at.cell);
    if(moved.has(key)) changes.push('顺序变化');
    return {at,changes};
  };
}

function ambiguousOrder(base:Index,mine:Index,disk:Index) {
  const common=(side:Index)=>[...side.keys()].filter(k=>base.has(k)&&mine.has(k)&&disk.has(k));
  const before=common(base),a=common(mine),b=common(disk);
  if(!same(a,b)&&!same(before,a)&&!same(before,b)) return true;
  const order=same(before,a)?b:a;
  const slots=new Map(order.map((key,i)=>[key,i]));
  const occupied=new Set<number>();
  for(const side of [mine,disk]){
    let left=-1,inserted=false;
    for(const key of [...side.keys(),null]){
      const right=key===null?order.length:slots.get(key);
      if(right===undefined){
        if(key!==null&&!base.has(key)) inserted=true;
        continue;
      }
      if(inserted){
        if(right!==left+1||occupied.has(right)) return true;
        occupied.add(right);
      }
      left=right;inserted=false;
    }
  }
  return false;
}

export function impact(from:Cell,to?:Cell) {
  return {
    cells:to?0:1,
    outputs:from.outputs?.filter((output,i)=>!same(output,to?.outputs?.[i])).length??0,
    attachments:Object.keys(from.attachments??{}).filter(name=>!to?.attachments||
      !Object.hasOwn(to.attachments,name)||!same(from.attachments![name],to.attachments[name])).length
  };
}

// An accepted move or insertion follows its own side. Unmoved cells keep
// baseline order. Only a unique ordering of these constraints is safe.
type Pick={cell:Cell;row:Change;position:'mine'|'disk';fixed:boolean};
function inOrder(picks:Pick[]) {
  const next=new Map<Pick,Pick[]>(), incoming=new Map(picks.map(p=>[p,0]));
  function connect(order:Pick[]) {
    for(let i=1;i<order.length;i++){
      const a=order[i-1],b=order[i];
      if(!next.has(a)) next.set(a,[]);
      next.get(a)!.push(b);
      incoming.set(b,incoming.get(b)!+1);
    }
  }
  connect(picks.filter(p=>p.fixed));
  for(const side of ['mine','disk'] as const){
    const order=picks.filter(({row,position,fixed})=>{
      if(!row[side].at) return false;
      const moved=row[side].changes.includes('顺序变化');
      return fixed?!moved:position===side||moved;
    });
    connect(order.sort((a,b)=>a.row[side].at!.index-b.row[side].at!.index));
  }
  const ready=picks.filter(p=>!incoming.get(p)),cells:Cell[]=[];
  while(ready.length===1){
    const p=ready.pop()!;
    cells.push(p.cell);
    for(const child of next.get(p)??[]){
      incoming.set(child,incoming.get(child)!-1);
      if(!incoming.get(child)) ready.push(child);
    }
  }
  return cells.length===picks.length?cells:undefined;
}

export function reviewChanges(base:Notebook,mine:Notebook,disk:Notebook) {
  const topKeys=(nb:Notebook)=>changedKeys(base,nb,'cells');
  const top={mine:topKeys(mine),disk:topKeys(disk)};
  const rows:Change[]=[],issues:string[]=[];
  const all:Change[]=[];
  function merge(choices:(Choice|undefined)[],confirmed=false) {
    const loss={mine:{cells:0,outputs:0,attachments:0},disk:{cells:0,outputs:0,attachments:0}};
    const discarded=new Map<Change,{side:'mine'|'disk';delta:ReturnType<typeof impact>}>();
    const chosen=new Map<Change,Choice>(),waiting:number[]=[];
    let conflicts=0;
    rows.forEach((row,i)=>{
      if(!row.conflict && row.mine.changes.length && row.disk.changes.length) return;
      const pick=choices[i]??(!row.disk.changes.length?'mine':undefined);
      if(!pick){
        waiting.push(i);
        if(row.conflict) conflicts++;
        return;
      }
      chosen.set(row,pick);
      const other=pick==='mine'||pick==='mineAtDisk'?'disk':'mine';
      const from=row[other].at?.cell;
      if(from){
        const delta=impact(from,row[other==='disk'?'mine':'disk'].at?.cell);
        if(delta.outputs||delta.attachments) discarded.set(row,{side:other,delta});
        for(const field of ['cells','outputs','attachments'] as const) loss[other][field]+=delta[field];
      }
    });
    const needsFields=!!(top.mine.length||top.disk.length)&&!confirmed;
    const pending=waiting.length+Number(needsFields);
    let cells:Cell[]|undefined;
    if(!issues.length&&!pending){
      const picks:Pick[]=[];
      for(const row of all){
        const pick=chosen.get(row)??'mine';
        const cell=row[pick==='disk'||pick==='diskAtMine'?'disk':'mine'].at?.cell;
        if(!cell) continue;
        const position=pick==='disk'||pick==='mineAtDisk'?'disk':'mine';
        picks.push({row,cell,position,fixed:!!row.base&&!row[position].changes.includes('顺序变化')});
      }
      cells=inOrder(picks);
    }
    return {cells,chosen,waiting,conflicts,needsFields,pending,loss,discarded};
  }
  const result={rows,issues,top,merge};
  const unmatched=(reason:string)=>{issues.push(reason);return result;};
  if([base,mine,disk].some(nb=>nb[precisionRisk])) return unmatched(precisionWarning);
  if([mine,disk].some(nb=>!same(nb.nbformat_minor,base.nbformat_minor))) return unmatched('文件格式版本不一致。');
  if(top.mine.length && changedKeys(mine,disk,'cells').some(k=>top.mine.includes(k)))
    issues.push('文件级修改无法同时保留。');

  const groups=[base.cells,mine.cells,disk.cells];
  let keys:string[][];
  if(groups.every(cells=>cells.every(c=>c.id===undefined)) && (formatNumber(base.nbformat_minor)??0)<5){
    const [original,local,external]=groups.map(cells=>cells.map(c=>JSON.stringify([c.cell_type,lines(c.source)])));
    if([original,local,external].some(list=>new Set(list).size!==list.length))
      return unmatched('旧格式存在重复内容，无法唯一对应。');
    const a=legacy(original,local,'m'),b=legacy(original,external,'d');
    if(!a||!b) return unmatched('旧格式缺少唯一且同序的上下文。');
    keys=[original.map((_,i)=>'b'+i),a,b];
  } else {
    if(groups.some(cells=>cells.some(c=>typeof c.id!=='string'||!/^[\w-]{1,64}$/.test(c.id))))
      return unmatched('单元格标识缺失或无效。');
    keys=groups.map(cells=>cells.map(c=>c.id!));
    if(keys.some(list=>new Set(list).size!==list.length)) return unmatched('单元格标识重复。');
  }
  const [saved,local,external]=groups.map((cells,i)=>positions(cells,keys[i]));
  if(saved.size && external.size && !keys[2].some(k=>saved.has(k)))
    return unmatched('磁盘内容可能已被替换，找不到原有单元格。');
  if(keys[1].some(k=>!saved.has(k)&&external.has(k))) return unmatched('双方新增了相同标识的单元格。');
  if(ambiguousOrder(saved,local,external)) issues.push('插入或移动的顺序不唯一。');
  const left=compareSide(saved,local),right=compareSide(saved,external);
  for(const key of new Set(keys.flat())){
    const a=left(key),b=right(key);
    const identical=a.at&&b.at?!fields(a.at.cell,b.at.cell).length &&
      a.changes.includes('顺序变化')===b.changes.includes('顺序变化'):a.at===b.at;
    const row={base:saved.get(key),mine:a,disk:b,conflict:!!a.changes.length&&!!b.changes.length&&!identical};
    all.push(row);
    if(a.changes.length||b.changes.length) rows.push(row);
  }
  return result;
}
