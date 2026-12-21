import { useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { Check, Copy, Pencil, Plus, X } from 'lucide-react';
import { useT } from './locale';
import { lines, type Cell } from './notebook';
import type { Attachments } from './attachments';
import { describe, editorOffset, readSelection, visible, type Quote } from './selection';
import type { useNotebook } from './workbench';

// The error shortcut never includes the traceback.
export function briefError(output?:NonNullable<Cell['outputs']>[number]) {
  if (output?.output_type!=='error') return;
  const firstLine=(value?:string)=>typeof value==='string'
    ?value.replace(/\x1b\[[0-9;]*m/g,'').split(/[\r\n\u2028\u2029]/,1)[0].trim():'';
  return [firstLine(output.ename),firstLine(output.evalue)].filter(Boolean).join(': ') || undefined;
}

export async function copyPreview(value:string) {
  let timer:number|undefined;
  try {
    const write=navigator.clipboard.writeText(value);
    return await Promise.race([
      write.then(()=>'copied' as const),
      new Promise<'timeout'>(resolve=>{timer=window.setTimeout(()=>resolve('timeout'),3000);})
    ]);
  } catch {
    return 'manual' as const;
  } finally {clearTimeout(timer);}
}

type Book=ReturnType<typeof useNotebook>;
type Target={quote:Quote;origin:HTMLElement;anchor:HTMLElement;range?:Range};
export type OpenQuote=(index:number,origin:HTMLElement,error?:number)=>void;
type Props={book:Book;name:string;attachments:Attachments;ref:Ref<OpenQuote>;current:()=>boolean};
type Action='menu'|'add'|'edit';

export function SelectionTools({book,name,attachments,ref,current}:Props) {
  const t=useT();
  const [target,show]=useState<Target>();
  const [action,setAction]=useState<Action>('menu');
  const panel=useRef<HTMLDivElement>(null);
  const composing=useRef(false);
  const sequence=useRef(0);
  const revision=useSyncExternalStore(attachments.subscribe,attachments.revision);
  useLayoutEffect(()=>show(undefined),[revision]);
  function open(next:Target,mode:Action) {
    sequence.current++;
    show(next);setAction(mode);
  }
  useImperativeHandle(ref,()=> (index,origin,output)=>{
    const cell=book.cells[index];
    const text=output===undefined?lines(cell.source):briefError(cell.outputs?.[output]);
    if (!current() || !text || !visible(text)) return;
    open({quote:{cell,index,text,kind:output===undefined?'whole':'error',output},origin,anchor:origin},'add');
  });
  function dismiss() {
    show(undefined);
    if (target?.origin===document.body) (document.activeElement as HTMLElement)?.blur();
    else target?.origin.focus({preventScroll:true});
  }
  useLayoutEffect(()=>{
    function outside(e:Event) {
      if (!panel.current?.contains(e.target as Node)) show(undefined);
    }
    function select() {
      if (composing.current || !current() || document.querySelector('dialog[open]') ||
          panel.current?.contains(document.activeElement)) return;
      const next=readSelection(book.cells);
      if (next) open(next,'menu');
      else show(undefined);
    }
    function start(e:Event) {composing.current=true;outside(e);}
    function end() {composing.current=false;}
    function key(e:KeyboardEvent) {
      if (!target || e.isComposing || composing.current) return;
      if (e.key==='Escape') {
        e.preventDefault();e.stopPropagation();dismiss();
      } else if (action==='menu' && !panel.current?.contains(document.activeElement) &&
          ((e.altKey && e.key==='F10') || (e.key==='Tab' && !target.anchor.closest('.cm-editor')))) {
        e.preventDefault();e.stopPropagation();panel.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('selectionchange',select);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('compositionstart',start,true);
    document.addEventListener('compositionend',end,true);
    document.addEventListener('keydown',key,true);
    return ()=>{
      document.removeEventListener('selectionchange',select);
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('compositionstart',start,true);
      document.removeEventListener('compositionend',end,true);
      document.removeEventListener('keydown',key,true);
    };
  },[book.cells,target,action,current]);

  useLayoutEffect(()=>{
    const el=panel.current;
    if (!target) return;
    if (!el) {show(undefined);return;}
    const {quote,range,anchor}=target;
    const position=()=>{
      const rect=(range??anchor).getBoundingClientRect();
      const area=anchor.closest('.reader')?.getBoundingClientRect();
      const top=area?.top??0, bottom=area?.bottom??innerHeight;
      if (!anchor.isConnected || !current() || book.cells[quote.index]!==quote.cell ||
          rect.bottom<=top || rect.top>=bottom || rect.right<=0 || rect.left>=innerWidth) {
        show(undefined);return;
      }
      const box=el.getBoundingClientRect();
      const above=rect.top-8-box.height;
      const y=above>=top || rect.top-top>bottom-rect.bottom ? above : rect.bottom+8;
      el.style.left=Math.max(6,Math.min(innerWidth-box.width-6,rect.left+(rect.width-box.width)/2))+'px';
      el.style.top=Math.max(6,Math.min(innerHeight-box.height-6,y))+'px';
    };
    position();
    if (range && action!=='menu' && CSS.highlights) CSS.highlights.set('quotation',new Highlight(range));
    const observer=new ResizeObserver(position);
    observer.observe(el);
    const section=anchor.closest('section');
    if (section) observer.observe(section);
    window.addEventListener('resize',position);
    document.addEventListener('scroll',position,true);
    return ()=>{
      observer.disconnect();
      CSS.highlights?.delete('quotation');
      window.removeEventListener('resize',position);
      document.removeEventListener('scroll',position,true);
    };
  },[target,action,book.cells,current]);

  if (!target || !current()) return null;
  const {quote,anchor}=target;
  if (book.cells[quote.index]!==quote.cell) return null;
  const valid=()=>current() && revision===attachments.revision() && anchor.isConnected && !!panel.current;
  function manual() {
    if (!valid() || !book.writable) return;
    show(undefined);
    const text=lines(quote.cell.source);
    const {from,to}=quote;
    if (book.editing===quote.index) anchor.closest<HTMLElement>('.cm-content')?.focus();
    else book.begin(quote.index,from===undefined || to===undefined?undefined:
      {anchor:editorOffset(text,from),head:editorOffset(text,to)});
  }
  const source=describe(quote,name,book.unsaved(quote.index),t);
  return <div className="quotation" ref={panel} key={sequence.current}>
    {action==='menu'?<div className="quote-menu" role="toolbar" aria-label={t('选区操作')} aria-keyshortcuts="Alt+F10"
      onMouseDown={e=>e.preventDefault()}>
      <button onClick={()=>setAction('add')}><Plus/>{t('添加到对话')}</button>
      <button onClick={()=>setAction('edit')}><Pencil/>{t('编辑')}</button>
    </div>:action==='edit'?<dialog open aria-label={t('编辑')}>
      <strong>{source}</strong>
      <p>{t(!book.writable?'文件为只读，无法编辑。':quote.kind==='output'?'输出为只读，请编辑源码。':
        quote.kind==='rendered'?'无法准确定位渲染文字，请在源码中手动编辑。':'无法确保 AI 只修改选区，请手动编辑源码。')}</p>
      <footer><button autoFocus onClick={dismiss}>{t('取消')}</button>
        {book.writable && <button className="primary" onClick={manual}>{t('手动编辑源码')}</button>}
      </footer>
    </dialog>:<Confirmation {...{quote,source,attachments,dismiss,valid}}/>}
  </div>;
}

type Status='idle'|'adding'|'added'|'unknown'|'rejected'|'pending'|'manual'|'timeout'|'copied';
function Confirmation({quote,source,attachments,dismiss,valid}:{
  quote:Quote;source:string;attachments:Attachments;dismiss:()=>void;valid:()=>boolean
}) {
  const t=useT();
  const [question,setQuestion]=useState('');
  const [status,setStatus]=useState<Status>('idle');
  const once=useRef(false);
  const preview=useRef<HTMLTextAreaElement>(null);
  const mode=useSyncExternalStore(attachments.subscribe,attachments.mode);
  const [copy,setCopy]=useState(mode==='copy');
  const manual=status==='manual'||status==='timeout';
  const locked=status!=='idle' && status!=='rejected';
  const unknown=status==='unknown'||status==='idle' && mode==='unknown';
  const pending=status==='adding'||status==='idle' && mode==='pending';
  const text=[source,question.trim(),quote.text].filter(Boolean).join('\n\n');
  async function confirm() {
    if (!valid() || once.current || locked || pending || unknown) return;
    once.current=true;
    if (copy) {
      setStatus('pending');
      const result=await copyPreview(preview.current!.value);
      setStatus(result);
      if (result!=='copied') preview.current?.select();
    } else {
      setStatus('adding');
      const result=await attachments.add(text,question.trim()||source,source);
      if (result==='rejected') {setCopy(true);once.current=false;}
      setStatus(result);
    }
  }
  const done=status==='copied'||status==='added';
  return <dialog open aria-label={t('添加到对话')}
    onKeyDown={e=>{if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') e.preventDefault();}}>
    <div className="quote-heading"><strong>{copy?t('复制引用与问题'):source}</strong>
      <button aria-label={t(done?'完成':'取消')} onClick={dismiss}><X/></button>
    </div>
    {copy?<textarea rows={8} ref={preview} aria-label={t('复制预览')} readOnly value={text}/>:
      <pre>{quote.text}</pre>}
    <div className="question">
      <input autoFocus aria-label={t('你的问题')} placeholder={t('补充问题（可选）')} value={question}
        readOnly={locked||pending||unknown} onChange={e=>setQuestion(e.target.value)}/>
      {!copy && <button className="primary" aria-label={t('确认添加到对话')} disabled={locked||pending||unknown}
        onClick={confirm}><Check/></button>}
    </div>
    <p role="status">{t(unknown?'添加结果未知，检查当前草稿':pending?'正在添加，请稍候…':
      status==='added'?'已添加到草稿，请在对话中核对并发送。':
      status==='rejected'?'宿主拒绝了添加请求。可手动复制。':
      status==='manual'?'无法访问剪贴板，请手动复制预览文本。':
      status==='timeout'?'复制超时，结果未知。请检查剪贴板，或手动复制预览文本。':
      status==='copied'?'已复制，请粘贴到 Codex 对话中。':status==='pending'?'正在复制…':
      copy?'无法安全添加附件，请核对后复制。':'确认后仅添加到当前对话草稿，请先核对敏感内容。')}</p>
    {copy && <footer>{manual?<button onClick={()=>preview.current?.select()}>{t('选中全文')}</button>:
      <button className="primary" disabled={locked} onClick={confirm}><Copy/>{t('复制引用与问题')}</button>}</footer>}
  </dialog>;
}
