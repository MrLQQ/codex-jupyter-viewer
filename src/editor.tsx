import { useT } from './locale';
import { useLayoutEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { acceptCompletion, autocompletion, closeCompletion, completionKeymap, completionStatus } from '@codemirror/autocomplete';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from '@codemirror/language';
import { globalCompletion, localCompletionSource, python } from '@codemirror/lang-python';
import { markdown } from '@codemirror/lang-markdown';
import { lines, type Cell } from './notebook';

type Props={cell:Cell; selection?:{anchor:number;head:number}; onChange:(text:string)=>void; finish:()=>void};

const pythonCompletion=[
  autocompletion({
    activateOnTypingDelay:60,interactionDelay:0,filterStrict:true,defaultKeymap:false,
    override:[localCompletionSource,globalCompletion].map(source=>context=>
      context.view?.compositionStarted?null:source(context))
  }),
  EditorView.domEventObservers({compositionstart:(_,view)=>{closeCompletion(view);}}),
  keymap.of([
    // Keep Enter for newlines and don't swallow Escape while a query is pending.
    ...completionKeymap.filter(binding=>binding.key!=='Enter'&&binding.key!=='Escape'),
    {key:'Escape',run:view=>completionStatus(view.state)==='active'&&closeCompletion(view)},
    {key:'Tab',run:acceptCompletion}
  ])
];

export function Editor({cell,selection,onChange,finish}:Props) {
  const t=useT();
  const mount=useRef<HTMLDivElement>(null);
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
          code?[python(),lineNumbers(),pythonCompletion]:cell.cell_type==='markdown'?markdown():[],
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
    if(selection) view.dispatch({effects:EditorView.scrollIntoView(view.state.selection.main,{y:'center'})});
    return ()=>view.destroy();
  },[]);
  useLayoutEffect(()=>{
    mount.current?.querySelector('.cm-content')?.setAttribute('aria-label',t('单元格源码'));
  },[t,cell.cell_type]);
  return <div className="source-editor" ref={mount}/>;
}
