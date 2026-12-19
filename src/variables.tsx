import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, RefreshCw, Variable, X } from 'lucide-react';
import { useT } from './locale';

type Field=string|null|false;
export type Preview={kind:'capacity'} | {truncated:boolean}&(
  {kind:'scalar';value:Field} |
  {kind:'table';rows:number;columns:number;head:Field[];data:Field[][]}
);
export type VariableList={
  items:{name:string;type:string}[];truncated:boolean;
  preview:(index:number)=>Promise<Preview>;
};
type Props={busy:boolean;active:boolean;read:()=>Promise<VariableList>;close:()=>void};

function validPreview(result:Preview) {
  if (result.kind==='capacity') return Object.keys(result).length===1;
  const field=(v:Field)=>v===null || v===false || (typeof v==='string' && [...v].length<=200);
  if (result.kind==='scalar') return field(result.value);
  return result.kind==='table' && Number.isSafeInteger(result.rows) && Number.isSafeInteger(result.columns) &&
    Array.isArray(result.head) && result.head.length<=Math.min(10,result.columns) && result.head.every(field) &&
    Array.isArray(result.data) && result.data.length<=Math.min(20,result.rows) &&
    result.data.every(row=>Array.isArray(row) && row.length===result.head.length && row.every(field));
}

function Detail({result}:{result:Preview}) {
  const t=useT();
  if (result.kind==='capacity') return null;
  const field=(value:Field)=>value===false?<em>{t('不支持预览')}</em>:
    value===null?<em>{t('缺失值')}</em>:value===''?<em>{t('空字符串')}</em>:<bdi>{value}</bdi>;
  if (result.kind==='scalar') return <div className="variable-value" tabIndex={0}>{field(result.value)}</div>;
  const {rows,columns,head,data}=result;
  return <>
    <p>{t('显示行数')} {data.length} / {rows} · {t('显示列数')} {head.length} / {columns}</p>
    <p>{t('再次选择同一张表时，会读取当时的有限样本。')}</p>
    {(!rows || !columns) && <p>{t('空表')}</p>}
    {!!head.length && <div className="variable-table" tabIndex={0} role="region" aria-label={t('表格预览')}>
      <table>
        <thead><tr>{head.map((value,i)=><th key={i} scope="col">{field(value)}</th>)}</tr></thead>
        <tbody>{data.map((row,i)=><tr key={i}>{row.map((value,j)=><td key={j}>{field(value)}</td>)}</tr>)}</tbody>
      </table>
    </div>}
  </>;
}

export function VariablesDialog({busy,active,read,close}:Props) {
  const t=useT();
  const dialog=useRef<HTMLDialogElement>(null);
  const ticket=useRef(0);
  const back=useRef<HTMLButtonElement>(null);
  const origin=useRef<HTMLButtonElement>(null);
  const [loading,setLoading]=useState(false);
  const [result,setResult]=useState<VariableList>();
  const [selected,setSelected]=useState<number>();
  const [detail,setDetail]=useState<Preview>();
  const [failure,setFailure]=useState('');

  async function load(index?:number) {
    if (busy || !active || loading) return;
    const request=++ticket.current;
    setLoading(true);setDetail(undefined);setSelected(index);setFailure('');
    if (index===undefined) setResult(undefined);
    function fail() {
      if (ticket.current!==request) return;
      ticket.current++;
      setSelected(undefined);setDetail(undefined);setResult(undefined);setLoading(false);
      setFailure(index===undefined?'无法读取变量。请确认内核空闲且支持查询，再刷新。':
        '无法读取变量。变量可能已更换或引用已失效，请刷新后重新选择。');
    }
    const timer=window.setTimeout(fail,5000);
    try {
      if (index===undefined) {
        const list=await read();
        if (ticket.current===request) setResult(list);
      } else {
        const preview=await result!.preview(index);
        if (!validPreview(preview)) throw Error();
        if (ticket.current===request) setDetail(preview);
      }
    } catch {fail();}
    finally {
      clearTimeout(timer);
      if (ticket.current===request) setLoading(false);
    }
  }
  useLayoutEffect(()=>{
    dialog.current?.showModal();
    void load();
    // Finishing a busy cell never triggers a read. Only opening or refreshing does.
    return ()=>{ticket.current++;};
  },[]);
  useLayoutEffect(()=>{
    if (selected!==undefined) back.current?.focus();
    else origin.current?.focus();
  },[selected]);
  function returnToList() {
    ticket.current++;
    setLoading(false);setDetail(undefined);setSelected(undefined);
  }
  function dismiss() {
    ticket.current++;
    dialog.current?.close();
    close();
  }
  const item=selected===undefined?undefined:result?.items[selected];
  const message=busy?'内核忙碌，请在运行结束后刷新。':!active?'请先运行可信的 Python 代码单元格。':
    loading?'正在读取变量…':failure?failure:
    !result?'请刷新以查看当前变量。':!result.items.length?'暂无可显示的变量。':
    detail?.kind==='capacity'?'此项会超出本批标量预览的 1 MiB 容量上限。请返回列表选择较小的值。':
    item?(detail?.truncated?'预览已截断。':''):result.truncated?'列表或文字已截断。':'';
  return <dialog ref={dialog} className={'variables'+(detail?.kind==='table'?' with-table':'')} aria-label={t('变量')}
    onCancel={e=>{e.preventDefault();dismiss();}}
    onKeyDown={e=>{if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') e.preventDefault();}}>
    <div>
      <strong><Variable/>{t('变量')}</strong>
      {item?<button ref={back} onClick={returnToList}><ArrowLeft/>{t('返回列表')}</button>:
        <button disabled={!active||busy||loading} onClick={()=>void load()}><RefreshCw/>{t('刷新')}</button>}
      <button aria-label={t('关闭')} onClick={dismiss}><X/></button>
    </div>
    {item && <div className="variable-title"><bdi>{item.name}</bdi><bdi>{item.type}</bdi></div>}
    <p role="status">{t(message)}</p>
    {active && !busy && !!result?.items.length && <div className="variable-list" hidden={!!item} tabIndex={0}>
      <table>
        <thead><tr><th>{t('变量名')}</th><th>{t('类型')}</th></tr></thead>
        <tbody>{result.items.map(({name,type},i)=>
          <tr key={i}><td><button onClick={e=>{origin.current=e.currentTarget;void load(i);}}>
            <bdi>{name || t('空字符串')}</bdi><ChevronRight/></button></td><td><bdi>{type}</bdi></td></tr>)}</tbody>
      </table>
    </div>}
    {active && !busy && item && detail && <Detail result={detail}/>}
  </dialog>;
}
