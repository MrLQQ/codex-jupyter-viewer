import type { App } from '@modelcontextprotocol/ext-apps';
import { digest, useSaving } from './saving';
import { useT } from './locale';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Check, FileDiff, Quote, Pencil, Plus, Redo2, Save, Trash2, Undo2 } from 'lucide-react';
import type { OpenAIExtensions } from '@openai/mcp-extensions/app';
import { changeType, formatNumber, newCell, parseNotebook, precisionRisk, precisionWarning, serializeNotebook, withSource, withText, type Cell, type Notebook } from './notebook';
import type { Result } from './use-kernel';
import { Editor } from './editor';
import { readNotebookResource } from './resource';
import { ReviewDialog } from './review-dialog';

export type Document = {nb:Notebook; raw:string; uri:string; version?:string; etag?:string; current:()=>boolean};
type HistoryStep = {cells:Cell[];review:boolean};
const reusedVersion='只读审阅。同一版本标识对应不同内容，已停止保存。请先复制要保留的修改，再重新打开文件核对。';
const unverifiable='无法确认写入权限或版本。请先复制要保留的内容，再重新打开文件。';

export function useNotebook(app:App,doc:Document|undefined,extensions:OpenAIExtensions,reload:(disk:Document)=>void) {
  const t=useT();
  const [cells,setCells]=useState(doc?.nb.cells??[]);
  const [base,setBase]=useState(doc);
  const [manual,setManual]=useState(0);
  const [clipboard,copy]=useState<Cell>();
  const timings=useRef(new WeakMap<Cell,number>());
  const [selected,select]=useState(-1);
  const [activeEditor,edit]=useState<{index:number;selection?:{anchor:number;head:number}}|null>(null);
  const editing=activeEditor?.index??null;
  const [message,notify]=useState('');
  const [saving,setSaving]=useState(false);
  const [conflict,setConflict]=useState(false);
  const [confirm,setConfirm]=useState<'delete'|'discard'|'clear'>();
  const reloadId=useRef(0);
  const [recovery,setRecovery]=useState<{text:string;cells:Cell[];interrupt?:()=>void;retry?:()=>void}>();
  const dialog=useRef<HTMLDialogElement>(null);
  const undo=useRef<HistoryStep[]>([]), redo=useRef<HistoryStep[]>([]);
  const typing=useRef<Cell[]|null>(null);
  const [reviewing,setReviewing]=useState(false);
  const [unchecked,setUnchecked]=useState(false);
  const [revoked,setRevoked]=useState(false);
  const origin=useRef<HTMLButtonElement|null>(null);
  const reviewButton=useRef<HTMLButtonElement>(null);
  const reviewId=useRef(0);
  const writing=useRef(false);
  const precisionBlocked=doc?.nb[precisionRisk];
  const [protection,setProtection]=useState(precisionBlocked?precisionWarning:'');
  const locked=useRef(precisionBlocked?precisionWarning:'');
  const versions=useRef(new Map<string,string>());
  const lastUnhashed=useRef<{tag:string;raw:string}|null>(null);
  const checking=useRef(new Set<Promise<void>>());
  const minor=formatNumber(base?.nb.nbformat_minor);
  const granted=useRef(!!doc?.etag && !!extensions.resources).current;
  const editable=granted && !precisionBlocked;
  const draftOnly=granted && precisionBlocked && !revoked && protection===precisionWarning && !!extensions.resources;
  const writable=editable && !protection && !revoked && !!extensions.resources;
  const blocked=conflict||unchecked||!writable||reviewing;
  // Revoking write access must never mark the current edits or draft as saved.
  const dirty=editable && cells!==base?.nb.cells;
  const changed=dirty||saving||!!recovery;

  function record(next:Cell[],text=false,review=false) {
    if (text && typing.current && next===typing.current) {
      undo.current.pop();
      typing.current=null;
      setCells(next);
      return;
    }
    if (!text || !typing.current) {
      undo.current.push({cells,review});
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
    const step=from.current.pop();
    if (!step) return;
    finish();
    to.current.push({cells,review:step.review});
    if (step.review) {options.stop();setManual(n=>n+1);}
    setCells(step.cells);
    select(Math.min(selected,step.cells.length-1));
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
  const options=useSaving({app,doc:base,cells,dirty,saving,reviewing:reviewing||!!recovery,writable,protection:revoked?unverifiable:protection,
    checkDraft:draftOnly?checkDraft:undefined,checkDelete:async()=>{
      if (!base || !writable || locked.current) return false;
      const disk=await latest(base.uri);
      return !locked.current && !!disk.etag && disk.etag===base.etag && disk.raw===base.raw;
    },conflict:blocked||!!manual,save,restore:next=>{
    finish();select(-1);record(next);
  }});
  function protect(reason:string) {
    if (locked.current && (locked.current!==precisionWarning || reason===precisionWarning)) return;
    locked.current=reason;
    finish();options.stop();setProtection(reason);
  }
  // Scoped to this mount, including cancelled reads and write acknowledgements.
  function observe(tag:string,raw:string) {
    if (!granted || (locked.current && locked.current!==precisionWarning)) return;
    if (tag===doc?.etag) {
      if (raw!==doc.raw) protect(reusedVersion);
      return;
    }
    // Without Web Crypto, retain just one additional snapshot. Never trust an
    // older token whose contents can no longer be checked.
    if (!crypto.subtle) {
      const last=lastUnhashed.current;
      if (tag===base?.etag) {
        if (raw!==base.raw) protect(reusedVersion);
      } else if (last?.tag===tag) {
        if (raw!==last.raw) protect(reusedVersion);
      } else if (versions.current.has(tag)) protect(unverifiable);
      else {versions.current.set(tag,'');lastUnhashed.current={tag,raw};}
      return;
    }
    // Encode the string losslessly even when it contains an unpaired surrogate.
    const check=digest(JSON.stringify(raw)).then(hash=>{
      const previous=versions.current.get(tag);
      if (previous!==undefined && previous!==hash) protect(reusedVersion);
      else versions.current.set(tag,hash);
    }).catch(()=>protect(unverifiable));
    checking.current.add(check);
    return check.finally(()=>{checking.current.delete(check);});
  }
  function revoke() {
    if (!granted || !doc?.current()) return;
    locked.current=unverifiable;
    finish();options.stop();setRevoked(true);
  }
  async function latest(uri:string) {
    if (!doc?.current() || uri!==doc.uri) throw Error();
    const resource=await readNotebookResource(app,uri,extensions.resources,revoke);
    if (!doc.current()) throw Error();
    // Observe cancelled reads and invalid notebooks before parsing, but only
    // after verifying the wire representation and requested resource.
    if (resource.version) await observe(resource.version,resource.raw);
    if (!doc.current()) throw Error();
    const disk={...resource,nb:parseNotebook(resource.raw),current:doc.current};
    if (disk.nb[precisionRisk]) protect(precisionWarning);
    return disk;
  }
  async function readForEdit() {
    if (!base || locked.current || !writable || reloadId.current) throw Error();
    const disk=await latest(base.uri);
    while (checking.current.size) await Promise.all(checking.current);
    if (!disk.etag || locked.current || reloadId.current || !base.current()) throw Error();
    return disk;
  }
  function cleanForEdit() {
    return !!base?.current() && !blocked && !changed && !locked.current && !writing.current &&
      !reloadId.current && !origin.current;
  }
  function syncEdit(disk:Document,index:number) {
    if (!cleanForEdit()) return false;
    options.preserve();
    finish();undo.current=[];redo.current=[];
    setBase(disk);setCells(disk.nb.cells);select(index);notify('');
    return true;
  }
  // A precision-only preview uses the same version history as review.
  // A later grant cannot elevate a tab opened without write access.
  async function checkDraft() {
    if (!draftOnly || !doc || locked.current!==precisionWarning) return false;
    const disk=await latest(doc.uri);
    return locked.current===precisionWarning && disk.etag===doc.etag && disk.raw===doc.raw;
  }
  function review(button:HTMLButtonElement) {
    reviewId.current++;
    origin.current=button;
    if (options.auto) notify('自动保存已关闭。如需使用请手动开启。');
    options.stop();setUnchecked(true);setReviewing(true);
  }
  function received(disk:Document) {
    const different=disk.raw!==base?.raw || disk.version!==base?.version || disk.etag!==base?.etag || disk.uri!==base?.uri;
    if (editable && different) setConflict(true);
    setUnchecked(false);
    return different;
  }
  const reviewPanel=(busy:boolean)=>reviewing && base && <ReviewDialog
    saving={saving} busy={busy} writable={writable} saved={base.nb} cells={cells}
    read={()=>latest(base.uri)} pending={()=>setUnchecked(true)} received={received} protection={revoked||!granted?'':protection}
    apply={(disk,next)=>{
      if (locked.current) return;
      finish();select(-1);
      options.preserve();options.stop();
      setBase(disk);setConflict(false);setUnchecked(false);setManual(n=>n+1);
      origin.current=reviewButton.current;
      record(next,false,true);
    }}
    close={()=>{
      setReviewing(false);
      (origin.current?.isConnected?origin.current:reviewButton.current)?.focus();origin.current=null;
    }}/>;
  async function save() {
    if (!base?.current() || !base.etag || !extensions.resources || writing.current || !dirty || blocked || origin.current || locked.current || reloadId.current) return;
    writing.current=true;
    typing.current=null;
    setSaving(true);notify('');
    try {
      const ticket=reviewId.current;
      if (manual) {
        setUnchecked(true);
        const disk=await latest(base.uri);
        // A newer review cancels a write still in preflight, even if already dismissed.
        if (ticket!==reviewId.current || received(disk)) return;
      }
      // A late read can reveal a reused token while its digest is pending.
      while (checking.current.size) await Promise.all(checking.current);
      if (!base.current() || locked.current || ticket!==reviewId.current) return;
      const text=serializeNotebook(base.raw,base.nb,cells);
      const result=await extensions.resources.write(base.uri,{text,ifMatch:base.etag});
      if (result.outcome!=='saved') options.stop();
      if (result.outcome==='saved') {
        if (!result.etag?.trim()) {
          revoke();return;
        }
        await observe(result.etag,text);
        while (checking.current.size) await Promise.all(checking.current);
        if (!base.current() || locked.current) return;
        setBase({...base,version:result.etag,etag:result.etag,raw:text,nb:{...base.nb,cells}});
        // Undo or redo during a save still requires its own manual confirmation.
        setManual(n=>n===manual?0:n);
        await options.clear();
      } else if (result.outcome==='conflict') {
        setConflict(true);
      } else if (result.outcome==='too-large') notify('超出宿主写入上限（'+result.maxBytes+' 字节），未保存。');
    } catch {options.stop();if(manual)setUnchecked(true);notify('保存失败，修改仍在当前页。请检查文件权限后重试。');}
    finally {writing.current=false;setSaving(false);}
  }

  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if ((locked.current||reloadId.current) && (e.metaKey||e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='s') {
        e.preventDefault();return;
      }
      if (reloadId.current || !writable || e.isComposing || e.altKey || document.querySelector('dialog[open]')) return;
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
  // Keep this document's version history and draft owner alive, but replace
  // the workspace with the exact edits the user confirmed, including on retry.
  async function discard(snapshot:{cells:Cell[];text:string}) {
    if (!base?.current() || locked.current || writing.current) return;
    const ticket=++reloadId.current;
    function fail() {
      if (ticket!==reloadId.current) return;
      const failed=++reloadId.current;
      setRecovery({...snapshot,retry:()=>{if (failed===reloadId.current) void discard(snapshot);}});
    }
    setRecovery({...snapshot,interrupt:fail});
    const disk=await latest(base.uri).catch(()=>undefined);
    while (checking.current.size) await Promise.all(checking.current);
    if (ticket!==reloadId.current || !base.current()) return;
    if (!disk?.etag || locked.current) return fail();
    // Only this verified attempt may discard its own draft.
    reloadId.current++;
    await options.clear();
    if (base.current() && !locked.current) reload(disk);
  }
  function accept() {
    if (!dialog.current?.open || !base?.current() || reloadId.current) return;
    dialog.current?.close();
    if (confirm==='discard') {
      if (writing.current || !writable || locked.current) return;
      options.pauseForReload();
      void discard({cells,text:serializeNotebook(base.raw,base.nb,cells)});
      return;
    }
    if (confirm==='clear') {clearOutputs(true);return;}
    if (locked.current || confirm!=='delete') return;
    finish();record(cells.filter((_,i)=>i!==selected));select(Math.min(selected,cells.length-2));
  }
  function canOpen() {
    if (changed) notify(saving?'正在保存，请稍后切换。':'当前文件尚未保存，请先保存或放弃修改。');
    return !changed;
  }
  const actions=<>
    <button disabled={!writable||!dirty||saving||blocked} aria-label={t('保存')} title={t('保存 (⌘S)')} onClick={save}><Save/></button>
    {doc && <button ref={reviewButton} aria-label={t('审阅修改')} title={t('审阅修改')} onClick={e=>review(e.currentTarget)}><FileDiff/></button>}
    {editable && options.toggle}
    {writable && <>
      <button aria-label={t('撤销')} title={t('撤销')} disabled={!undo.current.length} onClick={()=>history(true)}><Undo2/></button>
      <button aria-label={t('重做')} title={t('重做')} disabled={!redo.current.length} onClick={()=>history(false)}><Redo2/></button>
    </>}
    <i/><button disabled={!writable} onClick={()=>insert('code')}><Plus/>{t('代码')}</button>
    <button disabled={!writable} onClick={()=>insert('markdown')}><Plus/>Markdown</button><i/>
  </>;
  const status=<span className={changed?'unsaved':''} role="status" title={!writable?t(protection||'宿主未提供写入权限或文件版本标识'):undefined}>
    {options.auto && t('自动保存')+' · '}{t(!writable?'只读':saving?'保存中…':dirty?'未保存':conflict?'待审阅':'已保存')}
    {!writable && dirty && ' · '+t('未保存')}
  </span>;
  const banner=(reviewVisible:boolean)=><>
    {options.panel}
    {(protection||message||conflict||dirty||revoked||unchecked) && <div className="feedback" role="alert">
      <span>{t(revoked?unverifiable:protection?protection:
        unchecked?'尚未核实磁盘版本，已暂停保存。请重新审阅。':
        conflict?'磁盘文件已改变，已阻止覆盖。请先复制需要保留的修改。':message||(manual?'自动保存已关闭。请核对当前内容后手动保存。':options.hasDraft?'已保留本机草稿，原文件尚未保存。':options.auto?'等待自动保存…':'修改仅在当前页，关闭前请保存。'))}</span>
      {precisionBlocked && (revoked || protection!==precisionWarning) && <span>{t(precisionWarning)}</span>}
      {precisionBlocked && !granted && <span>{t('宿主未提供写入权限或文件版本标识')}</span>}
      {draftOnly && options.toggle}
      {(conflict||unchecked) && !reviewVisible && <button onClick={e=>review(e.currentTarget)}>{t('审阅磁盘修改')}</button>}
      {!protection && !revoked && (dirty||conflict) && <button disabled={saving} onClick={()=>ask('discard')}>{t('放弃并重新加载')}</button>}
      {message && !blocked && <button onClick={()=>notify('')}>{t('知道了')}</button>}
    </div>}
    <dialog className="confirm" ref={dialog} aria-label={t('确认操作')}>
      <strong>{t(confirm==='clear'?'清除所有代码格的输出和执行序号？':confirm==='delete'?'删除第 '+(selected+1)+' 个单元格？':'放弃当前修改并重新加载？')}</strong>
      <p>{t(confirm!=='discard'?'此操作可以撤销。':'只有成功重载此文件后，才会放弃未保存的修改。')}</p>
      <button onClick={()=>dialog.current?.close()}>{t('取消')}</button>
      <button onClick={accept}>{t(confirm==='clear'?'确认清除':confirm==='delete'?'确认删除':'放弃修改')}</button>
    </dialog>
  </>;
  function controls(index:number,quote:(button:HTMLElement)=>void):ReactNode {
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
      <button aria-label={t('引用当前单元格')} title={t('引用当前单元格')} onClick={e=>quote(e.currentTarget)}><Quote/></button>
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
  return {base,cleanForEdit,readForEdit,syncEdit,review,stopAuto:options.stop,auto:options.auto,
    external:()=>{options.stop();setConflict(true);},
    actions,status,banner,reviewPanel,controls,editor,writable,unsaved:(index:number)=>cells[index]!==base?.nb.cells[index],clip,replaceSources,canPaste:!!clipboard,
    recovery,protection:revoked?unverifiable:protection,
    hasOutput,clearOutputs,clearAll:()=>ask('clear'),timings:timings.current,advance,applyResult,finish,editing,selected,cells,begin,choose,canOpen,changed};
}
