/* Payment instructions are private to a verified participant and their finance reviewer. */
const rbProfileModes=new Map();
const rbExampleMethods=new Set(['bank','cash','other']);
const rbProfileEndpoint='/api/reimbursement-profile';
// No request waits for ever: not for an answer and not for a body that stops halfway.
function rbFetch(url,options={}){
  if(typeof AbortSignal.timeout==='function')return fetch(url,{...options,signal:AbortSignal.timeout(30000)});
  const stop=new AbortController();setTimeout(()=>stop.abort(),30000); // older Safari
  return fetch(url,{...options,signal:stop.signal});
}
function rbIsPracticeGuide(){return location.href==='about:srcdoc';}

function rbProfileClaim(profile){
  if(!profile)return null;
  return {method:profile.method,profileRef:profile.profileRef||'',accountLast4:profile.accountLast4||'',
    practice:profile.practice===true,...(profile.practice?{instructions:profile.instructions||''}:{})};
}

function rbGuidePreference(person,save){
  return new Promise(resolve=>{
    const channel=new MessageChannel();
    const timer=setTimeout(()=>{channel.port1.close();resolve(null);},1000);
    channel.port1.onmessage=event=>{
      clearTimeout(timer);channel.port1.close();
      const value=event.data;
      resolve(value&&rbExampleMethods.has(value.method)?value:null);
    };
    parent.postMessage({type:'tour-practice-repayment',person,save},'*',[channel.port2]);
  });
}

async function rbLoadProfile(person){
  if(!S.people.some(p=>p.id===person))throw Error('Choose a participant first.');
  const demo=S.practiceRepaymentProfiles?.[person]||null;
  if(rbIsPracticeGuide()){
    rbProfileModes.set(person,'practice');
    const cached=demo||await rbGuidePreference(person);
    return cached?rbProfileClaim({...cached,practice:true}):null;
  }
  if(location.protocol==='file:'){
    rbProfileModes.set(person,'practice');
    return demo;
  }
  let result=null;
  try{const response=await rbFetch(rbProfileEndpoint+'?person='+encodeURIComponent(person),{cache:'no-store'});if(response.ok)result=await response.json()}catch{}
  if(!result)throw Error('Could not load your repayment details. Try again.');
  rbProfileModes.set(person,result.mode);
  return result.mode==='linked'?result.profile:demo;
}

function rbProfileFields(profile){
  const practice=rbProfileModes.get(personId)!=='linked';
  const fixed=practice&&profile?.method==='bank';
  const currentMethod=profile?.method||'bank';
  const hint=practice?'Practice bank details only. Use BSB 000-000 and account 00000000.':
    'Your saved details are reused on future claims.';
  return '<fieldset class="op-assignment-fields" data-rb-fields><legend>Repayment details</legend>'+
    '<p class="muted">'+hint+'</p>'+
    '<input type="hidden" name="rbVersion" value="'+e(profile?.profileRef||'')+'">'+
    opField('Repayment method',opSelect('rbMethod',opReimbursementMethods,currentMethod,'onchange="rbProfileMethodChanged(this)"'))+
    '<fieldset class="op-assignment-fields" data-rb-bank '+(currentMethod==='bank'?'':'hidden disabled')+'><legend>Bank account</legend>'+
    opField('Account name','<input name="rbAccountName" required maxlength="100" autocomplete="off" value="'+e(practice?personName(personId):'')+'" '+(practice?'readonly':'')+'>')+
    opField('BSB','<input name="rbBsb" inputmode="numeric" required maxlength="7" autocomplete="off" placeholder="'+(practice?'000-000':'123-456')+'" value="'+(fixed?'000-000':'')+'">')+
    opField('Account number','<input name="rbAccount" inputmode="numeric" required maxlength="12" autocomplete="off" placeholder="'+(practice?'00000000':'')+'" value="'+(fixed?'00000000':'')+'">')+
    '</fieldset>'+opField('Repayment instructions','<textarea name="rbInstructions" rows="2" maxlength="600" '+(currentMethod==='other'?'required':'')+'>'+e(profile?.instructions||'')+'</textarea>')+'</fieldset>';
}
function rbProfileMethodChanged(select){
  const group=select.closest('[data-rb-fields]'), bank=group.querySelector('[data-rb-bank]');
  bank.hidden=bank.disabled=select.value!=='bank';
  group.querySelector('[name="rbInstructions"]').required=select.value==='other';
}
async function rbSaveProfile(form,person){
  if(person!==personId)throw Error('The active participant changed. Open the form again.');
  const data=new FormData(form), method=data.get('rbMethod'), instructions=String(data.get('rbInstructions')||'').trim();
  if(!rbExampleMethods.has(method))throw Error('Choose a repayment method.');
  if(method==='other'&&!instructions)throw Error('Enter instructions for your chosen repayment method.');
  const accountName=String(data.get('rbAccountName')||'').trim();
  const bsb=String(data.get('rbBsb')||'').replace(/[ -]/g,'');
  const account=String(data.get('rbAccount')||'').trim();
  if(method==='bank'&&(!accountName||!/^\d{6}$/.test(bsb)||!/^\d{5,12}$/.test(account)))throw Error('Enter the account name, six-digit BSB and account number.');
  const mode=rbProfileModes.get(person);
  if(!mode)throw Error('Reopen the form to load your repayment profile.');
  if(mode==='practice'){
    if(method==='bank'&&(bsb!=='000000'||account!=='00000000'))throw Error('Use the practice BSB 000-000 and account 00000000.');
    const summary={method,accountLast4:method==='bank'?'0000':'',practice:true,instructions,profileRef:''};
    (S.practiceRepaymentProfiles??={})[person]=summary;
    if(rbIsPracticeGuide())await rbGuidePreference(person,summary);
    persist();
    return summary;
  }
  const unknown='It is not known whether your repayment details were saved. Check your connection, then reopen the form to check before you save again.';
  let response,result=null;
  try{response=await rbFetch(rbProfileEndpoint+'?person='+encodeURIComponent(person),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({method,instructions,expectedRef:data.get('rbVersion')||'',...(method==='bank'?{accountName,bsb,account}:{})})});if(response.ok)result=await response.json()}catch{throw Error(unknown)}
  if(response.status>=500||(response.ok&&!result?.profile))throw Error(unknown);
  if(!response.ok)throw Error(response.status===409?'Your repayment profile changed. Reopen the form to review it.':'Could not save repayment details. Reopen the form and try again.');
  return result.profile;
}
// Another person's payment instructions need a fresh code (403 check_required). The account page has a guard for that
// (accountSignInFetch); this page does not, so a small prompt does the same: ask, send the code once, repeat the request once.
// Messages follow the server's error name, as the account page guard does.
const rbCheckTexts={
  sign_in_required:'Your session ended. Sign in again.',
  check_unavailable:'We could not choose a saved contact to send the code to. Sign out, sign in again and retry.',
  email_unavailable:'Email codes are unavailable right now. Try again later or use your phone.',
  whatsapp_unavailable:'WhatsApp is unavailable. Use email instead.',
  wrong_or_expired_code:'That code is wrong or has expired. Check it and try again.'
};
const rbCheckText=name=>typeof name==='string'&&Object.hasOwn(rbCheckTexts,name)?rbCheckTexts[name]:'';
function rbCheckPrompt(){
  return new Promise(resolve=>{
    dialog('Confirm it is you','<form id="rb-check"><p>Payment instructions need a fresh code. We are sending one to your saved phone or email.</p>'+
      '<label>6-digit code<input name="code" required maxlength="12" pattern="[0-9 ]*" inputmode="numeric" autocomplete="one-time-code"></label>'+
      '<p class="message" role="status" data-rb-check-status></p><div class="actions"><button class="primary" type="submit">Confirm</button><button type="button" data-rb-check-cancel>Cancel</button></div></form>');
    const d=document.querySelector('#dlg'),body=d.querySelector('.modalBody'),form=d.querySelector('#rb-check'),status=form.querySelector('[data-rb-check-status]');
    let confirmed=false,finished=false,startFailed=false;
    // #dlg is shared: if another dialog takes it over, this prompt can no longer be answered, so stop waiting and leave that dialog alone.
    const watch=new MutationObserver(()=>{if(!form.isConnected)finish(false)});
    function finish(value){if(finished)return;finished=true;watch.disconnect();d.removeEventListener('close',onClose);resolve(value)}
    const onClose=()=>finish(confirmed);
    const post=(step,body)=>rbFetch('/api/auth/check/'+step,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const reason=async reply=>{let error='';try{error=(await reply.json()).error}catch{}return error};
    watch.observe(body,{childList:true});
    d.addEventListener('close',onClose);
    form.querySelector('[data-rb-check-cancel]').addEventListener('click',()=>{const here=form.isConnected;finish(false);if(here)d.close()}); // cancelled before the dialog closes, so a late answer cannot change it
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const button=form.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;
      const here=document.activeElement;
      try{
        const reply=await post('verify',{code:form.elements.code.value.trim()});form.elements.code.value='';
        if(reply.ok){if(!finished&&d.open&&form.isConnected){confirmed=true;d.close()}else finish(false);return}
        const error=await reason(reply);
        status.textContent=rbCheckText(error||(reply.status===401?'wrong_or_expired_code':''))||'Could not confirm the code. Try again later.';
      }catch{status.textContent='No answer came, so it is not known whether the code was accepted. Check your connection and try again. If it is refused, cancel and start again.'}
      if(startFailed)return; // no code was sent, so Confirm stays off
      button.disabled=false;
      const now=document.activeElement;
      if(form.isConnected&&(!now||now===document.body||now===here||!now.isConnected))form.elements.code.focus();
    });
    const failed=text=>{startFailed=true;status.textContent=text;form.querySelector('[type=submit]').disabled=true}; // no code was sent, so there is nothing to confirm
    post('start',{}).then(async reply=>{
      if(reply.ok)return;
      failed(rbCheckText(await reason(reply))||'Could not send a code. Cancel and try again in a minute.');
    }).catch(()=>{status.textContent='No answer came, so it is not known whether a code was sent. If one arrives, enter it. Otherwise cancel and try again in a minute.'});
    form.elements.code.focus();
  });
}
async function rbCheckedFetch(url,options){
  if(typeof accountSignInFetch==='function')return accountSignInFetch(url,{limit:30000,...options});
  const response=await rbFetch(url,options);
  if(response.status!==403)return response;
  let result={};try{result=await response.clone().json()}catch{}
  if(result.error!=='check_required')return response;
  if(await rbCheckPrompt())return rbFetch(url,options);
  response.json=async()=>result; // the prompt may stay open longer than the limit, which ends the unread body
  return response;
}
async function rbOpenPaymentDetails(expense){
  const p=expense?.reimbursement;
  if(!p?.profileRef||p.practice)return;
  const viewer=personId;
  try{
    const params=new URLSearchParams({person:expense.who,viewer,ref:p.profileRef});
    const failed='Could not load the payment instructions. Check your connection and try again.';
    const response=await rbCheckedFetch(rbProfileEndpoint+'?'+params,{cache:'no-store',credentials:'same-origin'}).catch(()=>{throw Error(failed)});
    if(response.status>=500)throw Error(failed);
    if(!response.ok){
      const reason=await response.json().then(v=>v.error,()=>'');
      throw Error(reason==='check_required'?'The extra check was not completed. Nothing was shown.':'Your verified account cannot access these payment instructions.');
    }
    const {details}=await response.json().catch(()=>({}));
    if(!details)throw Error(failed);
    if(personId!==viewer)return;
    const rows=[['Method',opMethodName(details.method)]];
    if(details.method==='bank')rows.push(['Account name',details.accountName],['BSB',details.bsb],['Account number',details.account]);
    if(details.instructions)rows.push(['Instructions',details.instructions]);
    dialog('Private repayment instructions','<dl class="op-claim-details">'+rows.map(([k,v])=>'<div><dt>'+e(k)+'</dt><dd>'+e(v)+'</dd></div>').join('')+'</dl>');
  }catch(err){if(personId===viewer)toast(err.message);}
}
