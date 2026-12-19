import { spawn } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

// This local app-server checks discovery only. A desktop observation is still required.
export async function verifyService(cli,config,expectedHtml) {
  const host=spawn(cli,['app-server','--stdio'],{
    env:{...process.env,CODEX_HOME:config},stdio:['pipe','pipe','ignore'],windowsHide:true,timeout:30000
  });
  let failure;
  host.on('error',error=>{failure=error;});
  host.stdin.on('error',error=>{failure=error;});
  const lines=createInterface({input:host.stdout})[Symbol.asyncIterator]();
  async function request(id,method,params) {
    host.stdin.write(JSON.stringify({id,method,params})+'\n');
    if(id===undefined) return;
    while(true) {
      const {value,done}=await lines.next();
      if(done) throw failure || Error('Host closed or timed out during '+method);
      const reply=JSON.parse(value);
      if(reply.id!==id) continue;
      if(reply.error) throw Error('Host could not query '+method+' ('+reply.error.code+')');
      return reply.result;
    }
  }
  try {
    await request(1,'initialize',{clientInfo:{name:'viewer-install',version:'1'},capabilities:{experimentalApi:true}});
    await request(undefined,'initialized',{});
    const name='codex-jupyter-viewer';
    const {data}=await request(2,'mcpServerStatus/list',{serverName:name,detail:'toolsAndAuthOnly'});
    const server=data.find(s=>s.pluginId===name+'@mrlqq-notebooks');
    if(!server) return {status:'unverified',reason:'Server not visible. Check authorization and desktop profile.'};
    if(/auth|timed?\s*out|approval|sign.in|not supported|unsupported/i.test(server.toolsError))
      return {status:'unverified',reason:'Check authorization, host support and query timeout.'};
    if(server.toolsError) return {status:'failed',reason:'MCP tool loading failed. Check runtime and permissions.'};
    const meta=server.tools?.open_notebook?._meta;
    const entries=meta?.['openai/ui']?.entrypoints;
    if(!entries?.some(e=>e.type==='file' && e.extensions?.includes('.ipynb')) || !meta.ui?.resourceUri)
      return {status:'failed',reason:'Missing open_notebook .ipynb entrypoint or viewer resource'};
    const {contents}=await request(3,'mcpServer/resource/read',{server:name,uri:meta.ui.resourceUri});
    if(contents[0]?.mimeType!=='text/html;profile=mcp-app' || contents[0]?.text!==expectedHtml)
      return {status:'failed',reason:'Unexpected viewer HTML'};
    return {status:'passed',tool:'open_notebook',extension:'.ipynb',html:'matched'};
  } catch(error) {
    return {status:'unverified',reason:error.message};
  } finally {
    host.stdin.end();
  }
}

export function exampleCopy(root,base,version) {
  for(const dir of [base,join(base,'examples')]) {
    if(!existsSync(dir)) mkdirSync(dir,{mode:0o700});
    if(!lstatSync(dir).isDirectory()) throw Error('Unexpected example directory: '+dir);
  }
  const file='weekly-orders.ipynb';
  const original=join(root,'examples',file);
  const dir=join(base,'examples',version);
  if(!existsSync(dir)) mkdirSync(dir,{mode:0o700});
  if(!lstatSync(dir).isDirectory()) throw Error('Unexpected example directory: '+dir);
  let path=join(dir,file);
  if(existsSync(path)) {
    const stat=lstatSync(path);
    if(stat.isFile() && stat.size===lstatSync(original).size && readFileSync(path).equals(readFileSync(original))) return path;
    // Preserve even an edited example, and keep the recognizable file name.
    path=join(mkdtempSync(join(dir,'copy-')),file);
  }
  copyFileSync(original,path,constants.COPYFILE_EXCL);
  return path;
}
