type Lines = string | string[];
export type Bundle = Record<string, Lines>;
export type Cell = {
  id?: string;
  metadata?: Record<string,unknown>;
  cell_type: 'markdown' | 'raw' | 'code';
  source: Lines;
  execution_count?: number | null;
  attachments?: Record<string, Bundle>;
  outputs?: {output_type: string; name?: string; text?: Lines; traceback?: string[]; ename?: string; evalue?: string; data?: Bundle}[];
};

export function lines(value: unknown): string {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? value.filter(s => typeof s === 'string').join('') : '';
}

export function outputText(o:NonNullable<Cell['outputs']>[number]) {
  const text=o.output_type==='error' ? (Array.isArray(o.traceback)?o.traceback.join('\n'):lines(o.evalue))
    : lines(o.text) || lines(o.data?.['text/plain']);
  return text.replace(/\x1b\[[0-9;]*m/g,'');
}

export const precisionRisk=Symbol('precisionRisk');
export const precisionWarning='当前宿主无法保留数字精度。请保留原文件和草稿，更新宿主后重新打开。';
export type Notebook = {cells:Cell[]; nbformat_minor?:number; [precisionRisk]?:true};

const {rawJSON,isRawJSON}=JSON as JSON & {
  rawJSON?:(source:string)=>unknown; isRawJSON?:(value:unknown)=>boolean;
};

// Use the numeric value for format checks only. Keep the token in the saved document.
export function formatNumber(value:number|undefined) {
  return isRawJSON?.(value)?Number(JSON.stringify(value)):value;
}

// Older engines do not expose reviver source. Scan only validated JSON, skipping
// escaped characters and quoted strings (including numeric-looking cell source).
function needsRawNumbers(text:string) {
  let quoted=false;
  for (const [token] of text.matchAll(/\\.|"|-?\d[\d.eE+-]*/g)) {
    if (token==='"') quoted=!quoted;
    else if (!quoted && String(Number(token))!==token) return true;
  }
  return false;
}

// Compare the exact same text on open and on draft access, including any BOM.
export function resourceText(item:{text:string}|{blob:string}) {
  if ('text' in item && !('blob' in item)) return item.text;
  if ('blob' in item && !('text' in item)) {
    const bytes=atob(item.blob);
    if (btoa(bytes)===item.blob)
      return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Uint8Array.from(bytes,c=>c.charCodeAt(0)));
  }
  throw new Error('文件为空或 JSON 格式损坏。');
}

export function parseNotebook(text: string): Notebook {
  let nb;
  let unsafe=false;
  try {
    // A shim may ignore the reviver or synthesize source from a rounded number.
    const probe='1.0000000000000001';
    let missingSource=JSON.parse(probe,(_k,_v,ctx?:{source?:string})=>ctx?.source)!==probe;
    nb = JSON.parse(text.replace(/^\uFEFF/, ''),(_key,value,context?:{source?:string})=>{
      if (typeof value!=='number') return value;
      const source=context?.source;
      if (missingSource || !source) {missingSource=true;return value;}
      // Even a safe integer can be the rounded result of a fractional token.
      if (String(value)===source) return value;
      try {
        const raw=rawJSON?.(source);
        if (isRawJSON?.(raw) && JSON.stringify(raw)===source) return raw;
      } catch { /* Keep the document readable if the host rejects a token. */ }
      unsafe=true;
      return value;
    });
    if (missingSource && needsRawNumbers(text)) unsafe=true;
  } catch {
    throw new Error('文件为空或 JSON 格式损坏。');
  }
  if (formatNumber(nb?.nbformat) !== 4 || !Array.isArray(nb.cells)) throw new Error('需要 nbformat 4 格式的 Notebook。');
  if (unsafe) nb[precisionRisk]=true;
  for (const [index, c] of nb.cells.entries()) {
    if (!['raw','markdown','code'].includes(c?.cell_type) ||
        !(typeof c.source === 'string' || Array.isArray(c.source) && c.source.every((s: unknown) => typeof s === 'string')) ||
        (c.outputs != null && (!Array.isArray(c.outputs) || c.outputs.some((o: unknown) => !o || typeof o !== 'object')))) {
      throw new Error('第 ' + (index+1) + ' 个单元格格式无效。');
    }
  }
  return nb;
}

// Never embed notebook HTML or its scripts. An SVG can only appear as an image.
export function imageSource(data?: Bundle) {
  if (!data) return;
  for (const mime of ['image/png','image/jpeg','image/gif','image/webp']) {
    const value = lines(data[mime]).replace(/\s/g,'');
    if (value && /^[A-Za-z0-9+/]+=*$/.test(value)) return 'data:' + mime + ';base64,' + value;
  }
  const svg = lines(data['image/svg+xml']);
  if (svg) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function markdownImage(url: string, cell: Cell) {
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) return url;
  if (!url.startsWith('attachment:')) return;
  let name = url.slice(11);
  try { name = decodeURIComponent(name); } catch { return; }
  return imageSource(cell.attachments?.[name]);
}

export function newCell(type:Cell['cell_type'],minor=0):Cell {
  const cell:Cell={cell_type:type,metadata:{},source:[]};
  if (minor>=5) cell.id=Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>b.toString(16).padStart(2,'0')).join('');
  if (type==='code') Object.assign(cell,{outputs:[],execution_count:null});
  return cell;
}

export function changeType(cell:Cell,type:Cell['cell_type']):Cell {
  if (type===cell.cell_type) return cell;
  const next={...cell,cell_type:type};
  if (type==='code') {
    if (Object.keys(cell.attachments??{}).length) throw Error('此单元格包含附件，转为代码会丢失附件。');
    delete next.attachments;
    next.outputs=[];
    next.execution_count=null;
  } else if (cell.cell_type==='code') {
    if (cell.outputs?.length || cell.execution_count!=null) throw Error('此代码格有运行记录，转换类型会丢失记录。');
    delete next.outputs;
    delete next.execution_count;
  }
  return next;
}

export function withText(cell:Cell,text:string):Cell {
  const previous=lines(cell.source);
  if (previous.replace(/\r\n?/g,'\n')===text) return cell;
  if (previous.includes('\r\n')) text=text.replace(/\n/g,'\r\n');
  return withSource(cell,text);
}

// Search works on the original source, including any mixed line endings.
export function withSource(cell:Cell,text:string):Cell {
  if (lines(cell.source)===text) return cell;
  return {...cell,source:Array.isArray(cell.source)?(text?text.split(/(?<=\n)(?!$)/):[]):text};
}

export function serializeNotebook(original:string,nb:Notebook,cells:Cell[]) {
  if (nb[precisionRisk]) throw Error(precisionWarning);
  const indent=original.match(/\n([ \t]+)"/)?.[1]??'';
  const json=JSON.stringify({...nb,cells},null,indent);
  const body=original.includes('\r\n')?json.replace(/\n/g,'\r\n'):json;
  return (original.startsWith('\uFEFF')?'\uFEFF':'')+body+(original.match(/\r?\n$/)?.[0]??'');
}
