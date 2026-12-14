import { useT } from './locale';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronRight, Crosshair, File, FileCode2, FileImage, FileText, Notebook, RefreshCw, Search, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { OpenAIExtensions } from '@openai/mcp-extensions/app';
import type { Entry, Tree } from './tree';

function FileIcon({path}:{path:string}) {
  if (/\.ipynb$/i.test(path)) return <Notebook/>;
  if (/\.(png|jpg|gif|webp|svg|jpeg)$/i.test(path)) return <FileImage/>;
  if (/\.(md|txt|pdf|docx?)$/i.test(path)) return <FileText/>;
  if (/\.(m?js|tsx?|py|json|css|html|sh|go)$/i.test(path)) return <FileCode2/>;
  return <File/>;
}

type Props={app:App; extensions:OpenAIExtensions; close:()=>void; canOpen:()=>boolean};
export function FileTree({app,extensions,close,canOpen}:Props) {
  const t=useT();
  const [tree,setTree]=useState<Tree>();
  const [expanded,setExpanded]=useState<string[]>();
  const [query,setQuery]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [opening,setOpening]=useState('');
  const list=useRef<HTMLDivElement>(null);
  const locate=useRef<string|null>('');
  const [width,setWidth]=useState<number>();
  function resize(px:number) {
    setWidth(Math.max(208,Math.min(Math.floor(window.innerWidth/2),px)));
  }
  const filter=query.trim();

  useEffect(()=>{
    let live=true;
    setBusy(true);
    setError('');
    const timer=setTimeout(async()=>{
      try {
        const result=await app.callServerTool({name:'list_project_files',arguments:{expanded,query:filter}});
        if (!live) return;
        const data=result.structuredContent as Tree|undefined;
        if (result.isError || !data?.entries) throw Error();
        setTree(data);
      } catch {
        if (live) setError('目录读取失败，请刷新重试或用 ⌘P 打开文件。');
      } finally {
        if (live) setBusy(false);
      }
    },filter?180:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[expanded,filter,refresh,app]);

  useEffect(()=>{
    if (tree && locate.current!==null) {
      const target=locate.current || tree.active;
      const row=Array.from(list.current?.querySelectorAll('button')||[]).find(b=>b.title===target);
      row?.scrollIntoView({block:'nearest'});
      locate.current=null;
    }
  },[tree]);

  function reveal(path?:string) {
    setQuery('');
    locate.current=path || '';
    const dirs=path?path.split('/'):tree?.active.split('/').slice(0,-1) || [];
    const parents=dirs.map((_,i)=>dirs.slice(0,i+1).join('/'));
    setExpanded([...new Set([...(tree?.expanded||[]),...parents])]);
    setRefresh(n=>n+1);
  }
  async function activate({path,kind}:Entry) {
    if (!tree || busy || opening || kind==='link') return;
    if (kind==='dir') {
      if (filter) {reveal(path);return;}
      const dirs=new Set(tree.expanded);
      if (!dirs.delete(path)) dirs.add(path);
      setExpanded([...dirs]);
      return;
    }
    if (tree.active===path) {reveal();return;}
    if (!canOpen()) return;
    if (!extensions.files) {setError('当前宿主未提供打开文件功能，请用 ⌘P。');return;}
    setOpening(path); setError('');
    try { await extensions.files.open(tree.root.startsWith('/') ? tree.root+'/'+path : tree.root+'\\'+path.replaceAll('/','\\')); }
    catch { setError('未能打开文件，请检查文件是否存在或使用 ⌘P。'); }
    finally { setOpening(''); }
  }
  function navigate(e:KeyboardEvent<HTMLDivElement>) {
    const rows=Array.from(e.currentTarget.querySelectorAll('button'));
    const i=rows.indexOf(e.target as HTMLButtonElement);
    if (i<0) return;
    const row=rows[i];
    if (e.key==='ArrowUp') rows[i-1]?.focus();
    else if (e.key==='ArrowDown') rows[i+1]?.focus();
    else if (!filter && e.key==='ArrowRight' && row.hasAttribute('aria-expanded')) {
      if (row.ariaExpanded==='false') row.click();
      else if (rows[i+1]?.title.startsWith(row.title+'/')) rows[i+1].focus();
    } else if (!filter && e.key==='ArrowLeft') {
      if (row.ariaExpanded==='true') row.click();
      else if (row.title.includes('/')) rows.find(b=>b.title===row.title.slice(0,row.title.lastIndexOf('/')))?.focus();
    } else return;
    e.preventDefault();
  }
  return <aside style={{width}} aria-label={t('项目文件树')} onKeyDown={e=>{
    if (e.key==='Escape') {if(query) setQuery('');else close();}
  }}>
    <div className="tree-resize" role="separator" tabIndex={0} aria-label={t('调整文件树宽度')}
      aria-orientation="vertical" aria-valuemin={208} aria-valuemax={Math.floor(window.innerWidth/2)}
      aria-valuenow={width??Math.round(Math.max(220,Math.min(320,window.innerWidth*.29)))}
      onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) resize(window.innerWidth-e.clientX);}}
      onDoubleClick={()=>setWidth(undefined)}
      onKeyDown={e=>{
        if (e.key==='ArrowLeft'||e.key==='ArrowRight') {
          e.preventDefault();
          resize(e.currentTarget.parentElement!.offsetWidth+(e.key==='ArrowLeft'?16:-16));
        }
      }}/>
    <div className="tree-tools">
      <label><Search/><input aria-label={t('筛选文件')} placeholder={t('筛选文件…')} value={query} maxLength={256}
        onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
          if(e.key==='ArrowDown') list.current?.querySelector('button')?.focus();
        }}/>{query && <button aria-label={t('清空筛选')} onClick={()=>setQuery('')}><X/></button>}</label>
      <button title={t('定位当前文件')} aria-label={t('定位当前文件')} onClick={()=>reveal()}><Crosshair/></button>
      <button title={t('刷新')} aria-label={t('刷新')} onClick={()=>setRefresh(n=>n+1)}><RefreshCw/></button>
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="tree-list" aria-busy={busy} ref={list} onKeyDown={navigate}>
      {tree?.entries.map(entry=>{
        const {path,kind}=entry;
        const dir=kind==='dir', parts=path.split('/'), name=parts.pop();
        return <button key={path} title={path} aria-expanded={dir&&!filter?tree.expanded.includes(path):undefined}
          aria-current={path===tree.active?'page':undefined} aria-disabled={kind==='link'||!!opening}
          style={{paddingLeft:8+(filter?0:parts.length*14)}} onClick={()=>activate(entry)}>
          {dir?<ChevronRight/>:<FileIcon path={path}/>}
          <span>{name}{filter && parts.length>0 && <small>{parts.join('/')}</small>}</span>
          {kind==='link' && <small>{t('链接')}</small>}{opening===path && <small>{t('打开中…')}</small>}
        </button>;
      })}
      {busy && <p role="status">{t('正在读取…')}</p>}
      {!busy && !error && !tree?.entries.length && <p>{t('没有匹配的文件')}</p>}
      {tree?.partial && <p>{t('仅显示部分结果，请缩小范围。')}</p>}
    </div>
  </aside>;
}
