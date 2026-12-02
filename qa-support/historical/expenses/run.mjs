import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {root,startRuntime,form,receiptFixture} from './runtime.mjs';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const sourceRoot=process.env.MT_APP_ROOT || process.cwd();
const {default:Worker}=await import(pathToFileURL(join(sourceRoot,'dist/server/index.js')));
const db=new DatabaseSync(':memory:');
db.exec(fs.readFileSync(root+'/drizzle/0000_private_demo.sql','utf8'));
const data=new Map();
const bucket={
 async put(key,body,opts={}){
  const old=data.get(key);if((opts.onlyIf?.etagMatches&&old?.etag!==opts.onlyIf.etagMatches)||(opts.onlyIf?.etagDoesNotMatch==='*'&&old))return null;
  const bytes=Buffer.from(body instanceof ArrayBuffer?new Uint8Array(body):body);
  const item={bytes,size:bytes.length,etag:randomUUID(),customMetadata:opts.customMetadata||{},httpMetadata:opts.httpMetadata||{}};
  data.set(key,item);return item;
 },
 async get(key){const r=data.get(key);if(!r)return null;return {...r,body:r.bytes,json:async()=>JSON.parse(r.bytes),text:async()=>r.bytes.toString()};},
 async head(key){return data.get(key)||null;},async delete(key){data.delete(key);}
};
const members={};for(const id of ['a1','a2','b1','d1','b2'])members['demo-'+id]={personId:id,finance:['a1','a2'].includes(id)};
const env={DB:{prepare(query){let args=[];return {bind(...a){args=a;return this},async first(){return db.prepare(query).get(...args)||null}}}},BUCKET:bucket,REIMBURSEMENT_MEMBERS:JSON.stringify(members)};
const lastReq=new Map();
async function request(id,path,init={}){
 const headers=new Headers(init.headers);headers.set('oai-authenticated-user-id','demo-'+id);
 const req=new Request(new URL(path,'https://fixture.invalid'),{...init,headers});
 if(path==='/api/expense-receipt'&&init.method==='POST')lastReq.set(id,req.clone());
 return Worker.fetch(req,env);
}
async function user(id){
 const app=startRuntime({practice:false,transport:(path,init)=>request(id,path,init)});
 const state=await (await request(id,'/api/demo')).json();
 if(!state.state){const r=await request(id,'/api/demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:0,state:app.state()})});assert.equal(r.status,200);app.run('rev=1');}
 else{app.ctx.restore=state;app.run('S=restore.state;rev=restore.version');}
 app.setPerson(id);return app;
}
function fill(f,fields,file){
 f.fields=fields;
 for(const [key,value]of Object.entries(fields))f.elements[key]={name:key,value};
 f.elements.receiptLibrary.files=Array.isArray(file)?file:file?[file]:[];return f;
}
function choose(app,f,files,input='receiptLibrary'){
 const control=f.elements[input];control.form=f;control.files=files;app.call('expenseChoosePhoto',control);
}
const img=await receiptFixture();
const second=await receiptFixture('Second practice receipt');
const bank={rbMethod:'bank',rbAccountName:'Smoke Fictional',rbBsb:'000000',rbAccount:'00000000',rbVersion:'',rbInstructions:'Synthetic fixture only'};
const summary={merchant:'Example Supplies',note:'Batteries for equipment',amount:'15.65',tank:'t1',category:'Equipment'};
const raw=()=>JSON.parse(db.prepare('SELECT payload FROM demo_workspace WHERE id=1').get().payload);
const result=[];
async function submit(id,initial=true){
 const app=await user(id);
 assert.match(app.call('viewExpenses'),/Claim reimbursement/);
 await app.call('opNewClaim');assert.equal(app.ui.title,'Claim reimbursement',app.ui.message);
 if(initial)assert.match(app.ui.html,/name="rbBsb"/);
 else {assert.match(app.ui.html,/Saved repayment method/);assert.doesNotMatch(app.ui.html,/name="rbBsb"/);}
 const f=fill(app.ui.form,{...summary,...(initial?bank:{})},[img,second]);
 choose(app,f,[img],'receiptCamera');choose(app,f,[second]);assert.equal(app.call('expensePhotoFile',f).length,2);assert.match(f.selectedList.innerHTML,/Remove photo 2/);
 const n=app.state().expenses.length;
 await Promise.all([app.call('opSubmitClaim',f),app.call('opSubmitClaim',f)]);
 assert.equal(app.state().expenses.length,n+1,app.ui.message);
 const x=app.state().expenses.at(-1);
 assert.equal(x.who,id);assert.equal(x.amount,15.65);assert.equal(x.status,'Receipt submitted');assert.ok(x.receipt.photo.id);assert.equal(x.receipt.photos.length,2);assert.equal(new Set(x.receipt.photos.map(p=>p.id)).size,2);
 assert.equal(x.reimbursement.practice,false);assert.equal(x.reimbursement.accountLast4,'0000');
 assert.doesNotMatch(JSON.stringify(raw()),/Smoke Fictional|00000000|Synthetic fixture only/);
 const replay=await Worker.fetch(lastReq.get(id).clone(),env);assert.equal(replay.status,200);
 assert.equal(raw().expenses.length,n+1);
 const url='/api/expense-receipt?claim='+x.id+'&id='+x.receipt.photo.id;
 const photo=await request(id,url);assert.equal(photo.status,200);const b=Buffer.from(await photo.arrayBuffer());assert.equal(b.readUInt16BE(),0xffd8);assert.ok(b.length>1000);
 const claimNote=form({note:'Please check the receipt for batteries.'});claimNote.dataset.opId=x.id;app.call('opSaveClaimNote',claimNote);await app.run('saving');assert.equal(raw().expenses.at(-1).claimNotes[0].by,id);
 const secondUrl='/api/expense-receipt?claim='+x.id+'&id='+x.receipt.photos[1].id;
 const secondPhoto=await request(id,secondUrl);assert.equal(secondPhoto.status,200);assert.notDeepEqual(Buffer.from(await secondPhoto.arrayBuffer()),b);
 result.push('submitted '+id+' '+(initial?'first':'repeat')+' claim with two distinct real PNGs converted and stored as JPEGs, combined total counted once, replay/double click deduplicated');
 return {x,url,secondUrl};
}
const first=await submit('d1');const again=await submit('d1',false);
assert.equal(first.x.reimbursement.profileRef,again.x.reimbursement.profileRef);
const other=await submit('b1');assert.notEqual(other.x.reimbursement.profileRef,first.x.reimbursement.profileRef);
for(const id of ['a1','a2'])await submit(id);
const add=await user('d1');add.call('opMoreReceipts',first.x.id);const fa=add.ui.form;
const third=await receiptFixture('Receipt added after submission');choose(add,fa,[third]);const nBeforeAppend=raw().expenses.length;await add.call('opAppendReceipts',fa);
const appended=raw().expenses.find(row=>row.id===first.x.id);assert.equal(appended.receipt.photos.length,3,add.ui.message);assert.equal(appended.amount,15.65);assert.equal(raw().expenses.length,nBeforeAppend);
assert.equal((await Worker.fetch(lastReq.get('d1').clone(),env)).status,200);assert.equal(raw().expenses.find(row=>row.id===first.x.id).receipt.photos.length,3);
result.push('appended third distinct image to existing claim, retried same append, preserved the three photos and single claim amount');
const reviewer=await user('a2');reviewer.call('opReviewClaim',first.x.id);
assert.match(reviewer.ui.html,/Example Supplies/);assert.equal((reviewer.ui.html.match(/<img /g)||[]).length,3);assert.match(reviewer.ui.html,/Approve expense/);
assert.equal((await request('a2',first.url)).status,200);
assert.equal((await request('a2',first.secondUrl)).status,200);assert.equal((await request('b2',first.url)).status,404);
assert.equal((await request('b2',first.secondUrl)).status,404);
await reviewer.call('rbOpenPaymentDetails',first.x);assert.match(reviewer.ui.html,/Smoke Fictional/);
const note=form({note:'Receipt matches claim.'});note.dataset.opId=first.x.id;reviewer.call('opSaveClaimNote',note);await reviewer.run('saving');
reviewer.call('opApprove',first.x.id);await reviewer.run('saving');
reviewer.call('opPay',first.x.id);assert.match(reviewer.ui.html,/15.65/);const paid=fill(reviewer.ui.form,{method:'bank',reference:'TEST-PAYMENT'});
reviewer.call('opRecordReimbursement',paid);await reviewer.run('saving');
const final=raw().expenses.find(x=>x.id===first.x.id);assert.equal(final.payment.amount,15.65);assert.equal(final.status,'Paid');assert.equal(final.payment.by,'a2');assert.equal(final.claimNotes.length,2);
reviewer.call('opRecordReimbursement',paid);await reviewer.run('saving');assert.equal(raw().expenses.find(x=>x.id===first.x.id).payment.at,final.payment.at);
assert.match(reviewer.call('viewExpenses'),/Paid<\/small><h3>\$15\.65<\/h3>/);
const isolated=await user('b2');isolated.ui.title='';isolated.call('opReviewClaim',first.x.id);assert.equal(isolated.ui.title,'');
result.push('separate linked finance identity reviewed original receipt/photo and private profile, added review note, approved and recorded payment; unrelated participant blocked');
const invalid=await user('d1');await invalid.call('opNewClaim');const formBad=invalid.ui.form;const count=raw().expenses.length;
for(const [amount,file]of [['0',img],['-1',img],['2',null],['3',new File(['just text'],'bad.txt',{type:'text/plain'})],['4',new File(['invalid jpeg'],'bad.jpg',{type:'image/jpeg'})],['5',[img,new File(['invalid jpeg'],'bad.jpg',{type:'image/jpeg'})]],['6',Array(9).fill(img)]]){
 while(invalid.call('expensePhotoFile',formBad).length)invalid.call('expenseRemovePhoto',formBad,0);
 fill(formBad,{...summary,amount},file);if(file)choose(invalid,formBad,Array.isArray(file)?file:[file]);if(amount==='6')assert.match(invalid.ui.message,/eight/);await invalid.call('opSubmitClaim',formBad);assert.equal(raw().expenses.length,count);assert.equal(formBad.button.disabled,false);
}
result.push('zero/negative amount, absent, non-image, undecodable, mixed valid+invalid, and nine images rejected without record; one-by-one selection and removal exercised');
const old=await user('a2');old.call('opPreapprove','x1');await old.run('saving');
const oldForm=form({amount:'68',merchant:'Practice merchant',reference:'DEMO-001'});oldForm.dataset.opId='x1';await old.call('opSaveReceipt',oldForm);await old.run('saving');old.call('opApprove','x1');await old.run('saving');assert.equal(raw().expenses.find(z=>z.id==='x1').status,'Approved');
result.push('existing pre-approval and legacy sample receipt path passed');
const legacy=raw();const legacyRow=legacy.expenses.find(z=>z.id===again.x.id);
delete legacyRow.receipt.photos;
db.prepare('UPDATE demo_workspace SET payload=? WHERE id=1').run(JSON.stringify(legacy));
const migrated=await user('a2');migrated.call('opSeeReceipt',again.x.id);
assert.equal((migrated.ui.html.match(/<img /g)||[]).length,1);assert.equal((await request('a2',again.url)).status,200);result.push('legacy single-photo claim opened in finance and loaded the original JPEG from object storage');
console.log(JSON.stringify({passed:result.length,verified:result,claimsInSyntheticDatabase:raw().expenses.length},null,2));
