import { useT } from './locale';
import { useLayoutEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { markdown } from '@codemirror/lang-markdown';
import { lines, type Cell } from './notebook';

type Props={cell:Cell; onChange:(text:string)=>void; finish:()=>void};

export function Editor({cell,onChange,finish}:Props) {
  const t=useT();
  const mount=useRef<HTMLDivElement>(null);
  const callbacks=useRef({onChange,finish});
  callbacks.current={onChange,finish};
  useLayoutEffect(()=>{
    const code=cell.cell_type==='code';
    const view=new EditorView({
      parent:mount.current!,
      state:EditorState.create({
        doc:lines(cell.source),
        extensions:[
          EditorView.contentAttributes.of({spellcheck:'false'}),
          EditorView.lineWrapping, history(), bracketMatching(), highlightActiveLine(),
          syntaxHighlighting(defaultHighlightStyle),
          code?[python(),lineNumbers()]:cell.cell_type==='markdown'?markdown():[],
          keymap.of([
            ...['Escape','Mod-Enter'].map(key=>({key,run:()=>{callbacks.current.finish();return true;}})),
            ...historyKeymap,...defaultKeymap,indentWithTab
          ]),
          EditorView.updateListener.of(update=>{
            if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          })
        ]
      })
    });
    view.focus();
    mount.current?.scrollIntoView({block:'nearest'});
    return ()=>view.destroy();
  },[]);
  useLayoutEffect(()=>{
    mount.current?.querySelector('.cm-content')?.setAttribute('aria-label',t('单元格源码'));
  },[t,cell.cell_type]);
  return <div className="source-editor" ref={mount}/>;
}
