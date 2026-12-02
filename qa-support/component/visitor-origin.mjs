// Exercise an anonymous visitor on an origin with no staff resources or identity headers.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import visitor from '../../dist/visitor/index.mjs';
import {fieldCommunity} from '../../worker/community.mjs';
const at=path=>new URL('../../'+path,import.meta.url);
const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
async function community(name,days) {
  const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
  for(const tag of ['0000_private_demo','0001_account_members','0002_crew_invites','0003_positions','0004_field_roster','0007_field_outreach']) db.exec(await readFile(at('drizzle/'+tag+'.sql'),'utf8'));
  db.exec(`INSERT INTO account_members(id,subject,name,email,status,role) VALUES('issuer','one','Mendel','mendel@example.invalid','active','bochur');
    INSERT INTO field_tanks VALUES ('tank','Tank',4,8,'issuer'); INSERT INTO field_shifts(id,tank_id,date,start_time,end_time,pickup,destination,return_to) VALUES ('shift','tank','2026-12-03','09:00','14:00','Park','Park','Park'); INSERT INTO field_crew VALUES('shift','issuer','ride','accepted')`);
  if(days!==null) db.prepare('INSERT INTO field_visitor_invites(id,token_hash,shift_id,issuer_id,stop,meeting,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run('invite',createHash('sha256').update(token).digest('hex'),'shift','issuer','Park','Conversation',new Date().toISOString(),new Date(Date.now()+days*86400000).toISOString());
  const prepare=(sql,values=[])=>({bind:(...args)=>prepare(sql,args),first:async()=>db.prepare(sql).get(...values)??null});
  return {DB:{prepare},FIELD_COMMUNITY_NAME:name,FIELD_TIME_ZONE:'Pacific/Auckland',FIELD_CURRENCY:'NZD',FIELD_LOCALE:'en-NZ',FIELD_VISITOR_ORIGIN:'https://visitor.example.invalid'};
}
const ok=await community('Auckland',1),expired=await community('Other',-1),unrelated=await community('Third',null);
const url='https://visitor.example.invalid/visit/'+token;
assert.equal(fieldCommunity(ok).currency,'NZD');assert.throws(()=>fieldCommunity({...ok,FIELD_VISITOR_ORIGIN:'https://name:secret@visitor.example.invalid'}));assert.throws(()=>fieldCommunity({...ok,FIELD_TIME_ZONE:'Unknown/Invalid'}));
for(const path of ['/','/home/admin','/practice','/api/v1/community','/api/field/roster','/join'])assert.equal((await visitor.fetch(new Request(new URL(path,url)),ok)).status,404);
assert.equal((await visitor.fetch(new Request(url),unrelated)).status,410);assert.equal((await visitor.fetch(new Request(url),expired)).status,410);
const form=await visitor.fetch(new Request(url),ok);assert.equal(form.status,200);assert.equal(form.headers.get('referrer-policy'),'no-referrer');
const page=await form.text();assert.ok(page.includes('Auckland')&&page.includes('Mendel'));assert.ok(!page.includes('mendel@example.invalid'));
const fields=new URLSearchParams({name:'Visitor',channel:'Email',contact:'user@example.invalid',consent:'yes'});
const post=origin=>new Request(url,{method:'POST',headers:{Origin:origin},body:fields});
assert.equal((await visitor.fetch(post('https://unrelated.example.invalid'),ok)).status,403);
assert.equal((await visitor.fetch(post('null'),ok)).status,403);
assert.equal((await visitor.fetch(post('https://visitor.example.invalid'),ok)).status,200);
assert.equal((await visitor.fetch(post('https://visitor.example.invalid'),ok)).status,410);
console.log('PASS separate visitor-only origin, individual community scope and settings, expiring single-use QR and zero staff routes');
