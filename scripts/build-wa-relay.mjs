// Private machine endpoint for a linked-device host when the staff site requires interactive sign-in.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const at=path=>new URL('../'+path,import.meta.url);
// auth.mjs rides along only for the claim-code helpers: no sign-in route is wired into this entry.
const source=(await readFile(at('worker/auth.mjs'),'utf8'))+String.fromCharCode(10)+await readFile(at('worker/field-whatsapp-relay.mjs'),'utf8');
const entry=`
function json(value,status=200,headers={}) {
  return Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
}
export default {async fetch(req,env) {
  if(!env.FIELD_WA_RELAY_ORIGIN||new URL(req.url).origin!==env.FIELD_WA_RELAY_ORIGIN)return json({error:'not_found'},404);
  try{return await fieldWARelayRequest(req,env);}catch{return json({error:'relay_temporarily_unavailable'},503);}
}};
`;
await mkdir(at('dist/wa-relay/'),{recursive:true});
await writeFile(at('dist/wa-relay/index.mjs'),source+entry);
