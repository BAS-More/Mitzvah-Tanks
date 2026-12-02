/* Payment instructions are private to a verified participant and their finance reviewer. */
const rbProfileModes=new Map();
const rbExampleMethods=new Set(['bank','cash','other']);
const rbProfileEndpoint='/api/reimbursement-profile';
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
  const response=await fetch(rbProfileEndpoint+'?person='+encodeURIComponent(person),{cache:'no-store'});
  if(!response.ok)throw Error('Could not load your repayment details. Try again.');
  const result=await response.json();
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
  const response=await fetch(rbProfileEndpoint+'?person='+encodeURIComponent(person),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({method,instructions,expectedRef:data.get('rbVersion')||'',...(method==='bank'?{accountName,bsb,account}:{})})});
  if(!response.ok)throw Error(response.status===409?'Your repayment profile changed. Reopen the form to review it.':'Could not save repayment details. Reopen the form and try again.');
  const result=await response.json();
  return result.profile;
}
async function rbOpenPaymentDetails(expense){
  const p=expense?.reimbursement;
  if(!p?.profileRef||p.practice)return;
  const viewer=personId;
  try{
    const params=new URLSearchParams({person:expense.who,viewer,ref:p.profileRef});
    const response=await fetch(rbProfileEndpoint+'?'+params,{cache:'no-store'});
    if(!response.ok)throw Error('Your verified account cannot access these payment instructions.');
    const {details}=await response.json();
    if(personId!==viewer)return;
    const rows=[['Method',opMethodName(details.method)]];
    if(details.method==='bank')rows.push(['Account name',details.accountName],['BSB',details.bsb],['Account number',details.account]);
    if(details.instructions)rows.push(['Instructions',details.instructions]);
    dialog('Private repayment instructions','<dl class="op-claim-details">'+rows.map(([k,v])=>'<div><dt>'+e(k)+'</dt><dd>'+e(v)+'</dd></div>').join('')+'</dl>');
  }catch(err){if(personId===viewer)toast(err.message);}
}
