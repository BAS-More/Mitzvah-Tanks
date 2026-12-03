// The field roster is loaded for the active member. Practice uses a separate route and store.
const rosterHomeTitle = {admin:'Fleet',organiser:'Fleet',driver:'My driving shifts',bochur:'My outreach shifts'};
let rosterHomeData, rosterHomeActor, rosterRequestSequence = 0;

function rosterLink(label, hash, primary = false) {
  return '<a class="button'+(primary?' primary':'')+'" href="#'+e(hash)+'">'+e(label)+'</a>';
}
function rosterOptions(members,role,selected='') {
  return members.filter(m=>m.role===role).map(m=>'<option value="'+e(m.id)+'"'+(m.id===selected?' selected':'')+'>'+e(m.name)+'</option>').join('');
}
function rosterSelect(name,options) {return '<select name="'+name+'">'+options+'</select>'}
function rosterTextField(name,label,type='text',attributes='required maxlength="180"') {
  return field(label,'<input name="'+name+'" type="'+type+'" '+attributes+'>');
}
function rosterForm(action, title, contents, button, context = '') {
  return '<details class="field-form"><summary>'+e(title)+'</summary><form data-field-action="'+action+'" '+context+'>'+contents+'<div class="actions"><button type="submit">'+e(button)+'</button></div></form></details>';
}
function rosterTime(s) {return s.date+' · '+s.start+'–'+s.end}
function rosterTankName(id){return rosterHomeData.tanks.find(t=>t.id===id)?.name||'Tank'}
function rosterShiftRows(shifts) {
  if(!shifts.length)return '<p>No shifts assigned.</p>';
  return shifts.map(s=>'<article class="shift-row"><div><strong>'+e(rosterTankName(s.tankId))+'</strong><p>'+e(rosterTime(s))+' · '+e(s.destination)+'</p><p>'+e(s.driverName||'Driver needed')+'</p></div>'+rosterLink('View shift','shift/'+s.id)+'</article>').join('');
}
function rosterHomeView() {
  const {shifts,tanks,members,canCreateTank}=rosterHomeData;
  const manager=['admin','organiser'].includes(account.role);
  if(!manager) return '<h2>'+e(rosterHomeTitle[account.role])+'</h2>'+rosterShiftRows(shifts);
  const openings=shifts.filter(s=>!s.driverId);
  let html='<h2>Fleet</h2>';
  if(openings.length)html+='<h3>Driver needed</h3>'+rosterShiftRows(openings);
  html+=tanks.length?tanks.map(t=>'<article class="shift-row"><div><strong>'+e(t.name)+'</strong><p>'+shifts.filter(s=>s.tankId===t.id).length+' rostered shifts</p></div>'+rosterLink('View tank','tank/'+t.id)+'</article>').join(''):'<p>No tanks have been added to your fleet.</p>';
  if(canCreateTank)html+=rosterForm('createTank','Add tank',rosterTextField('name','Tank name')+rosterTextField('seats','Seats including driver','number','min="1" max="100" required')+rosterTextField('capacity','Bochur limit','number','min="1" max="999" required')+(account.role==='admin'?field('Responsible organiser',rosterSelect('organiserId','<option value="">Myself</option>'+rosterOptions(members,'organiser'))):''),'Save tank');
  return html;
}
function rosterTankView(t) {
  const shifts=rosterHomeData.shifts.filter(s=>s.tankId===t.id);
  let html=rosterLink('Fleet','fleet')+'<h2>'+e(t.name)+'</h2><p>'+e(t.seats)+' seats including driver · '+e(t.capacity)+' bochrim limit</p>'+rosterShiftRows(shifts);
  if(t.canSchedule)html+=rosterForm('createShift','Schedule shift',
    rosterTextField('date','Shift date','date','required')+rosterTextField('start','Pickup time','time','required')+rosterTextField('end','Return by','time','required')+
    rosterTextField('pickup','Pickup location')+rosterTextField('destination','Destination')+rosterTextField('returnTo','Return location')+
    field('Driver',rosterSelect('driverId','<option value="">Driver needed</option>'+rosterOptions(rosterHomeData.members,'driver'))),'Create shift','data-tank="'+e(t.id)+'"');
  return html;
}
function rosterSimpleAction(action,label,ctx) {
  return '<form data-field-action="'+action+'" '+ctx+'><button type="submit">'+e(label)+'</button></form>';
}
function rosterShiftView(s) {
  const t=rosterHomeData.tanks.find(t=>t.id===s.tankId);
  const ctx='data-shift="'+e(s.id)+'" data-version="'+s.version+'"';
  const travel=rosterSelect('travel','<option value="ride">Ride in the tank</option><option value="meet">Meet on site</option>');
  const people=rosterHomeData.members;
  const dl=(name,value)=>'<dt>'+e(name)+'</dt><dd>'+e(value)+'</dd>';
  let html=rosterLink('Back to '+(account.role==='admin'||account.role==='organiser'?'tank':'my shifts'),account.role==='admin'||account.role==='organiser'?'tank/'+t.id:'fleet')+
    '<h2>'+e(t.name)+' · Shift details</h2><p>'+e(rosterTime(s))+'</p><dl class="account-data">'+dl('Pickup',s.pickup)+dl('Destination',s.destination)+dl('Return by',s.end+' · '+s.returnTo)+dl('Driver',s.driverName||'Driver needed')+dl('Driver status',s.driverStatus)+'</dl><h3>Crew</h3>';
  html+=s.crew.length?s.crew.map(c=>'<div class="shift-row"><span>'+e(c.name)+' · '+e(c.travel==='ride'?'riding':'meeting on site')+' · '+e(c.status)+'</span>'+
    (t.canAssignCrew?rosterSimpleAction('removeCrew','Remove '+c.name,ctx+' data-member="'+e(c.memberId)+'"'):'')+'</div>').join(''):'<p>No crew assigned.</p>';
  if(t.canSchedule)html+=rosterForm('editShift','Edit shift',
    '<p>Changing the date or times asks the driver and crew to accept again.</p>'+
    [['date','Shift date',s.date,'date'],['start','Pickup time',s.start,'time'],['end','Return by',s.end,'time'],
      ['pickup','Pickup location',s.pickup],['destination','Destination',s.destination],['returnTo','Return location',s.returnTo]]
      .map(([name,label,value,type='text'])=>rosterTextField(name,label,type,'required '+(type==='text'?'maxlength="180" ':'')+'value="'+e(value)+'"')).join(''),'Save shift',ctx);
  if(t.canSchedule)html+=rosterForm('assignDriver','Assign or replace driver',field('Driver',rosterSelect('driverId','<option value="">Leave shift open</option>'+rosterOptions(people,'driver',s.driverId))),'Save driver',ctx);
  if(t.canAssignCrew&&people.some(p=>p.role==='bochur'))html+=rosterForm('assignCrew','Assign a bochur',field('Bochur',rosterSelect('memberId',rosterOptions(people,'bochur')))+field('Travel',travel)+field('Standby','<input name="standby" type="checkbox">'),'Save crew assignment',ctx);
  if(account.role==='driver'&&s.driverId===account.id) {
    if(s.driverStatus==='assigned')html+=rosterSimpleAction('acceptDriver','Accept driving shift',ctx);
    html+=rosterSimpleAction('cancelDriver','Release driving assignment',ctx);
  }
  const myCrew=s.crew.find(c=>c.memberId===account.id);
  if(myCrew){
    if(myCrew.status==='assigned')html+=rosterForm('acceptCrew','Accept crew assignment',field('Travel',travel.replace('value="'+myCrew.travel+'"','value="'+myCrew.travel+'" selected')),'Confirm attendance',ctx);
    html+=rosterSimpleAction('cancelCrew','Withdraw from shift',ctx);
  }
  html+='<p><a href="https://www.google.com/maps/dir/?api=1&amp;travelmode=driving&amp;destination='+e(encodeURIComponent(s.pickup))+'" target="_blank" rel="noopener noreferrer">Pickup directions</a></p>';
  return html+fieldCommunityReturnPanel(s)+fieldCustodyPanel(s)+fieldFleetPanel(s)+fieldMediaPanel(s)+fieldOutreachPanel(s)+'<div id="field-status"></div><div id="field-offline"></div>';
}
function renderRosterPanel(root) {
  const route=location.hash.slice(1).split('/');
  const tank=rosterHomeData.tanks.find(t=>t.id===route[1]),shift=rosterHomeData.shifts.find(s=>s.id===route[1]);
  const detail=route[0]==='shift'&&!!shift;
  const missing=(route[0]==='tank'&&!tank)||(route[0]==='shift'&&!shift);
  root.innerHTML=missing?'<p>This record is unavailable to your account.</p>'+rosterLink('Return to roster','fleet'):
    detail?rosterShiftView(shift):route[0]==='tank'&&tank?rosterTankView(tank):rosterHomeView();
  if(detail) {
    loadFieldCustody(shift.id);
    fieldStatusMount(root.querySelector('#field-status'),shift.id);
    if(['driver','bochur'].includes(account.role))root.querySelector('#field-offline').insertAdjacentHTML('beforeend',fieldOfflinePanel(shift,rosterHomeData.tanks.find(t=>t.id===shift.tankId)));
  } else if(!missing && route[0]!=='tank'){
    root.insertAdjacentHTML('beforeend',fieldCoverInbox()+fieldMediaPanel());
    const reminders=document.createElement('div');root.append(reminders);fieldRemindersMount(reminders);
    const delivery=document.createElement('div');root.append(delivery);fieldWhatsAppMount(delivery);
  }
  root.insertAdjacentHTML('beforeend','<p data-roster-note role="status"></p>');
}
async function loadFieldHome(){
  const root=document.getElementById('field-home');if(!root||!account)return;
  const request=++rosterRequestSequence, actor=account.id;
  try{
    await fieldCommunityReady;
    const res=await fetch('/api/v1/field/roster',{cache:'no-store',credentials:'same-origin'});
    if(!res.ok)throw Error();
    const data=await res.json();
    if(!root.isConnected||account?.id!==actor||request!==rosterRequestSequence)return;
    rosterHomeData=data;rosterHomeActor=actor;renderRosterPanel(root);
  }catch {
    if(root.isConnected&&account?.id===actor)root.innerHTML='<h2>'+e(rosterHomeTitle[account.role])+'</h2><p>Could not load your roster.</p><button type="button" onclick="loadFieldHome()">Retry</button>';
  }
}
document.addEventListener('submit',async event=>{
  const f=event.target.closest('form[data-field-action]');if(!f)return;
  event.preventDefault();
  const root=f.closest('#field-home');if(!root||account?.id!==rosterHomeActor||f.dataset.sending)return;
  const data=Object.fromEntries(new FormData(f));
  for(const key of ['seats','capacity'])if(key in data)data[key]=Number(data[key]);
  if(!data.organiserId)delete data.organiserId;
  if('driverId' in data&&!data.driverId)data.driverId=null;
  if(f.elements.standby)data.standby=f.elements.standby.checked;
  const action=f.dataset.fieldAction;
  if(f.dataset.tank)data.tankId=f.dataset.tank;
  if(f.dataset.shift){data.shiftId=f.dataset.shift;data.version=Number(f.dataset.version);}
  if(f.dataset.member)data.memberId=f.dataset.member;
  const fingerprint=JSON.stringify(data);if(f.dataset.payload!==fingerprint){f.dataset.request=crypto.randomUUID();f.dataset.payload=fingerprint;}
  const payload={action,requestId:f.dataset.request,...data},note=root.querySelector('[data-roster-note]');
  f.dataset.sending='1';const submit=event.submitter||f.querySelector('button[type=submit]');if(submit)submit.disabled=true;
  try{
    const res=await fetch('/api/v1/field/roster',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await res.json();if(!res.ok)throw Error(String(result.error||'Save failed').replaceAll('_',' '));
    if(!root.isConnected)return;
    if(action==='createTank')location.hash='tank/'+result.id;
    else if(action==='createShift')location.hash='shift/'+result.id;
    else await loadFieldHome();
  }catch(err){if(note){note.textContent=err.message+'. Refresh your roster to check the latest assignment.';note.scrollIntoView({block:'nearest'});}}
  finally{delete f.dataset.sending;if(submit)submit.disabled=false;}
});
