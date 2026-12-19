import type { App } from '@modelcontextprotocol/ext-apps';
import { BlobResourceContentsSchema, ReadResourceResultSchema, TextResourceContentsSchema } from '@modelcontextprotocol/sdk/types.js';
import { OPENAI_RESOURCE_METADATA_KEY, OpenAIResourceContentMetadataSchema, type OpenAIExtensions } from '@openai/mcp-extensions/app';
import { z } from 'zod';
import { resourceText } from './notebook';

// Check both fields on the wire. The default resource union strips the other
// field as soon as its first matching branch succeeds.
const singleResource=ReadResourceResultSchema.extend({
  contents:z.tuple([z.union([
    TextResourceContentsSchema.extend({blob:z.never().optional()}),
    BlobResourceContentsSchema.extend({text:z.never().optional()})
  ])])
});

export async function readNotebookResource(app:App,uri:string,resources:OpenAIExtensions['resources']) {
  const params=resources?{uri,_meta:{[OPENAI_RESOURCE_METADATA_KEY]:{representation:'text'}}}:{uri};
  const {contents:[item]}=await app.request({method:'resources/read',params},singleResource);
  if (item.uri!==uri) throw Error();
  const meta=OpenAIResourceContentMetadataSchema.safeParse(item._meta).data?.[OPENAI_RESOURCE_METADATA_KEY];
  const etag=resources && meta?.writable && meta.etag?.trim()?meta.etag:undefined;
  return {uri,raw:resourceText(item),etag};
}
