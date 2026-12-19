import { parser } from '@lezer/python';
import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from './locale';
import { lines, type Cell } from './notebook';
import { copyPreview } from './ask';

export type Candidate={id:string;source:string;path:string;target:string};
export type Setup={session:string;choices:Candidate[];unavailable:boolean;cwd:string};
type Plan={token:string;base:string;target:string;source:string;packages:string[]};
type Progress={phase:'create'|'install'|'verify';done:boolean;entry?:Candidate;error?:string};
export type Report={version:string;executable:string;venv:boolean;checked:string[];missing:string[];unverified:string[];plan?:Plan};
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
  create:(plan:Plan)=>Promise<unknown>;status:(token:string)=>Promise<Progress>;
  onReady:(selection?:Selection)=>void;refresh:()=>void;
};
const phases={create:'正在创建专用环境…',install:'正在下载和安装内核依赖…',verify:'正在验证并关闭临时内核…'};
const failures:Record<string,string>={
  busy:'另一个窗口正在准备环境，完成后请重新检查。',
  occupied:'目标已被占用，未覆盖已有文件。请重新检查或手动指定 Python。',
  protection:'Windows 无法启用准备进程保护，已停止创建。请手动指定已有 Python 环境。',
  create:'创建失败，请检查目录权限、磁盘空间和 Python 的 venv 支持。',
  install:'安装失败，请检查网络、磁盘空间及预编译包兼容性，或手动指定已有环境。',
  verify:'临时内核验证失败，未切换环境。',
  timeout:'准备超时，未启用新环境。请重新检查或手动指定 Python。'
};
export function PythonCheck({cells,setup,initial,active,inspect,check,create,status,onReady,refresh}:Props) {
  const t=useT();
  const [choices,setChoices]=useState(setup.choices);
  const [entry,choose]=useState<Candidate|undefined>(initial?.entry??choices.find(p=>p.path===active)??choices[0]);
  const [path,setPath]=useState<string>();
  const [report,setReport]=useState(initial?.report);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [limited,setLimited]=useState(initial?.limited??false);
  const [reviewing,setReviewing]=useState(false);
  const [phase,setPhase]=useState<Progress['phase']>();
  const [destination,setDestination]=useState<string>();
  const live=useRef(true);
  useLayoutEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  function select(next?:Candidate) {
    choose(next);setReviewing(false);setReport(undefined);setError('');setDestination(undefined);onReady();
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
  async function probe(candidate:Candidate) {
    setReviewing(false);
    setDestination(undefined);
    setBusy(true);setReport(undefined);setError('');onReady();
    try {
      const names=imports(cells);
      setLimited(names.length>128);
      const data=await check(candidate.id,names.slice(0,128));
      if (!live.current) return;
      if (path!==undefined) {
        setChoices([...choices.filter(c=>c.path!==candidate.path),candidate]);
        setPath(undefined);
      }
      setReport(data);
      if (!data.missing.some(core)) onReady({entry:candidate,report:data,limited:names.length>128});
    } catch (e) {
      if (live.current) setError(e instanceof Error?e.message:'环境检查失败，请核对解释器路径或重新选择环境。');
    } finally {if (live.current) setBusy(false);}
  }
  async function prepare(plan:Plan) {
    if (busy || !reviewing) return;
    setBusy(true);setReviewing(false);setReport(undefined);setPhase('create');
    try {
      await create(plan);
      if (live.current) setDestination(plan.target);
      while (live.current) {
        const info=await status(plan.token);
        if (!live.current) return;
        setPhase(info.phase);
        if (info.done) {
          if (!info.entry) {
            if (info.error==='busy'||info.error==='occupied'||info.error==='protection') setDestination(undefined);
            const message=failures[info.error??info.phase]??failures[info.phase];
            throw Error(info.error==='timeout'?t(phases[info.phase])+' '+t(message):message);
          }
          setChoices([...choices,info.entry]);
          select(info.entry);
          await probe(info.entry);
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,300));
      }
    } catch (e) {
      if (live.current) setError(e instanceof Error?e.message:'无法准备 Python 环境。');
    } finally {
      if (live.current) {setBusy(false);setPhase(undefined);}
    }
  }
  const core=(name:string)=>name==='ipykernel'||name==='jupyter_client';
  const missing=report?.missing.filter(core)??[];
  const other=report?.missing.filter(n=>!core(n))??[];
  const unverified=report?.unverified??[];
  const location=(target:string)=><p>{t('安装位置')}<br/><code>{target}</code>
    <small>{t('取消、失败或中断后，未完成的目录可能占用空间。确认进程已停止后，仅清理此处能确认属于本次的文件。保留父目录和来源不明的内容。')}</small>
  </p>;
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
      {active && active!==entry.path && <small>{t('确认切换时会先启动并关闭临时内核，验证成功后才关闭原内核。')}</small>}
      {phase?<p role="status">{t(phases[phase])}</p>:
        <button disabled={busy} onClick={()=>void probe(entry)}>{t(busy?'检查中…':report?'检查依赖':'信任并检查')}</button>}
    </>}
    {error && <p role="alert">{t(error)}</p>}
    {destination && location(destination)}
    {report && <div role="status">
      <strong>Python {report.version} · {t('已检查')} {report.checked.length}</strong>
      <p><code>{report.executable}</code></p>
      {missing.length?<p>{t('缺少内核依赖')} · {missing.join(', ')}</p>:<p>{t('内核依赖已就绪')}</p>}
      {missing.length>0 && <p>{t('请换用已具备内核依赖的 Python。')}</p>}
      {other.length>0 && <p>{t('未找到模块')} · {other.join(', ')}</p>}
      {unverified.length>0 && <p>{t('无法确认模块是否可用')} · {unverified.join(', ')}</p>}
      {(other.length>0||unverified.length>0) && <small>{t('部分代码可能无法运行，不会自动安装这些模块。')}</small>}
      {!report.venv && <p>{t('不支持创建专用环境，已有内核依赖齐全时仍可直接使用。')}</p>}
      <small>{t('仅静态检查导入，不能保证所有代码都能运行。')}</small>
      {limited && <small>{t('仅检查前 128 个导入模块。')}</small>}
    </div>}
    {report?.plan && (reviewing?<div className="python-plan">
      <strong>{t('确认创建专用环境')}</strong>
      <p>{t('基础解释器')}<br/><code>{report.plan.base}</code></p>
      {location(report.plan.target)}
      <p>{t('下载来源')} · <code>{report.plan.source}</code></p>
      <p><code>{report.plan.packages.join(', ')}</code> {t('及必要依赖，仅使用预编译包。')}</p>
      <p>{t('仅隔离软件包。将验证临时内核并检查依赖，不运行单元格。代码仍有本机用户权限。')}</p>
      <p>{t('移除前关闭相关内核，核对后仅删除上述目录和同级匹配的 ready.json。')}</p>
      <button onClick={()=>void prepare(report.plan!)}>{t('同意创建并下载')}</button>
    </div>:<button onClick={()=>setReviewing(true)}>{t('创建专用环境')}</button>)}
    {!choices.length && path===undefined && <CheckRequest/>}
  </div>;
}
