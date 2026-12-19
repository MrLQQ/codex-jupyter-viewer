import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, ChevronsLeft, ListTree, Search, X } from 'lucide-react';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { lines, type Cell } from './notebook';
import { useT } from './locale';
import type { useNotebook } from './workbench';

type Book=ReturnType<typeof useNotebook>;
type Heading={index:number;ordinal:number;level:number;title:string;key:string};
const selector=':scope > :is(h1,h2,h3,h4,h5,h6)';
const preference='codex-jupyter-viewer.outline';
// Cells are immutable. Typing in one editor must not reparse the other cells.
const cache=new WeakMap<Cell,{level:number;title:string}[]>();

function outline(cells:Cell[]) {
  const entries:Heading[]=[];
  cells.forEach((cell,index)=>{
    if (cell.cell_type!=='markdown') return;
    let headings=cache.get(cell);
    if (!headings) {
      headings=[];
      try {
        for (const node of fromMarkdown(lines(cell.source)).children) {
          if (node.type==='heading') headings.push({level:node.depth,title:toString(node)});
        }
      } catch { /* Keep the rest of the document usable if one cell fails to parse. */ }
      cache.set(cell,headings);
    }
    headings.forEach((h,ordinal)=>entries.push({...h,index,ordinal,key:(cell.id??index)+':'+ordinal}));
  });
  return entries;
}

export function useOutline(book:Book,treeVisible:boolean,closeTree:()=>void) {
  const t=useT();
  const container=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const panel=useRef<HTMLElement>(null);
  const timer=useRef<number|undefined>(undefined);
  const [wide,setWide]=useState(false);
  const [pinned,pin]=useState(()=>{
    try {return localStorage.getItem(preference)!=='hidden';} catch {return true;}
  });
  const [floating,float]=useState<'hover'|'click'|null>(null);
  const [visited,setVisited]=useState(false);
  const needed=visited || wide || !!floating;
  const items=useMemo(()=>needed?outline(book.cells):[],[book.cells,needed]);
  const docked=wide && pinned && items.length>0;
  const open=docked || !!floating;
  function dismiss() {clearTimeout(timer.current);float(null);}
  function toggle() {
    clearTimeout(timer.current);
    if (wide && items.length) {
      pin(!pinned);float(null);
      try {localStorage.setItem(preference,pinned?'hidden':'pinned');} catch { /* Session only. */ }
    } else {
      if (window.innerWidth<690) closeTree();
      float(floating==='click'?null:'click');
    }
  }
  useEffect(()=>{if(open) setVisited(true);},[open]);
  useLayoutEffect(()=>{
    const area=container.current!;
    const observer=new ResizeObserver(()=>{
      const next=area.clientWidth>=880;
      if (next!==wide || treeVisible && window.innerWidth<690) dismiss();
      setWide(next);
    });
    observer.observe(area);
    return ()=>{observer.disconnect();clearTimeout(timer.current);};
  },[wide,treeVisible]);
  useEffect(()=>{
    if (!floating) return;
    function outside(e:PointerEvent) {
      if (!trigger.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) dismiss();
    }
    function escape(e:KeyboardEvent) {
      if (e.key==='Escape' && !e.isComposing) {
        if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
        dismiss();
      }
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',escape);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('keydown',escape);
    };
  },[floating]);
  function leave() {
    clearTimeout(timer.current);
    if (floating==='hover') timer.current=window.setTimeout(dismiss,220);
  }
  const label=wide && items.length && floating?'固定目录':docked||floating==='click'?'收起目录':'展开目录';
  const button=<button ref={trigger} className="outline-toggle" aria-label={t('标题目录')} title={t(label)}
    aria-controls="outline" aria-expanded={open} onClick={toggle} onMouseLeave={leave}
    onMouseEnter={()=>{
      clearTimeout(timer.current);
      if (!open && !(treeVisible && window.innerWidth<690) && matchMedia('(hover:hover)').matches)
        timer.current=window.setTimeout(()=>float('hover'),300);
    }}>
    <ListTree/><ChevronsLeft/>
  </button>;
  return {button,container,dismiss,panel:<nav ref={panel} id="outline" aria-label={t('标题目录')} inert={!open}
    className={'outline'+(wide && !floating && items.length?' docked':'')+(open?' open':'')}
    onMouseEnter={()=>clearTimeout(timer.current)} onMouseLeave={leave}
    onFocus={()=>{if(floating==='hover'){clearTimeout(timer.current);float('click');}}}>
    <Headings book={book} items={items} open={open} dismiss={dismiss}/>
  </nav>};
}

function Headings({items,book,open,dismiss}:{items:Heading[];book:Book;open:boolean;dismiss:()=>void}) {
  const t=useT();
  const [filter,setFilter]=useState('');
  const [collapsed,collapse]=useState(new Set<string>());
  const [active,setActive]=useState('');
  const list=useRef<HTMLDivElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const jumped=useRef<{key:string;top:number}|null>(null);
  const query=filter.trim().toLowerCase();
  let hiddenBelow=7;
  const rows=items.filter(item=>{
    if (query) return item.title.toLowerCase().includes(query);
    if (item.level>hiddenBelow) return false;
    hiddenBelow=collapsed.has(item.key)?item.level:7;
    return true;
  });

  useLayoutEffect(()=>{
    if (!open || !items.length) return;
    const reader=document.querySelector<HTMLElement>('.reader')!;
    const sections=reader.querySelector('main')!.children;
    function follow() {
      if (jumped.current?.top===reader.scrollTop && items.some(h=>h.key===jumped.current?.key)) return;
      jumped.current=null;
      // Probe cell boxes first so offscreen content-visibility sections stay skipped.
      const top=reader.getBoundingClientRect().top+64;
      let lo=0,hi=items.length;
      while (lo<hi) {
        const mid=(lo+hi)>>1;
        if (sections[items[mid].index].getBoundingClientRect().top<=top) lo=mid+1;
        else hi=mid;
      }
      let i=Math.max(0,lo-1);
      const section=sections[items[i].index];
      if (section.getBoundingClientRect().bottom>=top) {
        const nodes=section.querySelectorAll(selector);
        while (i>0 && items[i].index===items[lo-1]?.index && nodes[items[i].ordinal]?.getBoundingClientRect().top>top) i--;
      }
      if (reader.scrollTop>0 && reader.scrollTop+reader.clientHeight>=reader.scrollHeight-1) i=items.length-1;
      setActive(items[i].key);
    }
    follow();
    const resize=new ResizeObserver(follow);
    resize.observe(reader);resize.observe(reader.querySelector('main')!);
    reader.addEventListener('scroll',follow);
    return ()=>{reader.removeEventListener('scroll',follow);resize.disconnect();};
  },[open,items,book.editing]);
  useEffect(()=>{
    if (open && !query) list.current?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
  },[open,active,query]);

  function jump({index,ordinal,key}:Heading) {
    dismiss();book.finish();book.choose(index);
    const section=document.querySelectorAll<HTMLElement>('main > section')[index];
    if (!section) return;
    section.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
    requestAnimationFrame(()=>{
      if (!section.isConnected) return;
      const target=section.querySelectorAll<HTMLElement>(selector)[ordinal]||section;
      document.querySelector('.outline-flash')?.classList.remove('outline-flash');
      target.scrollIntoView({block:'start'});
      target.tabIndex=-1;
      target.focus({preventScroll:true});
      if (target!==section) {
        target.classList.add('outline-flash');
        target.onanimationend=()=>target.classList.remove('outline-flash');
      }
      jumped.current={key,top:section.closest('.reader')!.scrollTop};
      setActive(key);
    });
  }
  return <>
    <div className="outline-search"><Search/>
      <input ref={search} aria-label={t('筛选标题')} placeholder={t('筛选标题')} value={filter}
        onChange={e=>setFilter(e.target.value)} onKeyDown={e=>{
          if(e.nativeEvent.isComposing) return;
          if(e.key==='Enter' && rows.length) {e.preventDefault();jump(rows[0]);}
          if(e.key==='Escape' && filter) {e.stopPropagation();setFilter('');}
        }}/>
      {filter && <button aria-label={t('清空标题筛选')} onClick={()=>{setFilter('');search.current?.focus();}}><X/></button>}
    </div>
    <div className="outline-list" ref={list}>
      {!rows.length&&<p>{t(items.length?'没有匹配的 Markdown 标题':'没有 Markdown 标题')}</p>}
      {rows.map((item,i)=>{
        const title=item.title||t('无标题');
        const folded=collapsed.has(item.key);
        const branch=!query && (folded || rows[i+1]?.level>item.level);
        return <div key={item.key} className="outline-row" style={{paddingLeft:query?0:14*(item.level-1)}}>
          {branch && <button className="outline-fold" aria-expanded={!folded}
            aria-label={t(folded?'展开章节':'折叠章节')+' '+title} onClick={()=>{
              const next=new Set(collapsed);
              if (!next.delete(item.key)) next.add(item.key);
              collapse(next);
            }}><ChevronRight/></button>}
          <button className="outline-link" title={title} data-level={item.level}
            aria-current={item.key===active?'location':undefined} onClick={()=>jump(item)}>{title}</button>
        </div>;
      })}
    </div>
  </>;
}
