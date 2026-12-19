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

export type Notebook = {cells:Cell[]; nbformat_minor?:number};

export function parseNotebook(text: string): Notebook {
  let nb;
  try {
    // Keep numeric metadata that would otherwise round during a JSON round trip.
    const {rawJSON}=JSON as JSON & {rawJSON?:(source:string)=>unknown};
    nb = JSON.parse(text.replace(/^\uFEFF/, ''),(_key,value,context?:{source?:string})=>{
      if (rawJSON && context?.source && typeof value==='number' && !Number.isSafeInteger(value)
          && String(value)!==context.source) return rawJSON(context.source);
      return value;
    });
  } catch {
    throw new Error('文件为空或 JSON 格式损坏。');
  }
  if (nb?.nbformat !== 4 || !Array.isArray(nb.cells)) throw new Error('需要 nbformat 4 格式的 Notebook。');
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
  const indent=original.match(/\n([ \t]+)"/)?.[1]??'';
  const json=JSON.stringify({...nb,cells},null,indent);
  const body=original.includes('\r\n')?json.replace(/\n/g,'\r\n'):json;
  return (original.startsWith('\uFEFF')?'\uFEFF':'')+body+(original.match(/\r?\n$/)?.[0]??'');
}
