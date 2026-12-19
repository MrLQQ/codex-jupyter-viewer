import type { App } from '@modelcontextprotocol/ext-apps';
import { useSaving } from './saving';
import { useT } from './locale';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, MessageCircleQuestionMark, Pencil, Plus, Redo2, Save, Trash2, Undo2 } from 'lucide-react';
import type { OpenAIExtensions } from '@openai/mcp-extensions/app';
import { changeType, formatNumber, newCell, precisionRisk, precisionWarning, serializeNotebook, withSource, withText, type Cell, type Notebook } from './notebook';
import type { Result } from './use-kernel';
import { Editor } from './editor';

export type Document = {nb:Notebook; raw:string; uri:string; etag?:string; current:()=>boolean};

export type Reload = {cells:Cell[]; text:string; baseline:{etag?:string;raw?:string}; clear:()=>Promise<void>};

export function useNotebook(app:App,doc:Document|undefined,extensions:OpenAIExtensions,reload:(snapshot:Reload)=>void) {
  const t=useT();
  const [cells,setCells]=useState(doc?.nb.cells??[]);
  const [saved,setSaved]=useState(cells);
  const [clipboard,copy]=useState<Cell>();
  const timings=useRef(new WeakMap<Cell,number>());
  const [selected,select]=useState(-1);
  const [activeEditor,edit]=useState<{index:number;selection?:{anchor:number;head:number}}|null>(null);
  const editing=activeEditor?.index??null;
  const [message,notify]=useState('');
  const [saving,setSaving]=useState(false);
  const [conflict,setConflict]=useState(false);
  const [confirm,setConfirm]=useState<'delete'|'discard'|'clear'>();
  const dialog=useRef<HTMLDialogElement>(null);
  const undo=useRef<Cell[][]>([]), redo=useRef<Cell[][]>([]);
  const typing=useRef<Cell[]|null>(null);
  const tag=useRef(doc?.etag);
  const writing=useRef(false);
  const blocked=doc?.nb[precisionRisk];
  const minor=formatNumber(doc?.nb.nbformat_minor);
  const hostWritable=!!tag.current && !!extensions.resources;
  const writable=!blocked && hostWritable;
  const dirty=writable && cells!==saved;
  const changed=dirty||saving;

  function record(next:Cell[],text=false) {
    if (text && typing.current && next===typing.current) {
      undo.current.pop();
      typing.current=null;
      setCells(next);
      return;
    }
    if (!text || !typing.current) {
      undo.current.push(cells);
      if (undo.current.length>100) undo.current.shift();
    }
    typing.current=text?typing.current??cells:null;
    redo.current=[];
    setCells(next);
    notify('');
  }
  function finish() {typing.current=null;edit(null);}
  function history(back:boolean) {
    const from=back?undo:redo, to=back?redo:undo;
    const next=from.current.pop();
    if (!next) return;
    finish();
    to.current.push(cells);
    setCells(next);
    select(Math.min(selected,next.length-1));
    notify('');
  }
  function insert(type:Cell['cell_type'],index=selected<0?cells.length:selected+1) {
    const next=cells.slice();
    next.splice(index,0,newCell(type,minor));
    record(next);select(index);edit({index});
  }
  function clip(action:'copy'|'cut'|'paste') {
    if (!writable) return;
    if (action==='paste') {
      if (!clipboard) return;
      const next=cells.slice();
      const index=selected<0?cells.length:selected+1;
      // Cell data is immutable. A fresh identity also isolates results of queued runs.
      const pasted={...clipboard};
      if (pasted.id || (minor??0)>=5) pasted.id=newCell(pasted.cell_type,5).id;
      next.splice(index,0,pasted);
      finish();record(next);select(index);
    } else if (cells[selected]) {
      copy(cells[selected]);
      if (action==='cut') {
        finish();record(cells.filter((_,i)=>i!==selected));select(Math.min(selected,cells.length-2));
      } else notify('已复制单元格，可按 V 粘贴到下方。');
    }
  }
  function hasOutput(cell?:Cell) {
    return cell?.cell_type==='code' && (!!cell.outputs?.length || cell.execution_count!=null || timings.current.has(cell));
  }
  function clearOutputs(all=false) {
    if (!writable || !(all?cells.some(hasOutput):hasOutput(cells[selected]))) return;
    finish();
    record(cells.map((cell,i)=>(all||i===selected)&&hasOutput(cell)
      ?{...cell,outputs:[],execution_count:null}:cell));
  }
  function move(index:number,delta:number) {
    const next=cells.slice();
    next.splice(index+delta,0,...next.splice(index,1));
    finish();record(next);select(index+delta);
  }
  function convert(index:number,type:Cell['cell_type']) {
    const next=cells.slice();
    try {next[index]=changeType(cells[index],type);}
    catch (err) {notify((err as Error).message);return;}
    finish();record(next);
  }
  function update(index:number,text:string) {
    const base=typing.current??cells;
    const next=base.slice();
    next[index]=withText(base[index],text);
    record(next[index]===base[index]?base:next,true);
  }
  function replaceSources(changes:Map<number,string>) {
    if (!writable || !changes.size) return;
    const next=cells.map((cell,i)=>{
      const text=changes.get(i);
      return text===undefined?cell:withSource(cell,text);
    });
    if (next.some((cell,i)=>cell!==cells[i])) {finish();record(next);}
  }
  function advance(cell:Cell) {
    const index=cells.indexOf(cell);
    if (index<0 || selected!==index || editing!==null && editing!==index) return;
    const next=Math.min(index+1,cells.length-1);
    select(next);
    document.querySelectorAll('main section')[next]?.scrollIntoView({block:'nearest'});
  }
  function applyResult(target:Cell,result:Result,duration?:number) {
    // Edits replace the object. A moved cell retains its identity, even without an id.
    const index=cells.indexOf(target);
    if (index<0) {notify('运行期间单元格内容已更改或删除，未写入旧结果。');return;}
    const next=cells.slice();
    next[index]={...target,...result};
    if (duration!==undefined) timings.current.set(next[index],duration);
    record(next);
  }
  const options=useSaving({app,doc,writable,resources:extensions.resources,cells,dirty,saving,conflict,save,restore:next=>{
    finish();select(-1);record(next);
  }});
  async function save() {
    if (!doc?.current() || !tag.current || !extensions.resources || writing.current || !dirty || conflict) return;
    writing.current=true;
    typing.current=null;
    setSaving(true);notify('');
    try {
      const text=serializeNotebook(doc.raw,doc.nb,cells);
      const result=await extensions.resources.write(doc.uri,{text,ifMatch:tag.current});
      if (result.outcome!=='saved') options.stop();
      if (result.outcome==='saved') {
        tag.current=result.etag;
        setSaved(cells);
        await options.committed(result.etag,text);
      } else if (result.outcome==='conflict') {
        setConflict(true);
      } else if (result.outcome==='too-large') notify('超出宿主写入上限（'+result.maxBytes+' 字节），未保存。');
    } catch {options.stop();notify('保存失败，修改仍在当前页。请检查文件权限后重试。');}
    finally {writing.current=false;setSaving(false);}
  }

  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if (!writable || e.isComposing || e.altKey || document.querySelector('dialog[open]')) return;
      const key=e.key.toLowerCase();
      if (!e.metaKey && !e.ctrlKey) {
        if (editing!==null || (selected<0 && key!=='v') || e.shiftKey || e.repeat ||
            (e.target as HTMLElement).closest?.('input,textarea,select,button,a,[contenteditable],.sidebar') ||
            !window.getSelection()?.isCollapsed) return;
        if (key==='c'||key==='x'||key==='v') clip(key==='c'?'copy':key==='x'?'cut':'paste');
        else if (key==='enter') begin(selected);
        else if (key==='a' || key==='b') insert('code',selected+Number(key==='b'));
        else if (key==='m' || key==='y') {
          const type=key==='m'?'markdown':'code';
          if (cells[selected].cell_type!==type) convert(selected,type);
        } else if (['j','k','arrowup','arrowdown'].includes(key)) {
          const delta=key==='j'||key==='arrowdown'?1:-1;
          const index=Math.max(0,Math.min(cells.length-1,selected+delta));
          choose(index);
          document.querySelectorAll('main > section')[index]?.scrollIntoView({block:'nearest'});
        } else return;
        e.preventDefault();
        return;
      }
      if (key==='s' && !e.shiftKey) {e.preventDefault();void save();}
      if (key==='z' && !(e.target as HTMLElement)?.closest?.('.cm-editor,input,textarea')) {
        e.preventDefault();history(!e.shiftKey);
      }
    }
    function warn(e:BeforeUnloadEvent) {e.preventDefault();e.returnValue=true;}
    window.addEventListener('keydown',shortcut,true);
    if(changed) window.addEventListener('beforeunload',warn);
    return ()=>{
      window.removeEventListener('keydown',shortcut,true);
      window.removeEventListener('beforeunload',warn);
    };
  });
  function ask(action:'delete'|'discard'|'clear') {
    setConfirm(action);dialog.current?.showModal();
  }
  function accept() {
    if (!dialog.current?.open || !doc?.current()) return;
    dialog.current?.close();
    if (confirm==='clear') {clearOutputs(true);return;}
    if (confirm==='discard') {
      if (writing.current || !writable) return;
      options.stop();
      reload({cells,text:serializeNotebook(doc.raw,doc.nb,cells),baseline:options.baseline.current,clear:options.clear});
      return;
    }
    finish();record(cells.filter((_,i)=>i!==selected));select(Math.min(selected,cells.length-2));
  }
  function canOpen() {
    if (changed) notify(saving?'正在保存，请稍后切换。':'当前文件尚未保存，请先保存或放弃修改。');
    return !changed;
  }
  const actions=<>
    <button disabled={!writable||!dirty||saving||conflict} aria-label={t('保存')} title={t('保存 (⌘S)')} onClick={save}><Save/></button>
    {writable && <>
      {options.toggle}
      <button aria-label={t('撤销')} title={t('撤销')} disabled={!undo.current.length} onClick={()=>history(true)}><Undo2/></button>
      <button aria-label={t('重做')} title={t('重做')} disabled={!redo.current.length} onClick={()=>history(false)}><Redo2/></button>
    </>}
    <i/><button disabled={!writable} onClick={()=>insert('code')}><Plus/>{t('代码')}</button>
    <button disabled={!writable} onClick={()=>insert('markdown')}><Plus/>Markdown</button><i/>
  </>;
  const status=<span className={changed?'unsaved':''} role="status" title={!writable?t(blocked?precisionWarning:'宿主未提供写入权限或文件版本标识'):undefined}>
    {options.auto && t('自动保存')+' · '}{t(!writable?'只读':saving?'保存中…':dirty?'未保存':'已保存')}
  </span>;
  const banner=<>
    {options.panel}
    {blocked && <div className="feedback" role="alert">
      <span>{t(precisionWarning)}</span>{hostWritable && options.toggle}
    </div>}
    {(message||conflict||dirty) && <div className="feedback" role="alert">
      <span>{t(conflict?'磁盘文件已改变，已阻止覆盖。请先复制需要保留的修改。':message||(options.hasDraft?'已保留本机草稿，原文件尚未保存。':options.auto?'等待自动保存…':'修改仅在当前页，关闭前请保存。'))}</span>
      {(dirty||conflict) && <button disabled={saving} onClick={()=>ask('discard')}>{t('放弃并重新加载')}</button>}
      {message && !conflict && <button onClick={()=>notify('')}>{t('知道了')}</button>}
    </div>}
    <dialog className="confirm" ref={dialog} aria-label={t('确认操作')}>
      <strong>{t(confirm==='clear'?'清除所有代码格的输出和执行序号？':confirm==='delete'?'删除第 '+(selected+1)+' 个单元格？':'放弃当前修改并重新加载？')}</strong>
      <p>{t(confirm!=='discard'?'此操作可以撤销。':'只有成功重载此文件后，才会放弃未保存的修改。')}</p>
      <button onClick={()=>dialog.current?.close()}>{t('取消')}</button>
      <button onClick={accept}>{t(confirm==='clear'?'确认清除':confirm==='delete'?'确认删除':'放弃修改')}</button>
    </dialog>
  </>;
  function controls(index:number,askSource:()=>void):ReactNode {
    const active=index===selected;
    return <div className="cell-tools" onClick={e=>e.stopPropagation()}>
      {writable && active && <>
        <select aria-label={t('单元格类型')} value={cells[index].cell_type}
          onChange={e=>convert(index,e.target.value as Cell['cell_type'])}>
          <option value="code">{t('代码')}</option><option value="markdown">Markdown</option><option value="raw">{t('原始文本')}</option>
        </select>
        <button title={t('上移')} aria-label={t('上移')} disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp/></button>
        <button title={t('下移')} aria-label={t('下移')} disabled={index===cells.length-1} onClick={()=>move(index,1)}><ArrowDown/></button>
        <button title={t('删除')} aria-label={t('删除')} onClick={()=>ask('delete')}><Trash2/></button>
      </>}
      <button aria-label={t('向 Codex 提问')} title={t('向 Codex 提问')} onClick={askSource}><MessageCircleQuestionMark/></button>
      {writable && (editing===index?<button aria-label={t('完成编辑')} title={t('完成编辑 (Esc)')} onClick={finish}><Check/>{t('完成')}</button>:
        <button aria-label={t('编辑单元格 ')+(index+1)} title={t('编辑')} onClick={()=>begin(index)}><Pencil/></button>)}
    </div>;
  }
  function begin(index:number,selection?:{anchor:number;head:number}) {
    if (!writable||editing===index) return;
    typing.current=null;select(index);edit({index,selection});
  }
  function choose(index:number) {
    if (index===selected) return;
    finish();select(index);
  }
  const editor=editing===null?null:<Editor key={editing} cell={cells[editing]} selection={activeEditor?.selection} finish={finish}
    onChange={text=>update(editing,text)}/>;
  return {actions,status,banner,controls,editor,writable,clip,replaceSources,canPaste:!!clipboard,
    hasOutput,clearOutputs,clearAll:()=>ask('clear'),timings:timings.current,advance,applyResult,finish,editing,selected,cells,begin,choose,canOpen,changed};
}
