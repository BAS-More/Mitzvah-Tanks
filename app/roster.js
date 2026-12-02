var rosterWeek = '';
function rosterDate(value, offset = 0) {
  const d = new Date(String(value).slice(0, 10) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
function rosterMonday(value) {
  const day = new Date(value + 'T12:00:00Z').getUTCDay();
  return rosterDate(value, -((day + 6) % 7));
}
function rosterDay(value, short = false) {
  return new Intl.DateTimeFormat('en-AU', {weekday:short?'short':'long',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(value + 'T12:00:00Z'));
}
function rosterRefresh() {
  const root = document.getElementById('roster-page');
  if(root) root.outerHTML = viewRoster();
}
function rosterMove(n) { rosterWeek = rosterDate(rosterWeek,n); rosterRefresh(); }
function rosterArg(id) { return JSON.stringify(String(id)); }
function rosterBtn(label, action, kind='secondary') {
  return '<button type="button" class="'+kind+'" onclick="'+e(action)+'">'+e(label)+'</button>';
}
function rosterFormBtn(text) { return '<button type="submit" class="primary">'+e(text)+'</button>'; }
function rosterHint(text) { return '<p class="muted">'+e(text)+'</p>'; }
function rosterOptions(rows, active, first) {
  return (first === undefined ? '' : '<option value="">'+e(first)+'</option>') + rows.map(x=>'<option value="'+e(x.id)+'"'+(x.id===active?' selected':'')+'>'+e(x.name)+'</option>').join('');
}
function rosterInput(name, type, value, extra='') { return '<input name="'+name+'" type="'+type+'" value="'+e(value??'')+'" '+extra+'>'; }
function rosterRosterAdmin() { return role === 'admin'; }
function rosterScope(scope) {
  if(rosterRosterAdmin())return true;
  const assigned=S.people.find(p=>p.id===personId)?.scope||[];
  return role==='assistant' && (Array.isArray(assigned)?assigned:String(assigned).split(',').map(v=>v.trim())).includes(scope);
}
function rosterShift(id) { return S.shifts.find(s=>s.id===id); }
function rosterTank(s) { return S.tanks.find(t=>t.id===s.tank) || {name:'Unassigned tank', capacity:0,seats:0}; }
function rosterEligibleDriver(id) { return S.people.some(p=>p.id===id && p.role==='driver' && p.approved===true); }
function rosterCapacity(s) { return Math.max(0,Number(s.capacity??rosterTank(s).capacity??0)); }
function rosterRiding(s) { return (s.crew||[]).filter(id=>s.travel?.[id]!=='meet').length; }
function rosterSeats(s) { return Math.max(0,Number(rosterTank(s).seats??0)-1); }
function rosterMember(s,id) { return s.driver===id || (s.crew||[]).includes(id); }
function rosterOverlap(a,b) { return a.date===b.date && a.start<b.end && b.start<a.end; }
function rosterClash(s, person) { return S.shifts.find(x=>x.id!==s.id && rosterMember(x,person) && rosterOverlap(s,x)); }
function rosterBooking(s) { return (S.bookings||[]).find(b=>b.tank===s.tank && b.from<=s.date && s.date<=b.to); }
function rosterWrite(text) { closeDialog(); persist(text); }
function rosterCrewRows(s) {
  return (s.crew||[]).map(id=>personName(id)+(s.travel?.[id]==='meet'?' · meeting on site':' · riding')).join(', ') || 'No bochrim assigned yet';
}
function rosterGetWeek() {
  if(!rosterWeek) rosterWeek=rosterMonday((S.shifts[0]?.date||'2026-12-03').slice(0,10));
  return rosterWeek;
}
function rosterWeekHeader(week,last) {
  return '<div class="sectionhead"><div><small class="muted">Weekly roster</small><h2>'+e(rosterDay(week,true))+' – '+
    e(rosterDay(last,true))+'</h2></div><div class="actions">'+rosterBtn('Previous week','rosterMove(-7)')+
    rosterBtn('Next week','rosterMove(7)')+'</div></div>';
}
function viewRoster() {
  const week=rosterGetWeek(), last=rosterDate(week,6);
  const shifts=S.shifts.filter(s=>s.date>=week&&s.date<=last).sort((a,b)=>(a.date+a.start+a.tank).localeCompare(b.date+b.start+b.tank));
  if(role==='driver'||role==='bochur')return rosterPersonalWeek(week,last,shifts);
  const admin=rosterRosterAdmin(), drivers=rosterScope('Drivers'), crewManager=rosterScope('Bochrim'), pending=shifts.reduce((n,s)=>n+(s.standby||[]).length,0);
  const shown=shifts.map(s=>{
    const own=rosterMember(s,personId), booking=rosterBooking(s);
    const status=own?'Your shift':!s.driver?'Driver needed':s.status||'Scheduled';
    return '<article class="card roster-shift"><div class="sectionhead"><div><small class="muted">'+e(rosterDay(s.date,true))+' · '+e(s.start)+'–'+e(s.end)+'</small><h3>'+e(tankName(s.tank))+'</h3></div>'+tag(status,!s.driver?'amber':'')+'</div><p><strong>'+e(s.destination||'Destination to be confirmed')+'</strong></p><p class="muted">'+e(s.driver?personName(s.driver):'Open driver shift')+' · '+(s.crew||[]).length+' / '+rosterCapacity(s)+' bochrim'+(booking?' · '+e(booking.org):'')+'</p><div class="actions">'+rosterBtn('Shift details','rosterDetails('+rosterArg(s.id)+')')+(drivers?rosterBtn('Edit','rosterEditShift('+rosterArg(s.id)+')'):'')+'</div></article>';
  }).join('');
  const availability=(S.availability||[]).filter(x=>x.date>=week&&x.date<=last&&(x.person===personId||rosterScopesPerson(x.person)));
  const shiftActions=drivers?rosterBtn('Add shift','rosterEditShift()','primary'):'';
  return '<div id="roster-page" class="stack"><section class="panel">'+rosterWeekHeader(week,last)+
    '<div class="actions">'+shiftActions+(admin?rosterBtn('Organisation bookings','rosterBookings()')+rosterBtn('Tank capacity','rosterCapacityForm()'):'')+'</div></section><div class="grid2">'+(shown||'<div class="panel">'+empty('No shifts this week.')+'</div>')+'</div>'+(crewManager&&pending?'<section class="panel"><strong>'+pending+' standby request'+(pending===1?'':'s')+'</strong>'+rosterHint('Open shift details to accept or decline.')+'</section>':'')+((drivers||crewManager)?'<section class="panel"><h3>Crew availability</h3>'+(availability.length?availability.map(x=>'<div class="row"><span>'+e(personName(x.person))+' · '+e(rosterDay(x.date,true))+' · '+e(x.start)+'–'+e(x.end)+'</span>'+rosterBtn('Remove','rosterRemoveAvailability('+rosterArg(x.id)+')')+'</div>').join(''):rosterHint('No availability entered for this week.'))+'</section>':'')+'</div>';
}
function rosterPersonalWeek(week,last,shifts) {
  const person=S.people.find(p=>p.id===personId);
  const driver=role==='driver', own=shifts.filter(s=>rosterMember(s,personId)||(s.standby||[]).includes(personId));
  const open=shifts.filter(s=>driver?!s.driver:!own.includes(s));
  const availability=(S.availability||[]).filter(a=>a.person===personId&&a.date>=week&&a.date<=last)
    .sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
  const dates=Array.from({length:7},(_,i)=>{
    const id=rosterDate(week,i); return {id,name:rosterDay(id)};
  });
  const blocks=availability.map(a=>'<div class="row"><span>'+e(rosterDay(a.date,true)+' · '+a.start+'–'+a.end)+'</span>'+
    rosterBtn('Remove','rosterRemoveAvailability('+rosterArg(a.id)+')')+'</div>').join('');
  const profileAction=driver?'dvProfile('+rosterArg(personId)+')':'rosterCrewDetails()';
  const needsSetup=driver?!person?.approved&&!person?.demoLicence:!person?.crewProfileComplete;
  const availabilityPanel='<details id="roster-availability"><summary>My availability'+(availability.length?' ('+availability.length+')':'')+'</summary><div class="stack">'+blocks+
    '<form class="stack" onsubmit="rosterSaveAvailability(event)"><div class="gridform">'+
    field('Day','<select name="date" required>'+rosterOptions(dates,'','Choose a day')+'</select>')+
    field('From',rosterInput('start','time','09:00','required'))+field('Until',rosterInput('end','time','12:00','required'))+
    '</div><div class="actions">'+rosterFormBtn('Add availability')+'</div></form></div></details>';
  return '<div id="roster-page" class="stack"><section class="panel stack">'+rosterWeekHeader(week,last)+
    '<div class="sectionhead"><div><h3>'+e(person?.name)+'</h3>'+(person?.phone?'<div class="muted">'+e(person.phone)+'</div>':'')+'</div>'+
    rosterBtn(needsSetup?(driver?'Set up driver profile':'Set up bochur profile'):'Edit my details',profileAction,needsSetup?'primary':'secondary')+'</div>'+
    (driver&&needsSetup?'':availabilityPanel)+'</section>'+
    '<section class="stack" aria-labelledby="available-shifts"><h2 id="available-shifts" tabindex="-1">Available shifts</h2>'+
    (driver&&!rosterEligibleDriver(personId)?rosterHint('You can take shifts once the organiser approves your driver profile.'):'')+
    (open.length?rosterDayList(open,availability,true):empty('No open shifts this week.'))+'</section>'+
    '<section class="stack" aria-labelledby="my-shifts"><h2 id="my-shifts" tabindex="-1">My shifts</h2>'+
    (own.length?rosterDayList(own,availability,false):empty('No shifts booked this week.'))+'</section></div>';
}
function rosterDayList(shifts,availability,open) {
  const days=new Map();
  for(const shift of shifts) {
    if(!days.has(shift.date))days.set(shift.date,[]);
    days.get(shift.date).push(shift);
  }
  return [...days].map(([date,dayShifts])=>'<div class="panel roster-day"><h3>'+e(rosterDay(date))+'</h3><ul role="list">'+
    dayShifts.map(s=>rosterPersonalShift(s,availability,open)).join('')+'</ul></div>').join('');
}
function rosterPersonalShift(s,availability,open) {
  const arg=rosterArg(s.id), standby=(s.standby||[]).includes(personId);
  const match=availability.some(a=>a.date===s.date&&a.start<=s.start&&a.end>=s.end);
  const meeting=role==='bochur'&&s.travel?.[personId]==='meet';
  const place=meeting?s.destination:s.pickup;
  const status=open?(availability.length?(match?'Fits your availability':'Outside your availability'):''):
    standby?'On standby':role==='driver'&&s.driverAccepted===false?'Please confirm':'Your shift';
  return '<li class="roster-list-row"><div class="roster-list-time">'+e(s.start+' – '+s.end)+'</div><div><strong>'+e(tankName(s.tank))+'</strong>'+
    '<div class="muted">'+e((meeting?'Meet at ':'Pickup: ')+(place||'To be confirmed'))+'</div>'+(status?tag(status,standby?'amber':''):'')+'</div>'+
    (open&&rosterClash(s,personId)?'<div class="muted">Overlaps one of your shifts</div>':'')+
    '<div class="actions">'+rosterSignupActions(s)+(place?dvDir(place,meeting?'Meeting directions':'Pickup directions'):'')+
    rosterBtn('Shift details','rosterDetails('+arg+')')+'</div></li>';
}
function rosterOpenPersonalChoice(target) {
  closeDialog();
  if(target==='availability') {
    const panel=document.getElementById('roster-availability');
    if(panel){panel.open=true;panel.querySelector('select')?.focus();}
  }else document.getElementById('available-shifts')?.focus();
}
function rosterSkillName(value) { return String(value||'').trim().replace(/\s+/g,' '); }
function rosterSuggestedCrewSkills() {
  const counts=new Map();
  for(const p of S.people.filter(person=>person.role==='bochur')) {
    const seen=new Set();
    for(const value of p.skills||[]) {
      const name=rosterSkillName(value), key=name.toLowerCase();
      if(!key||seen.has(key))continue;
      seen.add(key);
      if(!counts.has(key))counts.set(key,{name,count:0});
      counts.get(key).count++;
    }
  }
  return [...counts.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'en-AU')).slice(0,10).map(s=>s.name);
}
function rosterCrewSkillOption(name,selected) {
  return '<label class="row"><span>'+e(name)+'</span><input type="checkbox" name="skill" value="'+e(name)+'"'+
    (selected?' checked':'')+' style="width:1.2rem;height:1.2rem"></label>';
}
function rosterCrewDetails() {
  const p=S.people.find(x=>x.id===personId&&x.role==='bochur');
  if(role!=='bochur'||!p)return;
  const saved=new Map((p.skills||[]).map(name=>[name.toLowerCase(),name]));
  const options=new Map(rosterSuggestedCrewSkills().map(name=>[name.toLowerCase(),name]));
  const suggested=[...options].map(([key,name])=>rosterCrewSkillOption(saved.get(key)||name,saved.has(key))).join('');
  const added=[...saved].filter(([key])=>!options.has(key)).map(([,name])=>rosterCrewSkillOption(name,true)).join('');
  dialog(p.crewProfileComplete?'Edit bochur profile':'Set up bochur profile','<form class="stack" onsubmit="rosterSaveCrewDetails(event)">'+
    rosterHint('Use fictional contact details in the walkthrough.')+'<div class="gridform">'+
    field('Full name',rosterInput('name','text',p.name,'required maxlength="80"'))+
    field('Contact number',rosterInput('phone','tel',p.phone,'maxlength="30"'))+
    field('Email',rosterInput('email','email',p.email,'maxlength="120"'))+
    field('Address',rosterInput('address','text',p.address,'maxlength="240"'))+'</div>'+
    '<fieldset class="stack"><legend>Skills</legend>'+
    (suggested?'<div class="stack"><strong>Top skills</strong><div class="grid2">'+suggested+'</div></div>':
      rosterHint('Suggestions appear as bochrim save skills.'))+
    '<div class="grid2" data-crew-skills>'+added+'</div>'+
    '<div class="actions">'+field('Add another skill',rosterInput('customSkill','text','','maxlength="80" '+
    'onkeydown="if(event.key===\'Enter\'){event.preventDefault();rosterAddCrewSkill(this.form)}"'))+
    '<button type="button" class="secondary" onclick="rosterAddCrewSkill(this.form)">Add skill</button></div></fieldset>'+
    '<div class="actions">'+rosterFormBtn('Save profile')+'</div></form>');
}
function rosterAddCrewSkill(form) {
  const input=form.elements.customSkill, name=rosterSkillName(input.value);
  if(!name||name.length>80)return toast('Enter a skill up to 80 characters.');
  const list=form.querySelector('[data-crew-skills]');
  const existing=[...form.querySelectorAll('input[name="skill"]')].find(option=>option.value.toLowerCase()===name.toLowerCase());
  if(existing)existing.checked=true;
  else list.insertAdjacentHTML('beforeend',rosterCrewSkillOption(name,true));
  input.value='';input.focus();
}
function rosterSaveCrewDetails(event) {
  event.preventDefault();
  const p=S.people.find(x=>x.id===personId&&x.role==='bochur');
  if(role!=='bochur'||!p)return;
  const data=new FormData(event.target), name=String(data.get('name')||'').trim(), phone=String(data.get('phone')||'').trim();
  const email=String(data.get('email')||'').trim(), address=String(data.get('address')||'').trim();
  if(!name||name.length>80||phone.length>30||email.length>120||address.length>240)return toast('Check the name and contact details.');
  const skills=new Map();
  for(const value of [...data.getAll('skill'),data.get('customSkill')]) {
    const label=rosterSkillName(value);
    if(label.length>80)return toast('Keep each skill to 80 characters.');
    if(label&&!skills.has(label.toLowerCase()))skills.set(label.toLowerCase(),label);
  }
  Object.assign(p,{name,phone,email,address,skills:[...skills.values()],crewProfileComplete:true});
  rosterWrite('Updated details for '+name);
}
function rosterSaveAvailability(ev) {
  ev.preventDefault(); if(!['bochur','driver'].includes(role))return;
  const d=Object.fromEntries(new FormData(ev.target));
  const week=rosterGetWeek();
  if(!Array.from({length:7},(_,i)=>rosterDate(week,i)).includes(d.date))return toast('Choose a day in this week.');
  if(!d.start||!d.end||d.end<=d.start)return toast('End time must follow start time.');
  S.availability ||= [];
  if(S.availability.some(x=>x.person===personId&&rosterOverlap(x,d)))return toast('You already have availability during this time.');
  S.availability.push({id:uid(),person:personId,date:d.date,start:d.start,end:d.end}); rosterWrite('Added availability for '+personName(personId));
  rosterOpenPersonalChoice('availability');
}
function rosterScopesPerson(id) {
  const p=S.people.find(x=>x.id===id);
  return !!p && (rosterRosterAdmin()||(p.role==='driver'&&rosterScope('Drivers'))||(p.role==='bochur'&&rosterScope('Bochrim')));
}
function rosterRemoveAvailability(id) {
  const x=(S.availability||[]).find(x=>x.id===id);
  if(!x||(!rosterScopesPerson(x.person)&&x.person!==personId))return;
  S.availability=S.availability.filter(a=>a.id!==id); persist('Removed availability for '+personName(x.person));
  if(role==='driver'||role==='bochur')rosterOpenPersonalChoice('availability');
}
function rosterEditShift(id) {
  if(!rosterScope('Drivers'))return; const s=rosterShift(id)||{};
  dialog(id?'Edit shift':'Add shift','<form class="stack" onsubmit="'+e('rosterSaveShift(event,'+rosterArg(id||'')+')')+'"><div class="gridform">'+field('Tank','<select name="tank" required>'+rosterOptions(S.tanks,s.tank)+'</select>')+field('Date',rosterInput('date','date',s.date||rosterGetWeek(),'required'))+field('Pickup time',rosterInput('start','time',s.start||'09:00','required'))+field('Return by',rosterInput('end','time',s.end||'12:00','required'))+field('Pickup location',rosterInput('pickup','text',s.pickup,'required maxlength="180"'))+field('Destination / area',rosterInput('destination','text',s.destination,'required maxlength="180"'))+field('Return location',rosterInput('returnTo','text',s.returnTo,'required maxlength="180"'))+field('Approved driver','<select name="driver">'+rosterOptions(S.people.filter(p=>p.role==='driver'&&p.approved===true),s.driver,'Open for a driver')+'</select>')+field('Bochrim capacity',rosterInput('capacity','number',s.capacity??'','min="1" max="999" placeholder="Use tank default"'))+'</div>'+rosterFormBtn('Save shift')+'</form>');
}
function rosterSaveShift(ev,id) {
  ev.preventDefault(); if(!rosterScope('Drivers'))return;
  const form=Object.fromEntries(new FormData(ev.target)), prev=id?rosterShift(id):null;
  const s={...(prev||{id:uid(),crew:[],standby:[],status:'Scheduled'}),...form};
  ['pickup','destination','returnTo'].forEach(k=>s[k]=s[k].trim());
  if(!s.pickup||!s.destination||!s.returnTo)return toast('Enter all three locations.');
  if(form.capacity==='')delete s.capacity; else s.capacity=Number(form.capacity);
  if(s.end<=s.start)return toast('Return time must follow pickup time.');
  if(S.shifts.some(x=>x.id!==s.id&&x.tank===s.tank&&rosterOverlap(s,x)))return toast('This tank already has a shift at that time.');
  if(s.driver&&(!rosterEligibleDriver(s.driver)||rosterClash(s,s.driver)))return toast('Choose an approved driver who is free at this time.');
  if((s.crew||[]).some(p=>rosterClash(s,p)))return toast('A booked bochur has another shift at this time.');
  if((s.crew||[]).length>rosterCapacity(s)||rosterRiding(s)>rosterSeats(s))return toast('Current crew exceeds the proposed capacity or seat count.');
  if(prev&&prev.tank!==s.tank&&(prev.equipmentChecklist||prev.stocktake))return toast('This shift has equipment or stocktake records. Keep its tank and create a new shift for a replacement.');
  const custody=(S.handovers||[]).filter(h=>h.shift===s.id);
  if(custody.some(h=>h.phase!=='pending')&&prev&&(prev.driver!==s.driver||prev.tank!==s.tank||prev.date!==s.date||prev.start!==s.start||prev.pickup!==s.pickup))return toast('The tank handover has already started. Keep its custody details intact and create a new shift for the replacement.');
  const pendingKeys=custody.filter(h=>h.phase==='pending');
  if(pendingKeys.length&&(!s.driver||s.tank!==prev?.tank||pendingKeys.some(h=>h.from===s.driver)))return toast('This shift has a pending tank handover. Choose a different incoming driver and retain the same tank.');
  if(s.driver!==prev?.driver||s.date!==prev?.date||s.start!==prev?.start||s.end!==prev?.end||s.pickup!==prev?.pickup||s.tank!==prev?.tank){
    s.driverAccepted=false; s.assignmentRevision=(prev?.assignmentRevision||0)+1;
  }
  pendingKeys.forEach(h=>{ h.to=s.driver; h.due=s.date+'T'+s.start; h.place=s.pickup; });
  if(prev)Object.assign(prev,s); else S.shifts.push(s);
  if(prev&&form.capacity==='')delete prev.capacity;
  rosterWeek=rosterMonday(s.date);rosterWrite('Saved roster for '+tankName(s.tank)+' on '+s.date);
}
function rosterCrewFull(s,mode) {
  return (s.crew||[]).length>=rosterCapacity(s)||(mode==='ride'&&rosterRiding(s)>=rosterSeats(s));
}
function rosterSignupActions(s) {
  const arg=rosterArg(s.id);
  if(rosterClash(s,personId))return '';
  if(role==='driver'&&rosterEligibleDriver(personId)) {
    if(!s.driver)return rosterBtn('Take this shift','rosterTakeDriver('+arg+')','primary');
    if(s.driver===personId&&s.driverAccepted===false)return rosterBtn('Accept assignment','rosterTakeDriver('+arg+')','primary');
  }
  if(role==='bochur'&&!rosterMember(s,personId)&&!(s.standby||[]).includes(personId)) {
    return rosterBtn(rosterCrewFull(s,'ride')?'Standby · riding':'Join the tank','rosterJoinCrew('+arg+', "ride")','primary')+
      rosterBtn(rosterCrewFull(s,'meet')?'Standby · meet on site':'Join on site','rosterJoinCrew('+arg+', "meet")');
  }
  return '';
}
function rosterDetails(id) {
  const s=rosterShift(id); if(!s)return;
  const arg=rosterArg(id), opts=s.crew||[], wait=s.standby||[], booked=rosterBooking(s);
  let actions=rosterSignupActions(s), queue='';
  if(eqShiftAccess(s))actions+=rosterBtn('Equipment checklist','eqChecklist('+arg+')');
  if(eqStocktakeAccess(s))actions+=rosterBtn(s.stocktake?'Review shift stocktake':'Shift stocktake','eqStocktake('+arg+')');
  if(role==='bochur'&&(opts.includes(personId)||wait.includes(personId)))actions+=rosterBtn('Withdraw from shift','rosterWithdraw('+arg+')');
  if(rosterScope('Drivers'))actions+=rosterBtn('Edit shift','rosterEditShift('+arg+')');
  if(rosterScope('Bochrim')) {
    if(wait.length)queue='<h3>Standby requests</h3>'+wait.map(p=>'<div class="row"><span>'+e(personName(p))+' · '+e(s.requestMode?.[p]==='meet'?'Meeting on site':'Riding')+'</span><div class="actions">'+rosterBtn('Accept','rosterStandby('+arg+','+rosterArg(p)+',true)')+rosterBtn('Decline','rosterStandby('+arg+','+rosterArg(p)+',false)')+'</div></div>').join('');
    const remaining=S.people.filter(p=>p.role==='bochur'&&!opts.includes(p.id)&&!wait.includes(p.id));
    if(remaining.length)queue+='<form class="stack" onsubmit="'+e('rosterAdminAssign(event,'+arg+')')+'"><h3>Assign a bochur</h3><div class="gridform">'+field('Bochur','<select name="crew">'+rosterOptions(remaining)+'</select>')+field('Travel','<select name="mode"><option value="ride">Riding</option><option value="meet">Meeting on site</option></select>')+'</div>'+rosterFormBtn('Assign to shift')+'</form>';
    if(opts.length)queue+='<details><summary>Manage crew</summary>'+opts.map(p=>'<div class="row"><span>'+e(personName(p))+'</span>'+rosterBtn('Remove','rosterAdminRemove('+arg+','+rosterArg(p)+')')+'</div>').join('')+'</details>';
  }
  const line=(label,value)=>'<div class="row"><span class="muted">'+e(label)+'</span><strong>'+e(value)+'</strong></div>';
  const personal=role==='driver'||role==='bochur';
  const crewInfo=line('Driver',s.driver?personName(s.driver)+(s.driverAccepted===false?' · awaiting confirmation':''):'Open for signup')+
    line('Crew',opts.length+' / '+rosterCapacity(s)+' bochrim')+line('Riding',rosterRiding(s)+' / '+rosterSeats(s)+' passenger seats')+
    rosterHint(rosterCrewRows(s))+(booked?line('Assigned organisation',booked.org):'');
  const locations=line('Destination',s.destination)+line('Return by',s.end+' · '+s.returnTo);
  const meeting=role==='bochur'&&s.travel?.[personId]==='meet';
  const place=meeting?s.destination:s.pickup;
  const directions=personal&&place?dvDir(place,meeting?'Meeting directions':'Pickup directions'):'';
  dialog(tankName(s.tank)+' · shift details','<div class="stack">'+line('Shift',rosterDay(s.date,true)+' · '+s.start+'–'+s.end)+line(meeting?'Meet at':'Pickup',place)+
    (wait.includes(personId)?tag('You are on standby','amber'):'')+
    (personal&&rosterClash(s,personId)?rosterHint('Overlaps one of your shifts'):'')+
    (personal?'<div class="actions">'+actions+directions+'</div><details><summary>More shift details</summary>'+locations+crewInfo+'</details>':
      locations+crewInfo+'<div class="actions">'+actions+'</div>')+queue+'</div>');
}
function rosterTakeDriver(id) {
  const s=rosterShift(id);
  if(!s||role!=='driver'||!rosterEligibleDriver(personId))return toast('An approved driver is required.');
  if((s.driver&&s.driver!==personId)||rosterClash(s,personId))return toast('This shift is no longer available.');
  s.driver=personId; s.driverAccepted=true; rosterWrite(personName(personId)+' accepted the '+s.start+' shift for '+tankName(s.tank));
}
function rosterPutCrew(s,p,mode) {
  (s.crew ||= []).push(p); (s.travel ||= {})[p]=mode;
}
function rosterJoinCrew(id,mode) {
  const s=rosterShift(id);if(!s||role!=='bochur'||!['ride','meet'].includes(mode))return;
  if((s.crew||[]).includes(personId)||(s.standby||[]).includes(personId))return toast('You are already on this shift list.');
  if(rosterClash(s,personId))return toast('You already have a shift at this time.');
  if(rosterCrewFull(s,mode)) {
    (s.standby ||= []).push(personId); (s.requestMode ||= {})[personId]=mode; rosterWrite(personName(personId)+' requested standby for '+tankName(s.tank)); return;
  }
  rosterPutCrew(s,personId,mode);rosterWrite(personName(personId)+' joined '+tankName(s.tank));
}
function rosterAdminAssign(ev,id) {
  ev.preventDefault(); if(!rosterScope('Bochrim'))return;
  const s=rosterShift(id), d=Object.fromEntries(new FormData(ev.target));
  if(!s||!S.people.some(p=>p.id===d.crew&&p.role==='bochur')||(s.crew||[]).includes(d.crew)||(s.standby||[]).includes(d.crew))return;
  if(rosterClash(s,d.crew))return toast('This bochur is already booked at this time.');
  if((s.crew||[]).length>=rosterCapacity(s))return toast('Increase the shift capacity before assigning another bochur.');
  if(d.mode==='ride'&&rosterRiding(s)>=rosterSeats(s))return toast('No passenger seat is available. Choose meeting on site if agreed.');
  rosterPutCrew(s,d.crew,d.mode);rosterWrite('Assigned '+personName(d.crew)+' to '+tankName(s.tank));
}
function rosterAdminRemove(id,p) {
  const s=rosterShift(id);if(!s||!rosterScope('Bochrim'))return;
  s.crew=(s.crew||[]).filter(x=>x!==p);if(s.travel)delete s.travel[p];
  rosterWrite('Removed '+personName(p)+' from '+tankName(s.tank));
}
function rosterWithdraw(id) {
  const s=rosterShift(id);if(!s||role!=='bochur')return;
  s.crew=(s.crew||[]).filter(x=>x!==personId);s.standby=(s.standby||[]).filter(x=>x!==personId);if(s.travel)delete s.travel[personId];if(s.requestMode)delete s.requestMode[personId];
  rosterWrite(personName(personId)+' withdrew from '+tankName(s.tank));
}
function rosterStandby(id,p,approve) {
  const s=rosterShift(id);if(!s||!rosterScope('Bochrim')||!(s.standby||[]).includes(p))return;
  if(approve) {
    if(rosterClash(s,p))return toast('This bochur is already rostered at this time.');
    const mode=s.requestMode?.[p]||'ride';
    if(mode==='ride'&&rosterRiding(s)>=rosterSeats(s))return toast('No passenger seat is available. Adjust riding assignments before approving.');
    if((s.crew||[]).length>=rosterCapacity(s)) {
      if(!window.confirm('Approve one extra bochur and increase this shift’s volunteer limit by one?'))return;
      s.capacity=(s.crew||[]).length+1;
    }
    rosterPutCrew(s,p,mode);
  }
  s.standby=s.standby.filter(x=>x!==p);if(s.requestMode)delete s.requestMode[p];
  rosterWrite((approve?'Approved ':'Declined ')+personName(p)+' standby request');
}
function rosterBookings() {
  if(!rosterRosterAdmin())return;
  const existing=(S.bookings||[]).map(b=>'<div class="row"><div><strong>'+e(b.org)+'</strong><br><span class="muted">'+e(tankName(b.tank))+' · '+e(b.from)+' to '+e(b.to)+'</span></div>'+rosterBtn('Remove','rosterDropBooking('+rosterArg(b.id)+')')+'</div>').join('');
  dialog('Organisation bookings','<div class="stack">'+(existing||rosterHint('No tanks currently reserved for an organisation.'))+'<form class="stack" onsubmit="rosterSaveBooking(event)"><h3>Reserve a tank</h3><div class="gridform">'+field('Tank','<select name="tank">'+rosterOptions(S.tanks)+'</select>')+field('Organisation',rosterInput('org','text','','required maxlength="120"'))+field('First day',rosterInput('from','date',rosterGetWeek(),'required'))+field('Last day (inclusive)',rosterInput('to','date',rosterGetWeek(),'required'))+'</div>'+rosterFormBtn('Reserve tank')+'</form></div>');
}
function rosterSaveBooking(ev) {
  ev.preventDefault(); if(!rosterRosterAdmin())return;
  const d=Object.fromEntries(new FormData(ev.target));d.org=d.org.trim();
  if(!d.org||d.from>d.to)return toast('Enter an organisation and a valid date range.');
  if((S.bookings||[]).some(b=>b.tank===d.tank&&d.from<=b.to&&b.from<=d.to))return toast('This tank is already reserved during those dates.');
  (S.bookings ||= []).push({id:uid(),...d});rosterWrite('Reserved '+tankName(d.tank)+' for '+d.org);
}
function rosterDropBooking(id) {
  if(!rosterRosterAdmin())return;
  S.bookings=(S.bookings||[]).filter(b=>b.id!==id);rosterWrite('Removed organisation booking');
}
function rosterCapacityForm(id) {
  if(!rosterRosterAdmin())return;const t=S.tanks.find(x=>x.id===id)||S.tanks[0];if(!t)return;
  dialog('Tank capacity','<form class="stack" onsubmit="rosterSaveCapacity(event)"><div class="gridform">'+field('Tank','<select name="tank" onchange="rosterCapacityForm(this.value)">'+rosterOptions(S.tanks,t.id)+'</select>')+field('Bochrim limit',rosterInput('capacity','number',t.capacity,'min="1" max="999" required'))+field('Seats, including the driver',rosterInput('seats','number',t.seats,'min="1" max="100" required'))+'</div>'+rosterHint('Bochrim meeting at the stop count towards the crew limit and do not occupy a seat.')+rosterFormBtn('Save limits')+'</form>');
}
function rosterExceedsTankLimits(id,capacity,seats) {
  return S.shifts.some(s=>s.tank===id&&((s.capacity==null&&(s.crew||[]).length>capacity)||rosterRiding(s)>seats-1));
}
function rosterSaveCapacity(ev) {
  ev.preventDefault();if(!rosterRosterAdmin())return;
  const d=Object.fromEntries(new FormData(ev.target)), t=S.tanks.find(x=>x.id===d.tank);
  if(!t)return;
  const cap=Number(d.capacity),seats=Number(d.seats);
  if(rosterExceedsTankLimits(t.id,cap,seats))return toast('A shift already has more people than this limit allows.');
  t.seats=seats;t.capacity=cap;rosterWrite('Updated '+t.name+' capacity');
}
