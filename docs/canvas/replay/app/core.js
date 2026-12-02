let S=sampleState(),role='admin',personId='a1',tab='Overview',rev=0,remote=false,loaded=false,savedLabel='Starting demo…',saving=Promise.resolve(),pending=0,conflicted=false;
const localKey='mt-fieldbook-2026-pilot-4', whoKey='mt-fieldbook-seat-2';
const uid=()=>globalThis.crypto?.randomUUID?.()||('k'+Date.now().toString(36)+Math.random().toString(36).slice(2));
function e(x){return String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function uiBtn(label,handler,variant='secondary'){return '<button type="button" class="'+e(variant)+'" onclick="'+e(handler)+'">'+e(label)+'</button>'}
function field(label,html){return '<label class="field">'+e(label)+html+'</label>'}
function tag(label,tone=''){return '<span class="pill '+e(tone)+'">'+e(label)+'</span>'}
function empty(s){return '<div class="empty">'+e(s)+'</div>'}
function personName(id){return S.people.find(x=>x.id===id)?.name||'Unassigned'}
function tankName(id){return S.tanks.find(x=>x.id===id)?.name||'All tanks'}
const roleNames={admin:'Organiser',assistant:'Assistant',driver:'Driver',bochur:'Bochur'};
function fmtDate(s){const d=new Date(s);return Number.isNaN(+d)?'':d.toLocaleString('en-AU',{timeZone:'Australia/Melbourne',weekday:'short',hour:'2-digit',minute:'2-digit'})}
function toast(msg){const feedback=document.querySelector('#dlg[open] .dialogStatus');if(feedback){feedback.hidden=false;feedback.textContent=String(msg);return}const t=document.querySelector('#toast');t.textContent=String(msg);t.hidden=false;clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>t.hidden=true,4000)}
function dialog(title,body){
 const d=document.querySelector('#dlg'), heading=d.querySelector('h2');
 heading.textContent=title;
 const status=d.querySelector('.dialogStatus');
 status.textContent='';status.hidden=true;
 d.querySelector('.modalBody').innerHTML=body;
 if(d.open)heading.focus();else d.showModal();
}
function closeDialog(){const d=document.querySelector('#dlg');if(d.open)d.close()}
const iconPaths={Overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',Roster:'M3 6h18v15H3z M3 10h18 M7 3v5 M17 3v5',Handovers:'M3 7h16l-3-3 M21 17H5l3 3 M19 7l-3 3 M5 17l3-3',Drivers:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21a8 8 0 0 1 16 0',Stock:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10',Mivtzoim:'M12 3v18 M8 5v7q0 4 4 4t4-4V5 M4 4v7q0 8 8 8t8-8V4 M8 22h8',Connections:'M9 14l6-6 M7 10l-2 2a4 4 0 1 0 6 6l2-2 M11 8l2-2a4 4 0 1 1 6 6l-2 2',Operations:'M4 6l2 2 3-4 M12 6h8 M4 13l2 2 3-4 M12 13h8 M4 20h16',Expenses:'M5 2h14v20l-3-2-4 2-4-2-3 2z M8 7h8 M8 12h8',Messages:'M3 4h18v13H9l-6 5z M7 8h10 M7 12h6',Architecture:'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4H6v4 M12 12h6v4',bus:'M5 4h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V6q0-2 2-2z M3 12h18 M7 18v3 M17 18v3 M7 15h1 M16 15h1 M12 4v8'};
function ico(k){return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+iconPaths[k]+'"/></svg>'}
const navMap={admin:['Overview','Roster','Handovers','Drivers','Stock','Mivtzoim','Connections','Operations','Expenses','Messages','Architecture'],assistant:['Overview','Roster','Handovers','Drivers','Stock','Connections','Operations','Expenses','Messages','Architecture'],driver:['Overview','Roster','Handovers','Drivers','Stock','Expenses','Messages','Architecture'],bochur:['Overview','Roster','Mivtzoim','Stock','Connections','Expenses','Messages','Architecture']};
const short={Drivers:'Driver profiles',Roster:'Weekly roster',Connections:'Let’s connect',Stock:'Tank stock',Operations:'Tasks & issues',Handovers:'Key handovers',Expenses:'Expenses',Architecture:'Build notes',Mivtzoim:'Mivtzoim',Messages:'Crew messages',Overview:'Overview'};
function go(t){if(!navMap[role].includes(t))return;tab=t;closeDialog();render();window.scrollTo(0,0)}
function choosePerson(id){const p=S.people.find(v=>v.id===id);if(!p)return;personId=id;role=p.role;try{sessionStorage.setItem(whoKey,id)}catch{}if(!navMap[role].includes(tab)||tab==='Overview')tab='Overview';render();window.scrollTo(0,0)}
function brand(){return '<div class="brand"><span class="brandmark">'+ico('bus')+'</span><span>Mitzvah Tank<small>Melbourne</small></span></div>'}
function linkBtn(label,t){return uiBtn(label,"go('"+t+"')")}
function intro(){return '<div class="panel"><div class="sectionhead"><h2>Try a complete handover</h2>'+tag('Guided demo','blue')+'</div><p>Switch views with the name selector. Daniel hands over Tank 01 to Eli. Mendel records outreach and invites someone to connect. Return as organiser to review the results.</p><div class="actions">'+uiBtn('Open driver handover',"choosePerson('d1');go('Handovers')",'primary')+uiBtn('Try a bochur’s shift',"choosePerson('b1');go('Mivtzoim')")+'</div></div>'}
function dashboard(){
  const operator=cbRoleManager();
  const shifts=dashboardVisibleShifts();
  const tanks=cbTanks();
  const active=S.handovers.filter(dashboardOpenHandover);
  const low=dashboardLowStock();
  const followups=role==='admin'?S.contacts:S.contacts.filter(c=>c.owner===personId);
  const cards=operator?[
    ['Tanks in fleet',tanks.length,'dashboardFleet()','bus'],
    ['Rostered shifts',shifts.length,'dashboardShifts()','Roster'],
    ['Open handovers',active.length,'dashboardHandovers()','Handovers'],
    ['Follow-up requests',followups.length,"go('Connections')",'Connections']
  ]:[
    ['My shifts',shifts.length,'dashboardShifts()','Roster'],
    ['Assigned tanks',tanks.length,'dashboardFleet()','bus'],
    ['Stock alerts',low.length,'dashboardStockAlerts()','Stock'],
    role==='driver'?['Open handovers',active.length,'dashboardHandovers()','Handovers']:
      ['My follow-ups',followups.length,"go('Connections')",'Connections']
  ];
  const metrics=cards.map(([label,count,action,icon])=>
    '<button type="button" class="metric" onclick="'+e(action)+'"><span class="metricIcon">'+ico(icon)+'</span>'+
    '<strong>'+count+'</strong><span class="metricLabel">'+e(label)+'</span></button>').join('');
  const assignments=tanks.map(t=>{
    const shift=shifts.find(s=>s.tank===t.id);
    const action=shift?"go('Roster');rosterDetails("+rosterArg(shift.id)+")":'dashboardTank('+rosterArg(t.id)+')';
    return '<div class="routeRow"><span class="routeIcon">'+ico('bus')+'</span><div><strong>'+e(t.name)+
      '</strong><p class="muted">'+e(shift?.destination||t.org)+' · '+e(shift?personName(shift.driver):'Driver open')+
      '</p></div>'+uiBtn(shift?'View shift':'View tank',action)+'</div>';
  }).join('');
  const stockAlerts=low.map(i=>'<div class="routeRow"><span class="routeIcon alertIcon">'+ico('Stock')+
    '</span><div><strong>'+e(i.name)+' running low</strong><p class="muted">'+e(tankName(i.tank))+' · '+
    e(i.qty)+' '+e(i.unit)+' remaining</p></div>'+uiBtn('Stock','dashboardOpenStock('+rosterArg(i.tank)+')')+'</div>').join('');
  const keyAlerts=active.slice(0,2).map(h=>'<div class="routeRow"><span class="routeIcon alertIcon">'+ico('Handovers')+
    '</span><div><strong>Keys to '+e(personName(h.to))+'</strong><p class="muted">'+e(tankName(h.tank))+
    ' · '+e(dvPlaceLabel(h))+'</p></div>'+uiBtn('Review','dashboardHandovers('+rosterArg(h.id)+')')+'</div>').join('');
  const updates=operator?'<section class="panel"><h2>Activity timeline</h2><div class="feed">'+S.log.slice(0,6)
    .map(x=>'<div><p>'+e(x.text)+'</p><small>'+e(fmtDate(x.at))+'</small></div>').join('')+'</div></section>':'';
  return `<section class="summaryHero"><div><h2>${operator?'Fleet overview':'My shift overview'}</h2>
    <p>${operator?'Review tank assignments, handovers and open work.':'Review your shifts and assigned tanks.'}</p></div>
    ${uiBtn('Open weekly roster',"go('Roster')",'heroaction')}</section>
    <div class="metrics">${metrics}</div>
    <div class="grid2 dashboard-panels"><section class="panel"><h2>${operator?'Tank assignments':'My assignments'}</h2>
    ${assignments||empty('No assignments yet. Use the roster to see openings.')}</section>
    <section class="panel"><h2>Needs attention</h2>${stockAlerts+keyAlerts||empty('No stock or handover alerts.')}</section></div>
    ${intro()}${document.getElementById('hosted-review')?.innerHTML||''}
    ${role==='admin'?fieldbookCutoffPanel():''}${updates}`;
}
function dashboardVisibleShifts() {
  return S.shifts.filter(s => cbRoleManager() || rosterMember(s, personId));
}
function dashboardOpenHandover(h) {
  return ['pending', 'released'].includes(h.phase) && dvScope(h);
}
function dashboardLowStock() {
  const tankIds = new Set(cbTanks().map(t => t.id));
  return S.stock.filter(i => Number(i.qty) <= Number(i.min) && tankIds.has(i.tank));
}
function dashboardFleet() {
  const tanks = cbTanks();
  const rows = tanks.map(t => uiBtn(t.name, 'dashboardTank('+rosterArg(t.id)+')', 'fleet-tank'));
  dialog(cbRoleManager() ? 'Tanks in fleet' : 'Assigned tanks',
    rows.length ? '<div class="stack">'+rows.join('')+'</div>' : empty('No tanks to show.'));
}
function dashboardTank(id) {
  const tank = cbTanks().find(t => t.id === id);
  if (!tank) return;
  const shifts = dashboardVisibleShifts().filter(s => s.tank === id);
  dialog(tank.name,
    '<p class="muted">Rostered locations</p>'+dashboardShiftRows(shifts, false)+
    '<div class="actions">'+uiBtn('Back to tanks', 'dashboardFleet()')+'</div>');
}
function dashboardShifts() {
  dialog(cbRoleManager() ? 'Rostered shifts' : 'My shifts', dashboardShiftRows(dashboardVisibleShifts(), true)+
    '<div class="actions">'+linkBtn('Open weekly roster', 'Roster')+'</div>');
}
function dashboardShiftRows(shifts, showTank) {
  if (!shifts.length) return empty('No rostered shifts to show.');
  const rows = shifts.slice().sort((a,b) => (a.date+a.start).localeCompare(b.date+b.start));
  return '<div class="stack">'+rows.map(s => '<article class="card stack">'+
    (showTank ? '<strong>'+e(tankName(s.tank))+'</strong>' : '')+
    '<strong>'+e(rosterDay(s.date, true))+' · '+e(s.start)+'–'+e(s.end)+'</strong>'+
    '<span>'+e(s.destination || s.pickup || 'Location to be confirmed')+'</span>'+
    '<span class="muted">'+e(personName(s.driver))+'</span>'+
    '<div class="actions">'+uiBtn('View shift','rosterDetails('+rosterArg(s.id)+')')+
    (s.destination || s.pickup ? dvDir(s.destination || s.pickup) : '')+
    '</div></article>').join('')+'</div>';
}
function dashboardHandovers(id) {
  const active = S.handovers.filter(h => dashboardOpenHandover(h) && (!id || h.id === id));
  dialog('Open handovers', (active.length ? '<div class="stack">'+active.map(dvHCard).join('')+'</div>'
    : empty('No open handovers.'))+'<div class="actions">'+linkBtn('All key handovers', 'Handovers')+'</div>');
}
function dashboardOpenStock(id) {
  cbSelected.stock = id;
  go('Stock');
}
function dashboardStockAlerts() {
  const low = dashboardLowStock();
  const rows = low.map(i => '<article class="card stack"><strong>'+e(i.name)+'</strong><span>'+
    e(tankName(i.tank))+' · '+e(i.qty)+' '+e(i.unit)+' remaining</span>'+
    uiBtn('Open tank stock', 'dashboardOpenStock('+rosterArg(i.tank)+')')+'</article>');
  dialog('Stock alerts', rows.length ? '<div class="stack">'+rows.join('')+'</div>' : empty('No stock alerts.'));
}
function renderer(){return ({Overview:dashboard,Roster:()=>viewRoster(),Handovers:()=>viewHandovers(),Drivers:()=>viewDrivers(),Stock:()=>viewStock(),Mivtzoim:()=>viewOutreach(),Connections:()=>viewConnections(),Operations:()=>viewOperations(),Expenses:()=>viewExpenses(),Messages:()=>viewMessages(),Architecture:()=>document.querySelector('#architecture').innerHTML})[tab]()}
function render(){
const root=document.querySelector('#root');if(!loaded){root.innerHTML='<main class="visitor">'+brand()+'<p>Opening the sample workspace…</p></main>';return}
if(location.hash.startsWith('#visit=')){let token=location.hash.slice(7);root.innerHTML='<main class="visitor">'+brand()+viewVisitor(token)+'<div class="footerline"><span>Prototype · sample details only</span>'+uiBtn('Return to workspace',"location.hash=''")+'</div></main>';return}
const tabs=navMap[role];if(!tabs.includes(tab))tab='Overview';
const groups=[
  ['Operations',['Overview','Roster','Handovers','Drivers','Stock']],
  ['Outreach',['Mivtzoim','Connections']],
  ['Team',['Operations','Expenses','Messages']],
  ['Reference',['Architecture']]
];
const nav=groups.map(([label,keys])=>{
  const entries=keys.filter(t=>tabs.includes(t)).map(t=>'<button type="button" class="'+(t===tab?'active':'')+
    '" '+(t===tab?'aria-current="page"':'')+' onclick="go('+e(rosterArg(t))+')">'+ico(t)+e(short[t])+'</button>');
  return entries.length?'<div class="navGroup"><span class="navLabel">'+e(label)+'</span>'+entries.join('')+'</div>':'';
}).join('');
const opts=['admin','assistant','driver','bochur'].map(r=>'<optgroup label="'+roleNames[r]+'">'+S.people.filter(p=>p.role===r).map(p=>'<option '+(p.id===personId?'selected ':'')+'value="'+e(p.id)+'">'+e(roleNames[r]+' · '+p.name)+'</option>').join('')+'</optgroup>').join('');
root.innerHTML='<a class="skip" href="#main">Skip to content</a><div class="shell"><aside class="side">'+brand()+'<nav class="nav" aria-label="Sections">'+nav+'</nav><div class="sidefoot">Melbourne · Victoria<br>Sample workspace</div></aside><div class="main"><header class="top"><div class="workspaceMark"><b>Mitzvah Tank Melbourne</b><span class="saveState" id="saveLabel" role="status">'+e(savedLabel)+'</span></div><div class="identity"><label for="persona">Preview as</label><select id="persona" aria-label="Preview role and person" onchange="choosePerson(this.value)">'+opts+'</select></div></header><div class="mobileNav"><select aria-label="Choose section" onchange="go(this.value)">'+tabs.map(t=>'<option value="'+t+'" '+(t===tab?'selected':'')+'>'+e(short[t])+'</option>').join('')+'</select></div><main class="page" id="main"><div class="pageheader"><span class="kicker">'+e(roleNames[role])+' workspace</span><h1>'+e(tab==='Overview'?'Run dashboard':short[tab])+'</h1></div>'+renderer()+'<div class="footerline"><span>Prototype · fictional sample data only</span>'+(location.protocol==='file:'?'':'<a href="/fieldbook.html" download>Download offline demo</a>')+uiBtn('Reset sample data','confirmReset()','linkbtn')+'</div></main></div></div>';
}
function confirmReset(){dialog('Reset this sample workspace?','<p>This restores the original fictional roster and removes changes made in this demo.</p><div class="actions">'+uiBtn('Keep my changes','closeDialog()')+uiBtn('Reset demo','resetState()','danger')+'</div>')}
function resetState(){S=sampleState();personId='a1';role='admin';tab='Overview';closeDialog();persist('Sample workspace reset.')}
function labelSave(t){savedLabel=t;const e=document.querySelector('#saveLabel');if(e)e.textContent=t}
function cacheState(v){try{localStorage.setItem(localKey,JSON.stringify(v))}catch{labelSave('Device storage full · keep this tab open')}}
function validState(s){return s&&Array.isArray(s.tanks)&&Array.isArray(s.people)&&Array.isArray(s.shifts)}
function persist(message){
if(message)S.log.unshift({id:uid(),text:message,at:new Date().toISOString()});S.log=S.log.slice(0,120);const snapshot=JSON.stringify(S);cacheState(S);if(remote&&!conflicted){pending++;labelSave('Saving…');saving=saving.then(async()=>{if(conflicted)return;const res=await fetch('/api/demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{"version":'+rev+',"state":'+snapshot+'}'});if(res.status===409){conflicted=true;const d=await (await fetch('/api/demo',{cache:'no-store'})).json();if(validState(d.state)){S=d.state;rev=d.version}labelSave('Shared record refreshed');toast('The workspace changed elsewhere. Please repeat your last action.');render();return}if(!res.ok)throw Error('Save failed');rev=(await res.json()).version;labelSave('Saved to shared demo')}).catch(()=>{conflicted=true;labelSave('Unsaved · reconnect and reload');toast('Shared save failed. Keep this tab open to retain your changes.');}).finally(()=>{pending--;if(!pending&&savedLabel==='Shared record refreshed')conflicted=false})}render();if(message)toast(message)
}
async function boot(){let cached;try{cached=JSON.parse(localStorage.getItem(localKey)||'null')}catch{}
if(location.protocol==='file:'){if(validState(cached))S=cached;labelSave('Saved on this device')}
else {try{const res=await fetch('/api/demo',{cache:'no-store'});if(!res.ok)throw Error();const result=await res.json();rev=result.version;remote=true;if(validState(result.state))S=result.state;else {const initial=await fetch('/api/demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:rev,state:S})});if(initial.status===409){const current=await(await fetch('/api/demo',{cache:'no-store'})).json();S=current.state;rev=current.version}else{if(!initial.ok)throw Error();rev=(await initial.json()).version}}labelSave('Shared demo connected')}catch{remote=false;if(validState(cached))S=cached;labelSave('Device-only demo · shared database unavailable')}}
try{const remembered=S.people.find(p=>p.id===sessionStorage.getItem(whoKey));if(remembered){role=remembered.role;personId=remembered.id}}catch{}
cacheState(S);loaded=true;render()}
addEventListener('hashchange',()=>{closeDialog();render();scrollTo(0,0)});addEventListener('focus',async()=>{if(!loaded||!remote||pending||conflicted||document.querySelector('#dlg').open||document.querySelector('form:focus-within'))return;try{const v=await(await fetch('/api/demo',{cache:'no-store'})).json();if(v.version>rev&&validState(v.state)&&!pending){S=v.state;rev=v.version;render()}}catch{}});
if(location.protocol==='https:'&&'serviceWorker' in navigator&&window.top===window.self){
navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(r=>r.active?.postMessage('cache-demo-shell')).catch(()=>{});
}
function fieldbookFleetSettings(){
 const selected=S.cutoff||{date:'2026-12-04',time:'16:30'};
 dialog('Fleet return time','<p>Enter the latest return time agreed by the organiser for this date. All times are Melbourne local. The sample is an operational deadline.</p><form onsubmit="event.preventDefault();fieldbookSaveCutoff(this)">'+field('Date','<input required type="date" name="day" value="'+e(selected.date)+'">')+field('Return by','<input required type="time" name="clock" value="'+e(selected.time)+'">')+'<button class="primary">Save return time</button></form>');
}
function fieldbookSaveCutoff(form){if(role!=='admin')return;const fd=new FormData(form);S.cutoff={date:fd.get('day'),time:fd.get('clock')};closeDialog();persist('Fleet return time updated.')}
function fieldbookCutoffPanel(){
 const c=S.cutoff||{date:'2026-12-04',time:'16:30'};
 const late=S.shifts.filter(s=>s.date===c.date&&s.end>c.time);
 return '<section class="panel"><div class="sectionhead"><div><h2>Fleet return deadline</h2><p class="muted">'+e(c.date)+' · '+e(c.time)+' Melbourne time</p></div>'+uiBtn('Edit deadline','fieldbookFleetSettings()')+'</div>'+(late.length?late.map(s=>'<p>'+tag('Review return','amber')+' '+e(tankName(s.tank))+' is rostered until '+e(s.end)+'.</p>').join(''):'<p>No shifts extend past this return time.</p>')+'</section>';
}
