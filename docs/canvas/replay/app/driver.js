// Handover records preserve both acknowledgements and the condition reviewed.
function dvAdmin(){return role==='admin'||(role==='assistant'&&opScopes(opPerson(personId)).includes('Drivers'))}
function dvDriver(id){return role==='driver'&&personId===id}
function dvNow(){return new Date().toISOString()}
function dvTime(raw){
  if(!raw)return '—';
  if(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw))return raw.slice(8,10)+'/'+raw.slice(5,7)+' · '+raw.slice(11,16);
  const d=new Date(raw);
  return isNaN(d)?String(raw):d.toLocaleString('en-AU',{timeZone:'Australia/Melbourne',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
}
function dvJ(value){return e(JSON.stringify(String(value)))}
function dvB(label,fn,id,cls='secondary'){return '<button class="'+cls+'" type="button" onclick="'+fn+'('+dvJ(id)+')">'+e(label)+'</button>'}
function dvOptions(rows,val){return rows.map(([id,label])=>'<option value="'+e(id)+'" '+(String(id)===String(val)?'selected':'')+'>'+e(label)+'</option>').join('')}
function dvForm(title,handler,body,submit){dialog(title,'<form class="stack" onsubmit="event.preventDefault();'+handler+'(this)">'+body+'<div class="actions"><button type="submit" class="primary">'+e(submit)+'</button><button type="button" class="secondary" onclick="closeDialog()">Cancel</button></div></form>')}
function dvHidden(name,val){return '<input type="hidden" name="'+name+'" value="'+e(val)+'">'}
function dvValue(form,key){return String(new FormData(form).get(key)||'').trim()}
function dvName(id){return id?personName(id):'Hire desk'}
function dvH(id){return S.handovers.find(h=>h.id===id)}
function dvPeople(){return S.people.filter(p=>p.role==='driver')}
function dvDir(place){return '<a class="secondary" rel="noopener noreferrer" target="_blank" href="https://www.google.com/maps/dir/?api=1&amp;travelmode=driving&amp;destination='+encodeURIComponent(place)+'">Directions</a>'}
function dvScope(h){return dvAdmin()||dvDriver(h.from)||dvDriver(h.to)}
function dvLast(tank){return S.handovers.slice().reverse().find(h=>h.tank===tank&&(h.phase==='received'||h.phase==='returned'))}
function dvCondition(c){return c?'<p><strong>Recorded condition</strong> · '+e(c.note||'No damage noted')+'</p><p class="muted">'+e(String(c.km??'—'))+' km · Fuel '+e(String(c.fuel||'—'))+'</p>':'<p class="muted">No condition recorded for this handover.</p>'}
function dvPlaceLabel(h){return {pending:'Awaiting key release',released:'Awaiting key receipt',received:'Keys received',returned:'Returned to hire desk'}[h.phase]||h.phase}
function dvHCard(h){
 const actions=[];
 if(h.phase==='pending'&&(dvDriver(h.from)||(!h.from&&dvAdmin())))actions.push(dvB('Release keys','dvRelease',h.id,'primary'));
 if(h.phase==='released'&&dvDriver(h.to))actions.push(dvB('Inspect or accept & receive keys','dvInspect',h.id,'primary'));
 if(h.phase==='received'&&dvDriver(h.to)&&dvLast(h.tank)?.id===h.id)actions.push(dvB('Return to hire desk','dvReturn',h.id));
 if(h.mediaStage==='Waiting for Wi-Fi'&&(dvDriver(h.to)||dvAdmin()))actions.push(dvB('Simulate Wi-Fi upload','dvUpload',h.id));
 if(h.place)actions.push(dvDir(h.place));
 actions.push(dvB('Calendar reminder','dvCalendar',h.id),dvB('Draft driver message','dvDraft',h.id));
 if(dvDriver(h.from)||dvDriver(h.to))actions.push(dvB('Update location & ETA','dvLocation',h.id));
 const check=h.inspected||h.condition;
 return '<article class="card stack"><div class="row"><strong>'+e(tankName(h.tank))+'</strong>'+tag(dvPlaceLabel(h))+'</div><p>'+e(dvName(h.from))+' to '+e(dvName(h.to))+'</p><div class="muted">'+e(h.place||'Meeting point pending')+' · '+e(dvTime(h.due))+'</div>'+dvCondition(check)+
 (h.mode?'<div class="muted">'+e(h.mode==='inspect'?'Walkaround recorded':'Driver accepted previous condition')+(h.mediaStage?' · '+e(h.mediaStage):'')+'</div>':'')+
 (h.releasedAt?'<div class="muted">Released by '+e(dvName(h.from))+' · '+e(dvTime(h.releasedAt))+'</div>':'')+
 (h.receivedAt?'<div class="muted">Received by '+e(dvName(h.to))+' · '+e(dvTime(h.receivedAt))+'</div>':'')+
 (h.stocktake?.length ? '<details><summary>Handover stocktake</summary><ul>'+h.stocktake.map(row=>
   '<li>'+e(row.name)+' · '+e(row.actual)+' '+e(row.unit)+' counted'+(row.actual!==row.expected?' · '+e(row.expected)+' expected':'')+'</li>').join('')+'</ul></details>' : '')+
 (h.returnedAt?'<div class="muted">Returned · '+e(dvTime(h.returnedAt))+' · '+e(h.returnNote||'Hire desk')+'</div>':'')+
 '<div class="actions">'+actions.join('')+'</div></article>';
}
function dvLocCard(l){const age=Math.max(0,Math.floor((Date.now()-Date.parse(l.at))/60000));return '<div class="card"><strong>'+e(tankName(l.tank))+' · '+e(dvName(l.driver))+'</strong><p>'+e(l.status)+' · '+e(l.place)+(l.eta?' · ETA '+e(l.eta):'')+'</p><span class="muted">'+e(dvTime(l.at))+' · '+(age>15?'Update overdue':age+' min ago')+' · Sample location</span></div>'}
function viewHandovers(){
 const visible=S.handovers.filter(dvScope).slice().reverse();
 const latest=new Map();
 S.locations.forEach(l=>{if(dvAdmin()||visible.some(h=>h.tank===l.tank&&(h.from===l.driver||h.to===l.driver)))latest.set(l.tank+'|'+l.driver,l)});
 const ready=dvAdmin()?'<button class="primary" onclick="dvPlan()">Plan handover</button>':'';
 return '<section class="panel stack"><div class="sectionhead"><div><h2>Key handovers</h2><p class="muted">Confirm the actual exchange, record condition and coordinate the meeting.</p></div>'+ready+'</div>'+
 (visible.length?visible.map(dvHCard).join(''):empty('No key handovers assigned.'))+'</section>'+
 '<section class="panel stack"><div class="sectionhead"><div><h2>Driver check-ins</h2><p class="muted">Sample updates for the active handover. Times are Melbourne local.</p></div></div>'+
 (latest.size?[...latest.values()].map(dvLocCard).join(''):empty('No location check-ins recorded.'))+'</section>';
}
function dvPlan(){
 if(!dvAdmin())return;
 const shifts=S.shifts.filter(s=>s.driver&&s.date&&s.tank&&!S.handovers.some(h=>h.shift===s.id&&h.phase!=='returned'));
 if(!shifts.length){toast('Assign a driver to an available shift in the roster first.');return}
 dvForm('Plan key exchange','dvPlanSave',field('Incoming shift','<select name="shift">'+dvOptions(shifts.map(s=>[s.id,tankName(s.tank)+' · '+s.date+' '+s.start+' · '+dvName(s.driver)]))+'</select>')+
 field('Current key holder','<select name="from">'+dvOptions([['','Hire desk'],...dvPeople().map(p=>[p.id,p.name])])+'</select>')+
 '<p class="muted">The pickup point and time come from the selected shift.</p>','Create handover');
}
function dvPlanSave(form){
 const sh=S.shifts.find(s=>s.id===dvValue(form,'shift')),from=dvValue(form,'from');if(!dvAdmin()||!sh)return;
 const last=dvLast(sh.tank);
 if(S.handovers.some(h=>h.tank===sh.tank&&['pending','released'].includes(h.phase))){toast('Complete the open exchange for this tank first.');return}
 if(last?.phase==='received'&&last.to!==from){toast('Choose the current recorded key holder.');return}
 if(from===sh.driver){toast('Choose a different outgoing and incoming driver.');return}
 S.handovers.push({id:uid(),tank:sh.tank,from,to:sh.driver,shift:sh.id,due:sh.date+'T'+sh.start,place:sh.pickup,phase:'pending',condition:last?.returnCondition||last?.inspected||last?.condition||null});
 closeDialog();persist('Planned handover for '+tankName(sh.tank));
}
function dvRelease(id){
 const h=dvH(id);if(!h||h.phase!=='pending'||!(dvDriver(h.from)||(!h.from&&dvAdmin())))return;
 dialog('Release tank keys','<p>Confirm you are handing the keys for '+e(tankName(h.tank))+' to '+e(dvName(h.to))+'. Their receipt will establish when they took custody.</p><div class="actions">'+dvB('Confirm key release','dvConfirmRelease',id,'primary')+'<button class="secondary" onclick="closeDialog()">Cancel</button></div>');
}
function dvConfirmRelease(id){
 const h=dvH(id);if(!h||h.phase!=='pending'||!(dvDriver(h.from)||(!h.from&&dvAdmin())))return;
 h.phase='released';h.releasedAt=dvNow();closeDialog();persist('Keys released for '+tankName(h.tank)+'; awaiting '+dvName(h.to));
}
function dvInspect(id){
 const h=dvH(id);if(!h||h.phase!=='released'||!dvDriver(h.to))return;
 const c=h.condition||{};
 dvForm('Receive keys · '+tankName(h.tank),'dvReceive',dvHidden('id',id)+dvCondition(h.condition)+
 field('Condition review','<select name="mode" onchange="dvMode(this)"><option value="inspect">Record a walkaround</option>'+(h.condition?'<option value="accept">Accept the recorded condition</option>':'')+'</select>')+
 '<div class="stack" data-inspect>'+field('Odometer (km)','<input type="number" step="1" min="'+Math.max(0,Number(c.km)||0)+'" name="km" value="'+e(String(c.km||''))+'" required>')+
 field('Fuel reading','<select name="fuel">'+dvOptions(['Empty','¼','½','¾','Full'].map(x=>[x,x]),c.fuel||'½')+'</select>')+
 field('Condition and existing or new damage','<textarea name="note" maxlength="500" required placeholder="Record each side of the tank">'+e(c.note||'')+'</textarea>')+
 field('Walkaround evidence','<select name="media"><option>Sample walkaround video</option><option>Sample condition photos</option><option>Written observations only</option></select>')+
 '<small class="muted">Demo media illustrates the Wi-Fi upload queue. No camera or cloud transfer is requested.</small></div>'+
 '<div class="muted" data-accept hidden>I accept the recorded condition shown above. I choose to skip a new inspection and take responsibility for the vehicle’s care from key receipt.</div>'+
 dvStocktake(h)+
 '<label><input type="checkbox" name="receipt" required> I have received the keys and confirm this handover record.</label>','Confirm key receipt');
}
function dvStocktake(h) {
 const stock=cbStockFor(h.tank);
 if(!stock.length)return '<p class="muted">This tank has no stock items to count.</p>';
 return '<fieldset class="handover-stock"><legend>Confirm tank stock</legend>'+
 '<p class="muted">Check what is on board. Correct any quantity that differs from the expected count.</p>'+
 stock.map(item=>field(item.name+' · '+item.qty+' '+item.unit+' expected',
   '<input type="number" step="1" min="0" name="stock:'+e(item.id)+'" value="'+e(item.qty)+'" required>')).join('')+
 '<label><input type="checkbox" name="confirmedStock" required> I confirm the quantities counted on board.</label></fieldset>';
}
function dvMode(el){
 const form=el.form,inspect=el.value==='inspect';
 form.querySelector('[data-inspect]').hidden=!inspect;form.querySelector('[data-accept]').hidden=inspect;
 form.elements.note.required=inspect;form.elements.km.required=inspect;
}
function dvReceive(form){
 const h=dvH(dvValue(form,'id'));if(!h||h.phase!=='released'||!dvDriver(h.to))return;
 const actor=S.people.find(p=>p.id===personId);if(!actor?.approved){toast('Driver approval is needed before accepting keys.');return}
 const mode=dvValue(form,'mode'), data=new FormData(form), stock=cbStockFor(h.tank);
 if(!data.has('receipt')||!['inspect','accept'].includes(mode))return;
 if(mode==='accept'&&!h.condition){toast('A first inspection is required because there is no prior record.');return}
 const counts=stock.map(item=>{
   const value=data.get('stock:'+item.id);
   return typeof value==='string'&&value.trim()!==''?cbQty(value):null;
 });
 if(stock.length&&(!data.has('confirmedStock')||counts.includes(null)))return toast('Count and confirm all stock on board.');
 h.stocktake=stock.map((item,i)=>({name:item.name,unit:item.unit,expected:Number(item.qty),actual:counts[i]}));
 stock.forEach((item,i)=>cbRecordCount(item,counts[i],'At key receipt'));
 h.mode=mode;h.inspected=mode==='accept'?{...h.condition}:{km:Number(dvValue(form,'km')),fuel:dvValue(form,'fuel'),note:dvValue(form,'note'),media:dvValue(form,'media')};
 if(mode==='inspect'&&h.inspected.media!=='Written observations only')h.mediaStage='Waiting for Wi-Fi';
 h.phase='received';h.receivedAt=dvNow();closeDialog();persist(dvName(h.to)+' received keys for '+tankName(h.tank));
}
function dvReturn(id){
 const h=dvH(id);if(!h||h.phase!=='received'||!dvDriver(h.to)||dvLast(h.tank)?.id!==h.id)return;
 if(S.handovers.some(o=>o.tank===h.tank&&['pending','released'].includes(o.phase))){toast('This tank already has a handover awaiting completion.');return}
 dvForm('Return keys to hire desk','dvReturnSave',dvHidden('id',id)+field('Who received the keys?','<input name="recipient" required maxlength="80" placeholder="Hire desk or key drop">')+
 field('Return odometer (km)','<input name="km" required type="number" step="1" min="'+Math.max(0,Number(h.inspected?.km)||0)+'">')+
 field('Fuel reading','<select name="fuel">'+dvOptions(['Empty','¼','½','¾','Full'].map(x=>[x,x]),h.inspected?.fuel)+'</select>')+field('Return condition','<textarea name="condition" required maxlength="500" placeholder="Condition at return"></textarea>'),'Record return');
}
function dvReturnSave(form){
 const h=dvH(dvValue(form,'id'));if(!h||h.phase!=='received'||!dvDriver(h.to)||dvLast(h.tank)?.id!==h.id||S.handovers.some(o=>o.tank===h.tank&&['pending','released'].includes(o.phase)))return;
 h.phase='returned';h.returnedAt=dvNow();h.returnNote=dvValue(form,'recipient')+' · '+dvValue(form,'km')+' km · Fuel '+dvValue(form,'fuel')+' · '+dvValue(form,'condition');
 h.returnCondition={km:Number(dvValue(form,'km')),fuel:dvValue(form,'fuel'),note:dvValue(form,'condition')};closeDialog();persist('Keys returned to hire desk for '+tankName(h.tank));
}
function dvUpload(id){const h=dvH(id);if(!h||h.mediaStage!=='Waiting for Wi-Fi'||!(dvDriver(h.to)||dvAdmin()))return;h.mediaStage='Demo upload complete';persist('Simulated Wi-Fi upload for '+tankName(h.tank));}
function dvLocation(id){
 const h=dvH(id);if(!h||!(dvDriver(h.from)||dvDriver(h.to)))return;
 dvForm('Handover check-in','dvLocationSave',dvHidden('id',id)+field('Status','<select name="status">'+dvOptions(['On my way','Waiting here','Running late','Need help'].map(x=>[x,x]))+'</select>')+
 field('Sample location','<input name="place" value="'+e(h.place||'Caulfield Park')+'" required maxlength="100">')+field('Estimated arrival · Melbourne time','<input name="eta" type="time">')+
 '<label><input type="checkbox" required> Share this sample location with the other driver and organiser.</label><small class="muted">The demo records this check-in once. A real driver device is needed for GPS updates.</small>','Share sample check-in');
}
function dvLocationSave(form){
 const h=dvH(dvValue(form,'id'));if(!h||!(dvDriver(h.from)||dvDriver(h.to)))return;
 const status=dvValue(form,'status');S.locations.push({id:uid(),tank:h.tank,driver:personId,status,place:dvValue(form,'place'),eta:dvValue(form,'eta'),at:dvNow()});
 closeDialog();persist(status+' · '+dvName(personId)+' · '+tankName(h.tank));
}
function dvDraft(id){
 const h=dvH(id);if(!h||!dvScope(h))return;
 const map='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(h.place||'Caulfield VIC');
 const msg=tankName(h.tank)+' key handover · '+dvTime(h.due)+' Melbourne time. Meet at '+h.place+'. '+map;
 dialog('Driver message','<p>Copy this message for your driver chat. The demo sends no messages.</p><textarea id="dv-draft" rows="4" readonly>'+e(msg)+'</textarea><div class="actions"><button class="primary" onclick="dvCopy()">Copy message</button><button class="secondary" onclick="closeDialog()">Done</button></div>');
}
async function dvCopy(){const t=document.getElementById('dv-draft');try{await navigator.clipboard.writeText(t.value);toast('Message copied.')}catch{t.select();toast('The draft is selected. Use Copy.');}}
function dvDateUTC(local){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)||isNaN(Date.parse(local+'Z')))return null;
 const nominal=Date.parse(local+'Z');let time=nominal;
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 for(let n=0;n<3;n++){const p=Object.fromEntries(fmt.formatToParts(new Date(time)).map(x=>[x.type,x.value]));const projected=Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+'Z');const drift=nominal-projected;time+=drift;if(!drift)break}
 return new Date(time);
}
function dvCalendar(id){
 const h=dvH(id);if(!h||!dvScope(h))return;
 const date=dvDateUTC(h.due);if(!date){toast('Set a valid handover date and time first.');return}
 const ics=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
 const esc=s=>String(s).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
 const body=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mitzvah Tank Fieldbook//EN','BEGIN:VEVENT','UID:'+esc(h.id)+'@tank-fieldbook','DTSTAMP:'+ics(new Date()),'DTSTART:'+ics(date),'DTEND:'+ics(new Date(date.getTime()+15*60000)),'SUMMARY:'+esc(tankName(h.tank)+' key handover'),'LOCATION:'+esc(h.place||''),'DESCRIPTION:'+esc('Handover between '+dvName(h.from)+' and '+dvName(h.to)+'.'),'BEGIN:VALARM','TRIGGER:-PT30M','ACTION:DISPLAY','DESCRIPTION:Handover in 30 minutes','END:VALARM','END:VEVENT','END:VCALENDAR'].join('\r\n')+'\r\n';
 const url=URL.createObjectURL(new Blob([body],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='tank-handover.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Calendar file generated.');
}
function viewDrivers(){
 const rows=dvPeople().filter(p=>dvAdmin()||dvDriver(p.id));
 return '<section class="panel stack"><div class="sectionhead"><div><h2>Driver profiles</h2><p class="muted">Eligibility, contact details and assigned shifts.</p></div></div>'+
 (rows.length?rows.map(p=>'<article class="card stack"><div class="row"><strong>'+e(p.name)+'</strong>'+tag(p.approved?'Approved':'Awaiting review')+'</div>'+
 '<p>'+e(p.phone||'No demo phone recorded')+' · '+S.shifts.filter(s=>s.driver===p.id).length+' assigned shifts</p>'+
 '<p class="muted">Licence evidence · '+e(p.demoLicence||'No sample document attached')+'</p><div class="actions">'+
 (dvDriver(p.id)||dvAdmin()?dvB('Edit sample profile','dvProfile',p.id):'')+
 (role==='admin'&&!p.approved?dvB('Approve driver','dvApprove',p.id,'primary'):'')+'</div></article>').join(''):empty('No driver profiles in this role.'))+'</section>';
}
function dvProfile(id){
 const p=S.people.find(x=>x.id===id);if(!p||!(dvAdmin()||dvDriver(id)))return;
 dvForm('Edit sample driver profile','dvProfileSave',dvHidden('id',id)+field('Driver name','<input required name="name" maxlength="80" value="'+e(p.name)+'">')+field('Demo contact number','<input name="phone" maxlength="30" value="'+e(p.phone||'')+'">')+
 field('Licence evidence','<select name="lic"><option value="">Keep current evidence</option><option value="Sample licence · review requested">Attach sample licence</option></select>')+
 '<small class="muted">Use fictional contact details. This prototype uses a sample licence in place of a real identity document.</small>','Save profile');
}
function dvProfileSave(form){
 const p=S.people.find(x=>x.id===dvValue(form,'id'));if(!p||!(dvAdmin()||dvDriver(p.id)))return;
 p.name=dvValue(form,'name');p.phone=dvValue(form,'phone');if(dvValue(form,'lic')){p.demoLicence=dvValue(form,'lic');p.approved=false}
 closeDialog();persist('Updated driver profile for '+p.name);
}
function dvApprove(id){const p=S.people.find(x=>x.id===id);if(!p||role!=='admin')return;if(!p.demoLicence){toast('Attach the sample licence before approval.');return}p.approved=true;p.demoLicence='Sample licence · reviewed';persist('Approved '+p.name+' to drive');}
