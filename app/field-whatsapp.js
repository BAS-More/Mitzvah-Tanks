function fieldWhatsAppRelayMonitor(details,initial,current) {
  const status=details.querySelector('[data-wa-relay]'),time=details.querySelector('[data-wa-seen]');
  const labels={paired:'Dedicated phone paired and verified',unpaired:'Phone waiting to be paired',unavailable:'WhatsApp session unavailable or unverified'};
  let expiry;
  function show(relay) {
    clearTimeout(expiry);
    status.textContent=!relay?'No relay check-in received':relay.online?'Relay online · '+labels[relay.state]:'Relay offline · current phone status unknown';
    time.textContent=relay?'Last relay check-in · '+new Intl.DateTimeFormat(fieldCommunityInfo.locale,{
      timeZone:fieldCommunityInfo.timeZone,dateStyle:'medium',timeStyle:'medium'
    }).format(relay.lastSeen*1000)+' ('+fieldCommunityInfo.timeZone+')':'';
    if(relay?.online)expiry=setTimeout(()=>{if(current())show({...relay,online:false});},relay.freshForSeconds*1000);
  }
  show(initial);
  const refresh=async()=>{
    if(!current()||!details.isConnected)return;
    try{
      const data=await fieldStatusFetch('/api/field/whatsapp');
      if(!current())return;
      if(!data.operation){details.remove();clearTimeout(expiry);return;}
      show(data.operation.relay);
    }catch(err){
      if(err.status===401||err.status===403){details.remove();clearTimeout(expiry);return;}
    }
    if(current())setTimeout(refresh,30000);
  };
  setTimeout(refresh,30000);
}

async function fieldWhatsAppMount(container) {
  if(!container)return;
  const nonce=crypto.randomUUID();
  container.dataset.waView=nonce;
  const current=()=>container.isConnected && container.dataset.waView===nonce;
  let info;
  try{info=await fieldStatusFetch('/api/field/whatsapp');}catch{if(current())container.textContent='WhatsApp settings are unavailable.';return;}
  if(!current())return;
  const {enabled,subscription:s,deliveries,replies}=info;
  const active=s.state==='active',pending=s.state==='pending'&&s.verifyUntil*1000>Date.now();
  const summary=active?'Verified number ending in '+s.lastFour:pending?'Number verification is pending.':'WhatsApp reminders are off.';
  const steps=enabled?'<form data-wa-pair><label>My approved WhatsApp number, including country code <input required name="phone" type="tel" autocomplete="tel" placeholder="+61…"></label>'+
    '<p><label><input type="checkbox" required name="consent"> I want shift reminders on this number through WhatsApp.</label></p>'+
    (info.canReceiveOrganiserAlerts?'<p><label><input type="checkbox" name="alerts"> Also send me Need help alerts from crew on tanks I organise.</label></p>':'')+
    '<button type="submit">Verify my number</button></form>':'<p>Automatic sending is disabled for this workspace.</p>';
  container.innerHTML='<section class="card"><h2>WhatsApp reminders</h2><p>'+e(summary)+'</p>'+
    (!active?steps:'')+((active||pending)?'<div class="actions"><button type="button" data-wa-stop>Opt out</button></div>':'')+
    (active&&info.canReceiveOrganiserAlerts?'<p><label><input type="checkbox" data-wa-alerts '+(s.organiserAlerts?'checked':'')+'> Receive WhatsApp Need help alerts for my tanks</label></p>':'')+
    '<p data-wa-feedback role="status"></p>'+
    (info.operation?'<details data-wa-operation><summary>Delivery setup and queue</summary><p data-wa-relay role="status"></p><p data-wa-seen></p><ul>'+Object.entries(info.operation.bindings).map(([key,on])=>'<li>'+e(({sendingEnabled:'Automatic sending',approvedNumbers:'Approved recipients',businessNumber:'Dedicated sender number',relayToken:'Machine credential'})[key]||key)+' · '+(on?'Configured':'Missing or disabled')+'</li>').join('')+'</ul><p>'+e(info.operation.events.map(v=>v.state+' '+v.count).join(' · ')||'No deliveries recorded')+'</p></details>':'')+
    (deliveries.length?'<h3>Delivery history</h3><ul>'+deliveries.map(d=>'<li>'+e(fieldNoticeKinds[d.kind]||d.kind)+' · '+e(d.state)+' · '+e(fieldStatusClock(d.at*1000))+'</li>').join('')+'</ul>':'')+
    (replies.length?'<h3>My replies</h3><ul>'+replies.map(r=>'<li>'+e(r.body)+' · '+e(fieldStatusClock(r.at*1000))+'</li>').join('')+'</ul>':'')+
    (enabled?'<p>Reply ACK to a specific reminder to acknowledge it, or STOP to opt out. Refresh to see delivery updates.</p>':'')+'</section>';
  if(info.operation)fieldWhatsAppRelayMonitor(container.querySelector('[data-wa-operation]'),info.operation.relay,current);
  const form=container.querySelector('[data-wa-pair]'), feedback=container.querySelector('[data-wa-feedback]');
  if(form)form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('button');submit.disabled=true;
    try{
      const data=new FormData(form), result=await fieldStatusFetch('/api/field/whatsapp',{
        action:'pair',phone:String(data.get('phone')).trim(),consent:data.has('consent'),organiserAlerts:data.has('alerts')});
      if(current())feedback.textContent='From your own WhatsApp number, send “'+result.verificationText+'” to '+result.businessNumber+' within 10 minutes, then refresh this page.';
    }catch(err){if(current())feedback.textContent=err.message==='number_not_approved'?'This number is outside the approved pilot.':'Number verification could not start. Check the number and try again.';}
    finally{submit.disabled=false;}
  };
  const alerts=container.querySelector('[data-wa-alerts]');
  if(alerts)alerts.onchange=async()=>{
    alerts.disabled=true;
    try{await fieldStatusFetch('/api/field/whatsapp',{action:'alert-preference',organiserAlerts:alerts.checked});}
    catch{alerts.checked=!alerts.checked;if(current())feedback.textContent='Alert preference could not be saved.';}
    finally{alerts.disabled=false;}
  };
  const stop=container.querySelector('[data-wa-stop]');
  if(stop)stop.onclick=async()=>{
    stop.disabled=true;
    try{await fieldStatusFetch('/api/field/whatsapp',{action:'stop'});if(current())await fieldWhatsAppMount(container);}
    catch{if(current())feedback.textContent='Opt-out could not be saved. Reconnect and try again.';}
    finally{stop.disabled=false;}
  };
}
