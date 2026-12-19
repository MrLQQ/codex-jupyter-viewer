import { useT } from './locale';
import { useLayoutEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { acceptCompletion, autocompletion, startCompletion } from '@codemirror/autocomplete';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { markdown } from '@codemirror/lang-markdown';
import { lines, type Cell } from './notebook';

type Props={cell:Cell; selection?:{anchor:number;head:number}; onChange:(text:string)=>void; finish:()=>void};

export function Editor({cell,selection,onChange,finish}:Props) {
  const t=useT();
  const mount=useRef<HTMLDivElement>(null);
  const editor=useRef<EditorView|null>(null);
  const callbacks=useRef({onChange,finish});
  callbacks.current={onChange,finish};
  useLayoutEffect(()=>{
    const code=cell.cell_type==='code';
    const view=new EditorView({
      parent:mount.current!,
      state:EditorState.create({
        doc:lines(cell.source),selection,
        extensions:[
          EditorView.contentAttributes.of({spellcheck:'false'}),
          EditorView.lineWrapping, history(), bracketMatching(), highlightActiveLine(),
          syntaxHighlighting(defaultHighlightStyle),
          code?[python(),lineNumbers(),autocompletion({activateOnTyping:false,interactionDelay:0}),
            keymap.of([{key:'Tab',run:acceptCompletion}])]:cell.cell_type==='markdown'?markdown():[],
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
    editor.current=view;
    view.focus();
    mount.current?.scrollIntoView({block:'nearest'});
    if(selection) view.dispatch({effects:EditorView.scrollIntoView(view.state.selection.main,{y:'center'})});
    return ()=>{editor.current=null;view.destroy();};
  },[]);
  useLayoutEffect(()=>{
    mount.current?.querySelector('.cm-content')?.setAttribute('aria-label',t('单元格源码'));
  },[t,cell.cell_type]);
  return <>
    {cell.cell_type==='code'&&<button className="complete" title={t('代码补全')+' (Ctrl+Space)'}
      onClick={()=>{const view=editor.current;if(view){view.focus();startCompletion(view);}}}>{t('代码补全')}</button>}
    <div className="source-editor" ref={mount}/>
  </>;
}
