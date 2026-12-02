// Optional isolated visitor service for communities whose staff origin is private.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const at=path=>new URL('../'+path,import.meta.url);
const community=await readFile(at('worker/community.mjs'),'utf8');
const visitor=await readFile(at('worker/field-visitor.mjs'),'utf8');
const entry=`
export default {async fetch(req,env) {
  if (!/^\\/visit\\/[a-f0-9]{64}$/.test(new URL(req.url).pathname)) return new Response('Page not found',{status:404,headers:{'Cache-Control':'no-store'}});
  try { return await fieldVisitorRequest(req,env); }
  catch { return new Response('The visitor form is temporarily unavailable.',{status:503,headers:{'Cache-Control':'no-store'}}); }
}};`;
await mkdir(at('dist/visitor/'),{recursive:true});
await writeFile(at('dist/visitor/index.mjs'),[community,visitor,entry].join('\n'));
