// Shared records for tank inventory, outreach and follow-up.
const cbSelected = { stock: '', shift: '' };
function cbEsc(value) { return e(String(value ?? '')); }
function cbId() { return uid(); }
function cbStamp() { return new Date().toISOString(); }
function cbWhen(value) {
  return value ? new Date(value).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', day:'numeric',month:'short',hour:'numeric',minute:'2-digit' }) : '';
}
function cbRoleManager() { return role === 'admin' || role === 'assistant'; }
function cbTanks() {
  if (cbRoleManager()) return S.tanks;
  const ids = new Set(S.shifts.filter(sh => sh.driver === personId || (sh.crew || []).includes(personId)).map(sh=>sh.tank));
  return S.tanks.filter(t=>ids.has(t.id));
}
function cbBochrim() { return S.people.filter(p=>p.role==='bochur'); }
function cbShiftList() {
  return S.shifts.filter(sh=>cbRoleManager() || (sh.crew||[]).includes(personId));
}
function cbBtn(label, fn, args=[], variant='secondary') {
  const js = fn+'('+args.map(x=>JSON.stringify(x)).join(',')+')';
  return '<button type="button" class="'+variant+'" onclick="'+cbEsc(js)+'">'+cbEsc(label)+'</button>';
}
function cbField(label,content) { return '<label class="field">'+cbEsc(label)+content+'</label>'; }
function cbInput(name,type='text',value='',required=true,extra='') {
  return '<input name="'+name+'" type="'+type+'" value="'+cbEsc(value)+'" '+(required?'required ':'')+extra+'>';
}
function cbOpts(rows, value) {
  return rows.map(([key,name])=>'<option value="'+cbEsc(key)+'" '+(key===value?'selected':'')+'>'+cbEsc(name)+'</option>').join('');
}
function cbSel(name,rows,value,extra='') { return '<select required name="'+name+'" '+extra+'>'+cbOpts(rows,value)+'</select>'; }
function cbForm(fn,body,label='Save') {
  return '<form class="gridform" onsubmit="event.preventDefault();'+fn+'(this)">'+body+'<div class="actions"><button class="primary" type="submit">'+cbEsc(label)+'</button></div></form>';
}
function cbHidden(name,value) { return cbInput(name,'hidden',value,false); }
function cbData(form) { return Object.fromEntries(new FormData(form)); }
function cbSave(text) { closeDialog(); persist(text); }
function cbQty(v) { const n=Number(v); return Number.isSafeInteger(n)&&n>=0?n:null; }
function cbStockFor(tank) { return (S.stock||[]).filter(s=>s.tank===tank&&!s.reusable); }
function cbStockManager() { return rosterScope('Stock'); }
function cbCurrentStockTank() {
  const list=cbTanks();
  return list.find(t=>t.id===cbSelected.stock)||list[0];
}
function cbMove(item, mode, delta, text) {
  S.stockMoves ||= [];
  S.stockMoves.unshift({id:cbId(),item:item.id,tank:item.tank,name:item.name,mode,delta,after:item.qty,note:text,at:cbStamp(),by:personId});
}
function cbPickStock(value) {
  cbSelected.stock=value; const el=document.getElementById('cb-stock'); if (el) el.outerHTML=viewStock();
}
function viewStock() {
  const tank=cbCurrentStockTank();
  if(!tank) return empty('Your assigned tank will appear here.');
  const rows=cbStockFor(tank.id);
  const equipmentIds=new Set(cbEquipmentFor(tank.id).map(item=>item.id));
  const latest=(S.stockMoves||[]).filter(m=>m.tank===tank.id&&!equipmentIds.has(m.item)).slice(0,5);
  return '<div class="stack" id="cb-stock"><section class="panel"><div class="sectionhead"><div><h2>Tank stocktake</h2><p class="muted">Count consumables, receive supplies or move them between tanks.</p></div>'+ (cbStockManager()?cbBtn('Add item','cbItemEditor',[tank.id],'primary'):'')+'</div>'+
    cbField('Tank',cbSel('tank',cbTanks().map(t=>[t.id,t.name]),tank.id,'onchange="cbPickStock(this.value)"'))+
    (rows.length?'<div class="stack">'+rows.map(item=>'<article class="card"><div class="sectionhead"><div><strong>'+cbEsc(item.name)+'</strong><p class="muted">Low-stock alert at '+cbEsc(item.min??0)+'</p></div><div><b>'+cbEsc(item.qty)+'</b> '+cbEsc(item.unit)+(Number(item.qty)<=Number(item.min)?' '+tag('Low stock','warn'):'')+'</div></div><div class="actions">'+cbBtn('Count','cbStockAction',[item.id,'count'])+(cbStockManager()?cbBtn('Restock','cbStockAction',[item.id,'restock'])+cbBtn('Transfer','cbStockAction',[item.id,'transfer'])+cbBtn('Edit item','cbItemEditor',[tank.id,item.id]):'')+'</div></article>').join('')+'</div>':empty('No consumables have been added for this tank.'))+
    '</section><section class="panel"><div class="sectionhead"><h3>Recent stock movements</h3></div>'+ (latest.length?latest.map(m=>'<div class="row"><div><strong>'+cbEsc(m.name)+'</strong><p class="muted">'+cbEsc(m.note)+'</p></div><span>'+cbEsc(m.after)+' on board</span></div>').join(''):empty('Recorded counts, distributions and transfers appear here.'))+'</section></div>';
}
function cbItemEditor(tank,id) {
  if(!cbStockManager()) return;
  const item=cbStockFor(tank).find(i=>i.id===id);
  dialog(item?'Edit stock item':'Add stock item',cbForm('cbSaveItem',cbHidden('tank',tank)+cbHidden('id',id||'')+cbField('Item name',cbInput('name','text',item?.name||'',true,'maxlength="55"'))+cbField('Unit, e.g. kits or pieces',cbInput('unit','text',item?.unit||'',true,'maxlength="24"'))+(!item?cbField('Opening quantity',cbInput('qty','number','0',true,'min="0" step="1"')):'')+cbField('Low-stock alert at',cbInput('min','number',item?.min??0,true,'min="0" step="1"'))));
}
function cbSaveItem(form) {
  if(!cbStockManager()) return;
  const d=cbData(form),name=d.name.trim(),unit=d.unit.trim();
  if(!S.tanks.some(t=>t.id===d.tank))return;
  if(!name||!unit||cbQty(d.min)===null||(!d.id&&cbQty(d.qty)===null))return toast('Enter a name, unit and whole-number quantities.');
  if(cbStockFor(d.tank).some(i=>i.id!==d.id&&i.name.toLowerCase()===name.toLowerCase()))return toast('This tank already has an item with that name.');
  let item=cbStockFor(d.tank).find(i=>i.id===d.id);
  if(d.id&&!item)return;
  if(!item){item={id:cbId(),tank:d.tank,qty:Number(d.qty)}; S.stock.push(item);}
  Object.assign(item,{name,unit,min:Number(d.min),reusable:false});
  if(!d.id) cbMove(item,'opening',item.qty,'Opening quantity');
  cbSave(name+' stock item saved');
}
function cbStockAction(id,mode) {
  const item=S.stock.find(i=>i.id===id&&!i.reusable); if(!item||(!cbStockManager()&&mode!=='count')||!cbTanks().some(t=>t.id===item.tank))return;
  const others=S.tanks.filter(x=>x.id!==item.tank);
  if(mode==='transfer'&&!others.length)return toast('Add another tank before transferring stock.');
  dialog(({count:'Count stock',restock:'Receive stock',transfer:'Transfer stock'})[mode],'<p><strong>'+cbEsc(item.name)+'</strong> · '+cbEsc(item.qty)+' '+cbEsc(item.unit)+' expected on '+cbEsc(tankName(item.tank))+'</p>'+cbForm('cbCommitStock',cbHidden('id',id)+cbHidden('mode',mode)+
  (mode==='transfer'?cbField('Destination tank',cbSel('to',others.map(t=>[t.id,t.name]),others[0].id)):'')+cbField(mode==='count'?'Actual count':'Quantity',cbInput('qty','number',mode==='count'?item.qty:1,true,'min="'+(mode==='count'?0:1)+'" step="1"'))+cbField('Note (optional)',cbInput('note','text','',false,'maxlength="150"')),mode==='count'?'Confirm count':'Save movement'));
}
function cbCommitStock(form) {
  const d=cbData(form),item=S.stock.find(i=>i.id===d.id&&!i.reusable),qty=cbQty(d.qty);
  if(!item||qty===null||!cbTanks().some(t=>t.id===item.tank))return;
  if(d.mode!=='count'&&(!cbStockManager()||qty===0))return toast('Enter a quantity above zero.');
  const before=Number(item.qty),note=d.note.trim();
  if(d.mode==='count') {
    cbRecordCount(item, qty, note);
  } else if(d.mode==='restock'){
    item.qty=before+qty; cbMove(item,'restock',qty,'Received '+qty+(note?' · '+note:''));
  } else if(d.mode==='transfer'){
    if(qty>before)return toast('The transfer exceeds the quantity available.');
    if(!S.tanks.some(t=>t.id===d.to&&t.id!==item.tank))return toast('Choose another tank.');
    let dest=cbStockFor(d.to).find(i=>i.name.toLowerCase()===item.name.toLowerCase());
    if(dest&&dest.unit!==item.unit)return toast('The destination item has a different unit.');
    if(!dest){dest={...item,id:cbId(),tank:d.to,qty:0}; S.stock.push(dest);}
    dest.qty=Number(dest.qty)+qty; item.qty=before-qty;
    cbMove(item,'transfer',-qty,'Sent '+qty+' to '+tankName(d.to)+(note?' · '+note:''));
    cbMove(dest,'transfer',qty,'Received '+qty+' from '+tankName(item.tank)+(note?' · '+note:''));
  } else return;
  cbSave(item.name+' stock updated');
}
function cbRecordCount(item, qty, note) {
  const before=Number(item.qty);
  item.qty=qty;
  cbMove(item,'count',qty-before,'Counted '+qty+'; expected '+before+(note?' · '+note:''));
  if(qty===before)return;
  S.issues ||= [];
  S.issues.unshift({id:cbId(),tank:item.tank,title:'Stock count: '+item.name+' — '+qty+' counted, '+before+' expected',status:'Open',owner:'',at:cbStamp()});
}
function cbCurrentShift(){ const shifts=cbShiftList(); return shifts.find(sh=>sh.id===cbSelected.shift)||shifts[0]; }
function cbPickShift(value){cbSelected.shift=value; const el=document.getElementById('cb-outreach'); if(el)el.outerHTML=viewOutreach();}
function cbShiftOptions(list){return list.map(sh=>[sh.id,tankName(sh.tank)+' · '+sh.date+' · '+sh.start]);}
function cbChosenBochur(sh){return role==='bochur'?personId:((sh.crew||[]).find(id=>cbBochrim().some(p=>p.id===id))||cbBochrim()[0]?.id);}
function viewOutreach(){
  const sh=cbCurrentShift(); if(!sh)return empty('Join a tank shift to record outreach.');
  const list=(S.activities||[]).filter(a=>a.shift===sh.id);
  const photos=(S.photos||[]).filter(a=>a.shift===sh.id);
  return '<div id="cb-outreach" class="stack"><section class="panel"><div class="sectionhead"><div><h2>Mivtzoim on the road</h2><p class="muted">Log an activity, photograph your work or invite someone to connect.</p></div>'+ (role==='bochur'?cbBtn('My profile','cbProfile',[]):'')+'</div>'+
    cbField('Shift',cbSel('shift',cbShiftOptions(cbShiftList()),sh.id,'onchange="cbPickShift(this.value)"'))+
    '<div class="actions">'+cbBtn('Log activity','cbActivity',[sh.id],'primary')+cbBtn('Take a photo','cbPhoto',[sh.id])+cbBtn('Let’s connect','cbInvite',[sh.id])+'</div></section><section class="panel"><div class="sectionhead"><h3>Shift timeline</h3></div>'+
    (list.length?list.slice(0,15).map(a=>'<div class="row"><div><strong>'+cbEsc(a.title)+'</strong><p class="muted">'+cbEsc(a.stop||'')+(a.note?' · '+cbEsc(a.note):'')+' · '+cbEsc(cbWhen(a.at))+'</p></div><b>× '+cbEsc(a.quantity)+'</b></div>').join(''):empty('The first activity you record will appear here.'))+
    '</section><section class="panel"><h3>Shift photos</h3>'+(photos.length?photos.map(p=>'<div class="row">'+(p.preview?'<img src="'+cbEsc(p.preview)+'" alt="Shift photo" width="74" height="56" style="object-fit:cover;border-radius:7px">':'')+'<div><strong>'+cbEsc(p.caption||'Shift photo')+'</strong><p class="muted">'+cbEsc(p.permission)+' · '+cbEsc(cbWhen(p.at))+'</p></div></div>').join(''):empty('Photos and publication choices appear here.'))+'</section></div>';
}
function cbProfile(){
  const p=S.people.find(x=>x.id===personId); if(!p)return;
  dialog('My bochur profile',cbForm('cbSaveProfile',cbField('Display name',cbInput('name','text',p.name,true,'maxlength="60"'))+cbField('Mobile number (sample only)',cbInput('phone','tel',p.phone||'',true,'maxlength="30"'))+'<p class="muted">Your name appears on invitations. Your phone stays in the team profile.</p>'));
}
function cbSaveProfile(f){const p=S.people.find(x=>x.id===personId);if(role!=='bochur'||!p)return;const d=cbData(f);if(!d.name.trim()||!d.phone.trim())return toast('Enter your name and mobile.');p.name=d.name.trim();p.phone=d.phone.trim();cbSave('Bochur profile updated');}
function cbActivity(id){
  const sh=cbShiftList().find(s=>s.id===id); if(!sh)return;
  const choices=[['tefillin','Helped someone put on tefillin'],['conversation','Conversation'],['study','Torah learning'],['other','Other outreach'],...cbStockFor(sh.tank).filter(i=>!i.reusable).map(i=>['item:'+i.id,'Distributed '+i.name+' ('+i.qty+' on board)'])];
  dialog('Log outreach activity',cbForm('cbSaveActivity',cbHidden('shift',id)+cbField('Activity',cbSel('kind',choices,'tefillin'))+cbField('Quantity',cbInput('qty','number',1,true,'min="1" step="1"'))+cbField('Stop',cbInput('stop','text',sh.destination||'',true,'maxlength="100"'))+cbField('Debrief (optional)','<textarea name="note" rows="2" maxlength="350"></textarea>'),'Record activity'));
}
function cbSaveActivity(f){
  const d=cbData(f), sh=cbShiftList().find(s=>s.id===d.shift), qty=cbQty(d.qty);
  if(!sh||!qty||!d.stop.trim())return toast('Choose a shift and enter a stop and quantity.');
  const names={tefillin:'Tefillin',conversation:'Conversation',study:'Torah learning',other:'Other outreach'};
  let title=names[d.kind];
  if(d.kind.startsWith('item:')){const item=cbStockFor(sh.tank).find(i=>i.id===d.kind.slice(5)&&!i.reusable);
    if(!item||qty>item.qty)return toast('The quantity exceeds available stock.');
    item.qty=Number(item.qty)-qty;title=item.name+' distributed';cbMove(item,'distributed',-qty,'Distributed '+qty+' at '+d.stop.trim());
  } else if(!title)return;
  S.activities.unshift({id:cbId(),shift:sh.id,tank:sh.tank,bochur:cbChosenBochur(sh),title,quantity:qty,stop:d.stop.trim(),note:d.note.trim(),at:cbStamp()});
  cbSave(title+' × '+qty+' recorded');
}
function cbPhoto(id){
  if(!cbShiftList().some(sh=>sh.id===id))return;
  dialog('Take a photo',cbForm('cbSavePhoto',cbHidden('shift',id)+cbField('Photo','<input type="file" name="photo" accept="image/*" capture="environment">')+
    '<p class="muted">Use a sample image, or leave the file blank to record a sample photo card. Only a small preview is retained in this prototype.</p>'+
    cbField('Caption',cbInput('caption','text','',true,'maxlength="110"'))+cbField('Permission',cbSel('permission',[['Organising team only','Organising team only'],['Publication agreed','People pictured agreed to publication']],'Organising team only')),'Save photo'));
}
async function cbPhotoPreview(file){
  if(!file?.size)return '';
  if(!file.type.startsWith('image/')||file.size>20*1024*1024)throw new Error('Choose an image under 20 MB.');
  const url=URL.createObjectURL(file);
  try{const im=new Image();im.src=url;await im.decode();const ratio=Math.min(1,460/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.width*ratio));c.height=Math.max(1,Math.round(im.height*ratio));c.getContext('2d').drawImage(im,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.63);}finally{URL.revokeObjectURL(url);}
}
async function cbSavePhoto(f){
  const data=new FormData(f),sh=cbShiftList().find(s=>s.id===data.get('shift'));if(!sh)return;
  const button=f.querySelector('[type=submit]');button.disabled=true;
  try{const preview=await cbPhotoPreview(data.get('photo'));S.photos.unshift({id:cbId(),shift:sh.id,tank:sh.tank,caption:String(data.get('caption')).trim(),permission:data.get('permission'),preview,at:cbStamp()});cbSave('Shift photo recorded');}catch(err){button.disabled=false;toast(err.message||'Unable to read the photo.');}
}
function cbInvite(id){
  const sh=cbShiftList().find(s=>s.id===id); if(!sh)return;
  const person=cbChosenBochur(sh);if(!person)return toast('Add a bochur to this shift first.');
  const personField=role==='bochur'?cbHidden('bochur',person):cbField('Bochur',cbSel('bochur',cbBochrim().map(p=>[p.id,p.name]),person));
  dialog('Let’s connect',cbForm('cbCreateInvite',cbHidden('shift',id)+personField+'<p class="muted">The visitor sees the bochur’s name and meeting details. Use fictional details while trying the form.</p>'+cbField('Where you met',cbInput('stop','text',sh.destination||'',true,'maxlength="90"'))+cbField('How you connected',cbSel('how',['Conversation','Tefillin','Chanukah kit','Torah learning','Shabbos candles','Other'].map(x=>[x,x]),'Conversation')),'Create QR code'));
}
function cbCreateInvite(f){
  const d=cbData(f),sh=cbShiftList().find(s=>s.id===d.shift),p=cbBochrim().find(x=>x.id===d.bochur);
  if(!sh||!p||(role==='bochur'&&p.id!==personId)||!d.stop.trim())return;
  const token=globalThis.crypto?.randomUUID?.()||cbId();
  const inv={id:token,shift:sh.id,tank:sh.tank,bochur:p.id,bochurName:p.name,stop:d.stop.trim(),how:d.how,createdAt:cbStamp()};
  S.invites.push(inv);cbSave('Let’s connect invitation created');cbShowInvite(token);
}
function cbOpenVisitor(token){closeDialog();location.hash='visit='+encodeURIComponent(token);}
function cbShowInvite(token){
  const inv=S.invites.find(i=>i.id===token);if(!inv)return;
  const url=new URL(location.href);url.hash='visit='+encodeURIComponent(token);
  const qr=location.protocol==='file:'?'':qrImage(url.href);
  dialog('Let’s connect','<div style="text-align:center">'+qr+'<p><strong>'+cbEsc(inv.bochurName)+'</strong> · '+cbEsc(inv.stop)+'</p><p class="muted">'+cbEsc(inv.how)+'</p></div><p class="muted">Try the visitor view on this device. The prototype’s site access settings also apply to the QR link.</p><div class="actions">'+cbBtn('Open visitor form','cbOpenVisitor',[token],'primary')+'</div>');
}
function viewVisitor(token) {
  const inv=S.invites.find(i=>i.id===token);
  if(!inv)return '<section class="panel"><h2>Invitation unavailable</h2><p>Open the original QR code in the same demo workspace, or ask the bochur to create a new invitation.</p></section>';
  const page=vpSettings(inv.tank);
  if(S.contacts.some(c=>c.inviteId===token))return '<section class="panel visitor-form visitor-theme-'+page.template+'"><div class="eyebrow">'+e(page.title)+'</div><h2>Request received</h2><p>Thank you. Your follow-up request has been recorded for '+cbEsc(inv.bochurName)+' and the organising team.</p></section>';
  return '<section class="panel visitor-form">'+vpLayout(page,vpContent(page,inv),'<p class="muted">This is a prototype. Enter fictional details to try the form.</p>'+
  cbForm('cbSubmitContact',cbHidden('token',token)+cbField('Your name',cbInput('name','text','',true,'maxlength="75" autocomplete="off"'))+
    cbField('How would you like to be contacted?',cbSel('channel',[['Email','Email'],['WhatsApp','WhatsApp'],['Phone','Phone']],'Email','onchange="cbContactChannel(this)"'))+
    '<label class="field"><span data-cb-contact-label>Email address</span><input type="email" name="contact" required maxlength="155" placeholder="person@example.org" autocomplete="off"></label>'+
    '<details class="visitor-extra"><summary>Add a note (optional)</summary>'+
    cbField('What would you like to follow up on?','<textarea rows="2" name="request" maxlength="350"></textarea>')+
    cbField('Anything you’d like us to know about you?','<textarea rows="2" name="about" maxlength="350"></textarea>')+'</details>'+
    '<label class="check" style="display:flex;align-items:flex-start;gap:.6rem"><input type="checkbox" name="consent" required style="width:auto;min-width:1.1rem;margin-top:.2rem"><span>I agree that the Mitzvah Tank organising team and the person assigned to my request can contact me about this follow-up.</span></label>',page.button))+'</section>';
}
function cbContactChannel(select){
  const input=select.form.elements.contact,mail=select.value==='Email';
  input.type=mail?'email':'tel';input.placeholder=mail?'person@example.org':'Mobile or phone number';
  input.value='';select.form.querySelector('[data-cb-contact-label]').textContent=mail?'Email address':'Phone number';
}
function cbSubmitContact(f) {
  const d=cbData(f),inv=S.invites.find(i=>i.id===d.token);
  if(!inv||!d.consent||!d.name.trim()||!d.contact.trim())return toast('Enter contact details and agree to follow-up.');
  if(S.contacts.some(c=>c.inviteId===inv.id))return toast('This invitation already has a request.');
  if(d.channel!=='Email'&&!/^[+()\d\s.-]{5,30}$/.test(d.contact))return toast('Enter a valid phone number.');
  S.contacts.unshift({id:cbId(),inviteId:inv.id,bochur:inv.bochur,owner:inv.bochur,tank:inv.tank,shift:inv.shift,stop:inv.stop,how:inv.how,name:d.name.trim(),channel:d.channel,contact:d.contact.trim(),request:d.request.trim(),about:d.about.trim(),status:'New',consent:true,createdAt:cbStamp()});
  persist('Visitor follow-up request received');
}
function viewConnections(){
  const manager=role==='admin';const rows=S.contacts.filter(c=>manager||c.owner===personId);
  const invites=S.invites.filter(i=>manager||i.bochur===personId).slice().reverse();
  return '<div class="stack"><section class="panel"><div class="sectionhead"><div><div class="eyebrow">'+(manager?'Organiser view':'My follow-ups')+'</div><h2>Let’s connect</h2><p class="muted">'+(manager?'Follow-up requests from across all tanks.':'People assigned to you for a follow-up.')+'</p></div>'+
    (manager?cbBtn('Visitor page templates','vpOpen',[]):'')+'</div>'+
    (rows.length?rows.map(c=>'<article class="card"><div class="sectionhead"><div><strong>'+cbEsc(c.name)+'</strong><p class="muted">'+cbEsc(c.how)+' · '+cbEsc(c.stop)+' · '+cbEsc(tankName(c.tank))+'</p></div>'+tag(c.status)+'</div><p>'+cbEsc(c.request||'General follow-up')+'</p><p class="muted">Assigned to '+cbEsc(personName(c.owner))+'</p>'+cbBtn('Review request','cbReviewContact',[c.id])+'</article>').join(''):empty('No follow-up requests yet. Open Mivtzoim, select a shift and create a Let’s connect invitation.'))+'</section><section class="panel"><h3>Recent invitations</h3>'+
    (invites.length?invites.slice(0,8).map(i=>'<div class="row"><div><strong>'+cbEsc(i.bochurName)+'</strong><p class="muted">'+cbEsc(i.stop)+' · '+cbEsc(i.how)+'</p></div>'+cbBtn('Show QR','cbShowInvite',[i.id])+'</div>').join(''):empty('Invitations will appear here.'))+'</section></div>';
}
function cbReviewContact(id){
  const c=S.contacts.find(x=>x.id===id);if(!c||(role!=='admin'&&c.owner!==personId))return;
  const choices=S.people.filter(x=>['bochur','admin','assistant'].includes(x.role)).map(p=>[p.id,p.name]);
  dialog('Review follow-up','<div class="card"><strong>'+cbEsc(c.name)+'</strong><p>'+cbEsc(c.channel)+' · '+cbEsc(c.contact)+'</p><p>'+cbEsc(c.request||'General follow-up')+'</p>'+(c.about?'<p>'+cbEsc(c.about)+'</p>':'')+'<p class="muted">Met '+cbEsc(personName(c.bochur))+' at '+cbEsc(c.stop)+' · '+cbEsc(c.how)+'</p></div>'+
    '<div class="actions">'+cbBtn('Export or share','fxOpen',[id])+'</div>'+
    cbForm('cbSaveContact',cbHidden('id',id)+(role==='admin'?cbField('Follow-up owner',cbSel('owner',choices,c.owner)):'')+cbField('Follow-up status',cbSel('status',['New','In progress','Contacted','Closed'].map(x=>[x,x]),c.status)),'Update follow-up'));
}
function cbSaveContact(f){const d=cbData(f),c=S.contacts.find(x=>x.id===d.id);if(!c||(role!=='admin'&&c.owner!==personId))return;if(role==='admin'&&S.people.some(p=>p.id===d.owner))c.owner=d.owner;c.status=d.status;c.updatedAt=cbStamp();cbSave('Follow-up assignment and status saved');}
