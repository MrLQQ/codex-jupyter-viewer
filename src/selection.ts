import { EditorView } from '@codemirror/view';
import { lines, type Cell } from './notebook';

export type Quote={
  cell:Cell; index:number; text:string;
  kind:'source'|'rendered'|'output'|'error'|'whole';
  // UTF-16 offsets in the original cell, not in the highlighted HTML.
  from?:number; to?:number; output?:number;
};

export const visible=(text:string)=>/[^\s\p{Default_Ignorable_Code_Point}]/u.test(text);

// CodeMirror counts one unit per newline. Retain the actual line endings in the quotation.
export function editorOffset(text:string,offset:number) {
  return text.slice(0,offset).replace(/\r\n/g,'\n').length;
}
function sourceOffset(text:string,offset:number) {
  if (!text.includes('\r\n')) return offset;
  for (const match of text.matchAll(/\r\n/g)) {
    if (match.index>=offset) break;
    offset++;
  }
  return offset;
}

export function readSelection(cells:Cell[],capture=false) {
  const selection=window.getSelection();
  if (!selection || selection.rangeCount!==1 || selection.isCollapsed) return;
  const range=selection.getRangeAt(0).cloneRange();
  const node=range.startContainer;
  const start=node instanceof HTMLElement?node:node.parentElement;
  const section=start?.closest<HTMLElement>('main > section[data-index]');
  if (!start || !section || !section.contains(range.endContainer) || section.classList.contains('folded')) return;
  const index=Number(section.dataset.index), cell=cells[index];
  if (!cell) return;
  let quote:Quote;
  const editor=start.closest<HTMLElement>('.cm-content');
  const pre=start.closest<HTMLElement>('.input pre,.output pre[data-text]');
  if (editor) {
    const view=EditorView.findFromDOM(editor);
    if (!view || view.compositionStarted || !editor.contains(range.endContainer)) return;
    const {doc,selection:editorSelection}=view.state;
    const source=lines(cell.source);
    if (editorSelection.ranges.length!==1 || doc.toString()!==source.replace(/\r\n?/g,'\n')) return;
    // CodeMirror may not have processed the last native selection change yet.
    // Map both ends of the same live range that will be highlighted.
    let startPos:number,endPos:number;
    try {
      startPos=view.posAtDOM(range.startContainer,range.startOffset);
      endPos=view.posAtDOM(range.endContainer,range.endOffset);
    } catch {return;}
    if (startPos<0 || startPos>=endPos || endPos>doc.length) return;
    // Returning focus must not restore the editor's older, wider selection.
    if (capture && (editorSelection.main.from!==startPos || editorSelection.main.to!==endPos)) {
      const backwards=selection.anchorNode===range.endContainer && selection.anchorOffset===range.endOffset;
      view.dispatch({selection:backwards?{anchor:endPos,head:startPos}:{anchor:startPos,head:endPos}});
    }
    const from=sourceOffset(source,startPos), to=sourceOffset(source,endPos);
    quote={cell,index,kind:'source',from,to,text:source.slice(from,to)};
  } else if (pre && pre.contains(range.endContainer)) {
    const output=pre.closest<HTMLElement>('.output');
    if (output?.dataset.live) return;
    if (output) quote={cell,index,kind:'output',text:range.toString(),output:Number(output.dataset.output)};
    else {
      const source=lines(cell.source);
      const before=range.cloneRange();
      before.selectNodeContents(pre);
      before.setEnd(range.startContainer,range.startOffset);
      let from=before.toString().length, to=from+range.toString().length;
      if (pre.textContent!==source) {
        if (pre.textContent!==source.replace(/\r\n?/g,'\n')) return;
        from=sourceOffset(source,from);to=sourceOffset(source,to);
      }
      quote={cell,index,kind:'source',from,to,text:source.slice(from,to)};
    }
  } else if (cell.cell_type==='markdown' && !section.classList.contains('editing')) {
    // Rendered Markdown may omit syntax, reorder nodes or contain hidden formula annotations.
    for (const el of section.querySelectorAll('button,.cell-tools,.missing,.katex,math,svg,img,dialog,input'))
      if (range.intersectsNode(el)) return;
    quote={cell,index,kind:'rendered',text:selection.toString()};
  } else return;
  if (!visible(quote.text)) return;
  return {quote,range,origin:document.activeElement as HTMLElement,anchor:start};
}

export function describe(quote:Quote,name:string,unsaved:boolean,t:(key:string)=>string) {
  const {cell,index,kind,from,to,output}=quote;
  const type=cell.cell_type==='code'?t('代码'):cell.cell_type==='raw'?t('原始文本'):'Markdown';
  let location=t(kind==='rendered'?'渲染文本':kind==='whole'?'整格源码':kind==='error'?'报错摘要':'文本输出');
  if (from!==undefined && to!==undefined) {
    const source=lines(cell.source);
    const line=(pos:number)=>source.slice(0,pos).split(/\r\n?|\n/).length;
    const first=line(from), last=line(source.slice(to-2,to)==='\r\n'?to-2:to-1);
    location=t(first===last?'第 '+first+' 行':'第 '+first+'–'+last+' 行');
  } else if (output!==undefined) location+=' '+(output+1);
  return [name,t('单元格 ')+(index+1),type,location,unsaved?t('未保存'):''].filter(Boolean).join(' · ');
}
