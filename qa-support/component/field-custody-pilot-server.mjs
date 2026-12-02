// Test-only Worker host for the browser pilot. All identities, SQLite and objects last one process.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const root=process.env.MT_APP_ROOT||process.cwd();
const read=path=>readFile(resolve(root,path),'utf8');
const {default:worker}=await import(pathToFileURL(resolve(root,'dist/server/index.js')));
const db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for(const {tag} of JSON.parse(await read('drizzle/meta/_journal.json')).entries)db.exec(await read('drizzle/'+tag+'.sql'));
function statement(sql,values=[]) {
  const execute=()=>{const before=db.prepare('SELECT total_changes() AS n').get().n;const results=db.prepare(sql).all(...values);return {results,meta:{changes:db.prepare('SELECT total_changes() AS n').get().n-before}};};
  return {bind:(...args)=>statement(sql,args),first:async()=>db.prepare(sql).get(...values)??null,all:async()=>execute(),run:async()=>execute(),execute};
}
const DB={prepare:statement,async batch(items){db.exec('BEGIN');try{const out=items.map(i=>i.execute());db.exec('COMMIT');return out;}catch(err){db.exec('ROLLBACK');throw err;}}};
const objects=new Map();
const BUCKET={
  async put(id,value,options={}) {
    if(options.onlyIf?.etagDoesNotMatch==='*' && objects.has(id))return null;
    const bytes=Buffer.from(value), obj={size:bytes.length,etag:createHash('sha256').update(bytes).digest('hex'),customMetadata:options.customMetadata,arrayBuffer:async()=>new Uint8Array(bytes).buffer};
    objects.set(id,obj);return obj;
  },
  async head(id){return objects.get(id)??null;},async get(id){return objects.get(id)??null;}
};
const env={DB,BUCKET,FIELD_INITIAL_ADMIN_ID:'admin'};
await worker.fetch(new Request('http://127.0.0.1/api/account/session',{headers:{'oai-authenticated-user-id':'admin'}}),env);
const members={Ari:'organiser',Daniel:'driver',Eli:'driver'};
for(const [id,role] of Object.entries(members))db.prepare("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)").run(id,id,id,id+'@example.invalid',role);
db.prepare('INSERT INTO field_tanks(id,name,seats,capacity,organiser_id) VALUES(?,?,?,?,?)').run('tank','Tank 01 · Caulfield',5,8,'Ari');
for(const [id,driver,date,start,end] of [['s1','Daniel','2026-12-03','09:00','14:00'],['s2','Eli','2026-12-03','14:00','17:00'],['s3','Daniel','2026-12-04','09:00','14:00']]){
  db.prepare("INSERT INTO field_shifts(id,tank_id,driver_id,driver_status,date,start_time,end_time,pickup,destination,return_to) VALUES(?,'tank',?,'accepted',?,?,?,'Caulfield Park','Caulfield Park','Caulfield Park')").run(id,driver,date,start,end);
}
db.prepare('INSERT INTO field_stock_items(id,tank_id,name,unit,qty) VALUES(?,?,?,?,?)').run('kits','tank','Menorah kits','kits',10);
const server=http.createServer(async(req,res)=>{
  const host='127.0.0.1:'+server.address().port,origin='http://'+host;
  if(req.headers.host!==host || req.socket.remoteAddress!=='127.0.0.1' || Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')) ||
    (req.headers.origin && req.headers.origin!==origin) || !Object.hasOwn(members,req.headers['oai-authenticated-user-id']))return res.writeHead(403).end();
  try {
    const chunks=[];for await(const part of req)chunks.push(part);
    const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),env);
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  } catch(err) {console.error(err);res.writeHead(500).end();}
});
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port));
