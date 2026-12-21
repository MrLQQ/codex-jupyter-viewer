import { useRef } from 'react';
import { ArrowUpToLine, ArrowDownToLine, ClipboardPaste, Copy, Eraser, MoreHorizontal, Play, Quote, Scissors, X } from 'lucide-react';
import { useT } from './locale';
import type { OpenQuote } from './ask';
import type { useNotebook } from './workbench';
import type { useKernel } from './use-kernel';

type Book=ReturnType<typeof useNotebook>;

export function Navigation({book,kernel,quote}:{quote:OpenQuote;book:Book;kernel:ReturnType<typeof useKernel>}) {
  const t=useT();
  const trigger=useRef<HTMLButtonElement>(null);
  const actions=useRef<HTMLDialogElement>(null);
  const selected=book.cells[book.selected];
  function act(callback:()=>void) {
    actions.current?.close();
    callback();
  }
  return <>
    <button ref={trigger} aria-label={t('单元格操作')} title={t('单元格操作')} onClick={()=>actions.current?.showModal()}><MoreHorizontal/></button>
    <dialog className="commands" ref={actions} aria-label={t('单元格操作')}>
      <div><strong>{selected?t('单元格 ')+(book.selected+1):t('请先选择单元格')}</strong>
        <button aria-label={t('关闭')} onClick={()=>actions.current?.close()}><X/></button></div>
      <button disabled={!selected} onClick={()=>act(()=>quote(book.selected,trigger.current!))}><Quote/>{t('引用当前单元格')}</button>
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
