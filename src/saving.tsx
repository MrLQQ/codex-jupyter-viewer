import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { copyPreview } from './ask';
import { useT } from './locale';
import { parseNotebook, precisionRisk, precisionWarning, serializeNotebook, type Cell } from './notebook';
import type { Document } from './workbench';

type Entry={id:string;time:number};
const draftLabel=({id,time}:Entry)=>new Date(time).toLocaleString()+' · '+id.slice(0,6);
type Snapshot={etag:string;base:string;text:string};
type Props={
  app:App; doc?:Document; cells:Cell[]; dirty:boolean; saving:boolean; conflict:boolean; reviewing:boolean;
  writable:boolean; checkDraft?:()=>Promise<boolean>; checkDelete:()=>Promise<boolean>;
  protection:string; save:()=>Promise<void>; restore:(cells:Cell[])=>void;
};
export async function digest(text:string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export function useSaving({app,doc,cells,dirty,saving,conflict,reviewing,writable,checkDraft,checkDelete,protection,save,restore}:Props) {
  const t=useT();
  const [auto,setAuto]=useState(false);
  const [draft,setDraft]=useState(false);
  const [entries,setEntries]=useState<Entry[]>([]);
  const [selected,select]=useState('');
  const [preview,show]=useState<{text:string;matches:boolean}>();
  const [problem,report]=useState('');
  const [ready,setReady]=useState(false);
  const [savedDraft,mark]=useState<Cell[]>();
  const dialog=useRef<HTMLDialogElement>(null);
  const binding=useRef('');
  const request=useRef(0);
  const [deleting,setDeleting]=useState<Entry>();
  const [checking,setChecking]=useState(false);
  const cancelButton=useRef<HTMLButtonElement>(null);
  const owned=useRef('');
  const reloading=useRef(false);
  const generation=useRef(0);
  const [optionsOpen,setOptionsOpen]=useState(false);
  const [copyStatus,setCopyStatus]=useState<'idle'|'pending'|'copied'|'manual'|'timeout'>('idle');

  const restricted=!!doc?.nb[precisionRisk];
  const permitted=useRef(writable);
  function invalidate() {
    setDeleting(undefined);setChecking(false);
    return ++request.current;
  }
  useLayoutEffect(()=>{
    if (deleting) cancelButton.current?.focus({preventScroll:true});
  },[deleting]);
  useLayoutEffect(()=>{
    permitted.current=writable;
    if (!writable && !checkDraft) {
      invalidate();generation.current++;
      setReady(false);setEntries([]);select('');show(undefined);setCopyStatus('idle');
    }
    return ()=>{permitted.current=false;};
  },[writable,!!checkDraft]);

  // Only changes to the document or save controls restart the debounce.
  useEffect(()=>{
    if (!writable || !auto || !dirty || saving || conflict || optionsOpen) return;
    function attempt() {
      if (document.querySelector('dialog[open]')) timer=setTimeout(attempt,500);
      else void save();
    }
    let timer=setTimeout(attempt,2000);
    return ()=>clearTimeout(timer);
  },[writable,auto,dirty,cells,saving,conflict,optionsOpen]);

  // Check the host grant on both sides of a delayed draft read. A new file
  // unmounts this dialog, and closing it invalidates the pending request.
  async function verifyAccess(ticket:number) {
    if (!doc?.current() || !checkDraft || ticket!==request.current || !dialog.current?.open ||
        !await checkDraft() || !doc.current() || ticket!==request.current || !dialog.current?.open) throw Error();
  }
  function readFailed(ticket:number,message?:string) {
    if (ticket!==request.current || !dialog.current?.open) return;
    if (writable && message) {report(message);return;}
    setReady(false);setEntries([]);select('');show(undefined);setCopyStatus('idle');
    report('无法确认文件权限、版本或草稿。请重新打开文件。');
  }

  async function call<T>(name:string,args:Record<string,unknown>,ticket?:number) {
    if (!doc?.current()) throw Error();
    if (!permitted.current) {
      if (ticket===undefined || (name!=='list_drafts' && name!=='read_draft')) throw Error();
      await verifyAccess(ticket);
    }
    const result=await app.callServerTool({name,arguments:args});
    if (!doc.current() || result.isError || !result.structuredContent) throw Error();
    if (writable && !permitted.current) throw Error();
    if (!writable && ticket!==undefined) await verifyAccess(ticket);
    return result.structuredContent as T;
  }
  async function list() {
    const ticket=invalidate();
    select('');show(undefined);report('');setReady(false);
    try {
      if (!crypto.subtle) throw Error();
      const data=await call<{binding:string;entries:Entry[]}>('list_drafts',{},ticket);
      if (ticket!==request.current) return;
      if (binding.current && binding.current!==data.binding) throw Error();
      binding.current=data.binding;
      setEntries(data.entries);setReady(true);
    } catch {readFailed(ticket,'草稿存储不可用，仍可保存原文件。');}
  }
  async function remove(id:string) {
    if (!permitted.current || !id) return;
    try {
      await call('delete_draft',{binding:binding.current,id});
      setEntries(items=>items.filter(item=>item.id!==id));
    } catch {report('未能清理本机草稿，请在保存选项中重试。');}
  }
  function clear() {
    generation.current++;
    const id=owned.current;
    owned.current='';mark(undefined);
    return remove(id);
  }
  function pauseForReload() {
    reloading.current=true;
    generation.current++;
    setAuto(false);
  }
  // A recovered snapshot belongs to the previous baseline. Leave it available
  // when the user applies a review, including through undo and a later save.
  function preserve() {
    generation.current++;
    owned.current='';mark(undefined);
  }

  useEffect(()=>{
    const ticket=++generation.current;
    if (!writable || reloading.current) return;
    if (!dirty) {
      if (owned.current) void clear();
      return;
    }
    if (!draft || !doc || saving || reviewing || savedDraft===cells) return;
    const timer=setTimeout(async()=>{
      try {
        const raw=serializeNotebook(doc.raw,doc.nb,cells);
        const hash=await digest(doc.raw);
        if (!doc.current() || generation.current!==ticket) return;
        const {id}=await call<{id:string}>('store_draft',{
          binding:binding.current,etag:doc.etag,base:hash,text:raw
        });
        if (!doc.current() || reloading.current) return;
        if (generation.current!==ticket) {await remove(id);return;}
        const previous=owned.current;
        owned.current=id;mark(cells);
        setEntries(items=>[{id,time:Date.now()},...items]);
        await remove(previous);
      } catch {
        if (generation.current===ticket) {
          setDraft(false);report('草稿写入失败，已暂停。请手动保存原文件。');
        }
      }
    },750);
    return ()=>clearTimeout(timer);
  },[writable,cells,dirty,draft,saving,savedDraft,doc,reviewing,protection]);

  async function inspect(id:string) {
    const ticket=invalidate();
    select(id);show(undefined);setCopyStatus('idle');
    if (!id) return;
    try {
      const data=await call<Snapshot>('read_draft',{binding:binding.current,id},ticket);
      const matches=writable && !!doc && data.etag===doc.etag && data.base===await digest(doc.raw);
      if (ticket===request.current) show({text:data.text,matches});
    } catch {readFailed(ticket,'草稿读取失败，请重新打开保存选项。');}
  }
  async function confirmDelete() {
    if (!deleting || deleting.id!==selected || checking || !writable || !preview || !dialog.current?.open) return;
    const ticket=++request.current;
    setChecking(true);
    const valid=await checkDelete().catch(()=>false);
    if (ticket!==request.current || !dialog.current?.open || !doc?.current() || !permitted.current) return;
    invalidate();
    if (!valid) {
      setReady(false);select('');show(undefined);
      report('无法核对当前文件，未删除草稿。请保留修改并重新打开文件。');return;
    }
    if (owned.current===selected) {setDraft(false);void clear();}
    else void remove(selected);
    select('');show(undefined);
    dialog.current.querySelector<HTMLButtonElement>('footer button')?.focus({preventScroll:true});
  }
  async function copyDraft() {
    if (writable || !preview || copyStatus==='pending') return;
    const ticket=request.current;
    setCopyStatus('pending');
    try {
      await verifyAccess(ticket);
      const result=await copyPreview(preview.text);
      if (ticket!==request.current || !dialog.current?.open) return;
      setCopyStatus(result);
      if (result!=='copied') dialog.current.querySelector('textarea')?.select();
    } catch {readFailed(ticket);}
  }
  function recover() {
    if (!writable || !preview?.matches || dirty || saving || conflict) return;
    try {
      const recovered=parseNotebook(preview.text);
      if (recovered[precisionRisk]) {report(precisionWarning);return;}
      setAuto(false);owned.current=selected;mark(recovered.cells);
      restore(recovered.cells);
      dialog.current?.close();
    } catch {report('草稿读取失败，请重新打开保存选项。');}
  }
  const title=t(restricted?'查看本机草稿':'保存选项');
  const toggle=<button disabled={saving} aria-label={title} title={title}
    onClick={()=>{setOptionsOpen(true);dialog.current?.showModal();if (writable || checkDraft) void list();}}>{restricted?title:<Settings2/>}</button>;
  const panel=<>
    {problem && !optionsOpen && <div className="feedback" role="alert">
      <span>{t(problem)}</span><button onClick={()=>report('')}>{t('知道了')}</button>
    </div>}
    <dialog ref={dialog} className="confirm saving" aria-label={title}
      onKeyDownCapture={e=>{
        if (e.repeat && (e.key==='Enter'||e.key===' ') && e.target instanceof HTMLButtonElement) e.preventDefault();
      }}
      onClose={()=>{invalidate();setOptionsOpen(false);show(undefined);select('');}}>
      <strong>{title}</strong>
      {!restricted ? <>
        <label><input type="checkbox" checked={auto} disabled={conflict}
          onChange={e=>setAuto(e.target.checked)}/>{t('自动保存原文件')}</label>
        <p>{t('仅当前标签页。停止修改 2 秒后写入，包括运行结果。冲突或失败时停止。')}</p>
        <label><input type="checkbox" checked={draft && writable} disabled={!writable || (!ready && !draft)}
          onChange={e=>setDraft(e.target.checked)}/>{t('保留本机草稿')}</label>
        <p>{t('本次打开期间，将完整内容以明文暂存至 ~/.codex-jupyter-viewer/drafts，单份上限 8 MiB。关闭开关不会删除已有副本。')}</p>
      </> : <>
        <p>{t('为保护数字精度，只能查看或复制草稿原文。')}</p>
        {ready && !entries.length && <p>{t('此文件没有本机草稿。')}</p>}
      </>}
      {optionsOpen && !writable && !checkDraft && protection && <p role="alert">
        {t(restricted?'无法确认文件权限、版本或草稿。请重新打开文件。':protection)}
      </p>}
      {problem && (writable || checkDraft) && <p role="alert">{t(problem)}</p>}
      {(writable || checkDraft) && ready && entries.length>0 && <>
        <select aria-label={t('本机草稿')} value={selected} disabled={!!selected&&!preview&&!problem}
          onChange={e=>void inspect(e.target.value)}>
          <option value="">{t('选择草稿以预览')}</option>
          {entries.map(entry=><option key={entry.id} value={entry.id}>{draftLabel(entry)}</option>)}
        </select>
        {preview && <>
          {/* Preserve geometry so repeated clicks land on the disabled original button. */}
          <div className="draft-preview">
            <textarea aria-label={t('草稿内容')} readOnly value={preview.text} style={deleting?{visibility:'hidden'}:undefined}/>
            {deleting && writable && <div className="draft-delete" role="group" aria-labelledby="draft-target">
              <p id="draft-target">{t('仅删除这份本机草稿，无法撤销。')}<br/>{draftLabel(deleting)}</p>
              <button ref={cancelButton} onClick={()=>{
                invalidate();dialog.current?.querySelector('select')?.focus({preventScroll:true});
              }}>{t('取消')}</button>
              <button disabled={checking} onClick={confirmDelete}>{t('确认删除草稿')}</button>
            </div>}
          </div>
          {writable ? <>
            {!preview.matches || conflict ? <p>{t('文件版本已改变，只能查看或复制草稿。')}</p>
              : dirty ? <p>{t('请先保存或放弃当前修改。')}</p>
              : <button disabled={!!deleting} onClick={recover}>{t('恢复到编辑器')}</button>}
            <button disabled={!!deleting} onPointerDown={e=>{if (deleting) e.preventDefault();}}
              onClick={()=>setDeleting(entries.find(entry=>entry.id===selected))}>
              {t('删除草稿')}
            </button>
          </> : <p role="status">
            {copyStatus==='copied' && t('已复制')}
            {copyStatus==='manual' && t('无法访问剪贴板，请手动复制预览文本。')}
            {copyStatus==='timeout' && t('复制超时，结果未知。请检查剪贴板，或手动复制预览文本。')}
          </p>}
        </>}
      </>}
      <footer>
        {checkDraft && preview && <button disabled={copyStatus==='pending'} onClick={copyDraft}>
          {t(copyStatus==='pending'?'正在复制…':'复制草稿')}
        </button>}
        <button autoFocus onClick={()=>dialog.current?.close()}>{t('完成')}</button>
      </footer>
    </dialog>
  </>;
  return {toggle,panel,auto,clear,preserve,pauseForReload,stop:()=>setAuto(false),hasDraft:savedDraft===cells};
}
