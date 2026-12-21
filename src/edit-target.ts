import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, isAbsolute, normalize } from 'node:path';
import { getResourcePath } from '@openai/mcp-extensions/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

// The app supplies neither the path nor the thread. Only local stdio calls can
// carry a host-verified launcher. Never execute it or inspect the sandbox policy.
export function registerEditTarget(server:McpServer) {
  server.registerTool('selection_target',{
    inputSchema:{phase:z.enum(['bind','preview','verify'])},
    _meta:{ui:{visibility:['app']}},
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },async ({phase},extra)=>{
    try {
      const path=getResourcePath(extra._meta);
      const thread=extra._meta?.threadId;
      const launcher=z.object({codexExecutable:z.string()}).parse(extra._meta?.['codex/sandbox-launcher']);
      if (typeof thread!=='string' || !thread.trim() || !isAbsolute(launcher.codexExecutable) ||
          !path || !isAbsolute(path) || normalize(path)!==path || !/\.ipynb$/i.test(path) ||
          /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(path) || /^(?:\\\\|\/\/)/.test(path) ||
          await realpath(path)!==path || !(await lstat(path)).isFile()) throw Error();
      const binding=createHash('sha256').update(JSON.stringify([thread,launcher.codexExecutable,path])).digest('hex');
      const structuredContent:Record<string,string>={binding,name:basename(path)};
      if (phase!=='bind') {
        const file=await open(path,'r');
        try {
          const info=await file.stat();
          if (!info.isFile() || info.nlink!==1) throw Error();
          const hash=createHash('sha256');
          for await (const block of file.createReadStream({autoClose:false})) hash.update(block);
          structuredContent.digest=hash.digest('hex');
        } finally {await file.close();}
        if (phase==='preview') structuredContent.path=path;
      }
      return {content:[],structuredContent};
    } catch {return {isError:true,content:[]};}
  });
}
