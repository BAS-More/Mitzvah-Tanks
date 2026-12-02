import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {root,startRuntime,receiptFixture} from './runtime.mjs';
const parentHTML=fs.readFileSync(root+'/scripts/tour/tour.template.html','utf8');
const stored=new Map();const windowTarget={};
const q={frame:{contentWindow:windowTarget},who:{d1:'driver',b1:'bochur'},localStorage:{getItem:key=>stored.get(key),setItem:(k,v)=>stored.set(k,v)},addEventListener(type,fn){q.handler=fn;}};
const code=parentHTML.match(/addEventListener\('message',event=>\{[\s\S]*?tour-practice-repayment[\s\S]*?port\.close\(\);\s*\}\);/);
if(!code)throw Error('Unexpected guide preference handler source');
vm.runInNewContext(code[0],q);
function open(id){
  const r=startRuntime();r.ctx.location.href='about:srcdoc';r.ctx.parent={postMessage(data,origin,ports){q.handler({data,source:windowTarget,ports});}};
  r.setPerson(id);return r;
}
const img=await receiptFixture();
const app=open('d1');await app.call('opNewClaim');
assert.match(app.ui.html,/name="rbBsb"/);const f=app.ui.form;
const fields={rbMethod:'bank',rbAccountName:'Daniel Stein',rbBsb:'000000',rbAccount:'00000000',rbInstructions:'',rbVersion:'',amount:'10.23',note:'Practice only',merchant:'Demo shop',category:'Stock',tank:'t1'};
f.fields=fields;f.elements.receiptLibrary.files=[img];f.elements.receiptLibrary.form=f;app.call('expenseChoosePhoto',f.elements.receiptLibrary);
await app.call('opSubmitClaim',f);
assert.equal(app.state().expenses.at(-1).status,'Receipt submitted',app.ui.message);
assert.match(app.call('expensePhotoPreview',app.state().expenses.at(-1)),/<img /);
const reopen=open('d1');await reopen.call('opNewClaim');assert.match(reopen.ui.html,/Saved repayment method/);assert.doesNotMatch(reopen.ui.html,/name="rbBsb"/);
const other=open('b1');await other.call('opNewClaim');assert.match(other.ui.html,/name="rbBsb"/);
console.log('Guide bank preference survives new session for Daniel via actual parent-frame message handler and isolated browser-storage adapter, with an independent blank profile for another person. Practice image is viewable.');
