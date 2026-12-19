import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CaseSensitive, ChevronRight, Pencil, Search, X } from 'lucide-react';
import { lines, outputText, type Cell } from './notebook';
import { useT } from './locale';
import type { useNotebook } from './workbench';

type Book=ReturnType<typeof useNotebook>;

// Keep one row per matching source/output, even when a short query matches many times.
function scan(cells:Cell[],query:string,exact:boolean) {
  const rows:{index:number;text:string;output:boolean;first:number;end:number}[]=[];
  const pattern=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),exact?'gu':'giu');
  let count=0, editable=0;
  function add(index:number,text:string,output:boolean) {
    const first=count;
    while(pattern.exec(text)) count++;
    if(first===count) return;
    rows.push({index,text,output,first,end:count});
    if(!output) editable+=count-first;
  }
  if(query) cells.forEach((cell,index)=>{
    add(index,lines(cell.source),false);
    cell.outputs?.forEach(o=>add(index,outputText(o),true));
  });
  return {rows,count,editable,pattern};
}

export function useFind(book:Book,busy:boolean) {
  const t=useT();
  const [open,show]=useState(false);
  const [query,setQuery]=useState('');
  const [exact,setExact]=useState(false);
  const [replace,expand]=useState(false);
  const [replacement,setReplacement]=useState('');
  const [position,setPosition]=useState(0);
  const input=useRef<HTMLInputElement>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const {rows,count,editable,pattern}=useMemo(()=>scan(book.cells,open?query:'',exact),[book.cells,open,query,exact]);
  const current=count?position%count:0;
  const row=rows.find(r=>r.end>current);
  const match=useMemo(()=>{
    if(!row) return;
    const re=new RegExp(pattern);
    for(let i=row.first;i<current;i++) re.exec(row.text);
    return re.exec(row.text);
  },[row,current,pattern]);
  const start=match?.index??0;
  const end=start+(match?.[0].length??0);
  function focus() {
    book.finish();show(true);
    input.current?.select();
  }
  useEffect(()=>{
    function shortcut(e:KeyboardEvent) {
      if (!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.isComposing||e.key.toLowerCase()!=='f'||
        document.querySelector('dialog[open]')||(e.target as HTMLElement).closest?.('.sidebar')) return;
      e.preventDefault();focus();
    }
    window.addEventListener('keydown',shortcut,true);
    return ()=>window.removeEventListener('keydown',shortcut,true);
  });
  useLayoutEffect(()=>{if(open) input.current?.select();},[open]);
  useLayoutEffect(()=>{
    if(!row || book.editing!==null) return;
    book.choose(row.index);
    const section=document.querySelectorAll<HTMLElement>('main > section')[row.index];
    section?.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
    const id=requestAnimationFrame(()=>section?.scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(id);
  },[row,current]);
  useEffect(()=>{if(book.editing!==null) show(false);},[book.editing]);
  function step(delta:number) {
    if(count) setPosition((current+delta+count)%count);
  }
  function change(all:boolean) {
    if(busy||!book.writable||!row||!match) return;
    const changes=new Map<number,string>();
    if(all) {
      for(const r of rows) if(!r.output) changes.set(r.index,r.text.replace(pattern,()=>replacement));
      setPosition(0);
    } else if(!row.output) {
      const next=row.text.slice(0,start)+replacement+row.text.slice(end);
      changes.set(row.index,next);
      // Skip matches inside the new text when replacing a term with a longer variant.
      const re=new RegExp(pattern);
      let offset=row.first, m;
      while((m=re.exec(next))&&m.index<start+replacement.length) offset++;
      setPosition(offset);
    }
    book.replaceSources(changes);
  }
  const button=<button aria-label={t('查找')} title={t('查找')+' (⌘/Ctrl+F)'} aria-expanded={open}
    onClick={()=>open?show(false):focus()}><Search/></button>;
  const panel=open&&<div className="find" role="search" aria-label={t('查找')} onKeyDown={e=>{
    if(e.key==='Escape'&&!e.nativeEvent.isComposing&&!dialog.current?.open) show(false);
  }}>
    <div>
      {book.writable&&<button aria-label={t(replace?'隐藏替换':'显示替换')} aria-expanded={replace} onClick={()=>expand(!replace)}><ChevronRight/></button>}
      <input ref={input} aria-label={t('查找内容')} placeholder={t('查找内容')} value={query}
        onChange={e=>{setQuery(e.target.value);setPosition(0);}} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();step(e.shiftKey?-1:1);}
        }}/>
      <small role="status">{count?(current+1)+' / '+count:query?t('没有匹配项'):''}</small>
      <button aria-label={t('区分大小写')} title={t('区分大小写')} aria-pressed={exact} onClick={()=>{setExact(!exact);setPosition(0);}}><CaseSensitive/></button>
      <button aria-label={t('上一个匹配')} disabled={!count} onClick={()=>step(-1)}><ArrowUp/></button>
      <button aria-label={t('下一个匹配')} disabled={!count} onClick={()=>step(1)}><ArrowDown/></button>
      <button aria-label={t('关闭')} onClick={()=>show(false)}><X/></button>
    </div>
    {replace&&book.writable&&<div>
      <input aria-label={t('替换为')} placeholder={t('替换为')} value={replacement} onChange={e=>setReplacement(e.target.value)}/>
      <button disabled={busy||!row||row.output} onClick={()=>change(false)}>{t('替换')}</button>
      <button disabled={busy||!editable} onClick={()=>dialog.current?.showModal()}>{t('全部替换')}</button>
    </div>}
    {row&&match&&<div className="hit">
      <small>{t('单元格 ')}{row.index+1} · {t(row.output?'输出（只读）':'源码')}</small>
      <span>{row.text.slice(Math.max(0,start-24),start).split(/[\r\n]/).pop()}<mark>{match[0]}</mark>{row.text.slice(end,end+48).split(/[\r\n]/)[0]}</span>
      {book.writable&&!row.output&&<button aria-label={t('编辑匹配项')} title={t('编辑匹配项')} onClick={()=>{
        // CodeMirror treats each CRLF pair as a single character.
        const anchor=row.text.slice(0,start).replace(/\r\n/g,'\n').length;
        book.begin(row.index,{anchor,head:anchor+match[0].length});
      }}><Pencil/></button>}
    </div>}
    <dialog ref={dialog} className="confirm" aria-label={t('确认替换')}>
      <strong>{t('替换源码中的 '+editable+' 个匹配项？')}</strong>
      <p>{t('保留已有输出。可一次撤销全部替换。')}</p>
      <button onClick={()=>dialog.current?.close()}>{t('取消')}</button>
      <button disabled={busy||!editable} onClick={()=>{dialog.current?.close();change(true);}}>{t('确认替换')}</button>
    </dialog>
  </div>;
  return {button,panel};
}
