function fieldCustodyPanel(shift) {
  if (!shift?.id || !account || !['admin','organiser','driver'].includes(account.role)) return '';
  return '<section class="card" data-custody-shift="'+e(shift.id)+'"><h3>Tank keys and condition</h3><p role="status">Loading custody record…</p></section>';
}
function custodyTime(value) { return value ? new Intl.DateTimeFormat(fieldCommunityInfo.locale,{timeZone:fieldCommunityInfo.timeZone,dateStyle:'medium',timeStyle:'long'}).format(new Date(value)) : '—'; }
function custodySection(id) { return Array.from(document.querySelectorAll('[data-custody-shift]')).find(node=>node.dataset.custodyShift===id); }
function custodyTextRow(label,value) { return '<div><strong>'+e(label)+'</strong> '+e(value)+'</div>'; }
function custodyCondition(row) {
  if (!row || !Object.hasOwn(row,'condition_note')) return '';
  return custodyTextRow('Inspection recorded by',row.inspection_driver_name+' · '+custodyTime(row.inspection_recorded_at))+custodyTextRow('Condition',row.condition_note)+custodyTextRow('Odometer',row.odometer+' km')+
    custodyTextRow('Fuel',row.fuel)+(row.dispute_note?custodyTextRow('Reported discrepancy',row.dispute_note):'')+
    (row.media_id?'<details><summary>Original inspection video</summary><video style="width:100%;max-height:360px" controls preload="none" playsinline src="/api/field/media/'+encodeURIComponent(row.media_id)+'/original"></video>'+
    custodyTextRow('Video capture time',row.media_captured_at?custodyTime(row.media_captured_at):'Not supplied')+custodyTextRow('Upload completed',custodyTime(row.media_uploaded_at))+custodyTextRow('Original SHA-256',row.media_sha256)+'</details>':'');
}
function custodyReceipt(row) {
  return custodyTextRow('Driver',row.driver_name)+custodyTextRow('Received',custodyTime(row.received_at))+
    custodyTextRow('Released',row.released_at?custodyTime(row.released_at):'Still recorded with this driver')+
    custodyTextRow('Condition review',row.mode==='accept'?'Accepted previous report':'Recorded new inspection')+custodyCondition(row)+
    (row.stock?'<details><summary>Confirmed on-board stock</summary>'+ (row.stock.length?'<ul>'+row.stock.map(i=>'<li>'+e(i.name)+' · '+e(i.counted)+' '+e(i.unit)+' (expected '+e(i.expected)+')</li>').join('')+'</ul>':'<p>No listed stock items at pickup.</p>')+'</details>':'')+
    (row.hire_return?'<h4>Final hire-desk return</h4>'+custodyTextRow('Key recipient',row.hire_return.recipient)+custodyTextRow('Returned',custodyTime(row.hire_return.at))+
      (row.hire_return.note?custodyTextRow('Return condition',row.hire_return.note)+custodyTextRow('Return readings',row.hire_return.odometer+' km · '+row.hire_return.fuel)+
      '<a download href="/api/field/media/'+encodeURIComponent(row.hire_return.media_id)+'/original">Download return condition video</a>':''):'');
}
function custodyReceiptForm(s) {
  const option=s.prior?'<label>Condition review <select name="mode"><option value="accept">Accept previous condition</option><option value="inspect">Record a new inspection</option></select></label>':'<input type="hidden" name="mode" value="inspect">';
  return '<form data-custody-form="receive">'+option+'<div data-inspection'+(s.prior?' hidden':'')+'><label>Odometer (km) <input type="number" name="odometer" min="0" max="9999999" step="1"></label> '+
    '<label>Fuel level <input name="fuel" maxlength="40" placeholder="e.g. three quarters"></label> '+
    '<label>Condition and visible damage <textarea name="note" maxlength="1200"></textarea></label> '+
    '<label>Original walkaround video <input type="file" name="clip" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"></label> '+
    '<label>Original video capture time, if known ('+e(fieldCommunityInfo.timeZone)+') <input type="datetime-local" name="capture" step="1"></label> '+
    '<label>Repeated capture hour <select name="captureOffset"><option value="">Automatic</option><option value="first">First occurrence</option><option value="last">Second occurrence</option></select></label></div>'+
    '<fieldset><legend>On-board stock at key receipt</legend>'+(s.stockItems.length?s.stockItems.map(i=>'<label>'+e(i.name)+' · expected '+e(i.qty)+' '+e(i.unit)+' <input type="number" data-stock-item="'+e(i.id)+'" data-stock-version="'+e(i.version)+'" min="0" max="9999999" step="1" value="'+e(i.qty)+'" required></label>').join(''):'<p>No stock items are listed for this tank.</p>')+
    '<label><input type="checkbox" name="stockConfirmed" required> I checked the listed quantities, including any differences.</label></fieldset>'+
    '<p><label>Discrepancy to record (optional) <textarea name="disputeNote" maxlength="1200"></textarea></label></p>'+
    '<label><input type="checkbox" name="confirmed" required> <span data-consent>'+e(s.prior?'I have reviewed and accept the previous condition report and have received the keys.':'I have inspected the tank and received the keys.')+'</span></label> '+
    '<div class="actions"><button type="submit">Confirm key receipt</button></div></form>';
}
async function custodyJSON(path,options) {
  const res=await fetch('/api/field/custody'+path,{cache:'no-store',credentials:'same-origin',...options});
  const value=await res.json();
  if (!res.ok) { const err=new Error(value.message || String(value.error || 'Custody request failed').replaceAll('_',' '));err.status=res.status;throw err; }
  return value;
}
function custodyReturnForm(s) {
  return '<details><summary>Return keys to hire desk</summary><form data-custody-form="return"><label>Who received the keys? <input name="recipient" maxlength="120" required></label> '+
    '<label>Return odometer (km) <input name="odometer" type="number" min="'+e(s.record.odometer)+'" max="9999999" step="1" required></label> '+
    '<label>Return fuel <input name="fuel" maxlength="40" required></label> <label>Return condition <select name="mode"><option value="accept">I confirm the previous condition still matches</option><option value="inspect">Record a new return inspection</option></select></label> '+
    '<div data-return-inspection hidden><label>Condition and visible damage <textarea name="note" maxlength="1200"></textarea></label> <label>New original return video <input type="file" name="clip" accept="video/*"></label>'+
    '<label>Video capture time, if known ('+e(fieldCommunityInfo.timeZone)+') <input type="datetime-local" name="capture" step="1"></label> <label>Repeated capture hour <select name="offset"><option value="">Automatic</option><option value="first">First occurrence</option><option value="last">Second occurrence</option></select></label></div>'+
    '<label><input type="checkbox" name="confirmed" required> I have checked the return condition and delivered the keys to this recipient.</label><button type="submit">Record final return</button></form></details>';
}
function custodyHistoryForm() {
  return '<details data-custody-history><summary>Custody history and time lookup</summary><form data-custody-form="history"><p><label>'+e(fieldCommunityInfo.name)+' date and time ('+e(fieldCommunityInfo.timeZone)+') <input type="datetime-local" name="at" step="1"></label> '+
    '<label>Repeated clock hour <select name="offset"><option value="">Automatic</option><option value="first">First occurrence</option><option value="last">Second occurrence</option></select></label></p><button type="submit">Look up custodian</button></form><div data-history-results aria-live="polite"></div></details>';
}
function custodyLocalInstant(value,requestedOffset) {
  if (!value) return new Date().toISOString();
  const local=value.length===16?value+':00':value;
  const zone=fieldCommunityInfo.timeZone;
  const utc=Date.parse(local+'Z'), offsetName=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'});
  const offsets=new Set([-48,0,48].map(hours=>offsetName.formatToParts(new Date(utc+hours*3600000)).find(p=>p.type==='timeZoneName').value.replace('GMT','')||'+00:00'));
  const format=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const matches=[];
  for (const offset of offsets) {
    const date=new Date(local+offset);
    if (!Number.isFinite(date.getTime())) continue;
    const parts=Object.fromEntries(format.formatToParts(date).map(part=>[part.type,part.value]));
    if (`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`===local) matches.push(date.toISOString());
  }
  matches.sort();
  if (!matches.length)throw new Error('This local time does not exist in '+zone+'.');
  if (matches.length>1 && !requestedOffset)throw new Error('This local time occurs twice. Select the first or second occurrence.');
  return requestedOffset==='last'?matches.at(-1):matches[0];
}
const custodyEventNames={dispute:'Dispute raised',decision:'Reviewer decision',hold:'Evidence hold placed',lift_hold:'Evidence hold lifted'};
const custodyDecisionNames={report_confirmed:'Original report confirmed',further_inspection_required:'Further inspection required',insufficient_evidence:'Insufficient evidence',correction_recorded:'Correction recorded in this decision'};
function custodyEventForm(kind, label, parent='', evidence='') {
  const choices=kind==='decision'?'<label>Decision <select name="outcome">'+Object.entries(custodyDecisionNames).map(([key,name])=>'<option value="'+key+'">'+e(name)+'</option>').join('')+'</select></label>':'';
  return '<details><summary>'+e(label)+'</summary><form data-custody-form="event" data-event-kind="'+e(kind)+'" data-parent="'+e(parent)+'" data-evidence="'+e(evidence)+'">'+choices+
    '<label>'+e(kind==='dispute'?'Describe the discrepancy':'Reason and supporting facts')+' <textarea name="note" required maxlength="2000"></textarea></label>'+
    (kind==='dispute'&&account?.role==='driver'?'<label>Additional original walkaround (optional) <input type="file" name="extra" accept="video/*"></label>':'')+
    '<div class="actions"><button type="submit">'+e(label)+'</button></div></form></details>';
}
function custodyCases(data,shift) {
  const held=data.events.find(row=>row.kind==='hold' && row.status==='active');
  const rows=data.events.map(row=>'<li>'+custodyTextRow(custodyEventNames[row.kind],custodyTime(row.recorded_at)+' · '+row.actor_name)+
    custodyTextRow('Status',row.status)+(row.outcome?custodyTextRow('Decision',custodyDecisionNames[row.outcome]):'')+custodyTextRow('Notes',row.note)+
    (row.parent_id?custodyTextRow('Responds to',row.parent_id):'')+custodyTextRow('Evidence reference',row.id)+
    '<a download href="/api/field/media/'+encodeURIComponent(row.evidence_id)+'/original">Download cited original</a>'+
    (row.kind==='dispute'&&row.status==='open'&&data.canDecide?custodyEventForm('decision','Record review decision',row.id,row.evidence_id):'')+'</li>').join('');
  return '<section><h4>Disputes and evidence history</h4>'+(rows?'<ol>'+rows+'</ol>':'<p>No dispute or evidence hold recorded.</p>')+
    (data.canFile?custodyEventForm('dispute','Raise a dispute'):'')+
    custodyTextRow('Retention policy',data.policy||'No retention period configured by the operator.')+
    custodyTextRow('Evidence hold',held?'Active · '+held.actor_name+' · '+custodyTime(held.recorded_at):'No active hold')+
    (data.canDecide?(held?custodyEventForm('lift_hold','Lift evidence hold',held.id):custodyEventForm('hold','Place evidence hold')):'')+
    (data.canExport?'<p><button type="button" data-custody-export>Download transfer evidence ZIP</button> <a download href="/api/field/custody/export?tank='+encodeURIComponent(shift.tankId)+'">Download tank history JSON</a></p>':'')+'</section>';
}
async function custodyEvidenceZip(shift,msg) {
  const manifest=await custodyJSON('/export?shift='+encodeURIComponent(shift));
  const chunks=[];const zip=new fflate.Zip((error,data)=>{if(error)throw error;chunks.push(data);});
  function add(path,bytes) { const file=new fflate.ZipPassThrough(path);zip.add(file);file.push(bytes,true); }
  for (const [index,original] of manifest.originals.entries()) {
    msg.textContent='Checking original '+(index+1)+' of '+manifest.originals.length+'…';
    const url='/api/field/media/'+encodeURIComponent(original.id)+'/original';
    const res=await fetch(url,{cache:'no-store',credentials:'same-origin'});if(!res.ok)throw new Error('Original unavailable. The evidence ZIP could not be completed.');
    const bytes=new Uint8Array(await res.arrayBuffer());
    if(await fmClientHash(bytes)!==original.sha256)throw new Error('An original did not match the recorded digest. The evidence ZIP could not be completed.');
    const ext={'video/webm':'webm','video/quicktime':'mov','video/3gpp':'3gp','video/mp4':'mp4'}[res.headers.get('Content-Type')?.split(';')[0]]||'bin';
    original.filename='originals/'+original.id+'.'+ext;add(original.filename,bytes);
  }
  add('custody-evidence.json',new TextEncoder().encode(JSON.stringify(manifest,null,2)));zip.end();
  const url=URL.createObjectURL(new Blob(chunks,{type:'application/zip'})),a=document.createElement('a');
  a.href=url;a.download='custody-transfer-'+shift+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  msg.textContent='Evidence file prepared. '+manifest.originals.length+' original(s) verified.';
}

function custodyTimelineRows(rows) {
  return rows.map(row=>'<li><details><summary>'+e(custodyTime(row.received_at)+' · '+row.driver_name)+'</summary>'+custodyReceipt(row)+'</details></li>').join('');
}
function custodyWire(el,s) {
  const form=el.querySelector('[data-custody-form="receive"]');
  const consent=el.querySelector('[data-consent]');
  let uploadedFile=null,uploadedId='',uploadedCapture=null;
  function changeMode() {
    const inspect=form.elements.mode.value==='inspect';
    form.querySelector('[data-inspection]').hidden=!inspect;
    for (const key of ['odometer','fuel','note','clip']) { form.elements[key].required=inspect;form.elements[key].disabled=!inspect; }
    form.elements.confirmed.checked=false;
    consent.textContent=inspect?'I have inspected the tank and received the keys.':'I have reviewed and accept the previous condition report and have received the keys.';
  }
  const returned=el.querySelector('form[data-custody-form="return"]');
  if(returned) returned.elements.mode.addEventListener('change',()=>{
    const inspect=returned.elements.mode.value==='inspect';returned.querySelector('[data-return-inspection]').hidden=!inspect;
    returned.elements.note.required=inspect;returned.elements.clip.required=inspect;returned.elements.confirmed.checked=false;
  });
  if (form) { changeMode();form.elements.mode.addEventListener('change',changeMode); }
  const msg=el.querySelector('[data-custody-msg]');
  async function lookup(history,append=false) {
    const target=history.querySelector('[data-history-results]'), f=history.querySelector('form');
    const at=append?target.dataset.at:custodyLocalInstant(f.elements.at.value,f.elements.offset.value);
    const params=new URLSearchParams({tank:s.tankId,at});if(append) params.set('before',target.dataset.before);
    const response=await custodyJSON('/history?'+params);
    if (!el.isConnected) return;
    if (!append) {
      const found=response.holder?.driver_name || (response.status==='with_hire_desk'?'Keys returned to '+response.recipient:response.status==='between_drivers'?'Keys released; no subsequent receipt at that time.':'No receipt recorded by that time.');
      target.innerHTML='<p><strong>'+e(custodyTime(response.at))+'</strong> · '+e(found)+'</p><h4>Recorded transfers</h4><ol></ol>';
    }
    target.querySelector('ol').insertAdjacentHTML('beforeend',custodyTimelineRows(response.records));
    target.dataset.at=at;target.dataset.before=String(response.nextBefore??'');
    target.querySelector('[data-custody-more]')?.remove();
    if (response.nextBefore) target.insertAdjacentHTML('beforeend','<button type="button" data-custody-more>Earlier transfers</button>');
  }
  el.addEventListener('click',async event=>{
    const download=event.target.closest('[data-custody-export]');
    if(download){download.disabled=true;try{await custodyEvidenceZip(s.shiftId,msg);}catch(err){msg.textContent=err.message;}finally{download.disabled=false;}return;}
    const more=event.target.closest('[data-custody-more]');if(!more)return;more.disabled=true;
    try { await lookup(more.closest('[data-custody-history]'),true); } catch(err) { msg.textContent=err.message;more.disabled=false; }
  });
  el.onsubmit=async event=>{
    const f=event.target.closest('[data-custody-form]');if(!f)return;event.preventDefault();
    const action=f.dataset.custodyForm, button=f.querySelector('button[type="submit"]');button.disabled=true;msg.textContent='';
    try {
      if(action==='history') { await lookup(f.closest('details'));return; }
      if(action==='event') {
        const kind=f.dataset.eventKind, extra=f.elements.extra?.files[0];
        const payload={id:f.dataset.requestId||crypto.randomUUID(),shift:s.shiftId,kind,note:f.elements.note.value};
        f.dataset.requestId=payload.id;
        if(f.dataset.parent)payload.parentId=f.dataset.parent;
        if(f.dataset.evidence)payload.evidenceId=f.dataset.evidence;
        if(f.elements.outcome)payload.outcome=f.elements.outcome.value;
        if(extra){if(uploadedFile!==extra || !uploadedId){const media=await fieldUploadOriginal(extra,{kind:'walkaround',shiftId:s.shiftId});uploadedFile=extra;uploadedId=media.id;}payload.evidenceId=uploadedId;}
        await custodyJSON('/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        if(el.isConnected)await loadFieldCustody(s.shiftId);return;
      }
      const body={shift:s.shiftId,confirmed:f.elements.confirmed.checked};
      if(action==='receive') {
        body.mode=f.elements.mode.value;body.disputeNote=f.elements.disputeNote.value;
        body.stockConfirmed=f.elements.stockConfirmed.checked;body.stock=Array.from(f.querySelectorAll('[data-stock-item]'),input=>({id:input.dataset.stockItem,version:Number(input.dataset.stockVersion),counted:Number(input.value)}));
        if(body.mode==='accept') {body.priorShiftId=s.prior.shift_id;body.priorReportId=s.prior.report_id;}
        else {
          const file=f.elements.clip.files[0];if(!file) throw new Error('Select the original walkaround video.');
          msg.textContent='Uploading and verifying the original walkaround…';
          const capturedAt=f.elements.capture.value?custodyLocalInstant(f.elements.capture.value,f.elements.captureOffset.value):null;
          if(uploadedFile!==file || uploadedCapture!==capturedAt || !uploadedId) { const media=await fieldUploadOriginal(file,{kind:'walkaround',shiftId:s.shiftId,capturedAt});uploadedFile=file;uploadedCapture=capturedAt;uploadedId=media.id; }
          body.mediaId=uploadedId;body.odometer=Number(f.elements.odometer.value);body.note=f.elements.note.value;body.fuel=f.elements.fuel.value;
        }
      }
      if(action==='return') {
        body.recipient=f.elements.recipient.value;body.odometer=Number(f.elements.odometer.value);body.fuel=f.elements.fuel.value;body.mode=f.elements.mode.value;
        if(body.mode==='inspect') {
          const file=f.elements.clip.files[0];if(!file)throw new Error('Select the new return inspection video.');
          const capturedAt=f.elements.capture.value?custodyLocalInstant(f.elements.capture.value,f.elements.offset.value):null;
          if(uploadedFile!==file || uploadedCapture!==capturedAt || !uploadedId) {const media=await fieldUploadOriginal(file,{kind:'walkaround',shiftId:s.shiftId,capturedAt});uploadedFile=file;uploadedCapture=capturedAt;uploadedId=media.id;}
          body.note=f.elements.note.value;body.mediaId=uploadedId;
        }
      }
      await custodyJSON('/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(el.isConnected) await loadFieldCustody(s.shiftId);
    } catch(err) { msg.textContent=err.message || 'Unable to save. Your entries remain available for retry.'; }
    finally { if(button.isConnected)button.disabled=false; }
  };
}
async function loadFieldCustody(id) {
  const el=custodySection(id);if(!el)return;
  const version=String(1+Number(el.dataset.load||0));el.dataset.load=version;
  try {
    const s=await custodyJSON('?shift='+encodeURIComponent(id));
    const cases=s.record && s.canReadCondition?await custodyJSON('/events?shift='+encodeURIComponent(id)):null;
    if (!el.isConnected || el.dataset.load!==version) return;
    const panel=el.cloneNode(false);el.replaceWith(panel);
    const record=s.record?'<h4>Key receipt</h4>'+custodyReceipt(s.record):'';
    const prior=s.prior&&s.canReadCondition&&!s.record?'<h4>Previous condition report</h4>'+custodyTextRow('Previous custodian',s.prior.driver_name)+custodyCondition(s.prior):'';
    const release=s.canRelease?'<form data-custody-form="release"><label><input type="checkbox" name="confirmed" required> I have physically released the tank keys.</label><div class="actions"><button type="submit">Confirm key release</button></div></form>':'';
    panel.innerHTML='<h3>Tank keys and condition</h3>'+record+prior+(s.canReceive?custodyReceiptForm(s):'')+release+(s.canRelease&&s.canReadCondition?custodyReturnForm(s):'')+
      (s.reason?'<p>'+e(s.reason)+'</p>':'')+(!s.record&&!s.canReceive&&!s.reason?'<p>No key receipt has been recorded for this shift.</p>':'')+
      (cases?custodyCases(cases,s):'')+(s.canReviewHistory?custodyHistoryForm():'')+'<p role="status" aria-live="polite" data-custody-msg></p>';
    custodyWire(panel,s);
  } catch(err) {
    if (!el.isConnected || el.dataset.load!==version) return;
    if(err.status===403){el.hidden=true;return;}
    el.innerHTML='<h3>Tank keys and condition</h3><p role="status">'+e(err.message||'Could not read custody record.')+'</p><button type="button">Retry custody record</button>';
    el.querySelector('button').onclick=()=>loadFieldCustody(id);
  }
}
