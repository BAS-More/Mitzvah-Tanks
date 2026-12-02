// Each instance is tied to one real shift. It refreshes from the member API.
function fieldOutreachPanel(shift) {
  if (!shift || !['admin','organiser','bochur'].includes(account?.role)) return '';
  return '<details class="card" data-field-outreach="'+e(shift.id)+'" data-day="'+e(shift.date)+'" data-stop="'+e(shift.destination||'')+'" ontoggle="if(this.open&&!this.dataset.loaded)outreachLoad(this)"><summary>Outreach and visitor follow-ups</summary><div data-outreach-body></div><p data-outreach-notice role="status"></p><div data-outreach-result></div></details>';
}
async function outreachFetch(path,body) {
  const response=await fetch('/api/field/outreach'+path,{cache:'no-store',credentials:'same-origin',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if (!response.ok) throw Error(response.status===403?'Your position or assignment does not give access to this shift.':response.status===409?'The record has changed. Reopen the section to see its current details.':'Unable to save or load the outreach record. Check your connection and try again.');
  return response.json();
}
function outreachOptions(values,selected) {
  return values.map(v=>'<option'+(v===selected?' selected':'')+'>'+e(v)+'</option>').join('');
}
function outreachSectionForm(action,body,button,attrs='') {
  return '<form data-outreach-action="'+action+'" '+attrs+'>'+body+'<div class="actions"><button type="submit">'+button+'</button></div></form>';
}
function outreachDetails(title,body) {
  return '<details class="card"><summary>'+title+'</summary>'+body+'</details>';
}
function outreachFields(panel,data) {
  const {rights,contacts,activities,invites,owners}=data, stop=e(panel.dataset.stop),date=e(panel.dataset.day);
  let content='';
  if (rights.record) content+=outreachDetails('Record an outreach activity',outreachSectionForm('activity',
    '<label>Activity <select name="kind">'+outreachOptions(['Tefillin','Conversation','Torah learning','Other outreach'])+'</select></label> '+
    '<label>Quantity <input name="quantity" type="number" value="1" min="1" max="9999" required></label> '+
    '<label data-first-time>First-time tefillin <input name="firstTime" type="number" value="0" min="0" max="9999" required></label><p><label>Stop <input name="stop" maxlength="100" value="'+stop+'" required></label></p><p><label>Debrief (optional) <input name="note" maxlength="500"></label></p>','Record activity'));
  if (rights.invite) {
    const rows=invites.map(i=>'<li>'+e(i.stop)+' · '+e(i.meeting)+' · '+e(i.status)+(i.status==='Open'?' <button type="button" data-outreach-revoke="'+e(i.id)+'">Revoke invitation</button>':'')+'</li>').join('');
    content+=outreachDetails('Create a visitor QR code',outreachSectionForm('invite',
      '<p><label>Where you met <input name="stop" value="'+stop+'" maxlength="100" required></label></p><p><label>How you met <select name="meeting">'+outreachOptions(['Conversation','Tefillin','Chanukah kit','Torah learning','Shabbos candles','Other'])+'</select></label></p>','Create one-use QR code')+(rows?'<ul>'+rows+'</ul>':''));
  }
  if (rights.followups) {
    const rows=contacts.map(c=>{
      const fields='<dl class="account-data"><dt>Contact</dt><dd>'+e(c.channel)+' · '+e(c.contact)+'</dd><dt>Met at</dt><dd>'+e(c.stop)+' · '+e(c.meeting)+'</dd><dt>Owner</dt><dd>'+e(c.ownerName)+'</dd><dt>Status</dt><dd>'+e(c.status)+'</dd><dt>Consent</dt><dd>'+e(fieldCommunityWhen(c.consentAt))+' '+e(fieldCommunityInfo.timeZone)+'</dd>'+(c.request?'<dt>Request</dt><dd>'+e(c.request)+'</dd>':'')+(c.note?'<dt>Note</dt><dd>'+e(c.note)+'</dd>':'')+'</dl>';
      const editor=rights.update?outreachSectionForm('followup','<p><label>Status <select name="status">'+outreachOptions(['New','In progress','Contacted','Closed'],c.status)+'</select></label></p>'+(rights.reassign?'<p><label>Assign to <select name="ownerId"><option value="">Keep current owner</option>'+owners.filter(o=>o.id!==c.ownerId).map(o=>'<option value="'+e(o.id)+'">'+e(o.name)+'</option>').join('')+'</select></label></p>':''),'Save follow-up','data-id="'+e(c.id)+'" data-version="'+e(c.version)+'"'):'';
      return outreachDetails(e(c.name),fields+editor);
    }).join('');
    content+=outreachDetails('Visitor follow-ups',rows||'<p>No follow-up requests for you on this shift.</p>');
  }
  if (rights.totals) {
    const rows=activities.map(a=>'<li>'+e(a.kind)+' × '+e(a.quantity)+(a.firstTime?' ('+e(a.firstTime)+' first-time)':'')+' · '+e(a.stop)+(a.note?' · '+e(a.note):'')+'</li>').join('');
    content+=outreachDetails('Activity timeline and period totals',(rows?'<ul>'+rows+'</ul>':'<p>No activities recorded on this shift.</p>')+
      outreachSectionForm('summary','<label>From <input name="from" type="date" value="'+date+'" required></label> <label>Through <input name="to" type="date" value="'+date+'" required></label>','Show totals'));
  }
  return content;
}
async function outreachLoad(panel) {
  if (panel.dataset.loading) return;
  panel.dataset.loading='true';
  const notice=panel.querySelector('[data-outreach-notice]');
  try {
    const data=await outreachFetch('?shiftId='+encodeURIComponent(panel.dataset.fieldOutreach));
    panel.querySelector('[data-outreach-body]').innerHTML=outreachFields(panel,data);
    panel.dataset.loaded='true';
  } catch(err) {notice.textContent=err.message;}
  finally {delete panel.dataset.loading;}
}
function outreachSummaryResult(panel,summary) {
  const lines=[summary.tank+' · '+summary.from+' to '+summary.to,...Object.entries(summary.totals).map(([kind,count])=>kind+' · '+count),'First-time tefillin · '+summary.firstTime];
  const result=panel.querySelector('[data-outreach-result]');
  result.innerHTML='<label>Run summary<textarea data-outreach-summary rows="6" readonly></textarea></label> <button type="button" data-outreach-copy>Copy summary</button>';
  result.querySelector('textarea').value=lines.join('\n');
}
function outreachInviteResult(panel,invite) {
  const visitorOrigin=fieldCommunityInfo.visitorOrigin || location.origin;
  const url=new URL(invite.path,visitorOrigin);
  if (url.origin!==visitorOrigin) throw Error('Unexpected visitor address.');
  const result=panel.querySelector('[data-outreach-result]');
  result.innerHTML='<h3>Visitor invitation</h3><div>'+qrImage(url.href)+'</div><a href="'+e(url.href)+'" target="_blank" rel="noopener noreferrer">Open visitor form</a><p>Valid until '+e(fieldCommunityWhen(invite.expiresAt))+' '+e(fieldCommunityInfo.timeZone)+'. One submission per invitation.</p>';
}
document.addEventListener('change',event=>{
  const select=event.target.closest('[data-outreach-action="activity"] [name="kind"]');
  if (!select) return;
  const first=select.form.elements.firstTime;
  first.closest('label').hidden=select.value!=='Tefillin';
  if (select.value!=='Tefillin') first.value='0';
});
document.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-outreach-action]');if (!form) return;
  event.preventDefault();
  const panel=form.closest('[data-field-outreach]'), button=form.querySelector('[type="submit"]'), action=form.dataset.outreachAction;
  if (button.disabled) return;
  button.disabled=true;
  const notice=panel.querySelector('[data-outreach-notice]'); notice.textContent='';
  const b={action,shiftId:panel.dataset.fieldOutreach,...Object.fromEntries(new FormData(form))};
  try {
    if (action==='summary') {outreachSummaryResult(panel,await outreachFetch('/summary?'+new URLSearchParams({shiftId:b.shiftId,from:b.from,to:b.to})));return;}
    if (action==='activity' || action==='invite') b.id=form.dataset.id ||= crypto.randomUUID();
    if (action==='activity') {b.firstTime=Number(b.firstTime);b.quantity=Number(b.quantity);}
    if (action==='invite') b.token=form.dataset.token ||= crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    if (action==='followup') {b.id=form.dataset.id;b.version=Number(form.dataset.version);if(!b.ownerId)delete b.ownerId;}
    const data=await outreachFetch('',b);
    if(action==='invite') outreachInviteResult(panel,data);
    else panel.querySelector('[data-outreach-result]').replaceChildren();
    notice.textContent=action==='activity'?'Activity recorded.':action==='invite'?'Invitation created.':'Follow-up saved.';
    await outreachLoad(panel);
  } catch(err) {notice.textContent=err.message;delete panel.dataset.loaded;}
  finally {button.disabled=false;}
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-outreach-revoke],[data-outreach-copy]');if (!button) return;
  const panel=button.closest('[data-field-outreach]'), notice=panel.querySelector('[data-outreach-notice]');button.disabled=true;
  try {
    if (button.hasAttribute('data-outreach-copy')) {
      await navigator.clipboard.writeText(panel.querySelector('[data-outreach-summary]').value);notice.textContent='Summary copied.';
    } else {
      await outreachFetch('',{action:'revoke',id:button.dataset.outreachRevoke,shiftId:panel.dataset.fieldOutreach});
      panel.querySelector('[data-outreach-result]').replaceChildren();notice.textContent='Invitation revoked.';await outreachLoad(panel);
    }
  } catch(err) {notice.textContent=button.hasAttribute('data-outreach-copy')?'Select the summary and copy it.':err.message;}
  finally {button.disabled=false;}
});
