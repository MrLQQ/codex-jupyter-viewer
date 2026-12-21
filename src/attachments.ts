import type { App } from '@modelcontextprotocol/ext-apps';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { OPENAI_MODEL_CONTEXT_KEY as key, type OpenAIExtensions } from '@openai/mcp-extensions/app';

type Result='added'|'rejected'|'unknown';
export type Attachments=ReturnType<typeof attachments>;

// The host replaces this app instance's context. Never rebuild it from a local list.
export function attachments(app:App,extensions:OpenAIExtensions) {
  function snapshot() {
    if (!app.getHostCapabilities()?.updateModelContext?.text || !extensions.modelContext) return;
    const host=app.getHostContext();
    if (!host) return;
    // An empty initial hostContext is valid. Malformed state is not an empty draft.
    return Object.hasOwn(host,key)?extensions.modelContext.getCurrent():null;
  }
  let pending=false, uncertain=false, bound=true;
  let revision=0;
  let last:string|undefined;
  const retired=new Set<string>();
  const listeners=new Set<()=>void>();
  const notify=()=>listeners.forEach(fn=>fn());
  function changed() {
    const state=snapshot(), id=state?.updateId;
    if (last && id!==last) retired.add(last);
    // A removal, send or context switch invalidates unsubmitted selections.
    if (!id || (!pending && !uncertain && last!==id)) revision++;
    if (last!==id || state===null) uncertain=false;
    last=id;
    notify();
  }
  app.addEventListener('hostcontextchanged',event=>{if (Object.hasOwn(event,key)) changed();});

  function bind(active:boolean) {
    bound=active;
    last=snapshot()?.updateId;
    revision++;
    notify();
  }
  function mode() {
    const state=snapshot();
    if (pending) return 'pending';
    if (uncertain || state && retired.has(state.updateId)) return 'unknown';
    return !bound || state===undefined?'copy':'native';
  }
  function add(text:string,title:string,description:string):Promise<Result> {
    const state=snapshot();
    if (mode()!=='native' || state===undefined) return Promise.resolve('unknown');
    last=state?.updateId;
    const content=[...(state?.content??[]),{type:'text' as const,text,_meta:{
      'openai/title':title,'openai/description':description,'openai/group':{title:'Jupyter Viewer'}
    }}];
    pending=true;
    notify();
    // Either the acknowledgement or the host's changed notification may arrive first.
    return new Promise(resolve=>{
      let ack:string|undefined;
      const timer=window.setTimeout(()=>finish('unknown'),5000);
      function finish(result:Result) {
        if (!listeners.delete(check)) return;
        clearTimeout(timer);
        pending=false;
        uncertain=result==='unknown';
        notify();
        resolve(result);
      }
      function check() {
        const current=snapshot();
        if (!ack || !current || current.updateId!==ack) return;
        const blocks=current.content;
        const matches=blocks?.length===content.length && blocks.every((block,i)=>{
          const expected=content[i];
          return block.type==='text' && expected.type==='text'?block.text===expected.text:
            JSON.stringify(block)===JSON.stringify(expected);
        });
        finish(matches && !retired.has(ack) && ack!==state?.updateId?'added':'unknown');
      }
      listeners.add(check);
      extensions.modelContext!.update({content,structuredContent:state?.structuredContent},{timeout:5000})
        .then(result=>{ack=result?.updateId;if (ack) check();else finish('unknown');})
        .catch(error=>finish(error instanceof McpError && error.code!==ErrorCode.RequestTimeout &&
          error.code!==ErrorCode.ConnectionClosed?'rejected':'unknown'));
    });
  }
  return {mode,add,bind,bound:()=>bound,revision:()=>revision,subscribe(fn:()=>void) {listeners.add(fn);return ()=>{listeners.delete(fn);};}};
}
