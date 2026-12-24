import type { useDirectEdit } from './direct-edit';
import { useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { ArrowUp, Check, Copy, Pencil, Plus, X } from 'lucide-react';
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
type Props={book:Book;edit:ReturnType<typeof useDirectEdit>;name:string;attachments:Attachments;ref:Ref<OpenQuote>;current:()=>boolean};
type Action='menu'|'add'|'edit';

export function SelectionTools({book,edit,name,attachments,ref,current}:Props) {
  const t=useT();
  const [target,show]=useState<Target>();
  const [action,setAction]=useState<Action>('menu');
  const [obscured,setObscured]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const composing=useRef(false);
  const restored=useRef<Pick<Quote,'index'|'from'|'to'>|undefined>(undefined);
  const completed=useRef<Target|undefined>(undefined);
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
  function close(restoreFocus:boolean) {
    sequence.current++;
    show(undefined);
    if (!restoreFocus) return;
    if (target?.origin.closest('.cm-content') && target.quote.from!==undefined) {
      const {index,from,to}=target.quote;
      restored.current={index,from,to};
    }
    if (target?.origin===document.body) (document.activeElement as HTMLElement)?.blur();
    else target?.origin.focus({preventScroll:true});
  }
  const dismiss=()=>close(true);
  // selectionchange can still be queued when focus leaves the source.
  function captureSelection() {
    const next=current() && !composing.current && readSelection(book.cells,true);
    if (!next || next.quote.cell!==target?.quote.cell || next.quote.index!==target.quote.index) {
      show(undefined);
      return false;
    }
    show(next);
    return true;
  }
  useLayoutEffect(()=>{
    function outside(e:Event) {
      restored.current=undefined;
      if (!panel.current?.contains(e.target as Node)) {
        completed.current=undefined;
        close(false);
      }
    }
    function select() {
      if (composing.current || !current() || document.querySelector('dialog[open]') ||
          panel.current?.contains(document.activeElement)) return;
      const next=readSelection(book.cells);
      // Refocusing CodeMirror restores its selection asynchronously. Esc must keep the menu closed.
      const old=restored.current;
      if (old && next?.quote.index===old.index && next.quote.from===old.from && next.quote.to===old.to) return;
      const done=completed.current;
      if (done && next && done.quote.cell===next.quote.cell && done.quote.kind===next.quote.kind) {
        const before=done.range, after=next.range;
        if (done.quote.from!==undefined
          ? done.quote.from===next.quote.from && done.quote.to===next.quote.to
          : before && after && before.startContainer===after.startContainer && before.startOffset===after.startOffset &&
            before.endContainer===after.endContainer && before.endOffset===after.endOffset) return;
      }
      if (next) {
        completed.current=undefined;
        open(next,'menu');
      } else show(undefined);
    }
    function start(e:Event) {composing.current=true;outside(e);}
    function end() {composing.current=false;}
    function key(e:KeyboardEvent) {
      restored.current=undefined;
      if (!e.repeat && ((e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) ||
          ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='a'))) completed.current=undefined;
      if (!target || e.isComposing || composing.current) return;
      if (e.key==='Escape') {
        e.preventDefault();e.stopPropagation();dismiss();
      } else if (action==='menu' && !panel.current?.contains(document.activeElement) &&
          ((e.altKey && e.key==='F10') || (e.key==='Tab' && !target.anchor.closest('.cm-editor')))) {
        e.preventDefault();e.stopPropagation();
        if (captureSelection()) panel.current?.querySelector('button')?.focus();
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
      const clip=anchor.closest('pre,.cm-scroller')?.getBoundingClientRect()??area;
      if (range && clip && (rect.right<=clip.left || rect.left>=clip.right || rect.bottom<=clip.top || rect.top>=clip.bottom)) {
        show(undefined);return;
      }
      const above=rect.top-8-box.height;
      const y=above>=top || rect.top-top>bottom-rect.bottom ? above : rect.bottom+8;
      el.style.left=Math.max(6,Math.min(innerWidth-box.width-6,rect.left+(rect.width-box.width)/2))+'px';
      const panelTop=Math.max(6,Math.min(innerHeight-box.height-6,y));
      el.style.top=panelTop+'px';
      setObscured(!range || !CSS.highlights || rect.top<top || rect.bottom>bottom ||
        !!clip && (rect.left<clip.left || rect.right>clip.right || rect.top<clip.top || rect.bottom>clip.bottom) ||
        panelTop<rect.bottom && panelTop+box.height>rect.top);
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
  const ticket=sequence.current;
  const sameWindow=()=>current() && revision===attachments.revision() && anchor.isConnected &&
    ticket===sequence.current && !!panel.current;
  const valid=()=>sameWindow() && (!target.range || !target.range.collapsed);
  function attachmentAdded() {
    if (!sameWindow()) return;
    completed.current=target;
    close(document.hasFocus() && !!panel.current?.contains(document.activeElement));
  }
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
  function activate(next:'add'|'edit') {
    if (panel.current?.contains(document.activeElement) || captureSelection()) setAction(next);
  }
  return <div className="quotation" ref={panel} key={sequence.current}>
    {action==='menu'?<div className="quote-menu" role="toolbar" aria-label={t('选区操作')} aria-keyshortcuts="Alt+F10"
      onMouseDown={e=>e.preventDefault()}>
      <button onClick={()=>activate('add')}><Plus/>{t('添加到对话')}</button>
      <button onClick={()=>activate('edit')}><Pencil/>{t('编辑')}</button>
    </div>:action==='edit'?<Edit {...{book,edit,quote,source,manual,dismiss,valid,obscured}}/>:
      <Confirmation {...{quote,source,attachments,dismiss,attachmentAdded,valid,obscured}}/>}
  </div>;
}

function Original({quote,obscured,editing}:{quote:Quote;obscured:boolean;editing?:boolean}) {
  const t=useT();
  const text=<pre>{quote.text}</pre>;
  const range=editing && quote.from!==undefined && <small>UTF-16 [{quote.from}, {quote.to})</small>;
  if (obscured || quote.text.length>160 || quote.text.split(/\r\n?|\n/).length>3)
    return <>{text}{range && <details><summary>{t('查看精确范围')}</summary>{range}</details>}</>;
  return <details><summary>{t('核对选区原文')}</summary>{text}{range}</details>;
}

function Edit({book,edit,quote,source,manual,dismiss,valid,obscured}:{
  book:Book;edit:Props['edit'];quote:Quote;source:string;manual:()=>void;dismiss:()=>void;valid:()=>boolean;obscured:boolean
}) {
  const t=useT();
  const [instruction,change]=useState('');
  const [allowed,allow]=useState(false);
  const [path,setPath]=useState('');
  const [checking,check]=useState(false);
  const [problem,report]=useState('');
  const once=useRef(false);
  const alive=useRef(false);
  const reason=!book.writable?'文件为只读，无法编辑。':quote.kind==='output'?'输出为只读，请编辑源码。':
    quote.kind==='rendered'?'无法准确定位渲染文字，请在源码中手动编辑。':
    !book.cleanForEdit()?'请先完成保存或审阅磁盘修改，再重新选择。':
    edit.waiting?'请先核对并关闭上一次请求的提示。':problem;
  useLayoutEffect(()=>{
    if (reason) {allow(false);setPath('');return;}
    alive.current=true;
    function invalidate() {
      alive.current=false;
      allow(false);setPath('');
      report('面板已失去焦点，未发送。请重新选择。');
    }
    function visibility() {if (document.hidden) invalidate();}
    window.addEventListener('blur',invalidate);
    document.addEventListener('visibilitychange',visibility);
    void edit.preview(quote).then(value=>{if (alive.current) setPath(value);},()=>{
      if (alive.current) report('无法确认本机会话、文件或单元格。无法确保 AI 定位准确，请手动编辑源码。');
    });
    return ()=>{
      alive.current=false;
      window.removeEventListener('blur',invalidate);
      document.removeEventListener('visibilitychange',visibility);
    };
  },[reason,quote]);
  async function submit() {
    if (once.current || !allowed || !path || !instruction.trim() || !valid()) return;
    once.current=true;check(true);
    try {
      await edit.send(quote,path,instruction,()=>alive.current && valid());
      if (alive.current) dismiss();
    } catch {
      allow(false);setPath('');check(false);
      report('目标或版本无法核实，未发送。请先审阅，再重新选择。');
    }
  }
  return <dialog open aria-label={t('编辑')}>
    <div className="quote-heading"><strong>{source}</strong>
      <button aria-label={t('取消')} onClick={dismiss}><X/></button></div>
    <Original {...{quote,obscured}} editing/>
    {reason?<p role="status">{t(reason)}</p>:<>
      <div className="question">
        <input autoFocus aria-label={t('修改要求')} placeholder={t('希望怎样修改？')} value={instruction}
          readOnly={checking} onChange={e=>change(e.target.value)}/>
        <button className="primary" aria-label={t('立即发送编辑请求')} onClick={submit}
          disabled={!allowed||!path||!instruction.trim()||checking}><ArrowUp/></button>
      </div>
      <p>{t('点 ↑ 立即向当前 Codex 会话单独发送选区和指令。沿用会话权限和审批，可能修改选区外内容。查看器只能核对这本 Notebook。')}</p>
      {path?<div className="path-consent">
        <bdi dir="ltr" tabIndex={0}>{path}</bdi>
        <label><input type="checkbox" checked={allowed} disabled={checking} onChange={e=>allow(e.target.checked)}/>
          {t('仅本次发送此文件完整路径')}</label>
        <small>{t('路径会进入对话，可能包含用户名和目录名。')}</small>
      </div>:<p role="status">{t('正在核对本地文件…')}</p>}
    </>}
    {book.writable && <footer><button onClick={manual}>{t('手动编辑源码')}</button></footer>}
  </dialog>;
}

type Status='idle'|'adding'|'unknown'|'rejected'|'pending'|'manual'|'timeout'|'copied';
function Confirmation({quote,source,attachments,dismiss,attachmentAdded,valid,obscured}:{
  quote:Quote;source:string;attachments:Attachments;dismiss:()=>void;attachmentAdded:()=>void;valid:()=>boolean;obscured:boolean
}) {
  const t=useT();
  const [question,setQuestion]=useState('');
  const [status,setStatus]=useState<Status>('idle');
  const once=useRef(false);
  const preview=useRef<HTMLTextAreaElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);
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
      if (result==='added') {attachmentAdded();return;}
      if (result==='rejected') {setCopy(true);once.current=false;}
      setStatus(result);
    }
  }
  const done=status==='copied';
  return <dialog open aria-label={t('添加到对话')}
    onKeyDown={e=>{if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') e.preventDefault();}}>
    <div className="quote-heading"><strong>{copy?t('复制引用与问题'):source}</strong>
      <button ref={cancel} aria-label={t(done?'完成':'取消')} onClick={dismiss}><X/></button>
    </div>
    {copy?<textarea rows={8} ref={preview} aria-label={t('复制预览')} readOnly value={text}/>:
      <Original {...{quote,obscured}}/>}
    <div className="question">
      <input autoFocus aria-label={t('你的问题')} placeholder={t('补充问题（可选）')} value={question}
        readOnly={locked||pending||unknown} onChange={e=>setQuestion(e.target.value)}/>
      {!copy && <button className="primary" aria-label={t('确认添加到对话')} disabled={locked||pending||unknown}
        onClick={e=>{
          // Keep focus in the dialog when submitting disables the confirmation button.
          if (e.currentTarget===document.activeElement) cancel.current?.focus({preventScroll:true});
          void confirm();
        }}><Check/></button>}
    </div>
    <p role="status">{t(unknown?'添加结果未知，检查当前草稿':pending?'正在添加，请稍候…':
      status==='rejected'?'宿主拒绝了添加请求。可手动复制。':
      status==='manual'?'无法访问剪贴板，请手动复制预览文本。':
      status==='timeout'?'复制超时，结果未知。请检查剪贴板，或手动复制预览文本。':
      status==='copied'?'已复制，请粘贴到 Codex 对话中。':status==='pending'?'正在复制…':
      copy?'无法安全添加附件，请核对后复制。':'请先核对敏感内容。✓ 只添加到草稿，由你在 Codex 中发送。')}</p>
    {copy && <footer>{manual?<button onClick={()=>preview.current?.select()}>{t('选中全文')}</button>:
      <button className="primary" disabled={locked} onClick={confirm}><Copy/>{t('复制引用与问题')}</button>}</footer>}
  </dialog>;
}
