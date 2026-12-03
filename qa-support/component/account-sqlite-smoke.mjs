import {readFileSync as read,readdirSync} from 'node:fs'; import {DatabaseSync} from 'node:sqlite'; import assert from 'node:assert/strict'; import vm from 'node:vm'; import {webcrypto,randomUUID} from 'node:crypto';
import {seedMember,sessionCookie} from '../session-fixture.mjs';
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys = ON;');for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(read('drizzle/'+f,'utf8'));
const ctx=vm.createContext({crypto:webcrypto,Request,Response,URL,TextDecoder,TextEncoder,Date,ArrayBuffer,File,btoa,atob});
vm.runInContext(['auth','api','members','positions'].map(n=>read('worker/'+n+'.mjs','utf8')).join('\n').replace(/export (async )?function/g,'$1function'),ctx);
const env={DB:{prepare(sql){const q=db.prepare(sql);return{bind(...args){return{execute(){return{results:q.all(...args)}},async first(){return q.get(...args)||null},async all(){return this.execute()},async run(){return q.run(...args)}}}}}}};
// Like D1: the statements run in order in one transaction, all or none. Synchronous, so batches never interleave.
env.DB.batch=async items=>{db.exec('BEGIN');try{const out=items.map(x=>x.execute());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}};
// People are real rows with real sessions; a key with no row has no session. Identity is the session cookie alone.
const ids={},cookies={};
async function person(key,role,status='active'){ids[key]=randomUUID();seedMember(db,{id:ids[key],subject:'subject-'+key,name:key,email:key+'@example.invalid',role,status});cookies[key]=await sessionCookie(db,ids[key]);return ids[key]}
async function call(key,path='session',method='GET',body,extra={}) {
  const h={...(cookies[key]?{cookie:cookies[key]}:{}),...extra};
  if(body!==undefined)h['Content-Type']='application/json';
  const res=await (path.startsWith('positions')?ctx.positionsRequest:ctx.accountRequest)(new Request('https://mitzvah.test/api/account/'+path,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  assert.match(res.headers.get('cache-control'),/no-store/);return[res.status,await res.json()];
}
function equal(result,status,error){assert.equal(result[0],status,JSON.stringify(result));if(error)assert.equal(result[1].error,error)}
await person('initial','admin');await person('b','driver');await person('reader','driver');await person('coordinator',null,'pending');
equal(await call(''),401);const signedIn=await call('initial');equal(signedIn,200);assert.equal(signedIn[1].account.status,'active');assert.equal(signedIn[1].account.subject,'subject-initial');
equal(await call('ghost','members'),401);equal(await call('b','members'),403);
const owner=signedIn[1].account, edit=(by,target,status,role,version=target.version)=>call(by,'members','PATCH',{id:target.id,version,status,...(role?{role}:{})});
equal(await edit('initial',owner,'active','driver'),409,'last_admin');equal(await edit('initial',owner,'revoked'),409,'last_admin');
equal(await call('initial','request','POST',{}),404);
const other=(await call('b'))[1].account;
// Cross-origin writes with a valid admin session are refused before anything is read or written.
const before=db.prepare('SELECT status,role,version FROM account_members WHERE id=?').get(other.id);
for(const extra of [{origin:'https://elsewhere.test'},{'Sec-Fetch-Site':'cross-site'}]){equal(await call('initial','members','PATCH',{id:other.id,version:other.version,status:'active',role:'driver'},extra),403,'origin_mismatch');assert.deepEqual({...db.prepare('SELECT status,role,version FROM account_members WHERE id=?').get(other.id)},{...before})}

assert.equal((await call('initial','members'))[1].members.some(p=>'subject' in p),false);
equal(await edit('b',other,'active','admin'),403);
const approve=await edit('initial',other,'active','driver');equal(approve,200);const driver=approve[1].member;
equal(await edit('initial',other,'active','admin'),409,'stale_version');
equal(await call('b','members'),403);
const next=await edit('initial',driver,'active','admin');equal(next,200);const secondAdmin=next[1].member;
const paired=await Promise.all([edit('initial',owner,'active','organiser'),edit('b',secondAdmin,'revoked')]);
assert.deepEqual(paired.map(x=>x[0]).sort(),[200,409]);assert.equal(db.prepare("select count(*) as n from account_members where role='admin' and status='active'").get().n,1);
const remaining=db.prepare("SELECT subject,id,version FROM account_members WHERE role='admin' AND status='active'").get();
if(remaining.subject==='subject-b'){const first=(await call('initial'))[1].account;equal(await edit('b',first,'revoked'),200);}
// A revoked member is refused at once with the cookie they already hold.
const [survivor,gone]=remaining.subject==='subject-b'?['b','initial']:['initial','b'];
equal(await call(gone),401);equal(await call(gone,'members'),401);equal(await call(survivor),200);
const env2={...env,DB:{prepare(){throw Error('D1 unavailable')}}};const fail=await ctx.accountRequest(new Request('https://test/api/account/session',{headers:{cookie:cookies.b}}),env2);assert.equal(fail.status,503);
// The batch adapter is atomic like D1's: a failing statement rolls back the statements before it, and it can be used again.
{const was=db.prepare('SELECT name FROM account_members WHERE id=?').get(ids.b).name;
 await assert.rejects(env.DB.batch([env.DB.prepare('UPDATE account_members SET name=? WHERE id=?').bind('changed',ids.b),env.DB.prepare('INSERT INTO account_members(id,subject,name,email,status,role) SELECT id,subject,name,email,status,role FROM account_members WHERE id=?').bind(ids.b)])); // duplicate key
 assert.equal(db.prepare('SELECT name FROM account_members WHERE id=?').get(ids.b).name,was,'the earlier update was rolled back');
 const ok=await env.DB.batch([env.DB.prepare('UPDATE account_members SET name=? WHERE id=?').bind(was,ids.b)]);assert.equal(ok.length,1)}
console.log('Passed identity by session only, role gates, stale changes, last-admin, revoked member refused at once, private response, D1 failure.');
const admin='newfirst';await person(admin,'admin');
const bundle=await call(admin,'positions');equal(bundle,200);assert.equal(bundle[1].features.length,39);assert.deepEqual(bundle[1].positions.map(x=>x.id),['admin','organiser','driver','bochur']);
equal(await call('reader','positions'),403);
equal(await call(admin,'positions','POST',{name:'Ａdmin',baseRole:'driver'}),409,'reserved_position_name');
equal(await call(admin,'positions','POST',{name:'Understudy',baseRole:'admin'}),400);
equal(await call(admin,'positions','POST',{name:'Runner',baseRole:'driver',grants:{roleAdmin:'write:fleet'}}),400,'invalid_grants');equal(await call(admin,'positions','POST',{name:'Runner',baseRole:'driver',grants:{extra:'read:own'}}),400);
const custom=(await call(admin,'positions','POST',{name:'Stock lead',baseRole:'organiser',tank:'t1',grants:{stock:'write:assigned',expenses:'none'}}));equal(custom,400);
const cresult=await call(admin,'positions','POST',{name:'Stock lead',baseRole:'organiser',tank:'t1',grants:{stock:'write:assigned',claims:'read:own'}});equal(cresult,201);
const customPos=cresult[1].position;assert.equal(customPos.builtin,false);assert.equal(customPos.grants.approveExpense,'none');assert.equal(customPos.baseRole,'organiser');
equal(await call(admin,'positions','POST',{name:'STOCK Lead',baseRole:'bochur'}),409,'duplicate_position_name');
const applicant={id:ids.coordinator};// a pending member whose session was made before approval
const assignment=await call(admin,'members','PATCH',{id:applicant.id,version:1,positionId:customPos.id,status:'active'});equal(assignment,200);
let account=(await call('coordinator'))[1].account;assert.equal(account.role,'organiser');assert.equal(account.positionId,customPos.id);assert.equal(account.positionName,'Stock lead');assert.equal(account.tank,'t1');
assert.equal(ctx.positionAllows(account,'stock','write',{tankId:'t1',assignedIds:[account.id]}),true);
assert.equal(ctx.positionAllows(account,'stock','write',{tankId:'t2',assignedIds:[account.id]}),false);
assert.equal(ctx.positionAllows(account,'claims','read',{ownerId:account.id,tankScoped:false}),true);
assert.equal(ctx.positionAllows(account,'roleAdmin','write',{}),false);
assert.equal(ctx.positionAllows(account,'stock','write',{tankId:'t1',assignedIds:[]}),false);
equal(await call('coordinator','positions'),403);equal(await call(admin,'positions/admin','PATCH',{version:1,name:'Else'}),403,'fixed_admin');
equal(await call(admin,'positions/'+customPos.id,'PATCH',{version:1,name:'Volunteer lead',grants:{stock:'read:fleet'}}),200);
equal(await call(admin,'positions/'+customPos.id,'PATCH',{version:1,name:'stale'}),409,'stale_version');
equal(await call(admin,'positions/'+customPos.id,'PATCH',{version:2,baseRole:'bochur'}),400,'invalid_base_role');
account=(await call('coordinator'))[1].account;assert.equal(account.positionName,'Volunteer lead');assert.equal(account.effectiveGrants.stock,'read:fleet');assert.equal(ctx.positionAllows(account,'stock','write',{tankId:'t1'}),false);
equal(await call(admin,'positions/driver','PATCH',{version:1,name:'Licensed driver'}),200);
const transferred=await call(admin,'members','PATCH',{id:applicant.id,version:2,positionId:'driver',status:'active'});equal(transferred,200);assert.equal(transferred[1].member.role,'driver');assert.equal(transferred[1].member.positionName,'Licensed driver');
db.prepare('UPDATE account_members SET profile_name=? WHERE id=?').run('Form name',applicant.id);
assert.equal((await call('coordinator'))[1].account.name,'Form name');
equal(await call(admin,'members','PATCH',{id:applicant.id,version:3,positionId:customPos.id,role:'admin',status:'active'}),400);
console.log('Passed 39-feature catalog, proposed levels/scopes and tank enforcement, custom and default positions, reassignment, rename/versioning, Unicode reserved names, restricted admin, display-name retention.');
const protectedMember=JSON.stringify(db.prepare('SELECT * FROM account_members ORDER BY subject').all());
db.prepare("DELETE FROM account_positions WHERE id='bochur'").run();
const repaired=await Promise.all(Array.from({length:12},()=>ctx.resolveAccountPosition(env,'bochur')));
assert.ok(repaired.every(p=>p && p.name==='Bochur'));
assert.equal(db.prepare("SELECT count(*) AS n FROM account_positions WHERE builtin=1").get().n,4);
assert.equal((await ctx.resolveAccountPosition(env,'driver')).name,'Licensed driver');
assert.equal((await ctx.resolveAccountPosition(env,customPos.id)).name,'Volunteer lead');
assert.equal(protectedMember,JSON.stringify(db.prepare('SELECT * FROM account_members ORDER BY subject').all()));
console.log('12 concurrent runtime initialisations repaired a missing default with no changes to renamed defaults, custom positions or memberships.');
