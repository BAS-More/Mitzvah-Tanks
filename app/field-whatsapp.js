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
    (info.operation?'<details><summary>Delivery setup and queue</summary><ul>'+Object.entries(info.operation.bindings).map(([key,on])=>'<li>'+e(key)+' · '+(on?'Configured':'Missing or disabled')+'</li>').join('')+'</ul><p>'+e(info.operation.events.map(v=>v.state+' '+v.count).join(' · ')||'No deliveries recorded')+'</p></details>':'')+
    (deliveries.length?'<h3>Delivery history</h3><ul>'+deliveries.map(d=>'<li>'+e(fieldNoticeKinds[d.kind]||d.kind)+' · '+e(d.state)+' · '+e(fieldStatusClock(d.at*1000))+'</li>').join('')+'</ul>':'')+
    (replies.length?'<h3>My replies</h3><ul>'+replies.map(r=>'<li>'+e(r.body)+' · '+e(fieldStatusClock(r.at*1000))+'</li>').join('')+'</ul>':'')+
    (enabled?'<p>Reply ACK to a specific reminder to acknowledge it, or STOP to opt out. Refresh to see delivery updates.</p>':'')+'</section>';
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
