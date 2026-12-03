// The original stays in the user's file picker. Only the opaque resumable upload
// ID is retained on the device, scoped to this app membership and this content.
const fieldMediaBase='/api/field/media';
function fieldMediaPanel(shift) {
  return '<details class="card" data-field-media-panel="'+e(shift?.id||'')+'"><summary>'+
    (shift?'Private originals and expenses':'Private documents and reimbursement')+'</summary><div data-media-body></div><p role="status" data-media-status></p></details>';
}
// Requests go through accountSignInFetch when the account page provides it, so a 403 check_required opens the
// code prompt in place and the request is repeated once. A cancelled check ends here with a plain message.
const fmSend=(url,options)=>typeof accountSignInFetch==='function'?accountSignInFetch(url,options):fetch(url,options);
async function fmClient(url,method='GET',body,headers) {
  const binary=body instanceof Blob;
  const response=await fmSend(url,{method,credentials:'same-origin',cache:'no-store',
    headers:headers || (body&&!binary?{'Content-Type':'application/json'}:{}),body:body?(binary?body:JSON.stringify(body)):undefined});
  const value=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(value.error==='check_required'?'The extra check was not completed. Nothing changed.':value.error||'Request failed ('+response.status+')');
  return value;
}
// The licence original is fetched through the same guard (a plain link cannot answer check_required), then saved as a file.
// Keep the name the server gave the original (for example field-licence-<id>.jpg). Without one, use the id and an extension for the type.
function fmFileName(response,fallback) {
  const header=response.headers.get('Content-Disposition')||'';
  let name='';
  const star=/filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if(star){try{name=decodeURIComponent(star[1].trim())}catch{}}
  if(!name){const plain=/filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header);if(plain)name=(plain[1]??plain[2]).trim().replace(/\\(.)/g,'$1')}
  name=name.replace(/[\u0000-\u001f\u007f]/g,'').split(/[\\/]/).pop().trim();
  if(name&&name!=='.'&&name!=='..')return name;
  const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov','video/3gpp':'3gp'}[(response.headers.get('Content-Type')||'').split(';')[0].trim()];
  return fallback+(ext?'.'+ext:'');
}
async function fmDownload(link,panel) {
  try{
    const response=await fmSend(link.getAttribute('href'),{credentials:'same-origin',cache:'no-store'});
    if(!response.ok){const value=await response.json().catch(()=>({}));throw Error(value.error==='check_required'?'The extra check was not completed. Nothing changed.':value.error||'Download failed ('+response.status+')');}
    const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');
    a.href=url;a.download=fmFileName(response,link.dataset.mediaDownload||'original');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }catch(err){fmMessage(panel,err.message.replace(/_/g,' '));}
}
async function fmClientHash(buffer) {
  const hash=await crypto.subtle.digest('SHA-256',buffer);
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function fmCanTransfer(approved){
  const connection=navigator.connection;
  return navigator.onLine!==false && (approved || (!connection?.saveData && ['wifi','ethernet'].includes(connection?.type)));
}
async function fieldUploadOriginal(file,options) {
  if(!file || !file.size)throw Error('Choose the original file.');
  const {kind,shiftId,expenseId,consent,consentNote,capturedAt,onProgress}=options;
  if(file.size>(kind==='walkaround'?40:10)*1024*1024)throw Error('The original exceeds the file size limit.');
  let direct=options.allowNetwork===true;
  if(!fmCanTransfer(direct)){
    if(navigator.onLine===false)throw Error('Reconnect, then select the same original to resume.');
    direct=window.confirm('Wi-Fi could not be confirmed. Upload this original using the current connection?');
    if(!direct)throw Error('Upload paused. Select the same original when Wi-Fi is available.');
  }
  const sha256=await fmClientHash(await file.arrayBuffer());
  const membership=account?.id;
  if(!membership)throw Error('An active membership is required.');
  const key='field-upload:'+await fmClientHash(new TextEncoder().encode(JSON.stringify([membership,kind,shiftId,expenseId,sha256,capturedAt,consent,consentNote])));
  let id=crypto.randomUUID();
  try{const previous=localStorage.getItem(key);if(previous)id=previous;else localStorage.setItem(key,id);}catch{}
  const type=(file.type||'').toLowerCase();
  try{
  const started=await fmClient(fieldMediaBase,'POST',{id,kind,shiftId,expenseId,consent,consentNote,capturedAt,bytes:file.size,mime:type,sha256});
  if(started.media.uploadedAt)return started.media;
  const received=new Set(started.received);
  const count=Math.ceil(file.size/started.chunkSize);
  for(let i=0;i<count;i++){
    if(received.has(i))continue;
    if(account?.id!==membership || !fmCanTransfer(direct))throw Error('Transfer paused. Reopen this account and select the same original to resume.');
    const part=file.slice(i*started.chunkSize,Math.min(file.size,(i+1)*started.chunkSize));
    onProgress?.('Uploading part '+(i+1)+' of '+count);
    await fmClient(fieldMediaBase+'/'+id+'/parts/'+i,'PUT',part,{'Content-Type':'application/octet-stream','X-Chunk-SHA256':await fmClientHash(await part.arrayBuffer())});
  }
  onProgress?.('Verifying original…');
  return (await fmClient(fieldMediaBase+'/'+id+'/complete','POST',{})).media;
  }catch(err){
    if(['damaged_part','chunk_checksum_mismatch','original_checksum_mismatch','stale_or_conflicting_record'].includes(err.message)){
      try{localStorage.removeItem(key);}catch{}
      throw Error('The original could not be verified. Select the original again to start a fresh transfer.');
    }
    throw err;
  }
}
function fmBtn(label,action){return '<button type="button" data-document-action="'+e(action)+'">'+e(label)+'</button>';}
function fmUploadForm(kind,expense) {
  const label={licence:'Driver licence',walkaround:'Walkaround video',outreach:'Outreach photo',receipt:'Receipt'}[kind];
  const mediaType=kind==='walkaround'?'video/mp4,video/webm,video/quicktime,video/3gpp':'image/jpeg,image/png,image/webp,image/heic,image/heif'+(['licence','receipt'].includes(kind)?',application/pdf':'');
  return '<form data-document-upload="'+e(kind)+'" data-claim="'+e(expense||'')+'"><h3>'+label+'</h3><label>Original file <input name="file" type="file" accept="'+mediaType+'"'+(['outreach','walkaround'].includes(kind)?' capture="environment"':'')+' required></label> '+
    '<label>Capture time on this device, if known <input name="captured" type="datetime-local"></label> '+
    (kind==='outreach'?'<label>Sharing permission <select name="consent"><option value="team">Team only</option><option value="publication">Permission for publication recorded</option></select></label> <label>Who consented and how <input name="note" maxlength="400" required></label> ':'')+
    '<button type="submit">Upload '+label.toLowerCase()+'</button></form>';
}
function fmCurrency(){return typeof fieldCommunityInfo!=='undefined' && fieldCommunityInfo?.currency || 'AUD';}
function fmFormatter(currency){return new Intl.NumberFormat(typeof fieldCommunityInfo!=='undefined' && fieldCommunityInfo?.locale || 'en-AU',{style:'currency',currency});}
function fmScale(currency){return 10**fmFormatter(currency).resolvedOptions().maximumFractionDigits;}
function fmMoney(minor,currency){return fmFormatter(currency).format(minor/fmScale(currency));}
function fmAmountInput(currency){const step=1/fmScale(currency);return '<input name="amount" type="number" min="'+step+'" step="'+step+'" required>';}
function fmClaimCard(claim,docs,available){
  const own=claim.rights.owner,pending=['requested','preapproved'].includes(claim.status),ready=docs.filter(d=>d.expenseId===claim.id);
  const inputs=(own && pending && available?fmUploadForm('receipt',claim.id):'')+
    (own && pending && ready.length?'<form data-document-submit><label>Actual amount ('+e(claim.currency)+') '+fmAmountInput(claim.currency)+'</label> <label>Receipt <select name="receipt">'+
    ready.map(r=>'<option value="'+e(r.id)+'">'+e(r.uploadedAt)+'</option>').join('')+'</select></label> <button>Submit actual expense</button></form>':'');
  let actions='';
  if(claim.rights.approve && claim.status==='requested')actions+=fmBtn('Pre-approve','preapprove');
  if(claim.rights.approve && claim.status==='submitted')actions+=fmBtn('Approve reimbursement','approve');
  if(claim.rights.approve && ['requested','submitted'].includes(claim.status))actions+=fmBtn('Decline','decline');
  if(claim.canReadPayee)actions+=fmBtn('View private payment instructions','payee');
  if(claim.rights.pay && claim.status==='approved')actions+=fmBtn('Record payment made','paid');
  return '<article class="card" data-claim-id="'+e(claim.id)+'" data-version="'+e(claim.version)+'" data-currency="'+e(claim.currency)+'" data-claim-shift="'+e(claim.shift_id)+'"><h3>'+e(claim.purpose)+'</h3><p>'+e(claim.status)+' · requested '+fmMoney(claim.requested_cents,claim.currency)+
    (claim.actual_cents?' · actual '+fmMoney(claim.actual_cents,claim.currency):'')+'</p>'+inputs+'<div class="actions">'+actions+'</div></article>';
}
async function fmLoadPanel(panel) {
  const shiftId=panel.dataset.fieldMediaPanel;
  const {documents,expenses,canUpload,storageAvailable}=await fmClient(fieldMediaBase+(shiftId?'?shiftId='+encodeURIComponent(shiftId):''));
  if(!panel.isConnected)return;
  const own=account?.id;
  const currency=fmCurrency();
  const items=documents.map(d=>'<article class="card" data-media-id="'+e(d.id)+'"><h3>'+e(({licence:'Driver licence',receipt:'Expense receipt',outreach:'Outreach photo',walkaround:'Walkaround video'})[d.kind])+'</h3><p>'+
    e(d.ownerName||'')+(d.ownerName?' · ':'')+'Uploaded '+e(d.uploadedAt)+(d.capturedAt?' · captured '+e(d.capturedAt):'')+(d.decision?' · '+e(d.decision)+(d.expiresOn?' until '+e(d.expiresOn):''):'')+
    (d.consent?' · '+e(d.consent==='publication'?'Publication consent recorded':'Team only'):'')+'</p>'+
    (d.consentNote?'<p>'+e(d.consentNote)+'</p>':'')+'<a href="'+fieldMediaBase+'/'+e(d.id)+'/original" data-media-download="'+e('original-'+d.id)+'" download>Download original</a><div class="actions">'+
    (d.review?'<label>Reviewed licence expiry <input type="date" name="licenceExpiry" required></label> '+fmBtn('Confirm identity and approve licence','approved')+fmBtn('Decline licence','declined'):'')+
    (d.archive?'<span>OneDrive archive · '+e(d.archive.state)+(d.archive.error?' · '+e(d.archive.error.replace(/_/g,' ')):'')+'</span>'+
      (d.archive.state==='verified'?'':fmBtn(d.archive.state==='available'?'Archive this original in OneDrive':'Continue archive','archive')):'')+
    (d.kind==='outreach' && own===d.ownerId?fmBtn('Withdraw sharing consent','withdraw'):'')+'</div></article>').join('');
  const body=panel.querySelector('[data-media-body]');
  const profile=!shiftId?await fmClient(fieldMediaBase+'/profile'):null;
  const privateForm=profile?.mode==='linked'?'<details><summary>My reimbursement preferences</summary><form data-document-profile data-ref="'+e(profile.profile?.profileRef||'')+'"><p>'+e(profile.profile?.method?'Current method: '+profile.profile.method:'No method recorded.')+'</p><label>Method <select name="method"><option>cash</option><option>bank</option><option>other</option></select></label> <label>Instructions <input name="instructions" maxlength="600"></label> <label>Bank account name <input name="accountName" autocomplete="off"></label> <label>BSB <input name="bsb" inputmode="numeric" maxlength="6" autocomplete="off"></label> <label>Account number <input name="number" inputmode="numeric" maxlength="12" autocomplete="off"></label> <button>Save private preferences</button></form></details>':'';
  body.innerHTML=privateForm+(!storageAvailable?'<p>Original file storage is unavailable.</p>':'')+
    (storageAvailable?['licence','walkaround','outreach'].filter(k=>canUpload[k]).map(k=>fmUploadForm(k)).join(''):'')+items+
    (canUpload.receipt?'<form data-document-claim><h3>Request an expense</h3><label>Purpose <input name="purpose" maxlength="280" required></label> <label>Amount ('+e(currency)+') '+fmAmountInput(currency)+'</label> <button>Request pre-approval</button></form>':'')+
    expenses.map(c=>fmClaimCard(c,documents,storageAvailable)).join('')+
    (!items&&!expenses.length&&!Object.values(canUpload).includes(true)?'<p>No private documents available.</p>':'');
}
function fmMessage(panel,text){panel.querySelector('[data-media-status]').textContent=text;}
async function fmPanelAction(panel,control,job) {
  if(control.disabled)return;control.disabled=true;
  try{await job();await fmLoadPanel(panel);fmMessage(panel,'Saved.');}
  catch(err){fmMessage(panel,err.message.replace(/_/g,' '));}
  finally{control.disabled=false;}
}
document.addEventListener('toggle',event=>{
  const p=event.target;if(p.matches?.('[data-field-media-panel]')&&p.open)fmLoadPanel(p).catch(err=>fmMessage(p,err.message));
},true);
document.addEventListener('submit',event=>{
  const f=event.target,p=f.closest('[data-field-media-panel]');if(!p || !f.matches('[data-document-upload],[data-document-claim],[data-document-submit],[data-document-profile]'))return;
  event.preventDefault();const control=event.submitter||f.querySelector('button'),shiftId=p.dataset.fieldMediaPanel;
  const claim=f.closest('[data-claim-id]');const d=new FormData(f);
  fmPanelAction(p,control,async()=>{
    if(f.hasAttribute('data-document-profile')){
      await fmClient(fieldMediaBase+'/profile','PUT',{expectedRef:f.dataset.ref,method:d.get('method'),instructions:d.get('instructions'),accountName:d.get('accountName'),bsb:d.get('bsb'),account:d.get('number')});
    }else if(f.hasAttribute('data-document-upload')){
      const captured=d.get('captured');
      await fieldUploadOriginal(d.get('file'),{kind:f.dataset.documentUpload,shiftId:shiftId||claim?.dataset.claimShift||null,expenseId:f.dataset.claim||null,
        consent:d.get('consent'),consentNote:d.get('note'),capturedAt:captured?new Date(captured).toISOString():null,onProgress:s=>fmMessage(p,s)});
    }else{
      const cents=Math.round(Number(d.get('amount'))*fmScale(claim?.dataset.currency||fmCurrency()));
      f.dataset.eventId ||= crypto.randomUUID();
      if(claim)await fmClient(fieldMediaBase+'/expenses/'+claim.dataset.claimId,'POST',{action:'submit',id:f.dataset.eventId,version:Number(claim.dataset.version),actualCents:cents,receiptId:d.get('receipt')});
      else await fmClient(fieldMediaBase+'/expenses','POST',{id:f.dataset.eventId,shiftId,purpose:d.get('purpose'),requestedCents:cents});
    }
  });
});
document.addEventListener('click',event=>{
  const link=event.target.closest('[data-media-download]');
  if(link){event.preventDefault();fmDownload(link,link.closest('[data-field-media-panel]'));return;}
  const b=event.target.closest('[data-document-action]');if(!b)return;
  const p=b.closest('[data-field-media-panel]'),claim=b.closest('[data-claim-id]');
  if(b.dataset.documentAction==='payee'){
    const existing=claim.querySelector('[data-payment-details]');if(existing){existing.remove();return;}
    fmClient(fieldMediaBase+'/expenses/'+claim.dataset.claimId+'/payee').then(({details})=>{
      if(!claim.isConnected)return;
      const box=document.createElement('div');box.dataset.paymentDetails='';
      box.textContent=[details.method,details.accountName,details.bsb,details.account,details.instructions].filter(Boolean).join(' · ');
      claim.append(box);
    }).catch(err=>fmMessage(p,err.message));return;
  }
  let expiresOn;
  if(b.dataset.documentAction==='approved'){
    const input=b.closest('[data-media-id]').querySelector('[name=licenceExpiry]');
    if(!input.reportValidity())return;expiresOn=input.value;
  }
  if(b.dataset.documentAction==='archive'){
    if(!window.confirm('Copy this inspection original to the configured private OneDrive archive?'))return;
    const url=fieldMediaBase+'/'+b.closest('[data-media-id]').dataset.mediaId+'/archive';
    fmPanelAction(p,b,async()=>{
      for(let i=0;i<12;i++) {
        const {archive}=await fmClient(url,'POST',{});
        if(archive.error)throw Error(archive.error);
        if(archive.state==='verified')return;
        fmMessage(p,'Archiving original · '+archive.uploadedBytes+' bytes transferred');
      }
      throw Error('Archive pending. Continue here or let the configured scheduler resume it.');
    });return;
  }
  const path=claim?'/expenses/'+claim.dataset.claimId:'/'+b.closest('[data-media-id]').dataset.mediaId+'/decision';
  b.dataset.eventId ||= crypto.randomUUID();
  fmPanelAction(p,b,()=>fmClient(fieldMediaBase+path,'POST',{id:b.dataset.eventId,action:b.dataset.documentAction,expiresOn,version:claim?Number(claim.dataset.version):undefined}));
});
