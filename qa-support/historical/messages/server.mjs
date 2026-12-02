import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const sourceRoot=process.env.MT_APP_ROOT || process.cwd();
const {default:Worker}=await import(pathToFileURL(join(sourceRoot,'dist/server/index.js')));
const db=new DatabaseSync(':memory:');
db.exec(fs.readFileSync(join(sourceRoot,'drizzle/0000_private_demo.sql'),'utf8'));
const env={DB:{prepare(query){let args=[];return {bind(...a){args=a;return this},async first(){return db.prepare(query).get(...args)||null;}}}}};
let waiter=null,barrierDone=false,conflicts=0,lost=0;
const server=createServer(async(req,res)=>{
 try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/fixture-stats'){res.end(JSON.stringify({conflicts,lost}));return;}
 const chunks=[];for await(const part of req)chunks.push(part);
 const body=Buffer.concat(chunks);const content=body.toString();
 if(req.method==='PUT'&&!barrierDone&&(content.includes('concurrent one')||content.includes('concurrent two'))){
  if(!waiter)await new Promise(resolve=>{waiter=resolve;setTimeout(resolve,5000).unref();});else{barrierDone=true;waiter();waiter=null;}
 }
 const r=await Worker.fetch(new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(body.length?{body}: {})}),env);
 if(r.status===409)conflicts++;
 if(!lost&&req.method==='PUT'&&r.status===200&&content.includes('lost response fixture')){lost++;req.socket.destroy();return;}
 res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 }catch(err){console.error(err);res.writeHead(500);res.end();}
});
server.listen(0,'127.0.0.1',()=>{console.log('http://127.0.0.1:'+server.address().port);});
