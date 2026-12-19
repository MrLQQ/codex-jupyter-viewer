import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, MessageCircleQuestionMark } from 'lucide-react';
import { useT } from './locale';
import type { Cell } from './notebook';

// Never use the rendered output or fall back to traceback for a question.
export function briefError(output?:NonNullable<Cell['outputs']>[number]) {
  if (output?.output_type!=='error') return;
  const firstLine=(value?:string)=>typeof value==='string'
    ?value.replace(/\x1b\[[0-9;]*m/g,'').split(/[\r\n]/,1)[0].trim():'';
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

type Props={source?:string;error:boolean;close:()=>void};
export function AskDialog({source,error,close}:Props) {
  const t=useT();
  const dialog=useRef<HTMLDialogElement>(null);
  const preview=useRef<HTMLTextAreaElement>(null);
  const original=useRef(source);
  const [question,setQuestion]=useState('');
  const [reference,setReference]=useState<string|null>(()=>source?.replace(/\r\n?/g,'\n')??'');
  const [status,setStatus]=useState<'idle'|'pending'|'copied'|'manual'|'timeout'>('idle');
  const stale=reference!==null && original.current!==source;
  const text=stale?'':[question,reference].filter(Boolean).join('\n\n');
  const pending=status==='pending';
  const manual=status==='manual'||status==='timeout';
  useLayoutEffect(()=>{dialog.current?.showModal();},[]);

  function dismiss() {
    // Restore focus and clear the selection before another Enter can reopen this cell.
    dialog.current?.close();
    close();
  }

  async function copy() {
    if (!preview.current || !text.trim() || status!=='idle') return;
    setStatus('pending');
    const result=await copyPreview(preview.current.value);
    setStatus(result);
    if (result!=='copied') preview.current?.select();
  }

  const title=t('向 Codex 提问');
  return <dialog className="ask" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();dismiss();}}
    onKeyDown={e=>{if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') e.preventDefault();}}>
    <strong><MessageCircleQuestionMark/>{title}</strong>
    <p>{t('仅在本地预览。请核对密钥和路径，复制后自行粘贴到 Codex 对话。')}</p>
    <label>{t('你的问题')}
      <textarea autoFocus rows={2} spellCheck={false} value={question} placeholder={t('可补充希望 Codex 解答的问题')}
        readOnly={pending} onChange={e=>{setQuestion(e.target.value);setStatus('idle');}}/>
    </label>
    {reference!==null && <>
      <div className="ask-reference">
        <label htmlFor="ask-reference">{t(error?'引用报错摘要':'引用单元格源码')}</label>
        <button disabled={pending} onClick={()=>{setReference(null);setStatus('idle');}}>{t('移除引用')}</button>
      </div>
      <textarea id="ask-reference" rows={3} spellCheck={false} value={reference} readOnly={pending||stale}
        onChange={e=>{setReference(e.target.value);setStatus('idle');}}/>
    </>}
    {stale?<p role="alert">{t('引用内容已变化，请移除引用或取消后重新选择。')}</p>:<>
      <label>{t('复制预览')}
        <textarea ref={preview} rows={4} spellCheck={false} readOnly value={text}/>
      </label>
      <div role="status">
        {status==='manual' && t('无法访问剪贴板，请手动复制预览文本。')}
        {status==='timeout' && t('复制超时，结果未知。请检查剪贴板，或手动复制预览文本。')}
        {status==='copied' && t('已复制，请粘贴到 Codex 对话中。')}
      </div>
    </>}
    <footer>
      <button onClick={dismiss}>{t(status==='copied'?'完成':'取消')}</button>
      {manual && !stale?<button onClick={()=>preview.current?.select()}>{t('选中全文')}</button>:
        <button disabled={!text.trim()||status!=='idle'} onClick={copy}>
          {status==='copied'?<Check/>:<Copy/>}{t(pending?'正在复制…':status==='copied'?'已复制':'复制提问')}
        </button>}
    </footer>
  </dialog>;
}
