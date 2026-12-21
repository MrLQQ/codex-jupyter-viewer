import { registerEditTarget } from './edit-target';
import { registerDrafts } from './drafts';
import { registerKernels } from './kernel';
import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getResourcePath } from '@openai/mcp-extensions/server';
import { listProject } from './tree';
import { z } from 'zod';

const server = new McpServer({ name: 'codex-jupyter-viewer', version: '1.1.0' }, {
  capabilities:{experimental:{'codex/sandbox-state':{}}}
});
const uri = 'ui://codex-jupyter-viewer/notebook.html';
const mimeType = 'text/html;profile=mcp-app';
const html = await readFile(new URL('viewer.html', import.meta.url), 'utf8');

server.registerResource('Notebook', uri, { mimeType }, async () => ({
  contents: [{
    uri, mimeType, text: html,
    _meta: {
      ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
      'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'fullscreen' }
    }
  }]
}));

server.registerTool('open_notebook', {
  title: 'Jupyter Viewer',
  description: 'Open a host-selected .ipynb for viewing, editing and explicit local Python execution. Opening never writes or runs code.',
  inputSchema: { file: z.object({ name: z.string().min(1), resourceUri: z.string().min(1) }) },
  annotations: { readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false },
  _meta: {
    ui: { resourceUri: uri, visibility: ['app'] },
    'openai/ui': { entrypoints: [{ type: 'file', extensions: ['.ipynb'] }] }
  }
}, async ({ file }) => /\.ipynb$/i.test(file.name)
  ? { content: [] }
  : { isError: true, content: [{ type: 'text', text: '仅支持 .ipynb 文件。' }] });

server.registerTool('list_project_files', {
  title:'项目文件树',
  description:'List names in the project containing the notebook opened by the host.',
  inputSchema:{expanded:z.array(z.string().max(4096)).max(5000).optional(), query:z.string().max(256).optional()},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  _meta:{ui:{visibility:['app']}}
}, async ({expanded,query},extra)=>{
  try {
    const tree=await listProject(getResourcePath(extra._meta),expanded,query);
    return {content:[], structuredContent:tree};
  } catch {
    return {isError:true,content:[{type:'text',text:'无法获取当前项目目录。'}]};
  }
});

registerKernels(server);
registerDrafts(server);
registerEditTarget(server);
await server.connect(new StdioServerTransport());
