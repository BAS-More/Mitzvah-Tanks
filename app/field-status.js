// Ephemeral browser consent is bound to this signed-in account, shift and tab.
const fieldGpsSession={active:null};
const fieldReminderPolls=new WeakMap();
const fieldCheckinPolls=new WeakMap();
const fieldStatusText={on_the_way:'On my way',arrived:'Arrived',moving:'On the move',waiting:'Waiting here',late:'Running late',help:'Need help'};
const fieldNoticeKinds={assignment:'Shift assignment',pickup:'Upcoming pickup',removed:'Assignment removed',handover:'Return and key handover',help:'Crew needs help'};
async function fieldStatusFetch(url,body) {
  const opts={credentials:'same-origin',cache:'no-store'};
  if(body)Object.assign(opts,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const response=await fetch(url,opts), value=await response.json();
  if(!response.ok)throw Object.assign(new Error(value.error||'unavailable'),{status:response.status});
  return value;
}
function fieldStatusClock(value) {
  if(!value)return '—';
  const instant=new Date(value);
  return new Intl.DateTimeFormat('en-AU',{timeZone:typeof fieldCommunityInfo==='object'?fieldCommunityInfo.timeZone:'Australia/Melbourne',
    dateStyle:'medium',timeStyle:'short'}).format(instant);
}
function fieldGpsStopTimers(session) {
  clearTimeout(session.timer);clearTimeout(session.expiry);
  if(fieldGpsSession.active===session) fieldGpsSession.active=null;
}
async function fieldGpsStop(session) {
  fieldGpsStopTimers(session);
  return fieldStatusFetch(session.url,{action:'stop',consentId:session.consentId});
}
async function fieldGpsSample(session) {
  if(fieldGpsSession.active!==session||session.sampling||document.hidden)return;
  if(Date.now()>=session.expiresAt || account?.id!==session.memberId){await fieldGpsStop(session).catch(()=>{});return;}
  session.sampling=true;
  try {
    await fieldStatusFetch(session.url,{action:'can-sample',consentId:session.consentId});
    if(fieldGpsSession.active!==session || document.hidden)return;
    const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:false,maximumAge:0,timeout:20000}));
    if(fieldGpsSession.active!==session || document.hidden)return;
    const {latitude,longitude,accuracy}=position.coords;
    await fieldStatusFetch(session.url,{action:'location',consentId:session.consentId,latitude,longitude,accuracy,observedAt:Math.floor(position.timestamp)});
    session.last=Date.now();
    session.notify('Location updated at '+fieldStatusClock(session.last)+'.');
  }catch(err) {
    if(err.code===1 || [401,403,404,409].includes(err.status)) {
      await fieldGpsStop(session).catch(()=>{});
      session.notify('Location sharing stopped. Use a manual check-in if needed.');
    } else session.notify('No location update was received. You can still check in manually.');
  }finally{
    session.sampling=false;
    if(fieldGpsSession.active===session) {
      clearTimeout(session.timer);
      session.timer=setTimeout(()=>fieldGpsSample(session),15*60*1000);
    }
  }
}
document.addEventListener('visibilitychange',()=>{
  const ongoing=fieldGpsSession.active;
  if(ongoing && !document.hidden && (!ongoing.last||Date.now()-ongoing.last>=15*60000))fieldGpsSample(ongoing);
});
window.addEventListener('pagehide',()=>{
  const ongoing=fieldGpsSession.active;
  if(ongoing){
    fieldGpsStopTimers(ongoing);
    fetch(ongoing.url,{method:'POST',credentials:'same-origin',keepalive:true,
      headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'stop',consentId:ongoing.consentId})}).catch(()=>{});
  }
});

async function fieldStatusMount(container,id) {
  if(!container||!id)return;
  const url='/api/field/status/'+encodeURIComponent(id), marker=crypto.randomUUID();
  clearTimeout(fieldCheckinPolls.get(container));
  container.dataset.fieldStatusView=marker;
  const current=()=>container.isConnected && container.dataset.fieldStatusView===marker;
  function notify(msg) {
    if(current())container.querySelector('[data-field-feedback]').textContent=msg;
  }
  let data;
  try{data=await fieldStatusFetch(url)}catch(err){
    if(current())container.textContent=err.status===403?'':'Check-ins could not be loaded.';
    return;
  }
  if(!current())return;
  const ongoing=fieldGpsSession.active;
  if(ongoing && ongoing.url===url && !data.canShare)await fieldGpsStop(ongoing).catch(()=>{});
  const line=c=>'<li><strong>'+e(c.name)+'</strong> · '+e(fieldStatusText[c.status]||c.status)+
    (c.place?' · '+e(c.place):'')+(c.eta?' · ETA '+e(c.eta):'')+
    (c.driveMinutes!=null?' · '+e(c.driveMinutes)+' min, self-estimated':'')+' · '+e(fieldStatusClock(c.updatedAt))+'</li>';
  const loc=data.location;
  const buttons=(data.canPost?['on_the_way','arrived','moving','waiting','late']:[]).concat(data.canHelp?['help']:[]);
  function liveRows(value) {
    const fix=value.location,help=value.help;
    return (value.checks.length?'<ul>'+value.checks.map(line).join('')+'</ul>':'<p>No check-ins yet.</p>')+
      (value.counterpart?'<h3>Other handover driver</h3><ul>'+line(value.counterpart)+'</ul>':'')+
      (help?'<p>My help request · '+(help.acknowledgedAt?'Organiser acknowledged '+e(fieldStatusClock(help.acknowledgedAt*1000)):'Awaiting organiser acknowledgement')+'</p>':'')+
      (fix?.observedAt?'<p>Latest driver location · '+e(fix.latitude.toFixed(4))+', '+e(fix.longitude.toFixed(4))+' · '+e(fieldStatusClock(fix.observedAt))+
        (Date.now()-fix.observedAt>=900000?' · Overdue':'')+'</p>':'');
  }
  container.innerHTML='<section class="card"><h2>Shift check-ins</h2><div data-field-live>'+liveRows(data)+'</div><button type="button" data-field-refresh>Refresh check-ins</button>'+
    (data.canPost?'<h3>My pickup reminder</h3><form data-field-travel class="actions"><label>Estimated drive (minutes) <input required name="drive" type="number" min="0" max="1440" value="'+e(data.travelPlan?.driveMinutes??'')+'"></label> '+
    '<label>Remind me before I need to leave (minutes) <input required name="lead" type="number" min="0" max="720" value="'+e(data.travelPlan?.leadMinutes??10)+'"></label> <button>Save reminder time</button></form>'+
    (data.travelPlan?'<p>Leave by '+e(fieldStatusClock(data.travelPlan.leaveAt))+' · Reminder '+e(fieldStatusClock(data.travelPlan.notifyAt))+' · Personal travel estimate</p>':'<p>Until you enter an estimate, your pickup reminder is due 30 minutes before the shift.</p>'):'')+
    (buttons.length?'<form data-field-checkin><div class="actions"><label>Meeting point (optional) <input name="place" maxlength="160"></label>'+
    '<label>ETA, local time (optional) <input type="time" name="eta"></label><label>Estimated drive (minutes) <input type="number" name="drive" min="0" max="1440"></label></div><div class="actions">'+
     buttons.map(k=>'<button type="submit" value="'+k+'">'+e(fieldStatusText[k])+'</button>').join('')+'</div></form>':'')+
    (data.canShare?'<p>Share the current driver location with the assigned organiser while this shift is open on screen. Updates are requested every 15 minutes. Sharing ends when keys are released or the shift ends.</p>'+
      '<div class="actions"><button type="button" data-field-gps>Share my location</button></div>':'')+
    (data.canShare || (loc && loc.memberId===data.ownMemberId)?'<div class="actions"><button type="button" data-field-stop>Stop sharing and clear location</button></div>':'')+
    '<p data-field-feedback role="status"></p></section>';
  let updating=false;
  async function refresh() {
    clearTimeout(fieldCheckinPolls.get(container));
    if(!current()||updating)return;
    updating=true;
    try {
      if(!document.hidden){
        const fresh=await fieldStatusFetch(url);
        if(!current())return;
        container.querySelector('[data-field-live]').innerHTML=liveRows(fresh);
        if(fieldGpsSession.active?.url===url && !fresh.canShare)await fieldGpsStop(fieldGpsSession.active).catch(()=>{});
        if(fresh.canShare!==data.canShare || fresh.canPost!==data.canPost || fresh.canHelp!==data.canHelp){
          await fieldStatusMount(container,id);return;
        }
      }
    }catch(err) {
      if(current() && [401,403,404].includes(err.status)){container.textContent='This shift is no longer available.';return;}
      if(current())notify('Check-ins could not be refreshed.');
    }finally{
      updating=false;
      if(current() && container.querySelector('[data-field-live]'))fieldCheckinPolls.set(container,setTimeout(refresh,60000));
    }
  }
  container.querySelector('[data-field-refresh]').onclick=refresh;
  fieldCheckinPolls.set(container,setTimeout(refresh,60000));
  const travel=container.querySelector('[data-field-travel]');
  if(travel)travel.onsubmit=async ev=>{
    ev.preventDefault();const button=travel.querySelector('button');button.disabled=true;
    const values=new FormData(travel);
    try{await fieldStatusFetch(url,{action:'travel-plan',driveMinutes:Number(values.get('drive')),leadMinutes:Number(values.get('lead'))});
      if(current())await fieldStatusMount(container,id);}
    catch{notify('The travel reminder could not be saved.');}finally{button.disabled=false;}
  };
  const form=container.querySelector('[data-field-checkin]');
  if(form)form.onsubmit=async ev=>{
    ev.preventDefault();
    const status=ev.submitter?.value;
    if(!buttons.includes(status))return;
    const fields=new FormData(form);
    const controls=[...form.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
    try {
      await fieldStatusFetch(url,{action:'checkin',status,eventId:crypto.randomUUID(),place:fields.get('place'),eta:fields.get('eta'),
        driveMinutes:fields.get('drive')===''?null:Number(fields.get('drive'))});
      if(current())await fieldStatusMount(container,id);
    }catch{notify('Your check-in could not be saved. Refresh and check your assignment.');}
    finally{controls.forEach(b=>b.disabled=false);}
  };
  const start=container.querySelector('[data-field-gps]');
  if(start)start.onclick=async()=>{
    if(!navigator.geolocation){notify('This browser does not provide a location. Use a manual check-in.');return;}
    start.disabled=true;
    try {
      if(fieldGpsSession.active)await fieldGpsStop(fieldGpsSession.active);
      const permission=await fieldStatusFetch(url,{action:'consent'});
      const session={...permission,url,memberId:data.ownMemberId,notify,last:0,sampling:false};
      fieldGpsSession.active=session;
      session.expiry=setTimeout(()=>fieldGpsStop(session).catch(()=>{}),Math.max(0,session.expiresAt-Date.now()));
      notify('Waiting for location permission from this browser.');
      await fieldGpsSample(session);
    }catch{notify('Sharing could not start. Check your custody and shift time.');}
    finally{start.disabled=false;}
  };
  const stop=container.querySelector('[data-field-stop]');
  if(stop)stop.onclick=async()=>{
    stop.disabled=true;
    try{
      if(fieldGpsSession.active?.url===url)await fieldGpsStop(fieldGpsSession.active);
      else await fieldStatusFetch(url,{action:'stop'});
      await fieldStatusMount(container,id);
      const note=container.querySelector('[data-field-feedback]');if(note)note.textContent='Location sharing stopped and the stored fix was cleared.';
    }catch{notify('Collection stopped on this tab. Reconnect and press Stop again to clear the server fix.');}
    finally{stop.disabled=false;}
  };
}

async function fieldRemindersMount(container) {
  if(!container)return;
  clearTimeout(fieldReminderPolls.get(container));
  const marker=crypto.randomUUID();container.dataset.reminderView=marker;
  function live(){return container.isConnected && container.dataset.reminderView===marker;}
  try{
    const {personal,escalations}=await fieldStatusFetch('/api/field/reminders');
    if(!live())return;
    const row=(n,ack)=>'<li><strong>'+e(fieldNoticeKinds[n.kind])+'</strong> · '+e(n.tank)+' · '+e(n.date)+' '+e(n.time)+
      (n.source?' · '+e(n.source):'')+(n.place?' · '+e(n.place):'')+(ack?'':' · '+e(n.recipient))+
      (n.acknowledgedAt?' · Acknowledged '+e(fieldStatusClock(n.acknowledgedAt)):ack?' <button data-field-ack="'+e(n.id)+'">Acknowledge</button>':' · Awaiting acknowledgement')+'</li>';
    container.innerHTML='<section class="card"><h2>In-app reminders</h2>'+
      (personal.length?'<ul>'+personal.map(n=>row(n,true)).join('')+'</ul>':'<p>No reminders due.</p>')+
      (escalations.length?'<h3>Overdue acknowledgements</h3><ul>'+escalations.map(n=>row(n,false)).join('')+'</ul>':'')+
      '<p data-reminder-feedback role="status"></p></section>';
    for(const b of container.querySelectorAll('[data-field-ack]'))b.onclick=async()=>{
      b.disabled=true;
      try{await fieldStatusFetch('/api/field/reminders',{action:'ack',id:b.dataset.fieldAck});if(live())await fieldRemindersMount(container);}
      catch{if(live())container.querySelector('[data-reminder-feedback]').textContent='Acknowledgement could not be saved.';}
      finally{b.disabled=false;}
    };
  }catch{if(live())container.textContent='Reminders are unavailable. Refresh to try again.';}
  if(live())fieldReminderPolls.set(container,setTimeout(()=>{if(live())fieldRemindersMount(container);},60000));
}
