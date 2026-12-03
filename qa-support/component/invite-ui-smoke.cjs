const fs=require('node:fs'), assert=require('node:assert/strict'), {JSDOM}=require('jsdom');
const dir=(process.env.MT_APP_ROOT || process.cwd()) + '/';
const html=fs.readFileSync(dir+'app/account.html','utf8').replace('/*__ACCOUNT_SIGN_IN__*/',fs.existsSync(dir+'app/account-sign-in.js')?fs.readFileSync(dir+'app/account-sign-in.js','utf8'):'').replace('/*__ACCOUNT_INVITES__*/',fs.readFileSync(dir+'app/account-invites.js','utf8')).replace('/*__ACCOUNT_RECOVERY__*/',()=>fs.readFileSync(dir+'app/account-recovery.js','utf8')).replace('/*__MOBILE_INSTALL__*/','function mobileInstallButton(){return ""}').replace('/*__ACCOUNT_POSITIONS__*/','function positionSettingsRoute(){return false}function forgetAccountPositions(){}function adminSectionNav(){return ""}').replace(/loadSession\(\);\s*<\/script>/,'</script>');
// A window closed while a page request is still in flight rejects later with a missing document. Close it only once the page has stopped
// changing (several event-loop turns with no DOM change); if it never settles, that is a failure, not a reason to close anyway.
const shut=async(w,quiet=6,limit=3000)=>{
  let still=0;const watch=new w.MutationObserver(()=>{still=0});
  watch.observe(w.document,{subtree:true,childList:true,characterData:true,attributes:true});
  const began=Date.now();
  while(still<quiet){
    if(Date.now()-began>limit){watch.disconnect();throw new Error('the page did not settle before it was closed')}
    await new Promise(r=>setTimeout(r,0));still++;
  }
  watch.disconnect();w.close();
};
// A failing run must end now: jsdom timers can keep the process alive after an assertion fails.
setTimeout(()=>{console.error('invite-ui-smoke: timed out');process.exit(1)},120000).unref();
const interactive=(w,type,target)=>target.dispatchEvent(new w.Event(type,{bubbles:true,cancelable:true}));const pause=()=>new Promise(r=>setTimeout(r,10));
(async()=>{
const dom=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'});const w=dom.window;
const options=[{id:'driver',name:'Driver',baseRole:'driver'},{id:'cust-1',name:'Stock lead',baseRole:'organiser'}], records=[],calls=[];
w.fetch=async function(path,o){calls.push([path,o]);if(path==='/api/account/positions')return Response.json({positions:options});if(path==='/api/invites'&&o.method==='POST'){const b=JSON.parse(o.body),id='sample-'+records.length; const item={...b,id,status:'pending',expiresAt:'2026-12-31T22:00:00.000Z'};records.unshift(item);return Response.json({invite:item,token:(id==='sample-0'?'a':'b').repeat(43)}, {status:201})}if(path.endsWith('/revoke')){records.find(x=>x.id===path.split('/')[3]).status='revoked';return Response.json({invite:records[0]})}return Response.json({invites:[...records]})};
w.eval("account={id:'a',role:'admin',status:'active',positionId:'admin'}");await w.accountInviteAdmin();
assert.equal(w.document.querySelectorAll('[data-invite-row]').length,1);
w.document.querySelector('[data-add-invite-row]').click();let rows=w.document.querySelectorAll('[data-invite-row]');
const record=(i,key,val)=>{const input=rows[i].querySelector('[name="'+key+'"]');input.value=val;interactive(w,'input',input)};
record(0,'email','first@example.invalid');record(0,'name','First');record(0,'positionId','driver');record(1,'email','FIRST@example.invalid');record(1,'name','Second');record(1,'positionId','cust-1');
await w.inviteCreateLinks(w.document.querySelector('#invite-create'));assert.equal(records.length,0);assert.match(w.document.querySelector('#invite-recipients').textContent,/more than once/);
rows=w.document.querySelectorAll('[data-invite-row]');record(1,'email','second@example.invalid');
await w.inviteCreateLinks(w.document.querySelector('#invite-create'));assert.equal(records.length,2);assert.equal(records[0].role,'organiser');assert.equal(records[0].name,'Second');assert.equal(records[1].positionId,'driver');
const domRows=w.document.querySelectorAll('[data-invite-id]');let copy;Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async x=>copy=x}});
await w.inviteHistoryAction(domRows[0].querySelector('[data-invite-copy]'));assert.equal(copy,'https://example.test/join#invite='+'b'.repeat(43));let draft='';w.open=url=>draft=url;
await w.inviteHistoryAction(domRows[0].querySelector('[data-invite-whatsapp]'));assert.match(decodeURIComponent(draft),/second@example.invalid/);assert.doesNotMatch(decodeURIComponent(draft),/first@example.invalid/);
w.confirm=()=>true;await w.inviteHistoryAction(domRows[0].querySelector('[data-invite-revoke]'));assert.equal(records[0].status,'revoked');assert.equal(w.document.querySelectorAll('[data-invite-share]').length,0);assert.equal(w.document.querySelectorAll('[data-invite-copy]').length,1);await shut(w);
const t='a'.repeat(43),join=new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'});const j=join.window;
j.accountInviteJoin(null);assert.equal(j.location.hash,'#invite='+t);assert.equal(j.sessionStorage.getItem('mitzvah-pending-member-invite'),t);
assert.doesNotMatch(j.document.body.textContent,/chatgpt/i);assert.equal(j.document.querySelectorAll('a[href*="signin-with"]').length,0);
const startForm=j.document.querySelector('#signin-start');assert.ok(startForm,'invite join shows the sign-in form');
const seen=[];startForm.elements.contact.value='0412 345 678';
j.fetch=async(path,o)=>{seen.push([path,o&&o.body?JSON.parse(o.body):null]);return Response.json({sent:true},{status:202})};
await j.accountSignInStart(startForm);assert.deepEqual(seen,[['/api/auth/start',{contact:'0412 345 678',inviteToken:t}]]);assert.ok(seen.every(([p])=>!p.includes(t)),'token is never in a URL');
assert.equal(j.sessionStorage.getItem('mitzvah-pending-member-invite'),t);assert.equal(j.location.hash,'#invite='+t);
const codeForm=j.document.querySelector('#signin-verify');assert.ok(codeForm);assert.equal(codeForm.elements.code.getAttribute('autocomplete'),'one-time-code');assert.equal(codeForm.elements.code.getAttribute('inputmode'),'numeric');
codeForm.elements.code.value='123 456';seen.length=0;j.fetch=async(path,o)=>{seen.push([path,JSON.parse(o.body)]);return Response.json({verified:true})};
await j.accountSignInVerify(codeForm);await pause();assert.deepEqual(seen.slice(0,1),[['/api/auth/verify',{code:'123 456'}]]);
const nameForm=j.document.querySelector('#invite-redeem');assert.ok(nameForm,'a verified invite asks for the display name');assert.equal(j.sessionStorage.getItem('mitzvah-pending-member-invite'),t);
nameForm.elements.name.value='New Person';seen.length=0;j.fetch=async(path,o)=>{seen.push([path,JSON.parse(o.body)]);return Response.json({account:{status:'active'}})};
await j.inviteRedeem(nameForm);assert.deepEqual(seen,[['/api/invites/redeem',{token:t,name:'New Person'}]]);
assert.equal(j.sessionStorage.getItem('mitzvah-pending-member-invite'),null,'a finished invitation forgets its token');j.sessionStorage.setItem('mitzvah-pending-member-invite',t);
j.history.replaceState(null,'','/join');
j.fetch=async(path,o)=>{assert.equal(path,'/api/invites/preview');assert.equal(JSON.parse(o.body).token,t);return Response.json({invite:{positionName:'Stock lead',name:'Invited Name',email:'other@example.invalid'}})};
await j.accountInviteJoin({name:'Example',email:'other@example.invalid'});assert.match(j.document.querySelector('main').textContent,/Stock lead/);const f=j.document.querySelector('#invite-redeem');assert.ok(f);assert.equal(f.elements.name.value,'Example');assert.equal(f.querySelector('button[type=submit]').textContent,'Finish setup');
let send;j.fetch=async(path,o)=>{send=JSON.parse(o.body);return Response.json({error:'wrong_account'},{status:403})};await j.inviteRedeem(f);assert.deepEqual(send,{token:t,name:'Example'});assert.match(j.document.querySelector('#invite-status').textContent,/different account/);
assert.equal(j.document.querySelectorAll('select').length,0);
await j.accountInviteJoin({name:'Wrong',email:'wrong@example.invalid'});assert.equal(j.document.querySelector('#invite-redeem'),null);assert.match(j.document.querySelector('#invite-notice').textContent,/different account/);assert.equal(j.document.querySelector('#invite-status'),null,'a message known at draw time is plain text, not a live region');assert.equal(j.document.activeElement,j.document.querySelector('#invite-notice'),'focus lands on the message');
j.fetch=async()=>Response.json({error:'invite_expired'},{status:410});await j.accountInviteJoin({name:'Any',email:'other@example.invalid'});assert.match(j.document.querySelector('#invite-notice').textContent,/expired/);
j.fetch=async()=>Response.json({invite:{positionName:'Driver',name:'Fictional Recipient',email:'other@example.invalid'}});
await j.accountInviteJoin({name:'other@example.invalid',email:'other@example.invalid'});assert.equal(j.document.querySelector('#invite-redeem').elements.name.value,'Fictional Recipient');
// Item 12: after the code, a new invitee sees the position and name from the preview; a redeem 401 explains itself.
{const k=new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;k.accountInviteJoin(null);
 const seenK=[];k.fetch=async(path,o)=>{seenK.push(path);return path==='/api/invites/preview'?Response.json({invite:{positionName:'Stock lead',name:'Invited Name',phone:'61412345678'}}):Response.json({verified:true})};
 const start=k.document.querySelector('#signin-start');start.elements.contact.value='0412 345 678';await k.accountSignInStart(start);
 const verify=k.document.querySelector('#signin-verify');verify.elements.code.value='123456';await k.accountSignInVerify(verify);await pause();
 assert.ok(seenK.includes('/api/invites/preview'),'preview is read after the code');
 assert.match(k.document.querySelector('main').textContent,/Stock lead/);const nf=k.document.querySelector('#invite-redeem');assert.equal(nf.elements.name.value,'Invited Name');assert.ok(nf.querySelector('[data-signin-switch]'),'a way to use a different account is on this form');
 k.fetch=async()=>Response.json({error:'unauthenticated'},{status:401});await k.inviteRedeem(nf);await pause();
 assert.ok(k.document.querySelector('#signin-start'),'sign-in is shown again');assert.match(k.document.querySelector('#signin-notice').textContent,/sign-in ended/i);assert.equal(k.document.querySelector('#signin-status').textContent,'','the live region starts empty');assert.equal(k.document.activeElement,k.document.querySelector('#signin-notice'),'focus lands on the message');assert.equal(k.document.querySelector('[role=alert]'),null,'not an alert as well');await shut(k);}
// Item 3: an explicit #invite beats a contact link left in this tab; ordinary sign-in forgets it; the link page has a way out.
const linkTok='L'.repeat(43), linkKey='mitzvah-pending-contact-link';
{const seed=u=>new JSDOM(html,{url:u,runScripts:'dangerously',beforeParse(win){win.sessionStorage.setItem(linkKey,linkTok)}}).window;
 const m=seed('https://example.test/join#invite='+t);const calls2=[];m.fetch=async(path,o)=>{calls2.push([path,JSON.parse(o.body)]);return Response.json({sent:true},{status:202})};
 await m.accountInviteJoin(null);const f2=m.document.querySelector('#signin-start');f2.elements.contact.value='0412 345 678';await m.accountSignInStart(f2);
 assert.deepEqual(calls2.filter(c=>c[0]!=='/api/auth/options'),[['/api/auth/start',{contact:'0412 345 678',inviteToken:t}]],'the invitation, not the stale contact link, is used');assert.equal(m.sessionStorage.getItem(linkKey),null,'the stale link is forgotten');await shut(m);
 const o=seed('https://example.test/');o.accountSignInRender();assert.equal(o.sessionStorage.getItem(linkKey),null,'ordinary sign-in forgets a stale link');await shut(o);
 const l=seed('https://example.test/join');assert.equal(l.accountSignInLinkPage(),true);assert.ok(l.document.querySelector('[data-signin-usual]'),'the link page has a way out');
 l.document.querySelector('[data-signin-usual]').click();assert.equal(l.sessionStorage.getItem(linkKey),null,'the way out forgets the link');await shut(l);}
// Item 7: phone and email invitations; never the word null; the contacts are shown.
{const a=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'}).window;const recs=[],posted=[];
 a.fetch=async(path,o)=>{if(path==='/api/account/positions')return Response.json({positions:[{id:'driver',name:'Driver',baseRole:'driver'},{id:'admin',name:'Admin',baseRole:'admin'}]});
  if(path==='/api/invites'&&o.method==='POST'){const b=JSON.parse(o.body);posted.push(b);const item={id:'p'+recs.length,email:b.email??null,phone:b.phone?'61'+b.phone.replace(/\D/g,'').slice(1):null,name:b.name,role:b.role,positionId:b.positionId,status:'pending',expiresAt:'2026-12-31T22:00:00.000Z'};recs.unshift(item);return Response.json({invite:item,token:'c'.repeat(43)},{status:201})}
  return Response.json({invites:[...recs]})};
 a.eval("account={id:'a',role:'admin',status:'active',positionId:'admin'}");await a.accountInviteAdmin();
 const set=(n,v)=>{const i=a.document.querySelector('[data-invite-row] [name="'+n+'"]');i.value=v;interactive(a,'input',i)};
 set('positionId','admin');set('email','boss@example.invalid');await a.inviteCreateLinks(a.document.querySelector('#invite-create'));
 assert.equal(posted.length,0);assert.match(a.document.querySelector('#invite-recipients').textContent,/both a phone number and an email/);
 set('positionId','driver');set('email','');set('phone','');await a.inviteCreateLinks(a.document.querySelector('#invite-create'));assert.equal(posted.length,0);assert.match(a.document.querySelector('#invite-recipients').textContent,/phone number, an email address, or both/);
 set('phone','0412 345 678');set('name','Phone Person');await a.inviteCreateLinks(a.document.querySelector('#invite-create'));
 assert.deepEqual(posted,[{name:'Phone Person',role:'driver',positionId:'driver',phone:'0412 345 678'}],'only the contact given is sent');
 const shown=a.document.querySelector('#invite-history').textContent;assert.doesNotMatch(shown,/null|undefined/);assert.match(shown,/\+61412345678/);
 assert.equal(a.document.querySelectorAll('[data-invite-email]').length,0,'no email draft for a phone-only invitation');
 let wa='';a.open=u=>wa=u;await a.inviteHistoryAction(a.document.querySelector('[data-invite-whatsapp]'));assert.match(wa,/^https:\/\/wa\.me\/61412345678\?text=/);assert.doesNotMatch(decodeURIComponent(wa),/null/);assert.match(decodeURIComponent(wa),/\+61412345678/);
 assert.match(a.accountInviteError({message:'both_contacts_required'}),/both/);assert.match(a.accountInviteError({message:'invalid_phone'}),/phone/);await shut(a);}
// A history refresh leaves the recipient form alone while the positions are unchanged; a changed list keeps the place and the value.
{const q=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'}).window;let opts=[{id:'driver',name:'Driver',baseRole:'driver'}];
 q.fetch=async path=>path==='/api/account/positions'?Response.json({positions:opts}):Response.json({invites:[]});
 q.eval("account={id:'a',role:'admin',status:'active',positionId:'admin'}");await q.accountInviteAdmin();
 const field=()=>q.document.querySelector('[data-invite-row] [name="name"]'),type=v=>{const i=field();i.focus();i.value=v;interactive(q,'input',i)};
 const before=field(),first=q.accountInviteAdmin(true);type('Half');await first;
 assert.equal(field(),before,'the same field is still there');assert.equal(q.document.activeElement,before);assert.equal(field().value,'Half');
 opts=[...opts,{id:'cust-1',name:'Stock lead',baseRole:'organiser'}];const second=q.accountInviteAdmin(true);type('Half typed');await second;
 assert.equal(q.document.querySelectorAll('[data-invite-row] option[value="cust-1"]').length,1,'the new position is offered');
 assert.equal(q.document.activeElement,field(),'focus is kept on the same field');assert.equal(field().value,'Half typed');await shut(q);}
// Outcomes that are not known, and an action taken while links are made.
{const q=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'}).window;let mode,hold=null;const asked=[];
 const items=[{id:'old',status:'pending',email:'old@example.invalid',positionId:'driver',expiresAt:'2026-12-31T22:00:00.000Z'}];
 const cut=(status,err)=>({ok:status<300,status,clone(){return this},json:async()=>{throw err}});
 q.fetch=async(path,o)=>{if(path==='/api/account/positions')return Response.json({positions:[{id:'driver',name:'Driver',baseRole:'driver'}]});
  if(o.method!=='POST')return Response.json({invites:[...items]});asked.push(path);
  return mode()};
 q.confirm=()=>true;q.eval("account={id:'a',role:'admin',status:'active',positionId:'admin'}");await q.accountInviteAdmin();
 const set=(n,v)=>{const i=q.document.querySelector('[data-invite-row] [name="'+n+'"]');i.value=v;interactive(q,'input',i)};
 const create=()=>q.inviteCreateLinks(q.document.querySelector('#invite-create'));
 set('email','new@example.invalid');set('positionId','driver');
 for(const [name,m] of [['lost',()=>{throw new TypeError('lost')}],['stalled',()=>cut(201,new DOMException('x','AbortError'))],['cut',()=>cut(201,new TypeError('cut'))],['500',()=>Response.json({},{status:500})],['store',()=>Response.json({error:'invite_store_unavailable'},{status:503})],['no token',()=>Response.json({invite:{id:'n'}},{status:201})]]){
  mode=m;await create();assert.match(q.document.querySelector('#invite-recipients').textContent,/not known whether this invitation was created/,name);assert.equal(q.document.querySelector('#invite-create [type=submit]').disabled,false,name);
  q.document.querySelector('#invite-status').textContent='';await q.inviteHistoryAction(q.document.querySelector('[data-invite-revoke]'));
  if(!['no token','stalled','cut'].includes(name))assert.match(q.document.querySelector('#invite-status').textContent,/not known whether the invitation was revoked/,name);}
 // Revoke is ignored while links are made, and a page drawn again meanwhile works afterwards.
 mode=()=>new Promise(r=>{hold=r});asked.length=0;const making=create();await pause();
 const revoke=q.inviteHistoryAction(q.document.querySelector('[data-invite-revoke]'));await pause();assert.equal(asked.filter(p=>p.endsWith('/revoke')).length,0,'no revoke while links are made');await revoke;
 q.accountInviteAdmin();await pause();hold(Response.json({invite:{id:'n1',status:'pending',email:'new@example.invalid',positionId:'driver',expiresAt:'2026-12-31T22:00:00.000Z'},token:'d'.repeat(43)},{status:201}));await making;await pause();
 assert.equal(q.document.querySelector('[data-invite-row] [name="email"]').value,'','the finished row is gone');assert.ok([...q.document.querySelector('#invite-create').elements].every(el=>!el.disabled),'the form works');assert.ok(q.document.querySelector('[data-invite-id="n1"]'),'the new link is listed');
 // a list that cannot be read is a failed read
 q.fetch=async path=>path==='/api/account/positions'?cut(200,new TypeError('cut')):Response.json({invites:[]});await q.accountInviteAdmin();assert.match(q.document.querySelector('main').textContent,/Invitations unavailable/);await shut(q);
 for(const answer of [()=>cut(200,new TypeError('cut')),()=>Response.json({})]){const s=new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;s.fetch=async()=>answer();assert.equal((await s.accountInviteSessionState()).state,'unknown');await shut(s);}
 const r=new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;r.fetch=async path=>path==='/api/invites/preview'?Response.json({invite:{positionName:'Driver',name:'Dana'}}):cut(200,new DOMException('x','AbortError'));
 await r.accountInviteJoin({name:'Dana',email:'dana@example.invalid'});await pause();await r.inviteRedeem(r.document.querySelector('#invite-redeem'));assert.match(r.document.querySelector('#invite-status').textContent,/not known whether setup was finished/);await shut(r);}
// A session read that fails says nothing about who is signed in: the one-time links and what was typed stay, also for a link being made.
{const soft=[],so=async(n,f)=>{try{await f()}catch(err){soft.push(n+': '+String(err.message).split('\n')[0])}};
 const me={id:'a',subject:'a',role:'admin',status:'active',positionId:'admin',name:'A'};
 const mk=async()=>{const s={session:()=>Response.json({account:me}),signals:{}};const q=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'}).window;s.q=q;await pause();
  q.fetch=async(path,o={})=>{if(path==='/api/account/session')return s.session();if(path==='/api/account/positions'){s.signals.positions=!!o.signal;return Response.json({positions:[{id:'driver',name:'Driver',baseRole:'driver'}]})}
   if(path==='/api/invites'&&o.method==='POST')return new Promise(r=>{s.answer=()=>r(Response.json({invite:{id:'n1',status:'pending',email:'new@example.invalid',positionId:'driver',expiresAt:'2026-12-31T22:00:00.000Z'},token:'d'.repeat(43)},{status:201}))});
   if(path==='/api/invites')return Response.json({invites:[{id:'n1',status:'pending',email:'new@example.invalid',positionId:'driver',expiresAt:'2026-12-31T22:00:00.000Z'}]});return Response.json({})};
  q.eval('fieldOfflineLock=()=>{}');await q.loadSession();await pause();
  const set=(n,v)=>{const i=q.document.querySelector('[data-invite-row] [name="'+n+'"]');i.value=v;interactive(q,'input',i)};s.set=set;set('email','new@example.invalid');set('positionId','driver');
  s.create=()=>q.inviteCreateLinks(q.document.querySelector('#invite-create'));s.size=()=>q.eval('accountInviteUrls.size');s.fail=async()=>{s.session=()=>Response.json({},{status:503});await q.loadSession()};s.back=async(who=me)=>{s.session=()=>Response.json({account:who});await q.loadSession();await pause()};return s};
 await so('link kept',async()=>{const s=await mk(),made=s.create();await pause();s.answer();await made;assert.equal(s.size(),1);s.set('name','Half');await s.fail();await s.back();assert.equal(s.size(),1);assert.equal(s.q.document.querySelector('[data-invite-row] [name="name"]').value,'Half');await shut(s.q)});
 await so('link in flight kept',async()=>{const s=await mk(),made=s.create();await pause();await s.fail();s.answer();await made;assert.equal(s.size(),1);assert.equal(s.q.eval('!!inviteBusy'),false);await s.back();assert.equal(s.q.document.querySelector('[data-invite-row] [name="email"]').value,'');s.set('email','two@example.invalid');s.set('positionId','driver');const again=s.create();await pause();assert.equal(s.q.eval('!!inviteBusy'),true);s.answer();await again;await shut(s.q)});
 await so('link in flight, read again before the answer',async()=>{const s=await mk(),made=s.create();await pause();await s.fail();await s.back();assert.equal(s.q.eval('!!inviteBusy'),true,'still busy');s.answer();await made;assert.equal(s.size(),1);assert.ok([...s.q.document.querySelector('#invite-create').elements].every(el=>!el.disabled));await shut(s.q)});
 await so('a 401 forgets, also in flight',async()=>{const s=await mk(),made=s.create();await pause();await s.fail();s.session=()=>Response.json({error:'unauthenticated'},{status:401});await s.q.loadSession();s.answer();await made;assert.equal(s.size(),0);await s.back();assert.equal(s.q.eval('!!inviteBusy'),false);await shut(s.q)});
 await so('an older batch does not release a newer one',async()=>{const s=await mk(),made=s.create();await pause();const first=s.answer;s.session=()=>Response.json({error:'unauthenticated'},{status:401});await s.q.loadSession();await s.back();s.set('email','two@example.invalid');s.set('positionId','driver');const second=s.create();await pause();first();await made;assert.equal(s.q.eval('!!inviteBusy'),true);assert.equal(s.size(),0);s.answer();await second;assert.equal(s.size(),1);await shut(s.q)});
 for(const [n,who] of [['another person',{...me,id:'b',subject:'b'}],['another role',{...me,role:'driver',status:'pending'}]])await so(n+' forgets',async()=>{const s=await mk(),made=s.create();await pause();s.answer();await made;s.set('name','Half');await s.fail();await s.back(who);assert.equal(s.size(),0);await shut(s.q)});
 await so('another person forgets a link in flight',async()=>{const s=await mk(),made=s.create();await pause();await s.fail();await s.back({...me,id:'b',subject:'b'});s.answer();await made;assert.equal(s.size(),0);await shut(s.q)});
 await so('a position that is gone',async()=>{const s=await mk();s.q.eval('invitePositionOptions=[]');await s.create();const t=s.q.document.querySelector('[data-invite-row]').textContent;assert.match(t,/Choose a current position/);assert.doesNotMatch(t,/not known/);await shut(s.q)});
 await so('limit on the positions read',async()=>{const s=await mk();assert.equal(s.signals.positions,true);await shut(s.q)});
 assert.deepEqual(soft,[]);}
// Item 5: a 401 from the preview is not always an ended session. A member who is still signed in is told so and can switch account.
{const mk=()=>new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;
 const fetcher=live=>async path=>path==='/api/invites/preview'?Response.json({error:'unauthenticated'},{status:401}):live?Response.json({account:{id:'m',status:'active',role:'driver',name:'Dana Driver',email:'dana@example.invalid'}}):Response.json({error:'unauthenticated'},{status:401});
 const a=mk();a.fetch=fetcher(true);await a.accountInviteJoin({name:'Dana Driver',email:'dana@example.invalid'});await pause();
 const text=a.document.querySelector('main').textContent;assert.match(text,/You are signed in as Dana Driver/);assert.match(text,/another person, or needs its own code/);assert.doesNotMatch(text,/sign-in ended/i);
 assert.ok(a.document.querySelector('[data-signin-switch]'),'a way to use a different account');assert.equal(a.document.querySelector('#signin-start'),null,'still signed in: no sign-in form');
 assert.equal(a.sessionStorage.getItem('mitzvah-pending-member-invite'),t,'the invitation stays in this tab');assert.doesNotMatch(text,/known|unknown|not found/i);await shut(a);
 const z=mk();z.fetch=fetcher(false);await z.accountInviteJoin({name:'Dana',email:'dana@example.invalid'});await pause();
 assert.ok(z.document.querySelector('#signin-start'),'a session that really ended gets the sign-in screen');assert.match(z.document.querySelector('#signin-notice').textContent,/sign-in ended/i);await shut(z);}

// Important 2: only a 401 or an answer with no account means the session ended; a network failure or a server error says nothing about it.
{const mk=()=>new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;
 const session=answer=>async path=>path==='/api/invites/preview'?Response.json({error:'unauthenticated'},{status:401}):answer();
 for(const [name,answer] of [['network failure',()=>{throw new TypeError('offline')}],['server error',()=>Response.json({error:'unavailable'},{status:503})]]){
  const a=mk();a.fetch=session(answer);await a.accountInviteJoin({name:'Dana',email:'dana@example.invalid'});await pause();
  const text=a.document.querySelector('main').textContent;assert.doesNotMatch(text,/sign-in ended/i,name+': the session was not shown to be over');
  assert.match(text,/could not check your sign-in/i,name);assert.ok(a.document.querySelector('[data-invite-retry]'),name+': a way to try again');assert.equal(a.document.querySelector('#signin-start'),null,name);
  assert.equal(a.document.querySelector('[role=status]:not(:empty)'),null,name+': no live region holds text at draw time');await shut(a);}
 // the redeem 401 follows the same rule
 const redeemWith=async(sessionAnswer)=>{const r=mk();r.fetch=async path=>path==='/api/invites/preview'?Response.json({invite:{positionName:'Driver',name:'Dana'}}):path==='/api/invites/redeem'?Response.json({error:'unauthenticated'},{status:401}):sessionAnswer();
  await r.accountInviteJoin({name:'Dana',email:'dana@example.invalid'});await pause();const f=r.document.querySelector('#invite-redeem');assert.ok(f);await r.inviteRedeem(f);await pause();return r};
 {const r=await redeemWith(()=>Response.json({account:{id:'m',status:'active',role:'driver',name:'Dana'}}));const text=r.document.querySelector('main').textContent;
  assert.doesNotMatch(text,/sign-in ended/i,'signed in on the wrong account is not an ended session');assert.match(r.document.querySelector('#invite-status').textContent,/could not be finished with the account you are signed in to/);
  assert.ok(r.document.querySelector('#invite-redeem'),'the form stays');assert.equal(r.document.querySelector('#invite-redeem button[type=submit]').disabled,false);await shut(r);}
 {const r=await redeemWith(()=>{throw new TypeError('offline')});assert.doesNotMatch(r.document.querySelector('main').textContent,/sign-in ended/i);assert.match(r.document.querySelector('#invite-status').textContent,/Check your connection/);await shut(r);}
 {const r=await redeemWith(()=>Response.json({error:'unauthenticated'},{status:401}));assert.match(r.document.querySelector('#signin-notice').textContent,/sign-in ended before setup was finished/i);await shut(r);}
}
// Important 1 (join): the name step with a problem and the error card hold their text as plain text.
{const m=new JSDOM(html,{url:'https://example.test/join#invite='+t,runScripts:'dangerously'}).window;
 m.fetch=async path=>path==='/api/invites/preview'?Response.json({error:'invite_expired'},{status:410}):Response.json({});
 await m.accountInviteName();await pause();const d=m.document;
 assert.equal(d.querySelector('#invite-status').textContent,'','the live region starts empty');assert.match(d.querySelector('#invite-notice').textContent,/expired/);
 assert.equal(d.querySelector('#invite-redeem [name=name]').getAttribute('aria-describedby'),'invite-notice','the name field is described by the message');
 assert.equal(d.activeElement,d.querySelector('#invite-redeem [name=name]'),'focus stays on the name field');await shut(m);}
// Minor 1: the text for a phone invitee does not promise WhatsApp unconditionally.
{const note=message=>/code arrives on WhatsApp/.test(message);
 const w2=new JSDOM(html,{url:'https://example.test/home/admin#invite-people',runScripts:'dangerously'}).window;let shared;
 w2.fetch=async(path)=>path==='/api/account/positions'?Response.json({positions:options}):path==='/api/invites'?Response.json({invites:[{id:'i1',status:'pending',phone:'61412345678',positionId:'driver',expiresAt:'2026-12-31T22:00:00.000Z'}]}):Response.json({});
 w2.navigator.share=async d=>{shared=d};w2.eval("account={id:'a',role:'admin',status:'active',positionId:'admin'};accountInviteUrls.set('i1','https://example.test/join#invite="+t+"')");await w2.accountInviteAdmin();
 await w2.inviteHistoryAction(w2.document.querySelector('[data-invite-share]'));
 assert.ok(shared,'shared');assert.ok(!note(shared.text),'no unconditional promise of WhatsApp');assert.match(shared.text,/If your code arrives by WhatsApp/);assert.match(shared.text,/save that number/);assert.match(shared.text,/send it a message once/);await shut(w2);}
await shut(j);console.log('Invite frontend passed: multiple recipients, custom position/base role, optional names, duplicate prevention, per-address sharing, per-token links, revoke, sign-in token survival and wrong-account flow.')
})().catch(e=>{console.error(e);process.exit(1)});
