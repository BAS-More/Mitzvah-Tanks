function sosIsCrew() { return role==='driver'||role==='bochur'; }
function sosButton() {
  return sosIsCrew()?'<button type="button" class="sos-trigger" onclick="sosOpen()">SOS</button>':'';
}
function sosBanner() {
  if(role!=='admin')return '';
  const count=(S.issues||[]).filter(x=>x.severity==='sos'&&x.status==='Open').length;
  return count?'<section class="sos-banner row" role="status"><strong>'+count+' open SOS '+(count===1?'alert':'alerts')+'</strong>'+
    uiBtn('View SOS alerts',"go('Operations')")+'</section>':'';
}
function sosOpen() {
  if(!sosIsCrew())return;
  const shifts=S.shifts.filter(s=>rosterMember(s,personId));
  const practice=window.top!==window.self;
  const delivery=practice?'This practice alert stays in the walkthrough.':remote?
    'The organiser sees the alert in the app while it is open.':
    'The app is offline. The SOS alert cannot be sent.';
  const shiftOptions=[['','Select a shift (optional)'],...shifts.map(s=>[s.id,tankName(s.tank)+' · '+s.date+' '+s.start])];
  dialog('SOS · Alert the organiser','<strong class="sos-emergency">For immediate danger, call '+
    (practice?'000.':'<a href="tel:000">000</a>.')+'</strong><p class="muted">'+e(delivery)+'</p>'+
    '<form class="stack" onsubmit="event.preventDefault();sosSend(this)">'+
    field('What’s happening? (optional)','<textarea name="description" maxlength="500" rows="3"></textarea>')+
    field('Where are you? (optional)','<input name="place" maxlength="160">')+
    (shifts.length?field('Shift', '<select name="shift">'+cbOpts(shiftOptions,'')+'</select>'):'')+
    '<div class="actions"><button type="submit" class="sos-trigger" '+(remote||practice?'':'disabled')+'>Send SOS alert</button></div></form>');
}
async function sosSend(form) {
  if(!sosIsCrew()||form.dataset.sending)return;
  const practice=window.top!==window.self;
  if(!remote&&!practice)return toast('The alert could not be sent. Check your connection.');
  const data=new FormData(form);
  form.dataset.attempt ||= uid();
  const draft={id:form.dataset.attempt,reporter:personId,
    description:String(data.get('description')||'').trim(),place:String(data.get('place')||'').trim(),shift:String(data.get('shift')||'')};
  if(practice){
    const shift=rosterShift(draft.shift);
    (S.issues ||= []).unshift({...draft,title:'SOS · '+personName(personId),tank:shift?.tank||'',
      owner:'',severity:'sos',status:'Open',at:cbStamp()});
    closeDialog();persist('Practice SOS recorded for the organiser');
    return;
  }
  form.dataset.sending='true';
  const button=form.querySelector('[type="submit"]');
  button.disabled=true;
  button.textContent='Sending SOS…';
  pending++;
  try {
    await saving;
    const response=await fetch('/api/sos',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(draft),signal:AbortSignal.timeout(12000)});
    const saved=await response.json();
    if(!response.ok||!validState(saved.state))throw Error();
    S=saved.state;rev=saved.version;conflicted=false;cacheState(S);
    closeDialog();labelSave('Saved to shared demo');render();toast('SOS recorded. The organiser can see it in the app.');
  }catch{
    toast('The app could not confirm that the alert was saved. Tap Send SOS alert to retry.');
  }finally{
    pending--;
    button.disabled=false;button.textContent='Send SOS alert';delete form.dataset.sending;
  }
}
async function sosRefresh() {
  if(role!=='admin'||!loaded||!remote||pending||conflicted||document.hidden||(document.querySelector('#dlg').open&&!document.querySelector('#dlg[open] .cm-compose')))return;
  try {
    const response=await fetch('/api/demo',{cache:'no-store',signal:AbortSignal.timeout(4000)});
    const next=await response.json();
    if(role!=='admin'||pending||conflicted||(document.querySelector('#dlg').open&&!document.querySelector('#dlg[open] .cm-compose'))||
        !response.ok||next.version<=rev||!validState(next.state))return;
    const before=(S.issues||[]).filter(x=>x.severity==='sos').map(x=>x.id);
    if(!next.state.issues?.some(x=>x.severity==='sos'&&!before.includes(x.id)))return;
    S=next.state;rev=next.version;cacheState(S);
    if(preserveCrewEditor())workspaceRedrawPending=true;
    else render();
    toast('New SOS alert. Open Tasks & issues.');
  }catch{}
}
setInterval(sosRefresh,5000);
