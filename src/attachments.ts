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
  let pending:((current?:ReturnType<typeof snapshot>)=>void)|undefined;
  let uncertain=false, bound=true, unidentified=0;
  let revision=0;
  let last:string|undefined;
  const retired=new Set<string>();
  const listeners=new Set<()=>void>();
  const notify=()=>listeners.forEach(fn=>fn());
  function changed() {
    const state=snapshot(), id=state?.updateId;
    if (last && id!==last) retired.add(last);
    // Keep an unknown-result warning on late delivery, but never re-enable
    // its selection when a different active group arrives.
    const late=uncertain && id && (retired.has(id) || unidentified>0);
    if (!id || (!pending && !late && last!==id)) revision++;
    // After losing both signals, an unsolicited non-empty snapshot could still
    // be the missing update. A clear is safe to start from without replaying it.
    if (last!==id || state===null) uncertain=!!id && unidentified>0;
    last=id;
    pending?.(state);
    notify();
  }
  app.addEventListener('hostcontextchanged',event=>{if (Object.hasOwn(event,key)) changed();});

  function bind(active:boolean) {
    bound=active;
    last=snapshot()?.updateId;
    revision++;
    pending?.();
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
    // Either the acknowledgement or the host's changed notification may arrive first.
    return new Promise(resolve=>{
      let ack:string|undefined, observed:string|undefined;
      const timer=window.setTimeout(()=>finish('unknown'),5000);
      function finish(result:Result) {
        if (pending!==check) return;
        clearTimeout(timer);
        pending=undefined;
        uncertain=result==='unknown';
        if (uncertain) {
          if (ack) retired.add(ack);
          if (observed) retired.add(observed);
          if (!ack && !observed) unidentified++;
        }
        notify();
        resolve(result);
      }
      function check(current?:ReturnType<typeof snapshot>) {
        // A different group or rebind supersedes even an unseen first notification.
        if (!current || current.updateId===state?.updateId || retired.has(current.updateId) ||
            (observed && current.updateId!==observed) || (ack && current.updateId!==ack))
          return finish('unknown');
        const blocks=current.content;
        const matches=blocks?.length===content.length && blocks.every((block,i)=>{
          const expected=content[i];
          return block.type==='text' && expected.type==='text'?block.text===expected.text:
            JSON.stringify(block)===JSON.stringify(expected);
        });
        if (!matches) return finish('unknown');
        observed=current.updateId;
        if (ack) finish('added');
      }
      pending=check;
      notify();
      extensions.modelContext!.update({content,structuredContent:state?.structuredContent},{timeout:5000})
        .then(result=>{
          ack=result?.updateId;
          if (pending!==check) {
            if (ack) {
              retired.add(ack);
              if (!observed) unidentified--;
              notify();
            }
          } else if (!ack || retired.has(ack) || ack===state?.updateId) finish('unknown');
          else if (observed) check(snapshot());
        })
        .catch(error=>finish(error instanceof McpError && error.code!==ErrorCode.RequestTimeout &&
          error.code!==ErrorCode.ConnectionClosed?'rejected':'unknown'));
    });
  }
  return {mode,add,bind,bound:()=>bound,revision:()=>revision,subscribe(fn:()=>void) {listeners.add(fn);return ()=>{listeners.delete(fn);};}};
}
