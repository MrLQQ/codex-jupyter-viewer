import { useRef, useState } from 'react';
import { ArrowUpToLine, ArrowDownToLine, ClipboardPaste, Copy, Eraser, ListTree, MoreHorizontal, Play, Scissors, X } from 'lucide-react';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { lines, type Cell } from './notebook';
import { useT } from './locale';
import type { useNotebook } from './workbench';
import type { useKernel } from './use-kernel';

type Book=ReturnType<typeof useNotebook>;
type Heading={index:number;ordinal:number;level:number;title:string};

function outline(cells:Cell[]) {
  const entries:Heading[]=[];
  cells.forEach((cell,index)=>{
    if (cell.cell_type!=='markdown') return;
    let ordinal=0;
    for (const node of fromMarkdown(lines(cell.source)).children) {
      if (node.type==='heading') entries.push({index,ordinal:ordinal++,level:node.depth,title:toString(node)});
    }
  });
  return entries;
}

export function Navigation({book,kernel}:{book:Book;kernel:ReturnType<typeof useKernel>}) {
  const t=useT();
  const actions=useRef<HTMLDialogElement>(null);
  const headings=useRef<HTMLDialogElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const [items,setItems]=useState<Heading[]>([]);
  const [filter,setFilter]=useState('');
  const matches=items.filter(item=>item.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const selected=book.cells[book.selected];
  function jump({index,ordinal}:Heading) {
    headings.current?.close();
    book.finish();book.choose(index);
    const section=document.querySelectorAll<HTMLElement>('main > section')[index];
    if (!section) return;
    section.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
    requestAnimationFrame(()=>{
      const target=section.querySelectorAll<HTMLElement>(':scope > :is(h1,h2,h3,h4,h5,h6)')[ordinal]||section;
      target.scrollIntoView({block:'start'});
      target.tabIndex=-1;
      target.focus({preventScroll:true});
    });
  }
  function act(callback:()=>void) {
    actions.current?.close();
    callback();
  }
  return <>
    <button aria-label={t('标题目录')} title={t('标题目录')} onClick={()=>{
      setItems(outline(book.cells));setFilter('');headings.current?.showModal();search.current?.focus();
    }}><ListTree/></button>
    <button aria-label={t('单元格操作')} title={t('单元格操作')} onClick={()=>actions.current?.showModal()}><MoreHorizontal/></button>
    <dialog className="commands" ref={headings} aria-label={t('标题目录')} onClose={()=>setItems([])}>
      <div><strong>{t('标题目录')}</strong><button aria-label={t('关闭')} onClick={()=>headings.current?.close()}><X/></button></div>
      <input ref={search} aria-label={t('筛选标题')} placeholder={t('筛选标题')} value={filter} onChange={e=>setFilter(e.target.value)}
        onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing&&matches.length) {
            // Closing the dialog restores focus to the toolbar button before keyup.
            e.preventDefault();jump(matches[0]);
          }
        }}/>
      {!matches.length&&<p>{t('没有匹配的 Markdown 标题')}</p>}
      {matches.map(item=><button key={item.index+'-'+item.ordinal} style={{paddingLeft:10+12*(item.level-1)}} onClick={()=>jump(item)}>
        <small>H{item.level}</small><span>{item.title||t('无标题')}</span><small>{item.index+1}</small>
      </button>)}
    </dialog>
    <dialog className="commands" ref={actions} aria-label={t('单元格操作')}>
      <div><strong>{selected?t('单元格 ')+(book.selected+1):t('请先选择单元格')}</strong>
        <button aria-label={t('关闭')} onClick={()=>actions.current?.close()}><X/></button></div>
      {book.writable && <>
        <button disabled={!selected} onClick={()=>act(()=>book.clip('copy'))}><Copy/>{t('复制单元格')}<kbd>C</kbd></button>
        <button disabled={!selected} onClick={()=>act(()=>book.clip('cut'))}><Scissors/>{t('剪切单元格')}<kbd>X</kbd></button>
        <button disabled={!book.canPaste} onClick={()=>act(()=>book.clip('paste'))}><ClipboardPaste/>{t('粘贴到下方')}<kbd>V</kbd></button>
        <hr/>
      </>}
      {(['above','below','from'] as const).map(kind=><button key={kind} disabled={kernel.busy||!kernel.range(kind).length}
        onClick={()=>act(()=>kernel.runRange(kind))}>
        {kind==='above'?<ArrowUpToLine/>:kind==='below'?<ArrowDownToLine/>:<Play/>}
        {t(kind==='above'?'运行上方所有格':kind==='below'?'运行下方所有格':'从当前格运行到末尾')}
      </button>)}
      {book.writable && <>
        <hr/>
        <button disabled={kernel.busy||!book.hasOutput(selected)} onClick={()=>act(()=>book.clearOutputs())}><Eraser/>{t('清除当前格输出')}</button>
        <button disabled={kernel.busy||!book.cells.some(book.hasOutput)} onClick={()=>act(book.clearAll)}><Eraser/>{t('清除全部输出')}</button>
      </>}
    </dialog>
  </>;
}
