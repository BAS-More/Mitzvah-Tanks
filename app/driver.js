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
function dvDirectionsUrl(place){return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(place)}
function dvDir(place,label='Directions'){return '<a class="secondary" rel="noopener noreferrer" target="_blank" href="'+e(dvDirectionsUrl(place))+'">'+e(label)+'</a>'}
function dvScope(h){return dvAdmin()||dvDriver(h.from)||dvDriver(h.to)}
function dvLast(tank){return S.handovers.slice().reverse().find(h=>h.tank===tank&&(h.phase==='received'||h.phase==='returned'))}
function dvCondition(c){return c?'<p><strong>Recorded condition</strong> · '+e(c.note||'No damage noted')+'</p><p class="muted">'+e(String(c.km??'—'))+' km · Fuel '+e(String(c.fuel||'—'))+'</p>':'<p class="muted">No condition recorded for this handover.</p>'}
function dvPlaceLabel(h){return {pending:'Awaiting key release',released:'Awaiting key receipt',received:'Keys received',returned:'Returned to hire desk'}[h.phase]||h.phase}
const dvLocalVideos=new Map();
const dvVideoAttempts=new WeakMap();
const dvUploadedVideos=new WeakMap();
function dvVideoSource(h){
 const id=h.walkaround?.id;
 return dvLocalVideos.get(h.id)||(remote&&id?'/api/handover-video?id='+encodeURIComponent(id):'');
}
function dvPlayWalkaround(id){
 const h=dvH(id), src=h&&dvScope(h)&&dvVideoSource(h);
 if(src)dialog('Walkaround video · '+tankName(h.tank),'<video controls playsinline preload="metadata" style="width:100%;max-height:65vh" src="'+e(src)+'"></video>');
}
function dvHCard(h){
 const actions=[];
 if(h.place&&['pending','released'].includes(h.phase)&&(dvDriver(h.from)||dvDriver(h.to)))actions.push(dvB('Preview pickup reminder','dvPickupReminder',h.id));
 if(h.phase==='pending'&&(dvDriver(h.from)||(!h.from&&dvAdmin())))actions.push(dvB('Release keys','dvRelease',h.id,'primary'));
 if(h.phase==='released'&&dvDriver(h.to))actions.push(dvB('Inspect or accept & receive keys','dvInspect',h.id,'primary'));
 if(h.phase==='received'&&dvDriver(h.to)&&dvLast(h.tank)?.id===h.id)actions.push(dvB('Return to hire desk','dvReturn',h.id));
 if(h.mediaStage==='Waiting for Wi-Fi'&&(dvDriver(h.to)||dvAdmin()))actions.push(dvB('Simulate Wi-Fi upload','dvUpload',h.id));
 if(dvVideoSource(h))actions.push(dvB('Watch walkaround video','dvPlayWalkaround',h.id));
 if(h.place)actions.push(dvDir(h.place));
 actions.push(dvB('Calendar reminder','dvCalendar',h.id),dvB('Preview WhatsApp reminders','dvDraft',h.id));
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
 return '<section class="panel stack"><div class="sectionhead"><div><h2>Tank handovers</h2><p class="muted">Record the vehicle condition and coordinate the handover.</p></div>'+ready+'</div>'+
 (visible.length?visible.map(dvHCard).join(''):empty('No tank handovers assigned.'))+'</section>'+
 '<section class="panel stack"><div class="sectionhead"><div><h2>Driver check-ins</h2><p class="muted">Sample updates for the active handover. Times are Melbourne local.</p></div></div>'+
 (latest.size?[...latest.values()].map(dvLocCard).join(''):empty('No location check-ins recorded.'))+'</section>';
}
function dvPlan(){
 if(!dvAdmin())return;
 const shifts=S.shifts.filter(s=>s.driver&&s.date&&s.tank&&!S.handovers.some(h=>h.shift===s.id&&h.phase!=='returned'));
 if(!shifts.length){toast('Assign a driver to an available shift in the roster first.');return}
 dvForm('Plan tank handover','dvPlanSave',field('Incoming shift','<select name="shift">'+dvOptions(shifts.map(s=>[s.id,tankName(s.tank)+' · '+s.date+' '+s.start+' · '+dvName(s.driver)]))+'</select>')+
 field('Current key holder','<select name="from">'+dvOptions([['','Hire desk'],...dvPeople().map(p=>[p.id,p.name])])+'</select>')+
 '<p class="muted">The pickup point and time come from the selected shift.</p>','Create handover');
}
function dvPlanSave(form){
 const sh=S.shifts.find(s=>s.id===dvValue(form,'shift')),from=dvValue(form,'from');if(!dvAdmin()||!sh)return;
 const last=dvLast(sh.tank);
 if(S.handovers.some(h=>h.tank===sh.tank&&['pending','released'].includes(h.phase))){toast('Complete the open handover for this tank first.');return}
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
 '<fieldset class="handover-stock" data-inspect><legend>New inspection</legend><div class="stack">'+field('Odometer (km)','<input type="number" step="1" min="'+Math.max(0,Number(c.km)||0)+'" name="km" value="'+e(String(c.km??''))+'" required>')+
 field('Fuel reading','<select name="fuel">'+dvOptions(['Empty','¼','½','¾','Full'].map(x=>[x,x]),c.fuel||'½')+'</select>')+
 field('Condition and existing or new damage','<textarea name="note" maxlength="500" required placeholder="Record each side of the tank">'+e(c.note||'')+'</textarea>')+'</div></fieldset>'+
 '<div data-accept hidden><label><input type="checkbox" name="acceptPrior" disabled> I have reviewed and accept the recorded condition shown above.</label></div>'+
 '<fieldset class="handover-stock" data-inspect-video><legend>Walkaround video required for a new inspection</legend>'+
 '<p>Use your phone to film one full lap of the tank. Show all four sides and take a close-up of any damage.</p>'+
 field('Record with your phone camera','<input name="recordedVideo" type="file" accept="video/*" capture="environment" onchange="dvChooseVideo(this)">')+
 field('Or choose a saved video','<input name="savedVideo" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" onchange="dvChooseVideo(this)">')+
 '<small class="muted">MP4, MOV or WebM, up to 40 MB.'+(remote?'':' The walkthrough keeps the video in this practice session.')+'</small>'+
 '<div class="actions"><button type="button" class="secondary" data-video-upload onclick="dvUploadWalkaround(this.form)">Upload video</button></div>'+
 '<small class="muted" role="status" data-video-status></small></fieldset>'+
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
 for(const section of form.querySelectorAll('[data-inspect],[data-inspect-video]'))section.hidden=section.disabled=!inspect;
 form.querySelector('[data-accept]').hidden=inspect;
 form.elements.acceptPrior.disabled=inspect;
 form.elements.acceptPrior.required=!inspect;
 if(inspect)form.elements.acceptPrior.checked=false;
}
function dvChooseVideo(input){
 dvUploadedVideos.delete(input.form);
 input.form.querySelector('[data-video-status]').textContent='';
 if(!input.files.length)return;
 const other=input.name==='recordedVideo'?'savedVideo':'recordedVideo';
 input.form.elements[other].value='';
}
async function dvUploadWalkaround(form){
 if(form.dataset.uploading||form.elements.mode.value!=='inspect')return;
 const h=dvH(dvValue(form,'id'));
 if(!h||h.phase!=='released'||!dvDriver(h.to))return;
 const recorded=form.elements.recordedVideo, saved=form.elements.savedVideo;
 const file=recorded.files[0]||saved.files[0];
 const button=form.querySelector('[data-video-upload]');
 const status=form.querySelector('[data-video-status]');
 if(!file?.size)return toast('Record or choose a walkaround video first.');
 if(!/\.(?:mp4|mov|webm)$/i.test(file.name)&&!['video/mp4','video/quicktime','video/webm'].includes(file.type)){
   return toast('Choose an MP4, MOV or WebM video.');
 }
 if(file.size>40*1024*1024)return toast('Choose a video up to 40 MB.');
 if(dvUploadedVideos.get(form)?.file===file)return;
 if(!remote){
   dvUploadedVideos.set(form,{file});
   status.textContent='Video attached for this practice session.';
   return;
 }
 form.dataset.uploading='true';
 button.disabled=recorded.disabled=saved.disabled=true;
 status.textContent='Uploading video…';
 pending++;
 try{
   await saving;
   if(conflicted||dvH(h.id)!==h||!dvDriver(h.to))throw new Error('The handover changed. Reopen it and try again.');
   if(!dvVideoAttempts.has(file))dvVideoAttempts.set(file,crypto.randomUUID());
   const upload=new FormData();
   upload.set('action','upload');upload.set('video',file);upload.set('handover',h.id);
   upload.set('attempt',dvVideoAttempts.get(file));
   const response=await fetch('/api/handover-video',{method:'POST',body:upload});
   const result=await response.json();
   if(result.error==='unsupported_video')throw new Error('Choose an MP4, MOV or WebM video.');
   if(result.error==='video_too_large')throw new Error('Choose a video up to 40 MB.');
   if(!response.ok||!result.id)throw new Error('The upload did not complete. Try again with the same video.');
   dvUploadedVideos.set(form,{file,id:result.id});
   status.textContent='Video uploaded. You can now confirm key receipt.';
 }catch(error){
   status.textContent='Upload incomplete.';
   toast(error instanceof TypeError?'Upload interrupted. Try again with the same video.':error.message);
 }finally{
   pending--;
   button.disabled=recorded.disabled=saved.disabled=false;
   delete form.dataset.uploading;
   if(!pending&&savedLabel==='Shared record refreshed')conflicted=false;
 }
}
function dvRecordReceipt(h,mode,form,stock,counts){
 h.stocktake=stock.map((item,i)=>({id:item.id,name:item.name,unit:item.unit,expected:Number(item.qty),actual:counts[i]}));
 const shift=rosterShift(h.shift);
 if(stock.length&&shift?.tank===h.tank)shift.stocktake={at:cbStamp(),by:personId,items:h.stocktake};
 stock.forEach((item,i)=>cbRecordCount(item,counts[i],'At key receipt'));
 h.mode=mode;
 if(mode==='accept')h.acceptedPriorBy=personId;
 h.inspected=mode==='accept'?{...h.condition}:{km:Number(dvValue(form,'km')),fuel:dvValue(form,'fuel'),note:dvValue(form,'note')};
 delete h.mediaStage;
 h.phase='received';
 h.receivedAt=dvNow();
}
async function dvReceive(form){
 if(form.dataset.uploading)return;
 const h=dvH(dvValue(form,'id'));if(!h||h.phase!=='released'||!dvDriver(h.to))return;
 const actor=S.people.find(p=>p.id===personId);if(!actor?.approved){toast('Driver approval is needed before accepting keys.');return}
 const mode=dvValue(form,'mode'), data=new FormData(form), stock=cbStockFor(h.tank);
 if(!data.has('receipt')||!['inspect','accept'].includes(mode))return;
 if(mode==='accept'&&!h.condition){toast('A first inspection is required because there is no prior record.');return}
 if(mode==='accept'&&!data.has('acceptPrior'))return toast('Confirm you have reviewed and accept the recorded condition.');
 const counts=stock.map(item=>{
   const value=data.get('stock:'+item.id);
   return typeof value==='string'&&value.trim()!==''?cbQty(value):null;
 });
 if(stock.length&&(!data.has('confirmedStock')||counts.includes(null)))return toast('Count and confirm all stock on board.');
 const uploaded=mode==='inspect'?dvUploadedVideos.get(form):null;
 if(mode==='inspect'&&!uploaded)return toast('Use Upload video before confirming key receipt.');
 const message=dvName(h.to)+' received keys for '+tankName(h.tank);
 if(!remote){
   dvRecordReceipt(h,mode,form,stock,counts);
   if(uploaded){
     const previous=dvLocalVideos.get(h.id);
     if(previous)URL.revokeObjectURL(previous);
     dvLocalVideos.set(h.id,URL.createObjectURL(uploaded.file));
   }
   closeDialog();persist(message);
   return;
 }
 form.dataset.uploading='true';
 const submit=form.querySelector('[type="submit"]');
 submit.disabled=true;
 submit.textContent='Saving receipt…';
 pending++;
 try{
   await saving;
   if(conflicted||dvH(h.id)!==h||!dvDriver(h.to))throw new Error('The handover changed. Reopen it and try again.');
   const original=S, proposed=structuredClone(S);
   try{
     S=proposed;
     dvRecordReceipt(dvH(h.id),mode,form,cbStockFor(h.tank),counts);
     S.log=[{id:uid(),text:message,at:dvNow()},...S.log].slice(0,120);
   }finally{ S=original; }
   const receipt=new FormData();
   receipt.set('state',JSON.stringify(proposed));
   receipt.set('handover',h.id);receipt.set('version',String(rev));
   if(uploaded){
     receipt.set('attempt',uploaded.id);receipt.set('uploadedId',uploaded.id);
   }else{
     form.dataset.acceptAttempt ||= crypto.randomUUID();
     receipt.set('attempt',form.dataset.acceptAttempt);
   }
   const response=await fetch('/api/handover-video',{method:'POST',body:receipt});
   const saved=await response.json();
   if(response.status===409&&validState(saved.state)){
     S=saved.state;rev=saved.version;cacheState(S);closeDialog();render();
     toast('The shared handover changed. Reopen it to review the latest state.');
     return;
   }
   if(saved.error==='video_required'){
     dvUploadedVideos.delete(form);
     form.querySelector('[data-video-status]').textContent='';
     throw new Error('Upload the walkaround video again before confirming.');
   }
   if(!response.ok||!validState(saved.state))throw new Error('The receipt did not save. Try confirming it again.');
   S=saved.state;rev=saved.version;cacheState(S);closeDialog();labelSave('Saved to shared demo');render();
   toast(message+(uploaded?' · walkaround video saved':' · recorded condition accepted'));
 }catch(error){toast(error instanceof TypeError?'Saving was interrupted. Try confirming the receipt again.':error.message);}
 finally{
   pending--;
   submit.disabled=false;
   submit.textContent='Confirm key receipt';
   delete form.dataset.uploading;
   if(!pending&&savedLabel==='Shared record refreshed')conflicted=false;
 }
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
 dvForm('Tank handover check-in','dvLocationSave',dvHidden('id',id)+field('Status','<select name="status">'+dvOptions(['On my way','Waiting here','Running late','Need help'].map(x=>[x,x]))+'</select>')+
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
 const reminders=dvHandoverMessages(h);
 if(!reminders.length)return toast('Set the incoming driver, meeting point and time to preview reminders.');
 dialog('WhatsApp reminder previews','<div class="stack">'+rosterHint('Generated from this handover. Automatic sending is planned.')+
   reminders.map(({recipient,body},index)=>{
     const draftId='dv-draft-'+index;
     return '<section class="card stack">'+field('To '+recipient,'<textarea id="'+draftId+'" rows="6" readonly>'+e(body)+'</textarea>')+
       '<div class="actions">'+dvB('Copy message','dvCopy',draftId)+'</div></section>';
   }).join('')+'<div class="actions">'+uiBtn('Done','closeDialog()')+'</div></div>');
}
function dvHandoverMessages(h){
 const time=dvDateUTC(h.due);
 if(!h.to||!h.place||!time)return [];
 const tank=tankName(h.tank), when=dvReminderDateTime.format(time), directions=dvDirectionsUrl(h.place);
 const incoming=dvName(h.to), outgoing=dvName(h.from);
 const make=(recipient,instruction)=>({recipient,body:[
   'Hi '+recipient+', '+instruction,
   'Be at: '+h.place,
   'Arrive by: '+when+' (Melbourne time)',
   'Google Maps: '+directions
 ].join('\n')});
 const reminders=[make(incoming,'please collect '+tank+' from '+outgoing+'.')];
 if(h.from&&h.from!==h.to)reminders.push(make(outgoing,'please hand over '+tank+' to '+incoming+'.'));
 return reminders;
}
async function dvCopy(id){const t=document.getElementById(id);if(!t)return;try{await navigator.clipboard.writeText(t.value);toast('Message copied.')}catch{t.select();toast('The draft is selected. Use Copy.');}}
function dvDateUTC(local){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)||isNaN(Date.parse(local+'Z')))return null;
 const nominal=Date.parse(local+'Z');let time=nominal;
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 for(let n=0;n<3;n++){const p=Object.fromEntries(fmt.formatToParts(new Date(time)).map(x=>[x.type,x.value]));const projected=Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+'Z');const drift=nominal-projected;time+=drift;if(!drift)break}
 return new Date(time);
}
const dvReminderDateTime=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true});
function dvPickupReminder(id){
 const h=dvH(id);
 if(!h||!(dvDriver(h.from)||dvDriver(h.to))||!['pending','released'].includes(h.phase))return;
 const pickup=dvDateUTC(h.due);
 if(!pickup||!h.place)return toast('Set a pickup time and location before previewing the reminder.');
 const driveMinutes=25, bufferMinutes=5;
 const leaveBy=new Date(pickup.getTime()-(driveMinutes+bufferMinutes)*60000);
 dialog('Pickup reminder preview','<div class="stack"><section class="card stack">'+
   '<div class="sectionhead"><strong>'+e(tankName(h.tank))+'</strong>'+tag('Sample notification')+'</div>'+
   '<div><strong>Be at '+e(h.place)+'</strong><br>'+e(dvReminderDateTime.format(pickup))+' Melbourne time</div>'+
   '<div><strong>Estimated drive now: '+driveMinutes+' min</strong> · Sample traffic estimate</div>'+
   '<div><strong>Leave by '+e(dvReminderDateTime.format(leaveBy))+'</strong> · Includes '+bufferMinutes+' min buffer</div></section>'+
   '<div class="actions">'+dvDir(h.place,'Open directions')+dvB('Calendar reminder','dvCalendar',id)+'</div></div>');
}
function dvCalendar(id){
 const h=dvH(id);if(!h||!dvScope(h))return;
 const date=dvDateUTC(h.due);if(!date){toast('Set a valid handover date and time first.');return}
 const ics=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
 const esc=s=>String(s).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
 const body=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mitzvah Tank Fieldbook//EN','BEGIN:VEVENT','UID:'+esc(h.id)+'@tank-fieldbook','DTSTAMP:'+ics(new Date()),'DTSTART:'+ics(date),'DTEND:'+ics(new Date(date.getTime()+15*60000)),'SUMMARY:'+esc('Tank handover · '+tankName(h.tank)),'LOCATION:'+esc(h.place||''),'DESCRIPTION:'+esc('Handover between '+dvName(h.from)+' and '+dvName(h.to)+'.'),'BEGIN:VALARM','TRIGGER:-PT30M','ACTION:DISPLAY','DESCRIPTION:Handover in 30 minutes','END:VALARM','END:VEVENT','END:VCALENDAR'].join('\r\n')+'\r\n';
 const url=URL.createObjectURL(new Blob([body],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='tank-handover.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Calendar file generated.');
}
function viewDrivers(){
 const rows=dvPeople().filter(p=>dvAdmin()||dvDriver(p.id));
 return '<section class="panel stack"><div class="sectionhead"><div><h2>Driver profiles</h2><p class="muted">Eligibility, contact details and assigned shifts.</p></div></div>'+
 (rows.length?rows.map(p=>'<article class="card stack"><div class="row"><strong>'+e(p.name)+'</strong>'+tag(p.approved?'Approved':'Awaiting review')+'</div>'+
 '<p>'+e(p.phone||'No demo phone recorded')+' · '+S.shifts.filter(s=>s.driver===p.id).length+' assigned shifts</p>'+
 '<p class="muted">Licence evidence · '+e(p.demoLicence||'No sample document attached')+'</p><div class="actions">'+
 (dvDriver(p.id)||dvAdmin()?dvB('Edit sample profile','dvProfile',p.id):'')+
 (p.demoLicenceDetails?dvB('View sample licence','dvViewSampleLicence',p.id):'')+
 (role==='admin'&&!p.approved?dvB('Approve driver','dvApprove',p.id,'primary'):'')+'</div></article>').join(''):empty('No driver profiles in this role.'))+'</section>';
}
// ISO 3166-1 alpha-2 codes for the editable country suggestions.
const dvCountryCodes=(
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ ' +
  'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM ' +
  'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS ' +
  'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
  'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
  'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
  'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
  'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI ' +
  'VN VU WF WS YE YT ZA ZM ZW'
).split(' ');
const dvLocalLicencePhotos=new WeakMap();
function dvCountrySuggestions(){
 if(typeof Intl.DisplayNames!=='function')return '';
 const display=new Intl.DisplayNames(['en-AU'],{type:'region'});
 const countries=dvCountryCodes.map(code=>display.of(code)).sort((a,b)=>a.localeCompare(b,'en-AU'));
 return '<datalist id="dv-licence-countries">'+countries.map(country=>'<option value="'+e(country)+'"></option>').join('')+'</datalist>';
}
function dvLicencePhotoField(side,label){
 return '<div class="stack">'+field(label+' of licence','<input type="file" name="licencePhoto'+side+'" accept="image/*" capture="environment">')+
   '<label class="row"><span>Use sample '+e(label.toLowerCase())+' photo</span><input type="checkbox" name="licence'+side+'" style="width:1.2rem;height:1.2rem"></label></div>';
}
function dvProfile(id){
 const p=dvPeople().find(x=>x.id===id);if(!p||!(dvAdmin()||dvDriver(id)))return;
 const setup=!p.approved&&!p.demoLicence;
 const contact='<div class="gridform">'+field('Full name',rosterInput('name','text',p.name,'required maxlength="80"'))+
   field('Contact number',rosterInput('phone','tel',p.phone,'maxlength="30"'))+
   field('Email',rosterInput('email','email',p.email,'maxlength="120"'))+
   field('Address',rosterInput('address','text',p.address,'maxlength="240"'))+'</div>';
 const licence=setup?'<fieldset><legend>Driver’s licence</legend><div class="gridform">'+
   field('Sample licence number',rosterInput('licenceNumber','text','','required maxlength="24" pattern="DEMO-[0-9]+" placeholder="DEMO-12345"'))+
   field('Issuing country',rosterInput('licenceCountry','text','','required maxlength="80" list="dv-licence-countries" placeholder="Start typing a country"'))+dvCountrySuggestions()+
   field('State or territory',rosterInput('licenceRegion','text','','maxlength="80"'))+
   field('Licence class',rosterInput('licenceClass','text','','maxlength="30"'))+
   field('Expiry date',rosterInput('licenceExpiry','date','','required'))+'</div>'+
   rosterHint('Take or choose a photo of both sides. Photos stay in this tab. Use a sample licence in the walkthrough.')+
   '<div class="grid2">'+dvLicencePhotoField('Front','Front')+dvLicencePhotoField('Back','Back')+'</div></fieldset>':'';
 dvForm(setup?'Set up driver profile':'Edit sample driver profile','dvProfileSave',dvHidden('id',id)+
   rosterHint('Use fictional contact details and sample licence evidence.')+contact+licence,setup?'Save and continue':'Save profile');
}
function dvProfileSave(form){
 const data=new FormData(form), p=dvPeople().find(x=>x.id===data.get('id'));
 if(!p||!(dvAdmin()||dvDriver(p.id)))return;
 const name=String(data.get('name')||'').trim(), phone=String(data.get('phone')||'').trim(), email=String(data.get('email')||'').trim();
 const address=String(data.get('address')||'').trim();
 if(!name||name.length>80||phone.length>30||email.length>120||address.length>240)return toast('Check the name and contact details.');
 const setup=!p.approved&&!p.demoLicence;
 if(setup){
   const number=dvValue(form,'licenceNumber'), country=dvValue(form,'licenceCountry'), region=dvValue(form,'licenceRegion');
   const licenceClass=dvValue(form,'licenceClass'), expiry=dvValue(form,'licenceExpiry');
   if(!/^DEMO-[0-9]{1,19}$/.test(number)||!country||country.length>80||region.length>80||licenceClass.length>30||!expiry)return toast('Enter the sample licence details.');
   const front=data.get('licencePhotoFront'), back=data.get('licencePhotoBack');
   if([front,back].some(photo=>photo?.size&&photo.type&&!photo.type.startsWith('image/')))return toast('Choose image files for the licence photos.');
   if((!front?.size&&!data.has('licenceFront'))||(!back?.size&&!data.has('licenceBack')))return toast('Attach a photo or sample for both sides.');
   dvLocalLicencePhotos.set(p,{front:front?.size?front:null,back:back?.size?back:null});
   p.demoLicenceDetails={number,country,region,licenceClass,expiry,front:front?.size?'Photo kept in the browser tab':'Sample front photo',back:back?.size?'Photo kept in the browser tab':'Sample back photo'};
   p.demoLicence='Sample licence · review requested';
 }
 Object.assign(p,{name,phone,email,address});
 closeDialog();persist('Updated driver profile for '+p.name);
 if(setup&&dvDriver(p.id)){
   go('Roster');
   dialog('Plan your week',rosterHint('Your profile is ready for the organiser to review. You can browse shifts now and take them once approved.')+
     '<div class="actions">'+uiBtn('Add availability',"rosterOpenPersonalChoice('availability')",'primary')+
     uiBtn('Browse available shifts',"rosterOpenPersonalChoice('shifts')")+'</div>');
 }
}
function dvViewSampleLicence(id){
 const p=dvPeople().find(x=>x.id===id), licence=p?.demoLicenceDetails;
 if(!licence||!(dvAdmin()||dvDriver(id)))return;
 const fields=[['Licence number',licence.number],['Issuing country',licence.country],['State or territory',licence.region],
   ['Class',licence.licenceClass],['Expiry date',licence.expiry],['Front photo',licence.front],['Back photo',licence.back]];
 const photos=dvLocalLicencePhotos.get(p);
 const previews=photos?Object.entries(photos).filter(([,file])=>file).map(([side,file])=>{
   const src=URL.createObjectURL(file);
   return '<figure class="dv-licence-photo"><img src="'+e(src)+'" alt="'+e(side)+' of licence" onload="URL.revokeObjectURL(this.src)" onerror="URL.revokeObjectURL(this.src)"><figcaption>'+e(side==='front'?'Front photo':'Back photo')+'</figcaption></figure>';
 }).join(''):'';
 dialog(p.name+' · sample licence','<div class="stack">'+fields.filter(([,value])=>value).map(([label,value])=>
   '<div class="row"><strong>'+e(label)+'</strong><span>'+e(value)+'</span></div>').join('')+(previews?'<div class="grid2">'+previews+'</div>':'')+'</div>');
}
function dvApprove(id){const p=S.people.find(x=>x.id===id);if(!p||role!=='admin')return;if(!p.demoLicence){toast('Attach the sample licence before approval.');return}p.approved=true;p.demoLicence='Sample licence · reviewed';persist('Approved '+p.name+' to drive');}
