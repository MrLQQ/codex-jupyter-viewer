import { parser } from '@lezer/python';
import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from './locale';
import { lines, type Cell } from './notebook';
import { copyPreview } from './ask';

export type Candidate={id:string;source:string;path:string;target:string};
export type Setup={session:string;choices:Candidate[];unavailable:boolean;cwd:string};
export type Report={version:string;executable:string;venv:boolean;checked:string[];missing:string[]};
export type Selection={entry:Candidate;report:Report;limited:boolean};

// Only module names are sent to the probe, never source text or import expressions.
function imports(cells:Cell[]) {
  const modules=new Set<string>();
  for (const cell of cells) {
    if (cell.cell_type!=='code') continue;
    const text=lines(cell.source);
    if (!text.includes('import')) continue;
    parser.parse(text).iterate({enter(node){
      if (node.name!=='ImportStatement') return;
      const first=node.node.firstChild;
      for (let child=first?.nextSibling;child;child=child.nextSibling) {
        if (child.name==='VariableName' && (child.prevSibling===null ||
            ['from','import',','].includes(child.prevSibling.name))) {
          const name=text.slice(child.from,child.to);
          if (/^[A-Za-z_]\w{0,99}$/.test(name)) modules.add(name);
        }
        if (first?.name==='from') break;
      }
      return false;
    }});
  }
  return [...modules];
}

function CheckRequest() {
  const t=useT();
  const preview=useRef<HTMLTextAreaElement>(null);
  const [status,setStatus]=useState<'idle'|'pending'|'copied'|'manual'|'timeout'>('idle');
  async function copy() {
    if (!preview.current || status!=='idle') return;
    setStatus('pending');
    const result=await copyPreview(preview.current.value);
    setStatus(result);
    if (result!=='copied') preview.current?.select();
  }
  return <details open>
    <summary>{t('请 Codex 帮忙检查')}</summary>
    <textarea readOnly ref={preview} rows={4} aria-label={t('检查请求')}
      value={t('请帮我检查本机是否有适合 Jupyter Viewer 的 Python，说明可选环境和缺少的依赖。先不要安装、改配置或运行 Notebook。')}/>
    {status==='manual'||status==='timeout'?<button onClick={()=>preview.current?.select()}>{t('选中全文')}</button>:
      <button disabled={status!=='idle'} onClick={copy}>{t(status==='pending'?'正在复制…':'复制检查请求')}</button>}
    <small role="status">
      {status==='manual'&&t('无法访问剪贴板，请手动复制预览文本。')}
      {status==='timeout'&&t('复制超时，结果未知。请检查剪贴板，或手动复制预览文本。')}
      {status==='copied'&&t('已复制，请粘贴到 Codex 对话中。')}
    </small>
  </details>;
}

type Props={
  cells:Cell[];setup:Setup;initial?:Selection;active:string;
  inspect:(path:string)=>Promise<{candidate:Candidate}>;
  check:(candidate:string,modules:string[])=>Promise<Report>;
  onReady:(selection?:Selection)=>void;refresh:()=>void;
};
export function PythonCheck({cells,setup,initial,active,inspect,check,onReady,refresh}:Props) {
  const t=useT();
  const [choices,setChoices]=useState(setup.choices);
  const [entry,choose]=useState<Candidate|undefined>(initial?.entry??choices.find(p=>p.path===active)??choices[0]);
  const [path,setPath]=useState<string>();
  const [report,setReport]=useState(initial?.report);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [limited,setLimited]=useState(initial?.limited??false);
  const live=useRef(true);
  useLayoutEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  function select(next?:Candidate) {
    choose(next);setReport(undefined);setError('');onReady();
  }
  async function review() {
    if (!path || busy) return;
    setBusy(true);setError('');
    try {
      const result=await inspect(path);
      if (live.current) select(result.candidate);
    } catch (e) {
      if (live.current) setError(e instanceof Error?e.message:'无法核对解释器路径。');
    } finally {if (live.current) setBusy(false);}
  }
  async function probe() {
    if (!entry || busy) return;
    setBusy(true);setReport(undefined);setError('');onReady();
    try {
      const names=imports(cells);
      setLimited(names.length>128);
      const data=await check(entry.id,names.slice(0,128));
      if (!live.current) return;
      if (path!==undefined) {
        setChoices([...choices.filter(c=>c.path!==entry.path),entry]);
        setPath(undefined);
      }
      setReport(data);
      if (!data.missing.some(core)) onReady({entry,report:data,limited:names.length>128});
    } catch (e) {
      if (live.current) setError(e instanceof Error?e.message:'环境检查失败，请核对解释器路径或重新选择环境。');
    } finally {if (live.current) setBusy(false);}
  }
  const core=(name:string)=>name==='ipykernel'||name==='jupyter_client';
  const missing=report?.missing.filter(core)??[];
  const other=report?.missing.filter(n=>!core(n))??[];
  return <div className="python-check">
    {!choices.length && <p>{t('未找到可用的 Python，仍可阅读和编辑。')}</p>}
    {setup.unavailable && <p>{t('有候选路径不可执行或无法访问。')}</p>}
    {path===undefined && choices.length>0 && <label>{t('Python 解释器')}
      <select disabled={busy} value={entry?.id} onChange={e=>select(choices.find(c=>c.id===e.target.value))}>
        {choices.map(c=><option key={c.id} value={c.id}>{t(c.source)} · {c.path}</option>)}
      </select>
    </label>}
    <div className="python-actions">
      {path===undefined?<button disabled={busy} onClick={()=>{select();setPath('');}}>{t('手动指定 Python')}</button>:
        <button disabled={busy} onClick={()=>{select(choices[0]);setPath(undefined);}}>{t('返回列表')}</button>}
      <button disabled={busy} onClick={refresh}>{t('重新检查')}</button>
    </div>
    {path!==undefined && <>
      <label>{t('解释器绝对路径')}
        <input autoFocus spellCheck={false} autoComplete="off" value={path} disabled={busy}
          onChange={e=>{setPath(e.target.value);select();}}/>
      </label>
      <button disabled={busy||!path} onClick={review}>{t('核对路径')}</button>
    </>}
    {entry && <>
      <p>{t(entry.source)}<br/><code>{entry.path}</code></p>
      {entry.target!==entry.path && <p>{t('链接目标')}<br/><code>{entry.target}</code></p>}
      <small>{t('检查会启动所选 Python，不运行单元格。请只信任已核对的解释器。')}</small>
      <button disabled={busy} onClick={probe}>{t(busy?'检查中…':report?'检查依赖':'信任并检查')}</button>
    </>}
    {error && <p role="alert">{t(error)}</p>}
    {report && <div role="status">
      <strong>Python {report.version} · {t('已检查')} {report.checked.length}</strong>
      <p><code>{report.executable}</code></p>
      {missing.length?<p>{t('缺少内核依赖')} · {missing.join(', ')}</p>:<p>{t('内核依赖已就绪')}</p>}
      {missing.length>0 && <p>{t('请换用已具备内核依赖的 Python。')}</p>}
      {other.length>0 && <p>{t('未找到模块')} · {other.join(', ')}</p>}
      {other.length>0 && <small>{t('部分代码可能无法运行，不会自动安装这些模块。')}</small>}
      {!report.venv && <p>{t('不支持创建专用环境，已有内核依赖齐全时仍可直接使用。')}</p>}
      <small>{t('仅静态检查导入，不能保证所有代码都能运行。')}</small>
      {limited && <small>{t('仅检查前 128 个导入模块。')}</small>}
    </div>}
    {!choices.length && path===undefined && <CheckRequest/>}
  </div>;
}
