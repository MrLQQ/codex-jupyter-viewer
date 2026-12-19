import { useLayoutEffect, useRef, useState } from 'react';
import { FileDiff, RefreshCw } from 'lucide-react';
import { useT } from './locale';
import { lines, type Cell, type Notebook } from './notebook';
import { impact, reviewChanges, type Choice, type Position, type Side } from './review';
import type { Document } from './workbench';

type Props={
  saved:Notebook;cells:Cell[];saving:boolean;busy:boolean;writable:boolean;
  read:()=>Promise<Document>;pending:()=>void;received:(disk:Document)=>boolean;close:()=>void;protection:string;
  apply:(disk:Document,next:Cell[])=>void;
};
type Review={cells:Cell[];disk:Document;different:boolean;busy:boolean;diff:ReturnType<typeof reviewChanges>};
type Selection=ReturnType<Review['diff']['merge']>;
const outputNames=new Map([['stream','文本流'],['display_data','展示内容'],['execute_result','执行结果'],['error','报错']]);

function Source({at}:{at:Position}) {
  const t=useT();
  const {cell,index}=at;
  const outputs=cell.outputs??[],attachments=Object.keys(cell.attachments??{}).length;
  return <>
    <small>{t('单元格 ')}{index+1} · {t(cell.cell_type==='code'?'代码':cell.cell_type==='raw'?'原始文本':'Markdown')}
      {cell.cell_type==='code' && <> · {t('执行序号')} {cell.execution_count==null?'—':JSON.stringify(cell.execution_count)}</>}
      {!!outputs.length && <> · {t('输出')} {outputs.length} ({[...new Set(outputs.map(o=>
        t(outputNames.get(o.output_type)??'其他输出')))].join(', ')})</>}
      {!!attachments && <> · {t('附件')} {attachments}</>}
    </small>
    <pre tabIndex={0}>{lines(cell.source)}</pre>
  </>;
}

function Column({label,side}:{label:string;side:Side}) {
  const t=useT();
  return <div>
    <strong>{t(label)}</strong>
    <span>{side.changes.length?side.changes.map(t).join(' · '):t('未变')}</span>
    {side.at?<Source at={side.at}/>:<p>{t('此版本中无此格')}</p>}
  </div>;
}

function Comparison({review,saved,plan,choose,confirm}:{review:Review;saved:Notebook;plan:Selection;
  choose?:(i:number,value:Choice)=>void;confirm:(value:boolean)=>void}) {
  const t=useT();
  const {rows,issues,top}=review.diff;
  const fileFields=!!(top.mine.length||top.disk.length);
  const mine='我的编辑',disk='磁盘版本';
  const copies:[string,Cell[]][]=[[mine,review.cells],[disk,review.disk.nb.cells],['上次保存',saved.cells]];
  return <>
    {issues.length>0 && <div className="review-warning" role="alert">
      {issues.map(t).join(' ')} {t('请分别复制要保留的内容，在副本中手动核对。')}
    </div>}
    {fileFields && <article tabIndex={-1} data-review="fields">
      <h3>{t('文件级修改')}</h3>
      <div className="review-pair">
        {[mine,disk].map((label,i)=><div key={label}>
          <strong>{t(label)}</strong>
          <p>{(i?top.disk:top.mine).map(k=>k==='metadata'?t('元数据'):k).join(' · ')||t('未变')}</p>
        </div>)}
      </div>
      {choose && <label><input type="checkbox" checked={!plan.needsFields}
        onChange={e=>confirm(e.target.checked)}/>{t('保留磁盘版本的文件级字段')}</label>}
    </article>}
    {issues.length>0 && !rows.length ?
      copies.map(([label,cells])=>
        <details key={label}><summary>{t(label)}</summary>
          {cells.map((cell,index)=><Source key={index} at={{cell,index}}/>)}
        </details>):
      !rows.length&&!fileFields?<p>{t(review.different?'磁盘版本已变化，未发现单元格内容差异。':'未发现修改。')}</p>:
      rows.map((row,i)=>{
        const {base,mine:left,disk:right,conflict}=row;
        const item=base??left.at??right.at!;
        const retained=base && (!left.at||!right.at)?(left.at??right.at)?.cell:undefined;
        const {outputs,attachments}=retained?impact(retained):{outputs:0,attachments:0};
        const picked=plan.chosen.get(row);
        const dropped=plan.discarded.get(row);
        const same=!conflict&&!!left.changes.length&&!!right.changes.length;
        const button=(value:Choice,label:string)=><button aria-label={t(label)} aria-pressed={picked===value}
          onClick={()=>choose!(i,value)}>{t(label)}</button>;
        return <article key={i} data-review={i} tabIndex={-1}>
          <h3>{t(base?'单元格 ':'新增单元格 ')}{item.index+1}
            {item.cell.id && <bdi>{item.cell.id}</bdi>}
            {conflict && (picked?<small>{t('已选择')}</small>:<em>{t('冲突')}</em>)}
            {choose && !same && !picked && <small>{t('待选择')}</small>}
          </h3>
          {(outputs>0||attachments>0) && <p>
            {t(left.at?'删除将移除「我的编辑」中的内容':'删除将移除「磁盘版本」中的内容')}
            {outputs>0 && <> · {t('输出')} {outputs}</>}
            {attachments>0 && <> · {t('附件')} {attachments}</>}
          </p>}
          <div className="review-pair">
            <Column label={mine} side={left}/><Column label={disk} side={right}/>
          </div>
          {choose && !same && <div className="review-choices">
            {button('mine',left.at?'保留我的版本':base?'保留我的删除':'不添加磁盘单元格')}
            {button('disk',right.at?'使用磁盘版本':base?'使用磁盘删除':'放弃我的新增')}
            {conflict && left.at && right.at && right.changes.includes('顺序变化') &&
              button('mineAtDisk','保留我的整格，采用磁盘位置')}
            {conflict && left.at && right.at && left.changes.includes('顺序变化') &&
              button('diskAtMine','使用磁盘整格，保留我的位置')}
          </div>}
          {dropped && !retained && <small className="review-loss">
            {t(dropped.side==='mine'?'将从我的编辑中移除或替换':'将从磁盘版本中移除或替换')}
            {dropped.delta.outputs>0 && <> · {t('输出')} {dropped.delta.outputs}</>}
            {dropped.delta.attachments>0 && <> · {t('附件')} {dropped.delta.attachments}</>}
          </small>}
          {same && <small>{t('两侧一致')}</small>}
          {base && <details><summary>{t('上次保存')}</summary><Source at={base}/></details>}
        </article>;
      })}
  </>;
}

function Summary({plan,confirmed}:{plan:Selection;confirmed:boolean}) {
  const t=useT();
  return <div className="review-summary" aria-live="polite">
    <strong>{t('合并摘要')}</strong> · {t('选用我的版本')} {[...plan.chosen.values()].filter(p=>p==='mine'||p==='mineAtDisk').length}
    {' · '}{t('选用磁盘版本')} {[...plan.chosen.values()].filter(p=>p==='disk'||p==='diskAtMine').length}
    {confirmed && <> · {t('保留磁盘版本的文件级字段')}</>}
    {(['mine','disk'] as const).map(side=>{
      const {cells,outputs,attachments}=plan.loss[side];
      if(!cells&&!outputs&&!attachments) return null;
      return <div key={side}>{t(side==='mine'?'将从我的编辑中移除或替换':'将从磁盘版本中移除或替换')}
        {cells>0 && <> · {t('删除单元格')} {cells}</>}
        {outputs>0 && <> · {t('输出')} {outputs}</>}
        {attachments>0 && <> · {t('附件')} {attachments}</>}
      </div>;
    })}
  </div>;
}

export function ReviewDialog({saved,cells,busy,saving,writable,read,received,pending,close,apply,protection}:Props) {
  const t=useT();
  const dialog=useRef<HTMLDialogElement>(null);
  const [attempt,retry]=useState(0);
  const [result,setResult]=useState<Review>();
  const [failure,fail]=useState('');
  const [checking,check]=useState(false);
  const [choices,select]=useState<(Choice|undefined)[]>([]);
  const [confirmed,confirm]=useState(false);
  const ticket=useRef(0);
  const latest=useRef({cells,busy,writable});
  latest.current={cells,busy,writable};
  const cursor=useRef(-1);
  useLayoutEffect(()=>{dialog.current?.showModal();},[]);
  // A write already in flight owns the baseline until it settles. Snapshot the
  // editor only then. Later edits invalidate this view without initiating a read.
  useLayoutEffect(()=>{
    if(saving) return;
    const request=++ticket.current;
    read().then(disk=>{
      if(request!==ticket.current) return;
      const diff=reviewChanges(saved,{...saved,cells},disk.nb);
      setResult({diff,cells,disk,busy,different:received(disk)});
    }).catch(()=>{if(request===ticket.current) fail('无法核实当前文件。请确认文件有效后重新检查，或复制编辑内容。');});
    return ()=>{ticket.current++;};
  },[saving,attempt]);
  const loading=!result&&!failure;
  const current=result?.cells===cells?result:undefined;
  const plan=current?.diff.merge(choices,confirmed);
  const canChoose=writable && !!current?.disk.etag && !busy && !current.busy && !current.diff.issues.length &&
    (current.different||!!current.diff.rows.length||!!current.diff.top.disk.length);
  const rows=current?.diff.rows??[];
  const local:number[]=[],external:number[]=[];
  if(current?.diff.top.mine.length) local.push(-1);
  if(current?.diff.top.disk.length) external.push(-1);
  rows.forEach((row,i)=>{
    if(row.mine.changes.length) local.push(i);
    if(row.disk.changes.length) external.push(i);
  });
  function jump(items:number[]) {
    const index=items.find(i=>i>cursor.current)??items[0];
    cursor.current=index;
    const row=dialog.current?.querySelector<HTMLElement>('[data-review="'+(index===-1?'fields':index)+'"]');
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:'start'});
  }
  function dismiss() {ticket.current++;dialog.current?.close();close();}
  async function commit() {
    if(checking||!canChoose||!current||!plan?.cells) return;
    const request=++ticket.current;
    check(true);pending();
    try {
      const disk=await read();
      if(request!==ticket.current) return;
      if(!disk.etag || disk.uri!==current.disk.uri || disk.etag!==current.disk.etag || disk.raw!==current.disk.raw){
        received(disk);pending();setResult(undefined);
        fail('文件或权限再次变化，请重新核对后选择。');
        return;
      }
      if(latest.current.cells!==current.cells || latest.current.busy || !latest.current.writable) return;
      apply(disk,plan.cells);
      dismiss();
    } catch {
      if(request===ticket.current){
        setResult(undefined);fail('无法核实当前文件。请确认文件有效后重新检查，或复制编辑内容。');
      }
    } finally {if(request===ticket.current) check(false);}
  }
  return <dialog ref={dialog} className="review" aria-label={t('审阅修改')}
    onCancel={e=>{e.preventDefault();dismiss();}}
    onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s')e.preventDefault();}}>
    <div className="review-tools">
      <strong><FileDiff/>{t('审阅修改')}</strong>
      <button disabled={loading||checking} onClick={()=>{
        pending();setResult(undefined);fail('');select([]);confirm(false);cursor.current=-1;retry(attempt+1);
      }}><RefreshCw/>{t('重新核对')}</button>
      <button autoFocus onClick={dismiss}>{t('取消')}</button>
    </div>
    {plan && !!(local.length||external.length) && <div className="review-nav">
      <button disabled={!local.length} onClick={()=>jump(local)}>{t('本地改动')} {local.length}</button>
      <button disabled={!external.length} onClick={()=>jump(external)}>{t('磁盘改动')} {external.length}</button>
      <span>{t('待处理冲突')} {plan.conflicts}</span>
      {canChoose && plan.pending>0 && <button onClick={()=>jump(plan.needsFields?[-1]:plan.waiting)}>
        {t('下一项待选')} ({plan.pending})</button>}
    </div>}
    <div className="review-body" key={attempt} tabIndex={0}>
      <p>{t(protection || (writable?'自动保存已关闭，取消后不会自动恢复。如需使用请手动开启。':'只读审阅。宿主未提供写入权限或有效版本。'))}</p>
      <div role="status">{t(saving?'等待已发出的保存完成…':failure?failure:
        loading||checking?'正在读取…':busy?'运行中，请在结束后重新检查。':
        !current||current.busy?'我的编辑已变化，请重新检查。':
        current.different?'磁盘版本已变化，已暂停保存。':'磁盘与上次保存一致。')}</div>
      {current && plan && <>
        {!current.diff.issues.length && saved.cells.length>0 && saved.cells.every(c=>!c.id) &&
          <p>{t('旧格式文件，按唯一且同序的上下文核对。')}</p>}
        <Comparison review={current} saved={saved} plan={plan} confirm={confirm}
          choose={canChoose&&!checking?(i,value)=>{
            const next=choices.slice();next[i]=value;select(next);cursor.current=i;
          }:undefined}/>
      </>}
    </div>
    {canChoose && plan && <div className="review-footer">
      {!plan.pending&&!plan.cells?<div className="review-warning" role="alert">
        {t('插入或移动的顺序不唯一。')} {t('请分别复制要保留的内容，在副本中手动核对。')}
      </div>:<Summary plan={plan} confirmed={confirmed}/>}
      <div className="review-submit">
        <small>{t('按整格应用，可撤销。原文件需手动保存。')}</small>
        <button disabled={checking||!plan.cells} onClick={commit}>{t('应用到编辑器')}</button>
      </div>
    </div>}
  </dialog>;
}
