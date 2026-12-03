// Integration-test host. Only fixed fixture members, each with a real session, and two ephemeral loopback TLS ports.
import https from 'node:https';
import {readFileSync, existsSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import staff from '../../dist/server/index.js';
import relay from '../../dist/wa-relay/index.mjs';
import {memberCookie} from '../session-fixture.mjs';

const dir=process.argv[2];
const file=name=>join(dir,name);
const configuration=JSON.parse(readFileSync(file('fixture.json'),'utf8'));
globalThis.fetch=()=>{throw new Error('Outbound Worker fetch is disabled in this local fixture');};
const clock=()=>Number(readFileSync(file('clock'),'utf8'));
Date.now=()=>clock()*1000;
const sql=new DatabaseSync(':memory:');
sql.function('unixepoch',clock);
sql.exec('PRAGMA foreign_keys=ON');
const migrationRoot=new URL('../../drizzle/',import.meta.url);
for(const {tag} of JSON.parse(readFileSync(new URL('meta/_journal.json',migrationRoot),'utf8')).entries){
  sql.exec(readFileSync(new URL(tag+'.sql',migrationRoot),'utf8'));
}
function statement(query,values=[]){
  const execute=()=>{
    const before=sql.prepare('SELECT total_changes() AS n').get().n;
    const results=sql.prepare(query).all(...values);
    return {results,success:true,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};
  };
  return {bind:(...args)=>statement(query,args),first:async()=>sql.prepare(query).get(...values)??null,all:execute,run:execute,execute};
}
const DB={prepare:statement,async batch(items){
  sql.exec('BEGIN');
  try{const out=items.map(i=>i.execute());sql.exec('COMMIT');return out;}
  catch(err){sql.exec('ROLLBACK');throw err;}
}};
const env={DB,FIELD_TIME_ZONE:'Australia/Melbourne',FIELD_WA_ENABLE_SEND:'true',
  FIELD_WA_BUSINESS_NUMBER:configuration.sender,FIELD_WA_APPROVED_NUMBERS:configuration.numbers.join(','),
  FIELD_WA_RELAY_TOKEN:configuration.relayToken,FIELD_JOBS_TOKEN:configuration.jobsToken};
for(const [id,name,role] of [['mendel','Mendel','bochur'],['ari','Ari','organiser'],['admin','Review admin','admin']]){
  sql.prepare("INSERT INTO account_members(id,subject,name,email,status,role) VALUES(?,?,?,?,'active',?)")
     .run(id,id,name,id+'@example.invalid',role);
}
sql.exec("INSERT INTO field_tanks(id,name,seats,capacity,organiser_id) VALUES('tank','Tank 01 Caulfield',5,8,'ari')");
sql.prepare("INSERT INTO field_shifts(id,tank_id,date,start_time,end_time,pickup,destination,return_to) VALUES('shift','tank',?,'09:00','14:00','Caulfield Depot','Caulfield Park','Caulfield Depot')").run(configuration.shiftDate);
sql.exec("INSERT INTO field_crew VALUES('shift','mendel','meet','accepted')");
const tls={key:readFileSync(file('leaf.key')),cert:readFileSync(file('leaf.pem'))};
async function host(worker,kind){
  const server=https.createServer(tls,async(req,res)=>{
    const host='127.0.0.1:'+server.address().port, origin='https://'+host;
    if(req.headers.host!==host||req.socket.remoteAddress!=='127.0.0.1'||
       Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')))return res.writeHead(403).end();
    try{
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const buffer=Buffer.concat(parts), headers=new Headers(req.headers);
      headers.delete('cookie');
      if(kind==='staff'&&Object.hasOwn(configuration.sessions,headers.get('authorization'))){
        headers.set('cookie',await memberCookie(sql,configuration.sessions[headers.get('authorization')]));
        headers.delete('authorization');
      }
      const result=await worker.fetch(new Request(origin+req.url,{method:req.method,headers,body:buffer.length?buffer:undefined}),env);
      // Drop exactly one HTTP response after the actual machine Worker has committed its result.
      const fault=file('drop-accepted-response');
      if(kind==='relay'&&existsSync(fault)&&result.ok&&buffer.length){
        const body=JSON.parse(buffer);
        if(body.action==='result'&&body.state==='accepted'){
          unlinkSync(fault);res.destroy();return;
        }
      }
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
    }catch(error){console.error(error.name);res.writeHead(500).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return 'https://127.0.0.1:'+server.address().port;
}
const staffOrigin=await host(staff,'staff');
env.FIELD_WA_RELAY_ORIGIN=await host(relay,'relay');
console.log(JSON.stringify({staff:staffOrigin,relay:env.FIELD_WA_RELAY_ORIGIN}));
