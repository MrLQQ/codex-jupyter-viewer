import { PythonCheck, type Setup, type Selection, type Report } from './python-check';
import { useT } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { ChevronDown, Power, ChevronsRight, Square, RotateCw, Variable } from 'lucide-react';
import { VariablesDialog, type Preview, type VariableList } from './variables';
import { lines, type Cell } from './notebook';
import type { useNotebook } from './workbench';

type Active={session:string;candidate:string;job?:string};
type Request={cells:Cell[]; select?:boolean; range?:'above'|'below'|'from'; all?:boolean; advance?:boolean; restart?:boolean};
type Pending=Request & {setup?:Setup;initial?:Selection};
export type Result=Pick<Cell,'execution_count'|'outputs'>;
type Reply=Result & {duration_ms?:number;done:boolean;revision?:number;failed?:boolean;
  cancelled?:boolean;interrupted?:boolean;unconfirmed?:boolean};

async function call<T>(app:App,name:string,args:Record<string,unknown>) {
  const r=await app.callServerTool({name,arguments:args});
  if (r.isError || !r.structuredContent) {
    const text=r.content.find(item=>item.type==='text');
    throw Error(text?.text || '无法连接内核服务。');
  }
  return r.structuredContent as T;
}

// Parse in an inert template, then rebuild only rows, headers and text. Never attach input nodes.
export function staticTable(html:string) {
  if (!/<table[\s>]/i.test(html)) return;
  const template=document.createElement('template');
  template.innerHTML=html;
  const source=template.content.querySelector('table');
  if (!source?.rows?.length || source.rows.length>2000) return;
  const table=document.createElement('table');
  let count=0;
  for (const row of Array.from(source.rows)) {
    const tr=table.insertRow();
    for (const cell of Array.from(row.cells)) {
      if (++count>10000) return;
      const td=document.createElement(cell.tagName==='TH'?'th':'td');
      td.textContent=cell.textContent;
      tr.append(td);
    }
  }
  return table.outerHTML;
}

function outputs(reply:Reply) {
  const items:NonNullable<Cell['outputs']>=[];
  for (const out of reply.outputs??[]) {
    if (out.data?.['text/html']!==undefined) {
      const table=staticTable(lines(out.data['text/html']));
      if (table) out.data['text/html']=table;
      else delete out.data['text/html'];
      if (!Object.keys(out.data).length) out.data['text/plain']='已忽略非表格 HTML 输出。';
    }
    const prev=items.at(-1);
    if (out.output_type==='stream' && prev?.output_type==='stream' && prev.name===out.name)
      prev.text=lines(prev.text)+lines(out.text);
    else items.push(out);
  }
  return items;
}

const runnable=(cell:Cell)=>cell.cell_type==='code' && !!lines(cell.source).trim();

export function useKernel(app:App,book:ReturnType<typeof useNotebook>) {
  const t=useT();
  const current=useRef<Active|null>(null);
  const [mount]=useState(()=>{
    try {return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}
    catch {return undefined;}
  });
  const batch=useRef(0);
  const listing=useRef<{session:string;mount:string;job:string;batch:number}|undefined>(undefined);
  const [variables,setVariables]=useState(false);
  const variableButton=useRef<HTMLButtonElement>(null);
  const [interpreter,setInterpreter]=useState('');
  const preparing=useRef<Setup|undefined>(undefined);
  const prepared=useRef<{setup:Setup;initial:Selection;expires:number}|undefined>(undefined);
  const [ready,setReady]=useState<Selection>();
  const [switching,setSwitching]=useState(false);
  const [running,setRunning]=useState<Cell|null>(null);
  const [partial,setPartial]=useState<Cell['outputs']>();
  const [phase,setPhase]=useState('');
  const [pending,setPending]=useState<Pending>();
  const [error,setError]=useState('');
  const [summary,setSummary]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const version=useRef(0);
  const locked=useRef(false);
  const stopping=useRef(false);
  const sequence=useRef(0);
  const interrupt=useRef<(()=>void)|undefined>(undefined);
  const latest=useRef(book);
  latest.current=book;

  function close(session:string) {
    return call(app,'close_kernel',{session}).catch(()=>{});
  }
  function closeVariables() {
    const scope=listing.current;
    listing.current=undefined;
    setVariables(false);
    if (scope) void call(app,'close_variables',scope).catch(()=>{});
  }
  function release() {
    version.current++;
    interrupt.current=undefined;
    listing.current=undefined;
    setVariables(false);
    const sessions=[current.current,preparing.current,prepared.current?.setup];
    current.current=null;
    preparing.current=prepared.current=undefined;
    locked.current=false;
    return Promise.all(sessions.map(s=>s&&close(s.session)));
  }
  useEffect(()=>{
    app.onteardown=async()=>{await release();return {};};
    return ()=>{app.onteardown=undefined;void release();};
  },[app]);
  useEffect(()=>{if (pending) dialog.current?.showModal();},[pending]);

  function finish() {
    locked.current=false;stopping.current=false;
    interrupt.current=undefined;
    setReady(undefined);setSwitching(false);setPending(undefined);setPhase('');setRunning(null);setPartial(undefined);
  }
  function reset(message='') {
    void release();finish();setInterpreter('');setError(message);setSummary('');
  }
  useEffect(()=>{
    if (!interpreter || phase) return;
    const timer=setTimeout(()=>reset('内核因空闲已关闭。'),15*60_000);
    return ()=>clearTimeout(timer);
  },[interpreter,phase]);

  async function start(request:Request) {
    if (locked.current || (!request.cells.length&&!request.restart&&!request.select)) return;
    locked.current=true;
    closeVariables();
    book.finish();setPhase('准备中…');setError('');setSummary('');
    const ticket=version.current;
    try {
      if (!current.current || request.select) {
        const saved=prepared.current;
        prepared.current=undefined;
        const reuse=saved && saved.expires>Date.now()?saved:undefined;
        if (saved && !reuse) void close(saved.setup.session);
        const setup=reuse?.setup??await call<Setup>(app,'prepare_kernel',{active:current.current?.session,mount});
        if (version.current!==ticket) {
          void close(setup.session);
          return;
        }
        preparing.current=setup;
        setReady(reuse?.initial);
        setPending({...request,setup,initial:reuse?.initial});
      } else if (request.all || request.restart) setPending(request);
      else await execute(request);
    } catch (e) {
      if (ticket===version.current) {finish();setError(e instanceof Error?e.message:'无法准备 Python 环境。');}
    }
  }

  async function execute({cells,all,advance,restart,setup,select}:Pending) {
    if (setup) {
      if (!ready || switching || preparing.current!==setup) return;
      const {entry}=ready;
      if (select) {
        if (current.current && entry.path===interpreter) {cancel();return;}
        if (current.current) {
          const ticket=version.current;
          setSwitching(true);
          try {
            const report=await call<Report>(app,'check_python',{session:setup.session,candidate:entry.id,modules:[],verifySwitch:true});
            if (ticket!==version.current) return;
            if (report.missing.length) throw Error('请换用已具备内核依赖的 Python。');
          } catch (e) {
            if (ticket===version.current) {
              cancel();
              setError(e instanceof Error?e.message:'无法准备 Python 环境。');
            }
            return;
          }
          void close(current.current.session);
          current.current=null;
          setInterpreter('');
        }
        const choices=setup.choices.filter(c=>c.path!==entry.path||c.id===entry.id);
        if (!choices.includes(entry)) choices.push(entry);
        prepared.current={setup:{...setup,choices},initial:ready,expires:Date.now()+15*60_000};
        preparing.current=undefined;
        finish();
        return;
      }
      preparing.current=undefined;
      current.current={session:setup.session,candidate:entry.id};
      setInterpreter(entry.path);
    }
    const ticket=version.current;
    const active=current.current!;
    const {session}=active;
    setPending(undefined);
    let i=0;
    const counts=(completed:number,remaining:number)=>setSummary('已完成 '+completed+' 格，未运行 '+remaining+' 格。');
    const cancelled=()=>{
      setError('已取消，当前格未提交给内核。');
      counts(i,cells.length-i);
    };
    try {
      for (;i<(restart?1:cells.length);i++) {
        const cell=cells[i];
        if (!restart && !latest.current.cells.includes(cell)) {
          counts(i,cells.length-i);
          setError('待运行单元格已更改或删除，已停止队列。');break;
        }
        setPhase(restart?'重启中…':all?'运行中 '+(i+1)+'/'+cells.length:'运行中…');
        setRunning(cell??null);setPartial(undefined);
        const request=++sequence.current;
        // Stop is independent of the run acknowledgement and result polling.
        const stop=()=>{
          void call(app,'interrupt_kernel',{session,request}).catch(()=>{
            if (ticket===version.current && interrupt.current===stop)
              setError('无法确认中断，正在等待当前格的结果。');
          });
        };
        interrupt.current=restart?undefined:stop;
        const response=restart ? await call<{job:string}>(app,'restart_kernel',{session})
          : await call<{job:string}|{cancelled:true}>(app,'run_cell',{session,request,candidate:active.candidate,code:lines(cell.source)});
        if (ticket!==version.current) return;
        if ('cancelled' in response) {cancelled();break;}
        const {job}=response;
        let revision=0;
        let reply:Reply;
        do {
          if (ticket!==version.current) return;
          reply=await call<Reply>(app,'kernel_result',{session,job,revision});
          if (ticket!==version.current) return;
          if (reply.done) {active.job=job;break;}
          if (reply.revision!==undefined) {
            revision=reply.revision;setPartial(outputs(reply));
          }
          await new Promise(resolve=>setTimeout(resolve,200));
        } while (true);
        if (restart) break;
        if (reply.cancelled) {cancelled();break;}
        const remaining=cells.length-i-1;
        if (reply.unconfirmed) {
          setError('内核已空闲，未收到当前格的执行回执，部分代码可能已执行。');
          counts(i,remaining);break;
        }
        const unchanged=latest.current.cells.includes(cell);
        latest.current.applyResult(cell,{outputs:outputs(reply),execution_count:reply.execution_count},reply.duration_ms);
        if (advance && unchanged && !stopping.current) latest.current.advance(cell);
        if (reply.failed) {
          if (reply.interrupted) setError('当前格已中断，部分代码可能已执行。');
          else setError('第 '+(i+1)+' 个代码格执行失败，已停止队列。');
          counts(i,remaining);
          break;
        }
        if (stopping.current) setError('当前格已完成，已停止队列。');
        if (stopping.current || !unchanged || (all && !remaining)) counts(i+1,remaining);
        if (stopping.current || !unchanged) break;
      }
      finish();
    } catch (e) {
      if (ticket!==version.current) return;
      reset(e instanceof Error?e.message:'内核运行失败。');
      if (!restart) setSummary('已完成 '+i+' 格，当前格可能已部分执行，后续 '+(cells.length-i-1)+' 格未运行。');
    }
  }

  const run=(cell:Cell,advance=false)=>start({cells:[cell],advance});
  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if (e.key!=='Enter' || e.shiftKey===e.ctrlKey || e.metaKey || e.altKey ||
          e.isComposing || document.querySelector('dialog[open]') ||
          (e.target as HTMLElement).closest?.('input,select,textarea,button,.sidebar')) return;
      const cell=book.cells[book.selected];
      if (!cell) return;
      e.preventDefault();e.stopPropagation();
      if (e.repeat || locked.current) return;
      if (runnable(cell)) void run(cell,e.shiftKey);
      else {book.finish();if (e.shiftKey) book.advance(cell);}
    }
    window.addEventListener('keydown',shortcut,true);
    return ()=>window.removeEventListener('keydown',shortcut,true);
  });

  const controls=<>
    <button disabled={!!phase||!book.cells.some(runnable)} onClick={()=>void start({cells:book.cells.filter(runnable),all:true})}><ChevronsRight/>{t('全部运行')}</button>
    <button disabled={!running||stopping.current} className="stop" aria-label={t('停止')} title={t('中断当前格并停止队列')}
      onClick={()=>{stopping.current=true;setPhase('正在中断…');interrupt.current?.();}}><Square/></button>
    <button disabled={!current.current?.job||!!phase} aria-label={t('重启内核')} title={t('重启内核')}
      onClick={()=>void start({cells:[],restart:true})}><RotateCw/></button>
  </>;
  const status=<>
    <span className={'dot'+(interpreter?' online':'')}/>
    <button className="environment" aria-label={t('Python 环境')} title={interpreter||prepared.current?.initial.entry.path||t('选择 Python 环境')}
      disabled={!!phase} onClick={()=>void start({cells:[],select:true})}>
      {t(pending?'等待确认':phase||(interpreter?'Python 空闲':'内核未启动'))}<ChevronDown/>
    </button>
    {interpreter && <button className="shutdown" aria-label={t('关闭内核')} title={t('关闭内核，结束运行并清空变量')} onClick={()=>reset()}><Power/></button>}
    <button ref={variableButton} className="variable-toggle" aria-label={t('变量')} title={t('变量')}
      aria-haspopup="dialog" onClick={()=>setVariables(true)}><Variable/><span>{t('变量')}</span></button>
  </>;
  const cancel=()=>{
    version.current++;
    if (preparing.current) void close(preparing.current.session);
    preparing.current=undefined;
    dialog.current?.close();
    finish();
  };
  const switchRequested=pending?.select && interpreter && ready && ready.entry.path!==interpreter;
  const prompt=<>
    {variables && <VariablesDialog busy={!!phase} active={!!current.current?.job}
      close={()=>{closeVariables();variableButton.current?.focus();}}
      read={async()=>{
        const active=current.current;
        if (!mount || !active?.job || locked.current) throw Error();
        const {session,job}=active;
        const scope=listing.current={session,mount,job,batch:++batch.current};
        const valid=()=>listing.current===scope && current.current===active && active.job===job && !locked.current;
        const reply=await app.callServerTool({name:'list_variables',arguments:scope});
        const result=reply.structuredContent as Omit<VariableList,'preview'>|undefined;
        const refs=reply._meta?.refs;
        if (!valid() || reply.isError || !Array.isArray(result?.items) ||
            result.items.some(row=>typeof row?.name!=='string'||typeof row.type!=='string')) throw Error();
        let request=0;
        return {...result,preview:async index=>{
          if (!valid() || !Array.isArray(refs) || typeof refs[index]!=='string') throw Error();
          const detail=await call<Preview>(app,'preview_variable',{...scope,ref:refs[index],request:++request});
          if (!valid()) throw Error();
          return detail;
        }};
      }}/>}
    {(error||summary) && <div role={error?'alert':'status'} className="feedback"><span>{t(error)} {t(summary)}</span>
      <button onClick={()=>{setError('');setSummary('');}}>{t('知道了')}</button></div>}
    {pending && <dialog ref={dialog} className="confirm kernel" aria-label={t('运行本机 Python')} onCancel={e=>{e.preventDefault();cancel();}}>
      <strong>{t(pending.select?'选择 Python 环境':pending.restart?'重启内核并清空所有变量？':pending.all?'按顺序运行 '+pending.cells.length+' 个代码格？':'在本机运行此单元格？')}</strong>
      {pending.range && <p>{t(pending.range==='above'?'仅运行当前格上方的代码':pending.range==='below'?'仅运行当前格下方的代码':'从当前格运行到末尾')}</p>}
      {pending.select && interpreter && <p>{t('当前环境')}<br/><code>{interpreter}</code></p>}
      {!pending.select && !pending.restart && <p>{t('代码可使用你的本机权限读写文件、访问网络。请只运行可信代码。同一标签内的后续单格运行会复用此内核。')}</p>}
      {pending.setup && <>
        <fieldset disabled={switching}>
          <PythonCheck key={pending.setup.session} cells={book.cells} setup={pending.setup} initial={pending.initial} active={interpreter}
            inspect={path=>call(app,'inspect_python',{session:pending.setup!.session,path})}
            check={(candidate,modules)=>call(app,'check_python',{session:pending.setup!.session,candidate,modules})}
            create={plan=>call(app,'create_python',{session:pending.setup!.session,plan,approved:true})}
            status={token=>call(app,'environment_status',{session:pending.setup!.session,token})}
            onReady={setReady} refresh={()=>{cancel();void start(pending);}}/>
        </fieldset>
        {switchRequested && <p>{t('切换环境会关闭当前内核并清空变量。')}</p>}
        <p>{t('工作目录')}<br/><code>{pending.setup.cwd}</code></p>
        <p>{t('空闲 15 分钟后回收，变量会清空。单格最长运行 120 秒。')}</p>
      </>}
      {pending.all && <p>{t('使用当前页面的代码，包括未保存的修改。遇到错误即停止。')}</p>}
      <button autoFocus onClick={cancel}>{t('取消')}</button>
      {(!pending.select||!!pending.setup?.choices.length||ready) &&
        <button className="confirm-python" disabled={!!pending.setup&&!ready||switching} onClick={()=>void execute(pending)}>{t(switching?'检查中…':switchRequested?'确认切换':pending.select?'使用此环境':pending.restart?'确认重启':'确认运行')}</button>}
    </dialog>}
  </>;
  function range(kind:'above'|'below'|'from') {
    const i=book.selected;
    if (i<0) return [];
    return (kind==='above'?book.cells.slice(0,i):book.cells.slice(i+Number(kind==='below'))).filter(runnable);
  }
  function runRange(kind:'above'|'below'|'from') {
    void start({cells:range(kind),range:kind,all:true});
  }
  return {run,range,runRange,running,busy:!!phase,partial,status,controls,prompt};
}
