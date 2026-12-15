import { parser } from '@lezer/python';
import { useEffect, useRef, useState } from 'react';
import { useT } from './locale';
import { lines, type Cell } from './notebook';

type Report={version:string;checked:string[];missing:string[]};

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

export function PythonCheck({cells,check,onBlocked}:{
  cells:Cell[];check:(modules:string[])=>Promise<Report>;onBlocked:(value:boolean)=>void
}) {
  const t=useT();
  const [report,setReport]=useState<Report>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [limited,setLimited]=useState(false);
  const live=useRef(true);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  async function inspect() {
    setBusy(true);setError('');setReport(undefined);onBlocked(true);
    try {
      const names=imports(cells);
      setLimited(names.length>128);
      const data=await check(names.slice(0,128));
      if (!live.current) return;
      setReport(data);
      onBlocked(data.missing.some(name=>name==='ipykernel'||name==='jupyter_client'));
    } catch {
      if (!live.current) return;
      setError('环境检查失败，请核对解释器路径或重新选择环境。');
      onBlocked(false);
    } finally {setBusy(false);}
  }
  return <div className="python-check">
    <button type="button" disabled={busy} onClick={()=>void inspect()}>{t(busy?'检查中…':'检查依赖')}</button>
    <small>{t('仅启动所选 Python 检查模块，不运行单元格。请使用可信解释器。')}</small>
    {error && <p role="alert">{t(error)}</p>}
    {report && <div role="status">
      <strong>Python {report.version}</strong> · {t('已检查')} {report.checked.length}
      <p>{report.missing.length?t('未找到模块')+' · '+report.missing.join(', '):t('所检查的模块均可找到。')}</p>
      {report.missing.some(n=>n==='ipykernel'||n==='jupyter_client') &&
        <p>{t('请在所选环境安装内核依赖后重新检查。')} <code>python -m pip install jupyter_client ipykernel</code></p>}
      {limited && <small>{t('仅检查前 128 个导入模块。')}</small>}
    </div>}
  </div>;
}
