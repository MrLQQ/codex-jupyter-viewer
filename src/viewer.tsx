import { useDirectEdit } from './direct-edit';
import { Navigation } from './navigation';
import { SelectionTools, briefError, type OpenQuote } from './ask';
import { attachments } from './attachments';
import { useOutline } from './outline';
import { useFind } from './find';
import { Locale, initialLanguage, remember, useT, type Language } from './locale';
import { createRoot } from 'react-dom/client';
import { useState, useRef, useCallback, useLayoutEffect, memo, Component, type ReactNode } from 'react';
import { App } from '@modelcontextprotocol/ext-apps';
import { OpenAIExtensions, OpenAIFileEntrypointInputSchema } from '@openai/mcp-extensions/app';
import { useKernel, staticTable } from './use-kernel';
import { useNotebook, type Document } from './workbench';
import { FileTree } from './file-tree';
import { Folders, ChevronDown, Copy, Check, Play, X, ImageOff, ZoomIn } from 'lucide-react';
import Markdown, {defaultUrlTransform} from 'react-markdown';
import gfm from 'remark-gfm';
import math from 'remark-math';
import katex from 'rehype-katex';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import { imageSource, lines, markdownImage, outputText, parseNotebook, type Cell } from './notebook';
import { readNotebookResource } from './resource';
import './viewer.css';

hljs.registerLanguage('python',python);
const root = createRoot(document.getElementById('root')!);
const app = new App({name:'Jupyter Viewer', version:'1.1.0'});
const extensions = new OpenAIExtensions(app);
const context=attachments(app,extensions);

function Toolbar({language,switchLanguage,visible,toggle,actions,status,kernel}:{language:Language; switchLanguage:()=>void; visible:boolean; toggle:()=>void; actions:ReactNode; status:ReactNode; kernel:ReactNode}) {
  const t=useT();
  return <header aria-label={t('Notebook 工具栏')}>
    <div className="actions">
      {actions}
    </div>
    <span className="status">{status} <i/>{kernel}
      <button className="language" aria-label={language==='zh'?'Switch to English':'切换到中文'} onClick={switchLanguage}>{language==='zh'?'EN':'中文'}</button>
      <button className="tree-toggle" aria-label={t('项目文件')} title={t('项目文件')} aria-expanded={visible} onClick={toggle}><Folders/></button>
    </span>
  </header>;
}

function Picture({src, alt}: {src?: string; alt: string}) {
  const t=useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (!src || failed) return <span className="missing"><ImageOff/>{t('图片不可用')} · {alt}</span>;
  return <>
    <button className="photo" aria-label={t('放大 ') + alt} onClick={() => {setExpanded(true); dialog.current?.showModal();}}>
      <img src={src} alt={alt} onError={()=>setFailed(true)}/><ZoomIn/>
    </button>
    <dialog ref={dialog} aria-label={t('原图')} onClick={()=>dialog.current?.close()} onClose={()=>setExpanded(false)}>
      <button aria-label={t('关闭图片')}><X/></button>
      {expanded && <img src={src} alt={alt}/>}
    </dialog>
  </>;
}

function CopyCode({text}:{text:string}) {
  const t=useT();
  const [result,set] = useState('');
  return <button className="copy" title={t('复制代码')} aria-label={t(result || '复制代码')} onClick={async ()=>{
    try {await navigator.clipboard.writeText(text);set('已复制');}
    catch {set('请选中复制');}
    setTimeout(()=>set(''),1800);
  }}>{result==='已复制'?<Check/>:t(result)||<Copy/>}</button>;
}

// Reuse only the display content. Run handlers and execution state stay live in Preview.
const Code=memo(function Code({text}:{text:string}) {
  // Highlight.js escapes all source text before adding syntax spans.
  if (text.length > 50000) return <pre>{text}</pre>;
  return <pre dangerouslySetInnerHTML={{__html:hljs.highlight(text,{language:'python'}).value}}/>;
});

const Output=memo(function Output({output:o}:{output:NonNullable<Cell['outputs']>[number]}) {
  const t=useT();
  const src=imageSource(o.data);
  if (src) return <Picture src={src} alt={t('单元格输出')}/>;
  const table=staticTable(lines(o.data?.['text/html']));
  if (table) return <div className="scroll" dangerouslySetInnerHTML={{__html:table}}/>;
  const error=o.output_type==='error';
  const value=outputText(o);
  return <pre data-text={value?true:undefined} className={error||o.name==='stderr'?'error':''}>{value||t('该输出没有可预览的静态内容。')}</pre>;
});

const Preview=memo(function Preview({cell,index,run,busy,outputs,quote}:{index:number;cell:Cell;outputs?:Cell['outputs'];run?:()=>void;busy?:boolean;quote:OpenQuote}) {
  const t=useT();
  const text=lines(cell.source);
  const code=cell.cell_type==='code';
  return code ? <>
        <div className="input">
          <span className="count"><button disabled={!run} aria-label={t('运行单元格')} title={t('运行此格')} onClick={run}><Play/></button>[{busy?'*':cell.execution_count==null?' ':JSON.stringify(cell.execution_count)}]</span>
          <Code text={text}/><CopyCode text={text}/>
        </div>
        {outputs?.map((output,i)=><div className="output" data-output={i} data-live={outputs!==cell.outputs||undefined} key={i}>
          <Output output={output}/>
          {outputs===cell.outputs && briefError(output) && <button className="ask-error" onClick={e=>quote(index,e.currentTarget,i)}>{t('就此报错向 Codex 提问')}</button>}
        </div>)}
      </> : cell.cell_type==='raw' ? <pre>{text}</pre> :
      <Markdown skipHtml remarkPlugins={[gfm,math]} rehypePlugins={[[katex,{output:'mathml',trust:false,maxExpand:500}]]}
        urlTransform={(url,key)=>key==='src'?markdownImage(url,cell)||'':defaultUrlTransform(url)}
        components={{
          img:({src,alt})=><Picture src={typeof src==='string'?src:undefined} alt={alt||t('附件')}/>,
          a:({href,children})=>/^https?:\/\//i.test(href||'') ?
            <a href={href} rel="noreferrer noopener" target="_blank">{children}</a> : <span>{children}</span>,
          table:({children})=><div className="scroll"><table>{children}</table></div>,
          code:({className,children})=> className==='language-python' ?
            <code dangerouslySetInnerHTML={{__html:hljs.highlight(String(children),{language:'python'}).value}}/> :
            <code>{children}</code>
        }}>{text}</Markdown>;
});

type Workbench=ReturnType<typeof useNotebook>;
function CellView({cell,index,book,kernel,quote}:{quote:OpenQuote;cell:Cell; index:number; book:Workbench; kernel:ReturnType<typeof useKernel>}) {
  const t=useT();
  const [fold,setFold]=useState(false);
  const outputs=(kernel.running===cell?kernel.partial:undefined)??cell.outputs;
  const editing=book.editing===index, folded=fold&&!editing;
  const selected=book.selected===index;
  const elapsed=book.timings.get(cell);
  const run=cell.cell_type==='code' && !kernel.busy && lines(cell.source).trim()
    ? ()=>{book.finish();void kernel.run(cell);} : undefined;
  useLayoutEffect(()=>{if (editing) setFold(false);},[editing]);
  return <section data-index={index} className={cell.cell_type+(folded?' folded':'')+(editing?' editing':'')+(selected?' selected':'')}
    aria-label={t('单元格 ')+(index+1)}
    onClick={e=>{if (!(e.target as HTMLElement).closest('button,a,dialog')) book.choose(index);}}
    onDoubleClick={e=>{if (!(e.target as HTMLElement).closest('button,select,a,dialog,.cm-editor')) book.begin(index);}}>
    {!editing && <button className="fold" aria-expanded={!folded} aria-label={t(folded?'展开':'折叠')+t('单元格 ')+(index+1)}
      onClick={()=>setFold(!folded)}><ChevronDown/></button>}
    {folded ? <span className="summary">{index+1} · {cell.cell_type}　{lines(cell.source).split('\n',1)[0].slice(0,90)}</span> :
      editing ? <>
        {cell.cell_type==='code' && <button className="run-edit" aria-label={t('运行单元格')} disabled={!run} onClick={run}><Play/>{t('运行')}</button>}
        {book.editor}
      </> : <Preview cell={cell} run={run} busy={kernel.running===cell} outputs={outputs} index={index} quote={quote}/>}
    {!folded && !editing && elapsed!==undefined && kernel.running!==cell &&
      <small className="elapsed">{t('执行耗时')} {elapsed<1000?elapsed+' ms':(elapsed/1000).toFixed(2)+' s'}</small>}
    {folded && outputs===cell.outputs && cell.outputs?.map((output,i)=>briefError(output) &&
      <button key={i} className="ask-error" onClick={e=>quote(index,e.currentTarget,i)}>{t('就此报错向 Codex 提问')} · {i+1}</button>)}
    {book.controls(index,button=>quote(index,button))}
  </section>;
}

class CellBoundary extends Component<{children:ReactNode;index:number}> {
  state={invalid:false};
  static getDerivedStateFromError(){return {invalid:true};}
  render(){return this.state.invalid?<section className="error"><Locale.Consumer>{lang=>lang==='en'?'Cannot display cell':'无法显示单元格'}</Locale.Consumer> {this.props.index}</section>:this.props.children;}
}

let hasChanges=false;
let preference:Language|undefined;
type ViewerProps={doc:Document};
function Viewer(props:ViewerProps) {
  const [language,setLanguage]=useState(()=>preference??initialLanguage(app.getHostContext()?.locale));
  useLayoutEffect(()=>{document.documentElement.lang=language==='zh'?'zh-CN':'en';},[language]);
  function switchLanguage() {
    preference=language==='zh'?'en':'zh';
    remember(preference);
    setLanguage(preference);
  }
  return <Locale.Provider value={language}>
    <Panel {...props} language={language} switchLanguage={switchLanguage}/>
  </Locale.Provider>;
}
let interruptReload:(()=>void)|undefined;
type LanguageProps={language:Language;switchLanguage:()=>void};
function Panel({doc,...props}:ViewerProps & LanguageProps) {
  const book=useNotebook(app,doc,extensions,reload);
  useLayoutEffect(()=>{
    hasChanges=book.changed;
    interruptReload=book.recovery?.interrupt;
    return ()=>{hasChanges=false;interruptReload=undefined;};
  },[book.changed,book.recovery]);
  return book.recovery?<Recovery snapshot={book.recovery} protection={book.protection} status={book.status}/>:<Workspace book={book} current={doc.current} {...props}/>;
}
function Workspace({book,language,switchLanguage,current}:LanguageProps & {book:Workbench;current:()=>boolean}) {
  const tools=useRef<OpenQuote>(null);
  const quote=useCallback<OpenQuote>((...args)=>tools.current?.(...args),[]);
  const t=useT();
  const [visible,setVisible]=useState(()=>window.innerWidth>=690);
  const [visited,setVisited]=useState(visible);
  const kernel=useKernel(app,book);
  const edit=useDirectEdit(app,extensions,context,book,kernel.busy,filename);
  const find=useFind(book,kernel.busy);
  const outline=useOutline(book,visible,()=>setVisible(false));
  return <div className="viewer">
    <Toolbar language={language} switchLanguage={switchLanguage} kernel={kernel.status} actions={<>{find.button}{outline.button}<Navigation book={book} kernel={kernel} quote={quote}/>{book.actions}{kernel.controls}</>} status={book.status} visible={visible}
      toggle={()=>{outline.dismiss();setVisited(true);setVisible(!visible);}}/>
    <SelectionTools ref={tools} book={book} current={current} name={filename} attachments={context} edit={edit}/>
    {edit.banner}
    {find.panel}{book.banner(edit.reviewVisible)}{book.reviewPanel(kernel.busy)}{kernel.prompt}
    <div className="workspace">
      <div className="notebook" ref={outline.container}>
        {outline.panel}
        <div className="reader"><main className={book.cells.length>=100?'long':undefined}>
          {!book.cells.length && <p className="message">{t('这个 Notebook 暂无单元格。')}</p>}
          {book.cells.map((cell,i)=><CellBoundary key={cell.id?'id:'+cell.id:'index:'+i} index={i+1}>
            <CellView cell={cell} index={i} book={book} kernel={kernel} quote={quote}/>
          </CellBoundary>)}
        </main></div>
      </div>
      {visited && <div className="sidebar" hidden={!visible}>
        <FileTree app={app} extensions={extensions} close={()=>setVisible(false)} canOpen={book.canOpen}/>
      </div>}
    </div>
  </div>;
}

let uri='', filename='', generation=0, connected=false;
function Notice({message,failed}:{message:string;failed:boolean}) {
  const t=useT();
  return <p role="status" className="message">{failed && t('无法打开 Notebook')+' · '}{t(message)}</p>;
}
function notice(message:string,failed=false) {
  root.render(<Locale.Provider value={preference??initialLanguage(connected?app.getHostContext()?.locale:undefined)}><Notice message={message} failed={failed}/></Locale.Provider>);
}
// The workspace, kernel shortcuts and editor are unmounted throughout recovery.
function Recovery({snapshot,protection,status}:{snapshot:NonNullable<Workbench['recovery']>;protection:string;status:ReactNode}) {
  const t=useT();
  const message=protection?'重载失败，未保存的编辑仍在本页。':
    snapshot.retry?'重载失败，未保存的编辑仍在本页。请先复制需要的内容，再重试。':'正在重新加载…';
  return <div className="viewer">
    <div className="feedback" role={protection||snapshot.retry?'alert':'status'}>
      <span className="unsaved">{t(message)}</span>
      {protection?<>{status}<span>{t(protection)}</span></>:snapshot.retry && <button onClick={snapshot.retry}>{t('重试并在成功后放弃修改')}</button>}
    </div>
    <div className="reader"><main>
      <details><summary>{t('复制完整 Notebook 内容')}</summary>
        <textarea readOnly rows={8} style={{width:'100%'}} aria-label={t('完整 Notebook 内容')} value={snapshot.text}/>
      </details>
      {snapshot.cells.map((cell,i)=><section key={i} className={cell.cell_type} aria-label={t('单元格 ')+(i+1)}>
        <div className="input"><pre>{lines(cell.source)}</pre></div>
      </section>)}
    </main></div>
  </div>;
}
function reload(disk:Document) {
  const ticket=++generation;
  root.render(<Viewer key={ticket} doc={{...disk,current:()=>ticket===generation}}/>);
}
async function load() {
  if (!connected || !uri) return;
  const ticket=++generation;
  const current=()=>ticket===generation;
  const resource=await readNotebookResource(app,uri,extensions.resources).catch(()=>undefined);
  if (!current()) return;
  if (!resource) {
    notice('无法核对文件身份或内容。请重新打开文件重试。',true);
    return;
  }
  try {
    const nb=parseNotebook(resource.raw);
    root.render(<Viewer key={ticket} doc={{...resource,nb,current}}/>);
  } catch (error) {
    if (current()) notice(error instanceof Error?error.message:'读取失败',true);
  }
}
function theme(value?:string) {
  if (value==='light'||value==='dark') document.documentElement.dataset.theme=value;
}
notice('正在读取 Notebook…');
app.addEventListener('toolinput',({arguments:args})=>{
  // A refused navigation keeps unsaved work visible, but the host binding is no longer certain.
  context.bind(!interruptReload && !hasChanges);
  if (interruptReload) {interruptReload();return;}
  if (hasChanges) return;
  const input=OpenAIFileEntrypointInputSchema.safeParse(args);
  generation++;
  if (!input.success || !/\.ipynb$/i.test(input.data.file.name)) {
    uri=''; notice('请选择 .ipynb 文件。'); return;
  }
  if (uri) notice('正在读取 Notebook…');
  filename=input.data.file.name.split(/[\\/]/).pop()!;
  uri=input.data.file.resourceUri;
  void load();
});
app.addEventListener('hostcontextchanged',ctx=>theme(ctx.theme));
app.connect().then(()=>{
  connected=true;
  theme(app.getHostContext()?.theme);
  void load();
}).catch(()=>notice('无法连接宿主。请从 Codex 文件树打开 .ipynb。'));
