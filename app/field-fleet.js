function fieldFleetPanel(s) {
  return '<details class="card" data-fleet-panel="'+e(s.id)+'" ontoggle="if(this.open)fleetLoad(this)"><summary>Stock, partners and driver cover</summary><div data-fleet-body></div><p data-fleet-note role="status"></p></details>';
}
function fieldCoverInbox() {
  return account?.role==='driver'?'<details class="card" data-cover-inbox ontoggle="if(this.open)fleetLoad(this)"><summary>Replacement driving offers</summary><div data-fleet-body></div><p data-fleet-note role="status"></p></details>':'';
}
function fleetSection(title,body) {
  return '<details class="card"><summary>'+e(title)+'</summary>'+body+'</details>';
}
function fleetSelect(name,label,rows) {
  return '<label>'+e(label)+' <select name="'+name+'" required>'+rows.map(([value,text])=>'<option value="'+e(value)+'">'+e(text)+'</option>').join('')+'</select></label> ';
}
function fleetInput(name,label,type='text',attrs='required maxlength="180"') {
  return '<label>'+e(label)+' <input type="'+type+'" name="'+name+'" '+attrs+'></label> ';
}
function fleetForm(action,contents,button,meta={}) {
  return '<form data-fleet-action="'+e(action)+'" data-fleet-meta="'+e(JSON.stringify(meta))+'">'+contents+'<p><button type="submit">'+e(button)+'</button></p></form>';
}
function fleetRows(rows) {return rows.length?'<ul>'+rows.map(x=>'<li>'+x+'</li>').join('')+'</ul>':''}
const fleetQuantityInput = label=>fleetInput('qty',label,'number','min="0" max="100000000" step="1" required');
function fleetStock(data) {
  const {rights:r,items,events,targets}=data;
  let html=items.length?'':'<p>No stock items for this tank.</p>';
  for(const item of items) {
    const meta={itemId:item.id,version:item.version};
    let detail='<p>Recorded quantity: '+e(item.qty)+' '+e(item.unit)+'</p>';
    if(r.count)detail+=fleetForm('count',fleetQuantityInput('Counted quantity')+fleetInput('note','Count note','text','maxlength="250"'),'Save count',meta);
    if(r.transfer&&targets.length)detail+=fleetForm('transfer',fleetSelect('targetTank','Transfer to',targets.map(t=>[t.id,t.name]))+fleetQuantityInput('Quantity to move')+fleetInput('note','Transfer note','text','maxlength="250"'),'Transfer stock',meta);
    html+=fleetSection(item.name+' · '+item.qty+' '+item.unit,detail);
  }
  if(r.manageStock)html+=fleetSection('Add stock item',fleetForm('item',fleetInput('name','Item name')+fleetInput('unit','Unit')+fleetQuantityInput('Opening count'),'Add item'));
  if(events.length)html+=fleetSection('Shift stock history',fleetRows(events.map(v=>{
    let value=e(v.name)+' · '+e(v.type)+' · '+e(v.beforeQty)+' → '+e(v.afterQty)+' '+e(v.unit)+(v.note?' · '+e(v.note):'');
    if(v.type==='count'&&v.beforeQty!==v.afterQty) {
      value+=v.reviewed?' · Reviewed':' · Discrepancy';
      if(r.manageStock&&!v.reviewed)value+=fleetForm('reviewCount',fleetInput('note','Review finding'),'Record review',{eventId:v.id});
    }
    return value;
  })));
  return fleetSection('Tank stock',html);
}
function fleetPartners(data) {
  const {partners,rights:r,bookings,reviews,drivers}=data;
  let html=fleetRows(partners.map(p=>e(p.name)+' · '+e(p.type.replace('_',' '))+(p.contact?' · '+e(p.contact):'')))||'<p>No partner records for this tank.</p>';
  const agencies=partners.filter(p=>p.type==='hire_agency').map(p=>[p.id,p.name]);
  const dates=fleetInput('from','Valid from','date','required')+fleetInput('until','Through','date','required');
  if(r.book)html+=fleetSection('Add partner',fleetForm('partner',fleetSelect('type','Partner type',[['hire_agency','Hire agency'],['supplier','Supplier'],['sponsor','Sponsor']])+fleetInput('name','Organisation')+fleetInput('contact','Staff contact reference','text','maxlength="160"'),'Save partner'));
  if(agencies.length&&r.book) html+=fleetSection('Book a hire period',fleetForm('booking',fleetSelect('partnerId','Hire agency',agencies)+dates,'Save booking'));
  if(agencies.length&&r.reviewDriver&&drivers.length) html+=fleetSection('Record agency driver approval',fleetForm('agencyReview',fleetSelect('partnerId','Hire agency',agencies)+fleetSelect('driverId','Driver',drivers.map(d=>[d.id,d.name]))+dates+fleetInput('evidence','Agency approval reference')+'<p>An approved licence must already be on file for this driver.</p>','Record agency approval'));
  html+=fleetRows(bookings.map(b=>e(b.name)+' · '+e(b.startDate)+' to '+e(b.endDate)));
  html+=fleetRows(reviews.map(v=>e(v.driver)+' · '+e(v.agency)+' · through '+e(v.validUntil)+' · '+e(v.evidence)));
  return fleetSection('Partner directory and vehicle hire',html);
}
function fleetCoverManager(data) {
  const offers=data.covers,eligiblePending=offers.some(o=>o.status==='offered'&&o.eligible);
  let html=eligiblePending?'<p>Waiting for a replacement to accept.</p>':(!data.driverId?'<p>Organiser action required. This shift has no driver with an available offer.</p>':'');
  html+=fleetRows(offers.map(c=>e(c.name)+' · '+e(c.status)+(c.status==='offered'&&!c.eligible?' · no longer eligible':'')));
  const choices=data.drivers.filter(d=>d.id!==data.driverId).map(d=>[d.id,d.name]);
  if(choices.length)html+=fleetForm('addDriverOffer',fleetSelect('driverId','Replacement driver',choices),data.driverId?'Add standby driver':'Offer this shift',{version:data.shiftVersion});
  return fleetSection('Driver cover',html);
}
async function fleetLoad(panel) {
  if(panel.dataset.loading)return;
  panel.dataset.loading='1';
  const body=panel.querySelector('[data-fleet-body]'), note=panel.querySelector('[data-fleet-note]');
  const inbox=panel.hasAttribute('data-cover-inbox');
  try {
    const route=inbox?'cover':'fleet?shiftId='+encodeURIComponent(panel.dataset.fleetPanel);
    const response=await fetch('/api/v1/field/'+route,{cache:'no-store',credentials:'same-origin'});
    if(!response.ok)throw Error(response.status===403?'Your position does not have access to these tools.':'Could not load field tools.');
    const data=await response.json();
    if(!panel.isConnected)return;
    if(inbox) {
      body.innerHTML=data.offers.length?data.offers.map(o=>{
        const meta={shiftId:o.shiftId,version:o.version};
        return '<article><h3>'+e(o.tank)+'</h3><p>'+e(o.date)+' · '+e(o.start)+'–'+e(o.end)+'</p><p>'+e(o.pickup)+' → '+e(o.destination)+'</p>'+
          fleetForm('acceptOffer','','Accept replacement shift',meta)+fleetForm('declineOffer','','Decline offer',meta)+'</article>';
      }).join(''):'<p>No replacement offers currently available.</p>';
    } else {
      const r=data.rights;
      body.innerHTML=(r.stock||r.manageStock||r.transfer?fleetStock(data):'')+(r.partners||r.book?fleetPartners(data):'')+(r.cover?fleetCoverManager(data):'');
    }
  } catch(err) {note.textContent=err.message;}
  finally {delete panel.dataset.loading;}
}
document.addEventListener('submit',async event=>{
  const f=event.target.closest('form[data-fleet-action]');if(!f)return;
  event.preventDefault();if(f.dataset.sending)return;
  const panel=f.closest('[data-fleet-panel],[data-cover-inbox]'),note=panel.querySelector('[data-fleet-note]');
  const b={action:f.dataset.fleetAction,...Object.fromEntries(new FormData(f)),...JSON.parse(f.dataset.fleetMeta)};
  if(!b.shiftId)b.shiftId=panel.dataset.fleetPanel;
  if('qty' in b)b.qty=Number(b.qty);
  const key=JSON.stringify(b);
  if(f.dataset.key!==key){f.dataset.key=key;f.dataset.request=crypto.randomUUID();}
  b.requestId=f.dataset.request;
  const roster=['addDriverOffer','acceptOffer','declineOffer'].includes(b.action);
  f.dataset.sending='1';const button=event.submitter;button.disabled=true;
  try {
    const res=await fetch('/api/v1/field/'+(roster?'roster':'fleet'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
    const result=await res.json();if(!res.ok)throw Error(String(result.error||'Unable to save').replaceAll('_',' '));
    if(!panel.isConnected)return;
    if(b.action==='acceptOffer'){location.hash='shift/'+result.id;await loadFieldHome();return;}
    note.textContent='Saved.';await fleetLoad(panel);
  } catch(err){note.textContent=err.message+'. Reload this section for the current record.';}
  finally{delete f.dataset.sending;button.disabled=false;}
});
