import { useEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { useT } from './locale';
import { parseNotebook, precisionRisk, precisionWarning, serializeNotebook, type Cell } from './notebook';
import type { Document } from './workbench';

type Entry={id:string;time:number};
type Snapshot={etag:string;base:string;text:string};
type Props={
  app:App; doc?:Document; cells:Cell[]; dirty:boolean; saving:boolean; conflict:boolean;
  save:()=>Promise<void>; restore:(cells:Cell[])=>void;
};
async function digest(text:string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export function useSaving({app,doc,cells,dirty,saving,conflict,save,restore}:Props) {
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
  const [deleting,setDeleting]=useState(false);
  const owned=useRef('');
  const generation=useRef(0);
  const baseline=useRef({etag:doc?.etag,raw:doc?.raw});
  const [optionsOpen,setOptionsOpen]=useState(false);

  // Only changes to the document or save controls restart the debounce.
  useEffect(()=>{
    if (!auto || !dirty || saving || conflict || optionsOpen) return;
    function attempt() {
      if (document.querySelector('dialog[open]')) timer=setTimeout(attempt,500);
      else void save();
    }
    let timer=setTimeout(attempt,2000);
    return ()=>clearTimeout(timer);
  },[auto,dirty,cells,saving,conflict,optionsOpen]);

  async function call<T>(name:string,args:Record<string,unknown>) {
    const result=await app.callServerTool({name,arguments:args});
    if (result.isError || !result.structuredContent) throw Error();
    return result.structuredContent as T;
  }
  async function list() {
    const ticket=++request.current;
    select('');show(undefined);report('');setReady(false);
    try {
      if (!crypto.subtle) throw Error();
      const data=await call<{binding:string;entries:Entry[]}>('list_drafts',{});
      if (ticket!==request.current) return;
      if (binding.current && binding.current!==data.binding) throw Error();
      binding.current=data.binding;
      setEntries(data.entries);setReady(true);
    } catch {report('草稿存储不可用，仍可保存原文件。');}
  }
  async function remove(id:string) {
    if (!id) return;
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
  function committed(etag:string,raw:string) {
    baseline.current={etag,raw};
    return clear();
  }

  useEffect(()=>{
    const ticket=++generation.current;
    if (!dirty) {
      if (owned.current) void clear();
      return;
    }
    if (!draft || !doc || saving || savedDraft===cells) return;
    const base=baseline.current;
    const timer=setTimeout(async()=>{
      try {
        const raw=serializeNotebook(doc.raw,doc.nb,cells);
        const hash=await digest(base.raw!);
        if (generation.current!==ticket) return;
        const {id}=await call<{id:string}>('store_draft',{
          binding:binding.current,etag:base.etag,base:hash,text:raw
        });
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
  },[cells,dirty,draft,saving,savedDraft,doc]);

  async function inspect(id:string) {
    const ticket=++request.current;
    select(id);show(undefined);setDeleting(false);
    if (!id) return;
    try {
      const data=await call<Snapshot>('read_draft',{binding:binding.current,id});
      const base=baseline.current;
      const matches=data.etag===base.etag && data.base===await digest(base.raw!);
      if (ticket===request.current) show({text:data.text,matches});
    } catch {report('草稿读取失败，请重新打开保存选项。');}
  }
  function recover() {
    if (!preview?.matches || dirty || saving || conflict) return;
    try {
      const recovered=parseNotebook(preview.text);
      if (recovered[precisionRisk]) {report(precisionWarning);return;}
      setAuto(false);owned.current=selected;mark(recovered.cells);
      restore(recovered.cells);
      dialog.current?.close();
    } catch {report('草稿读取失败，请重新打开保存选项。');}
  }
  const toggle=<button disabled={saving} aria-label={t('保存选项')} title={t('保存选项')}
    onClick={()=>{setOptionsOpen(true);dialog.current?.showModal();void list();}}><Settings2/></button>;
  const panel=<>
    {problem && !optionsOpen && <div className="feedback" role="alert">
      <span>{t(problem)}</span><button onClick={()=>report('')}>{t('知道了')}</button>
    </div>}
    <dialog ref={dialog} className="confirm saving" aria-label={t('保存选项')}
      onClose={()=>{request.current++;setOptionsOpen(false);show(undefined);select('');}}>
      <strong>{t('保存选项')}</strong>
      <label><input type="checkbox" checked={auto} disabled={conflict}
        onChange={e=>setAuto(e.target.checked)}/>{t('自动保存原文件')}</label>
      <p>{t('仅当前标签页。停止修改 2 秒后写入，包括运行结果。冲突或失败时停止。')}</p>
      <label><input type="checkbox" checked={draft} disabled={!ready && !draft}
        onChange={e=>setDraft(e.target.checked)}/>{t('保留本机草稿')}</label>
      <p>{t('本次打开期间，将完整内容以明文暂存至 ~/.codex-jupyter-viewer/drafts，单份上限 8 MiB。关闭开关不会删除已有副本。')}</p>
      {problem && <p role="alert">{t(problem)}</p>}
      {ready && entries.length>0 && <>
        <select aria-label={t('本机草稿')} value={selected} disabled={!!selected&&!preview&&!problem}
          onChange={e=>void inspect(e.target.value)}>
          <option value="">{t('选择草稿以预览')}</option>
          {entries.map(({id,time})=><option key={id} value={id}>{new Date(time).toLocaleString()} · {id.slice(0,6)}</option>)}
        </select>
        {preview && <>
          <textarea aria-label={t('草稿内容')} readOnly value={preview.text}/>
          {!preview.matches || conflict ? <p>{t('文件版本已改变，只能查看或复制草稿。')}</p>
            : dirty ? <p>{t('请先保存或放弃当前修改。')}</p>
            : <button onClick={recover}>{t('恢复到编辑器')}</button>}
          <button onClick={()=>{
            if (!deleting) {setDeleting(true);return;}
            if (owned.current===selected) {setDraft(false);void clear();}
            else void remove(selected);
            select('');show(undefined);
          }}>{t(deleting?'确认删除':'删除草稿')}</button>
        </>}
      </>}
      <footer><button autoFocus onClick={()=>dialog.current?.close()}>{t('完成')}</button></footer>
    </dialog>
  </>;
  return {toggle,panel,auto,clear,committed,stop:()=>setAuto(false),hasDraft:savedDraft===cells};
}
