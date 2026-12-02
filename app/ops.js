/* Staff coordination in the shared demonstration workspace. */
const opScopeNames = ['Hire agency','Equipment','Stock','Drivers','Bochrim','Finance'];
const opCategories = ['Petrol','Tank hire','Equipment','Stock','Parking','Other'];
let opThread = {owner:'', key:''};

function opPerson(id){return S.people.find(p=>p.id===id);}
function opScopes(person){return Array.isArray(person?.scope)?person.scope:String(person?.scope||'').split(',').map(x=>x.trim()).filter(Boolean);}
function opFinance(){return role==='admin'||(role==='assistant'&&opScopes(opPerson(personId)).some(x=>/financ|expense|account/i.test(x)));}
function opManager(){return role==='admin'||role==='assistant';}
function opDone(value){return /^(done|resolved|closed|complete|completed)$/i.test(value||'');}
function opDate(value){const d=new Date(value);return !value||isNaN(d)?'':d.toLocaleString('en-AU',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Australia/Melbourne'});}
function opMoney(value){return Number(value||0).toLocaleString('en-AU',{style:'currency',currency:'AUD'});}
function opButton(label,fn,id='',primary=false){return '<button type="button" class="'+(primary?'primary':'secondary')+'" data-op-id="'+e(String(id||''))+'" onclick="'+fn+'(this.dataset.opId)">'+e(label)+'</button>';}
function opSelect(name,rows,selected,extra=''){return '<select name="'+name+'" '+extra+'>'+rows.map(r=>'<option value="'+e(String(r[0]))+'" '+(String(selected||'')===String(r[0])?'selected':'')+'>'+e(String(r[1]))+'</option>').join('')+'</select>';}
function opField(label,html){return '<label>'+e(label)+html+'</label>';}
function opTanks(){return S.tanks.map(t=>[t.id,t.name]);}
function opPeople(){return S.people.map(p=>[p.id,p.name]);}
function opPanel(title,actions,body,subtitle=''){
  return '<section class="panel"><div class="sectionhead"><div><h2>'+e(title)+'</h2>'+(subtitle?'<p class="muted">'+e(subtitle)+'</p>':'')+'</div><div class="actions">'+(actions||'')+'</div></div>'+body+'</section>';
}
function opForm(handler,fields,submit,id=''){
  return '<form class="gridform" data-op-id="'+e(String(id||''))+'" onsubmit="event.preventDefault();'+handler+'(this)">'+fields+'<div class="actions"><button type="submit" class="primary">'+e(submit)+'</button><button type="button" class="secondary" onclick="closeDialog()">Cancel</button></div></form>';
}
function opFinish(text){closeDialog();persist(text);}
function opTaskAccess(x){return role==='admin'||x.owner===personId||x.externalAssignee?.assignedBy===personId||(role==='assistant'&&x.scope&&opScopes(opPerson(personId)).includes(x.scope));}
function opWorkTitle(item){return item.title||item.text||'Crew issue';}
function opAssignee(item){return item.externalAssignee?.name||(item.owner?personName(item.owner):'');}
function opWorkItem(kind,id){return (kind==='tasks'||kind==='issues')?S[kind].find(item=>item.id===id):undefined;}
function opWorkList(rows,kind){
  return '<ul class="op-work-list">'+rows.map(item=>{
    const title=opWorkTitle(item), allowed=opTaskAccess(item), done=opDone(item.status);
    const args=rosterArg(kind)+','+rosterArg(item.id);
    const owner=opAssignee(item);
    return '<li class="op-work-row'+(item.severity==='sos'&&!done?' sos-issue':'')+'">'+
      '<label class="op-work-check"><input type="checkbox" data-work-kind="'+kind+'" data-work-id="'+e(item.id)+'" aria-label="'+e('Complete '+title)+'" '+(done?'checked ':'')+(!allowed?'disabled ':'')+
      'onchange="'+e('opToggleWork('+args+',this.checked)')+'"><span><strong>'+e(title)+'</strong>'+(owner?'<small class="muted">'+e(owner)+'</small>':'')+'</span></label>'+
      '<div class="op-work-actions">'+uiBtn('More information','opTaskEditor('+args+')','linkbtn')+
      (allowed?uiBtn('Assign','opAssignEditor('+args+')','linkbtn'):'')+'</div></li>';
  }).join('')+'</ul>';
}
function viewOperations(){
  const tasks=S.tasks.filter(opTaskAccess).slice().sort((a,b)=>Number(opDone(a.status))-Number(opDone(b.status)));
  const issues=S.issues.filter(x=>opTaskAccess(x)||x.reporter===personId).sort((a,b)=>
    Number(b.severity==='sos'&&!opDone(b.status))-Number(a.severity==='sos'&&!opDone(a.status))||
    Number(opDone(a.status))-Number(opDone(b.status)));
  const assistants=S.people.filter(p=>p.role==='assistant');
  const assignments='<div class="stack">'+assistants.map(p=>'<article class="card"><div class="row"><div><h3>'+e(p.name)+'</h3><p class="muted">'+e(opScopes(p).join(' • ')||'No responsibility assigned')+'</p></div>'+opButton('Assign responsibilities','opScopeEditor',p.id)+'</div></article>').join('')+'</div>';
  return '<div class="stack">'+opPanel('Issues',opButton('Report issue','opNewIssue'),issues.length?opWorkList(issues,'issues'):empty('No issues to show.'))+
    opPanel('To-do list',opManager()?opButton('Add task','opNewTask','',true):'',tasks.length?opWorkList(tasks,'tasks'):empty('No tasks assigned.'))+
    (role==='admin'?opPanel('Assistant responsibilities','',assistants.length?assignments:empty('No assistants in this run.')):'')+'</div>';
}
function opTaskEditor(kind,id=''){
  const item=opWorkItem(kind,id);
  if(id&&(!item||(!opTaskAccess(item)&&item.reporter!==personId)))return;
  if(!item&&kind==='tasks'&&!opManager())return;
  const name=kind==='tasks'?'task':'issue';
  const summary=item?'<div class="op-work-summary">'+tag(item.status||'Open')+
    (opAssignee(item)?'<span>Assigned to '+e(opAssignee(item))+'</span>':'')+
    (item.reporter?'<span>Reported by '+e(personName(item.reporter))+'</span>':'')+
    (item.place?'<span>Location '+e(item.place)+'</span>':'')+
    (item.at?'<span>'+e(opDate(item.at))+'</span>':'')+'</div>':'';
  if(item&&!opTaskAccess(item)){
    dialog(opWorkTitle(item),summary+'<p class="op-work-notes">'+e(item.description||item.note||'No details added.')+'</p>');
    return;
  }
  const scopes=[...new Set([...(role==='admin'?opScopeNames:opScopes(opPerson(personId))),item?.scope].filter(Boolean))];
  const fields=opField('Title','<input name="title" required maxlength="140" value="'+e(item?opWorkTitle(item):'')+'">')+
    opField('Details','<textarea name="description" rows="4" maxlength="3000">'+e(item?.description??item?.note??'')+'</textarea>')+
    opField('Tank',opSelect('tank',[['','Fleet-wide'],...opTanks()],item?.tank||''))+
    (!item&&opManager()?opField('Assignee',opSelect('owner',[['','Unassigned'],...opPeople()],role==='assistant'?personId:'')):'')+
    (opManager()?opField('Responsibility',opSelect('scope',[['','General'],...scopes.map(x=>[x,x])],item?.scope||'')):'')+
    opField('Due date (optional)','<input type="date" name="due" value="'+e(item?.due||'')+'">')+
    '<input type="hidden" name="kind" value="'+kind+'">';
  dialog(item?opWorkTitle(item):'Add '+name,summary+opForm('opSaveTask',fields,item?'Save changes':kind==='tasks'?'Create task':'Report issue',id));
}
function opNewTask(){opTaskEditor('tasks');} function opNewIssue(){opTaskEditor('issues');}
function opSaveTask(form){
  const data=new FormData(form), title=String(data.get('title')||'').trim(), kind=data.get('kind');
  if(!title||!['tasks','issues'].includes(kind))return toast('Enter a title.');
  const id=form.dataset.opId, item=opWorkItem(kind,id);
  if((id&&(!item||!opTaskAccess(item)))||(!item&&kind==='tasks'&&!opManager()))return;
  const values={title,description:String(data.get('description')||'').trim(),tank:String(data.get('tank')||''),due:String(data.get('due')||'')};
  if(opManager())values.scope=String(data.get('scope')||'');
  if(item)Object.assign(item,values);
  else S[kind].push({...values,id:uid(),owner:opManager()?opPerson(data.get('owner'))?.id||'':'',reporter:personId,status:'Open'});
  opFinish((kind==='tasks'?'Task':'Issue')+' '+(id?'updated':'created')+' · '+title);
}
function opToggleWork(kind,id,done){
  const item=opWorkItem(kind,id);if(!item||!opTaskAccess(item)||opDone(item.status)===done)return;
  item.status=done?(kind==='issues'?'Resolved':'Done'):'Open';
  if(done)item.completedBy=personId;
  else delete item.completedBy;
  persist(opWorkTitle(item)+' · '+item.status);
  [...document.querySelectorAll('[data-work-id]')].find(el=>el.dataset.workId===id&&el.dataset.workKind===kind)?.focus({preventScroll:true});
}
function opAssignEditor(kind,id){
  const item=opWorkItem(kind,id);if(!item||!opTaskAccess(item))return;
  const external=item.externalAssignee;
  const fields=opField('Assign to',opSelect('recipientType',[['team','Someone in Fieldbook'],['external','External contact']],external?'external':'team','onchange="opAssignmentFields(this.form)"'))+
    '<fieldset class="op-assignment-fields" data-team '+(external?'hidden disabled':'')+'>'+opField('Team member',opSelect('owner',[['','Unassigned'],...opPeople()],item.owner||''))+'</fieldset>'+
    '<fieldset class="op-assignment-fields" data-external '+(external?'':'hidden disabled')+'>'+
    opField('Name','<input name="name" required maxlength="120" value="'+e(external?.name||'')+'">')+
    opField('Email','<input type="email" name="email" maxlength="160" value="'+e(external?.email||'')+'">')+
    opField('Mobile number','<input type="tel" name="phone" maxlength="32" value="'+e(external?.phone||'')+'">')+'</fieldset>'+
    '<input type="hidden" name="kind" value="'+kind+'">';
  dialog('Assign '+(kind==='tasks'?'task':'issue'),'<p>'+e(opWorkTitle(item))+'</p>'+opForm('opSaveAssignment',fields,'Save assignment',id));
}
function opAssignmentFields(form){
  const external=form.elements.recipientType.value==='external';
  const team=form.querySelector('[data-team]'), contact=form.querySelector('[data-external]');
  team.hidden=team.disabled=external;
  contact.hidden=contact.disabled=!external;
}
function opSaveAssignment(form){
  const data=new FormData(form),item=opWorkItem(data.get('kind'),form.dataset.opId);
  if(!item||!opTaskAccess(item))return;
  if(data.get('recipientType')==='team'){
    item.owner=opPerson(data.get('owner'))?.id||'';
    delete item.externalAssignee;
    opFinish(item.owner?'Assigned to '+personName(item.owner):'Assignment removed');
    return;
  }
  const name=String(data.get('name')||'').trim(), email=String(data.get('email')||'').trim();
  const phone=String(data.get('phone')||'').replace(/[\s().-]/g,'');
  if(!name||(!email&&!phone))return toast('Enter a name and an email or mobile number.');
  if(phone&&!/^\+?\d{7,15}$/.test(phone))return toast('Enter a valid mobile number.');
  item.owner='';
  item.externalAssignee={name,email,phone,assignedBy:personId};
  opFinish('Assigned to '+name);
  opAssignmentDraft(item);
}
function opAssignmentDraft(item){
  const {name,email,phone}=item.externalAssignee;
  const title=opWorkTitle(item);
  const intro='Hi '+name+',\n\nCould you take care of this Mitzvah Tanks item?\n\n'+title;
  const context=[item.tank?tankName(item.tank):'',item.due?'Due '+item.due:''].filter(Boolean).join(' · ');
  const body=[intro,context].filter(Boolean).join('\n');
  const details=item.description??item.note;
  const emailTo=email?'mailto:'+encodeURIComponent(email)+'?subject='+encodeURIComponent(title)+'&body='+encodeURIComponent(details?body+'\n\n'+details:body):'';
  const smsTo=phone?'sms:'+phone+'?body='+encodeURIComponent(body):'';
  const actions=(emailTo?'<a target="_blank" rel="noopener" href="'+e(emailTo)+'">Open email draft</a>':'')+
    (smsTo?'<a target="_blank" rel="noopener" href="'+e(smsTo)+'">Open text draft</a>':'');
  dialog('Send assignment','<p>Assigned to '+e(name)+'. Open a draft to review and send.</p><div class="actions op-draft-actions">'+actions+'</div>');
}
function opScopeEditor(id){
  if(role!=='admin')return;
  const p=opPerson(id);if(!p||p.role!=='assistant')return;
  const scopes=opScopes(p), all=[...new Set([...opScopeNames,...scopes])];
  const body='<p class="muted">Choose the areas '+e(p.name)+' manages.</p><div class="stack">'+all.map(s=>'<label class="row"><span>'+e(s)+'</span><input type="checkbox" name="scope" value="'+e(s)+'" '+(scopes.includes(s)?'checked':'')+' style="width:1.2rem;height:1.2rem"></label>').join('')+'</div>';
  dialog('Assign responsibilities',opForm('opSaveScopes',body,'Save responsibilities',id));
}
function opSaveScopes(form){const p=opPerson(form.dataset.opId);if(!p||role!=='admin')return;p.scope=new FormData(form).getAll('scope');opFinish('Updated responsibilities · '+p.name);}

function opExpenseStatus(s){
  const key=String(s||'').toLowerCase();
  if(/declin|reject/.test(key))return 'Declined';
  if(/paid|reimbursed/.test(key))return 'Paid';
  if(/receipt|submitted|review/.test(key))return 'Receipt submitted';
  if(/pre.?approved/.test(key))return 'Pre-approved';
  if(key==='approved')return 'Approved';
  return 'Awaiting approval';
}
const opReimbursementMethods=[['bank','Bank transfer'],['cash','Cash'],['other','Other arrangement']];
function opMethodName(method){return opReimbursementMethods.find(([key])=>key===method)?.[1]||'';}
function opCanSetReimbursement(x){
  const status=opExpenseStatus(x.status);
  return x.who===personId&&status!=='Paid'&&status!=='Declined'&&(status!=='Approved'||!x.reimbursement);
}
function opExpenseActions(x){
  const status=opExpenseStatus(x.status), own=x.who===personId, finance=opFinance();
  let html=opButton(finance?'Review claim':'View claim','opReviewClaim',x.id);
  if(opCanSetReimbursement(x))html+=opButton(x.reimbursement?'Edit reimbursement details':'Add reimbursement details','opReimbursementForm',x.id);
  if(x.receipt){
    const count=x.receipt.photos?.length||0;
    html+=opButton(count>1?'View receipts ('+count+')':'View receipt','opSeeReceipt',x.id);
  }
  if((own||finance)&&['Awaiting approval','Pre-approved'].includes(status))html+=opButton('Add receipt','opReceiptForm',x.id);
  if((own||finance)&&status==='Receipt submitted')html+=opButton('Add receipt photos','opMoreReceipts',x.id);
  if(finance&&status==='Awaiting approval')html+=opButton('Pre-approve','opPreapprove',x.id,true)+opButton('Decline','opDecline',x.id);
  if(finance&&status==='Approved')html+=opButton('Mark paid','opPay',x.id,true);
  return html;
}
function viewExpenses(){
  const finance=opFinance(), list=S.expenses.filter(x=>finance||x.who===personId);
  const total=status=>opMoney(list.filter(x=>status.includes(opExpenseStatus(x.status))).reduce((n,x)=>n+Number(x.amount||0),0));
  const totals='<div class="row">'+[['For review',total(['Awaiting approval','Receipt submitted'])],['Approved to pay',total(['Approved'])],['Paid',total(['Paid'])]].map(([k,v])=>'<div class="card"><small class="muted">'+e(k)+'</small><h3>'+v+'</h3></div>').join('')+'</div>';
  const items=list.slice().reverse().map(x=>'<article class="card"><div class="row"><div><h3>'+e(x.category||'Expense')+' · '+opMoney(x.amount)+'</h3><p class="muted">'+e([personName(x.who),x.tank?tankName(x.tank):'Fleet'].join(' · '))+'</p></div>'+tag(opExpenseStatus(x.status))+'</div>'+(x.note?'<p>'+e(x.note)+'</p>':'')+(x.approvedLimit!=null?'<p class="muted">Pre-approved amount '+opMoney(x.approvedLimit)+'</p>':'')+'<div class="actions">'+opExpenseActions(x)+'</div></article>').join('');
  return opPanel(finance?'Fleet expenses':'My expenses',opButton('Claim reimbursement','opNewClaim','',true)+opButton('My repayment details','opReimbursementForm')+opButton('Request pre-approval','opExpenseNew'),'<div class="stack">'+totals+(items||empty('No expenses recorded.'))+'</div>');
}
function opExpenseNew(){
  const fields=opField('Category',opSelect('category',opCategories.map(x=>[x,x]),'Petrol'))+opField('Tank',opSelect('tank',[['','Fleet-wide'],...opTanks()],''))+opField('Amount (AUD)','<input name="amount" type="number" step="0.01" min="0.01" max="1000000" required>')+opField('What is it for?','<input name="note" required maxlength="180">');
  dialog('Request expense approval',opForm('opCreateExpense',fields,'Submit request'));
}
function opCreateExpense(form){
  const d=new FormData(form), amount=Number(d.get('amount')), note=String(d.get('note')||'').trim();
  if(!Number.isFinite(amount)||amount<=0||!note)return;
  S.expenses.push({id:uid(),who:personId,category:d.get('category'),tank:d.get('tank'),amount,note,status:'Awaiting approval',date:new Date().toISOString()});
  opFinish('Expense requested · '+opMoney(amount));
}
async function opNewClaim(){
  const claimant=personId;
  try{
    const profile=await rbLoadProfile(claimant);
    if(personId!==claimant)return;
    const repayment=profile
      ? '<p>Saved repayment method · '+e(opMethodName(profile.method))+(profile.accountLast4?' · ending '+e(profile.accountLast4):'')+'</p>'
      : rbProfileFields(null);
    const fields=repayment+expensePhotoFields()+
      opField('Merchant or merchants','<input name="merchant" required maxlength="80">')+
      opField('Total claim amount (AUD)','<input name="amount" type="number" step="0.01" min="0.01" max="1000000" required>')+
      opField('What was it for?','<textarea name="note" rows="2" required maxlength="180"></textarea>')+
      opField('Category',opSelect('category',opCategories.map(category=>[category,category]),'Petrol'))+
      opField('Tank',opSelect('tank',[['','Fleet-wide'],...opTanks()],''));
    dialog('Claim reimbursement',opForm('opSubmitClaim',fields,'Submit claim',uid()));
    const form=document.querySelector('#dlg form');
    form.claimant=claimant;
    form.repaymentProfile=profile;
  }catch(error){toast(error.message||'Could not open the claim.');}
}
async function opSubmitClaim(form){
  if(form.dataset.busy||form.claimant!==personId)return;
  const data=new FormData(form), amount=Number(data.get('amount'));
  const merchant=String(data.get('merchant')||'').trim(), note=String(data.get('note')||'').trim();
  if(!merchant||!note||!Number.isFinite(amount)||amount<=0||amount>1000000)return toast('Enter the merchant, amount and purpose.');
  const button=form.querySelector('button[type=submit]');
  try{
    const files=expensePhotoFile(form);
    if(!files.length)return toast('Take or choose at least one receipt photo.');
    form.dataset.busy='yes';button.disabled=true;
    const profile=form.repaymentProfile||await rbSaveProfile(form,form.claimant);
    if(form.claimant!==personId||!form.isConnected)return;
    if(!form.repaymentProfile){
      form.repaymentProfile=profile;
      const fields=form.querySelector('[data-rb-fields]');
      if(fields){
        const label=document.createElement('p');
        label.textContent='Saved repayment method · '+opMethodName(profile.method);
        fields.replaceWith(label);
      }
    }
    const now=new Date().toISOString();
    const claim={id:form.dataset.opId,who:form.claimant,category:data.get('category'),tank:data.get('tank')||'',
      note,amount,status:'Receipt submitted',date:now,reimbursement:rbProfileClaim(profile),
      receipt:{merchant,amount,date:now,reference:''}};
    await expenseSaveWithPhoto(claim,files);
    if(form.isConnected){closeDialog();render();toast('Reimbursement claim submitted · '+opMoney(amount));}
  }catch(error){toast(error.message||'Unable to submit this claim.');}
  finally{delete form.dataset.busy;button.disabled=false;}
}
async function opReimbursementForm(id=''){
  const claimant=personId, expense=id&&S.expenses.find(x=>x.id===id);
  if(id&&(!expense||!opCanSetReimbursement(expense)))return;
  try{
    const saved=await rbLoadProfile(claimant);
    if(claimant!==personId)return;
    dialog('My repayment details',opForm('opSaveReimbursement',rbProfileFields(saved),'Save repayment details',id));
    document.querySelector('#dlg form').claimant=claimant;
  }catch(error){toast(error.message||'Could not load repayment details.');}
}
async function opSaveReimbursement(form){
  const claimant=form.claimant, id=form.dataset.opId, expense=id&&S.expenses.find(x=>x.id===id);
  if(form.dataset.busy||claimant!==personId||(id&&(!expense||!opCanSetReimbursement(expense))))return;
  const button=form.querySelector('button[type=submit]');
  try{
    form.dataset.busy='yes';button.disabled=true;
    const saved=await rbSaveProfile(form,claimant);
    if(personId!==claimant||!form.isConnected)return;
    if(expense){expense.reimbursement=rbProfileClaim(saved);opFinish('Repayment details saved');}
    else{closeDialog();toast('Repayment details saved for future claims.');}
  }catch(error){toast(error.message||'Could not save repayment details.');}
  finally{delete form.dataset.busy;button.disabled=false;}
}
function opReviewClaim(id){
  const x=S.expenses.find(x=>x.id===id), finance=opFinance();
  if(!x||(!finance&&x.who!==personId))return;
  const status=opExpenseStatus(x.status), receipt=x.receipt, details=x.reimbursement, payment=x.payment;
  const rows=[['Claimant',personName(x.who)],['Expense',x.category||'Expense'],['Tank',x.tank?tankName(x.tank):'Fleet'],['Claim amount',opMoney(x.amount)],['Status',status]];
  if(x.approvedLimit!=null)rows.push(['Pre-approved amount',opMoney(x.approvedLimit)]);
  if(x.approvedAmount!=null)rows.push(['Approved reimbursement',opMoney(x.approvedAmount)]);
  if(receipt)rows.push(['Receipt details',[receipt.merchant,receipt.reference].filter(Boolean).join(' · ')]);
  rows.push(['Preferred reimbursement',opMethodName(details?.method)||'No preference recorded']);
  if(details?.method==='bank')rows.push(['Bank account','Account ending '+(details.accountLast4||'0000')]);
  if(details?.instructions)rows.push(['Reimbursement instructions',details.instructions]);
  if(payment)rows.push(['Recorded reimbursement',[opMoney(payment.amount),opMethodName(payment.method),opDate(payment.at),payment.reference].filter(Boolean).join(' · ')]);
  const summary='<dl class="op-claim-details">'+rows.map(([label,value])=>'<div><dt>'+e(label)+'</dt><dd>'+e(value)+'</dd></div>').join('')+'</dl>';
  const notes=(x.claimNotes||[]).map(note=>'<li><strong>'+e(personName(note.by))+'</strong> <small class="muted">'+e(opDate(note.at))+'</small><p class="op-work-notes">'+e(note.text)+'</p></li>').join('');
  const actions=(finance&&details?.profileRef&&!details.practice?uiBtn('View repayment details','rbOpenPaymentDetails(S.expenses.find(x=>x.id==='+rosterArg(id)+'))'):'')+
    (opCanSetReimbursement(x)?opButton('Reimbursement details','opReimbursementForm',id):'')+
    (status==='Receipt submitted'?opButton('Add receipt photos','opMoreReceipts',id):'')+
    (finance&&status==='Receipt submitted'?opButton('Approve expense','opApprove',id,true)+opButton('Decline','opDecline',id):'')+
    (finance&&status==='Approved'?opButton('Mark paid','opPay',id,true):'');
  const noteForm='<form class="stack" data-op-id="'+e(id)+'" onsubmit="event.preventDefault();opSaveClaimNote(this)">'+
    opField('Add a note','<textarea name="note" rows="2" maxlength="1000" required></textarea>')+
    '<div class="actions"><button type="submit" class="secondary">Save note</button></div></form>';
  dialog('Reimbursement claim',summary+expensePhotoPreview(x)+(x.note?'<p class="op-work-notes">'+e(x.note)+'</p>':'')+
    '<div class="actions">'+actions+'</div><section class="op-claim-notes"><h3>Claim notes</h3>'+(notes?'<ul>'+notes+'</ul>':'')+noteForm+'</section>');
}
function opSaveClaimNote(form){
  const x=S.expenses.find(x=>x.id===form.dataset.opId), text=String(new FormData(form).get('note')||'').trim();
  if(!x||(!opFinance()&&x.who!==personId)||!text)return;
  (x.claimNotes??=[]).push({text,by:personId,at:new Date().toISOString()});
  persist();opReviewClaim(x.id);toast('Claim note saved.');
}
function opReceiptForm(id){
  const x=S.expenses.find(x=>x.id===id);if(!x||(!opFinance()&&x.who!==personId)||!['Pre-approved','Awaiting approval'].includes(opExpenseStatus(x.status)))return;
  const fields=expensePhotoFields()+opField('Merchant','<input name="merchant" value="Demo Service Station" required maxlength="80">')+opField('Receipt total (AUD)','<input name="amount" type="number" min="0.01" step="0.01" max="1000000" value="'+e(String(x.amount))+'" required>')+opField('Receipt reference','<input name="reference" required value="DEMO-001" maxlength="60">')+'<p class="muted">Use a photo or continue with the practice receipt details.</p>';
  dialog('Attach receipt',opForm('opSaveReceipt',fields,'Attach receipt',id));
}
async function opSaveReceipt(form){
  const x=S.expenses.find(x=>x.id===form.dataset.opId), d=new FormData(form), amount=Number(d.get('amount'));
  if(!x||(!opFinance()&&x.who!==personId)||!['Pre-approved','Awaiting approval'].includes(opExpenseStatus(x.status))||!(amount>0)||!Number.isFinite(amount))return;
  if(form.dataset.busy)return;
  const receipt={merchant:String(d.get('merchant')||'').trim(),reference:String(d.get('reference')||'').trim(),amount,date:new Date().toISOString()};
  try{
    const files=expensePhotoFile(form);
    if(files.length){
      form.dataset.busy='yes';
      await expenseSaveWithPhoto({...x,receipt,amount,status:'Receipt submitted'},files);
      if(form.isConnected){closeDialog();render();toast('Receipt submitted · '+opMoney(amount));}
    }else{
      Object.assign(x,{receipt,amount,status:'Receipt submitted'});opFinish('Receipt submitted · '+opMoney(amount));
    }
  }catch(error){toast(error.message||'Could not save the receipt.');}
  finally{delete form.dataset.busy;}

}
function opMoreReceipts(id){
  const x=S.expenses.find(row=>row.id===id);
  if(!x||(!opFinance()&&x.who!==personId)||opExpenseStatus(x.status)!=='Receipt submitted')return;
  dialog('Add receipt photos','<p>'+e(x.category)+' · '+opMoney(x.amount)+'</p>'+
    opForm('opAppendReceipts',expensePhotoFields(),'Attach photos',id));
}
async function opAppendReceipts(form){
  const x=S.expenses.find(row=>row.id===form.dataset.opId);
  if(!x||form.dataset.busy||(!opFinance()&&x.who!==personId)||opExpenseStatus(x.status)!=='Receipt submitted')return;
  const files=expensePhotoFile(form);
  if(!files.length)return toast('Take or choose at least one receipt photo.');
  const button=form.querySelector('button[type=submit]');
  try{
    form.dataset.busy='yes';button.disabled=true;
    await expenseSaveWithPhoto(x,files);
    if(form.isConnected){closeDialog();render();toast('Receipt photos added.');}
  }catch(error){toast(error.message||'Could not attach these photos.');}
  finally{delete form.dataset.busy;button.disabled=false;}
}
function opSeeReceipt(id){
  const x=S.expenses.find(x=>x.id===id);if(!x||(!opFinance()&&x.who!==personId)||!x.receipt)return;
  const r=x.receipt;
  dialog(r.photos?.length||r.photo?'Receipt photos':'Sample receipt',expensePhotoPreview(x)+'<div class="card"><h3>'+e(r.merchant||'Demo merchant')+'</h3><p>'+e(r.reference||'Sample')+'</p><p class="muted">'+e(opDate(r.date))+'</p><strong>'+opMoney(r.amount||x.amount)+'</strong></div>');
}
function opAdvanceExpense(id,allowed,newStatus){
  const x=S.expenses.find(x=>x.id===id);if(!opFinance()||!x||!allowed.includes(opExpenseStatus(x.status)))return;
  if(newStatus==='Pre-approved')x.approvedLimit=x.amount;
  if(newStatus==='Approved')x.approvedAmount=x.amount;
  closeDialog();
  x.status=newStatus;x.reviewedBy=personId;x.reviewedAt=new Date().toISOString();persist(newStatus+' · '+x.category+' '+opMoney(x.amount));
}
function opPreapprove(id){opAdvanceExpense(id,['Awaiting approval'],'Pre-approved');}
function opDecline(id){opAdvanceExpense(id,['Awaiting approval','Receipt submitted'],'Declined');}
function opApprove(id){opAdvanceExpense(id,['Receipt submitted'],'Approved');}
function opPay(id){
  const x=S.expenses.find(x=>x.id===id);
  if(!x||!opFinance()||opExpenseStatus(x.status)!=='Approved')return;
  const fields=opField('Method used',opSelect('method',[['','Choose method'],...opReimbursementMethods],x.reimbursement?.method,'required'))+
    opField('Payment reference (optional)','<input name="reference" maxlength="100">');
  dialog('Record reimbursement','<p>'+e(personName(x.who))+' · '+opMoney(x.approvedAmount??x.amount)+'</p><p class="muted">Record this after repayment.</p>'+opForm('opRecordReimbursement',fields,'Record as paid',id));
}
function opRecordReimbursement(form){
  const x=S.expenses.find(x=>x.id===form.dataset.opId), data=new FormData(form);
  if(!x||!opFinance()||opExpenseStatus(x.status)!=='Approved'||!opMethodName(data.get('method')))return;
  x.payment={amount:x.approvedAmount??x.amount,method:data.get('method'),reference:String(data.get('reference')||'').trim(),by:personId,at:new Date().toISOString()};
  x.status='Paid';opFinish('Reimbursement recorded · '+opMoney(x.payment.amount));
}

function cmPickerState(form){
  if(!form.cmSelection)form.cmSelection={groups:new Map(),people:new Set(),excluded:new Set(),reviewed:[]};
  return form.cmSelection;
}
function cmPickerButton(token,label,selected=false,disabled=false,detail=''){
  return '<button type="button" class="'+(detail?'cm-search-option':'')+'" data-cm-token="'+e(token)+'" aria-pressed="'+selected+'"'+
    (disabled?' disabled':'')+' onclick="cmChooseAudience(this)"><span>'+e(label)+'</span>'+
    (detail?'<small>'+e(detail)+'</small>':'')+'</button>';
}
function cmQuickPicks(state){
  const groups=[['everyone','Everyone'],['role:driver','Drivers'],['role:bochur','Bochurim'],['role:admin','Organisers'],['role:assistant','Assistants']];
  const buttons=rows=>rows.map(([token,label])=>cmPickerButton(token,label,state?.groups.has(token)||false,!cmAudience([token]).length)).join('');
  const tanks=S.tanks.map(tank=>['tank:'+tank.id,tank.name]);
  return '<div class="cm-quick" role="group" aria-label="Quick recipients">'+buttons(groups)+'</div>'+
    (tanks.length?'<div class="cm-quick" role="group" aria-label="Tank crews">'+buttons(tanks)+'</div>':'');
}
function cmComposer(){
  return '<form class="cm-compose stack" oninput="cmUpdateAudience(this)" onsubmit="event.preventDefault();cmSubmit(this)">'+
    '<div class="cm-to-line"><strong>To:</strong><div class="cm-to-chips cm-picked" data-cm-chips aria-label="Selected people"></div>'+
    '<button type="button" data-cm-clear hidden onclick="cmClearAudience(this.form)">Clear</button></div>'+
    '<div class="cm-search" onkeydown="cmSearchKey(event,event.target.form)">'+
    '<label>Search recipients<input type="search" name="recipientSearch" autocomplete="off" placeholder="Name, role or tank" oninput="cmSearch(this.form)"></label>'+
    '<div class="cm-results cm-search-results" data-cm-results role="group" aria-label="Matching recipients" hidden></div></div>'+
    '<div data-cm-quick>'+cmQuickPicks()+'</div><small role="status" data-count>0 recipients selected</small>'+
    '<fieldset data-mode hidden><legend>How should replies work?</legend><div class="cm-options">'+
    '<label class="cm-choice"><input type="radio" name="delivery" value="separate" checked><span>Separate messages</span></label>'+
    '<label class="cm-choice"><input type="radio" name="delivery" value="group"><span>Group conversation</span></label>'+
    '</div><small class="muted" data-routing>Each person replies just to you.</small></fieldset>'+
    opField('Message','<textarea name="text" rows="3" required maxlength="1000" placeholder="Write a crew update"></textarea>')+
    '<div class="actions"><button type="submit" class="primary" disabled>Send in app</button></div></form>';
}
function cmSearch(form){
  const state=cmPickerState(form), query=form.elements.recipientSearch.value.trim();
  const results=form.querySelector('[data-cm-results]');
  results.hidden=!query;
  if(!query){results.replaceChildren();return;}
  const matches=cmDirectory(query);
  results.innerHTML=matches.map(row=>{
    const id=row.token.slice(7), person=row.kind==='person'&&S.people.find(p=>p.id===id);
    const label=row.token==='role:bochur'?'Bochurim':row.label;
    const detail=person?(roleNames[person.role]||person.role):row.count+' '+(row.count===1?'person':'people');
    const selected=person?state.reviewed.includes(id):state.groups.has(row.token);
    return cmPickerButton(row.token,label,selected,false,detail);
  }).join('')||'<p class="muted">No matching recipients.</p>';
}
function cmSearchKey(event,form){
  const input=form.elements.recipientSearch;
  const buttons=Array.from(form.querySelectorAll('[data-cm-results] button'));
  const idx=buttons.indexOf(event.target);
  if(event.key==='Escape'){
    if(!input.value)return;
    event.preventDefault();event.stopPropagation();
    input.value='';cmSearch(form);input.focus();
  }else if(event.key==='ArrowDown'&&buttons.length){
    event.preventDefault();buttons[Math.min(idx+1,buttons.length-1)].focus();
  }else if(event.key==='ArrowUp'&&idx>=0){
    event.preventDefault();(buttons[idx-1]||input).focus();
  }else if(event.key==='Enter'&&event.target===input){
    event.preventDefault();if(buttons[0])buttons[0].click();
  }
}
function cmForgetPerson(state,id){
  state.people.delete(id);
  if(Array.from(state.groups.values()).some(ids=>ids.has(id)))state.excluded.add(id);
}
function cmChooseAudience(button){
  const form=button.form, state=cmPickerState(form), token=button.dataset.cmToken;
  if(form.dataset.sending==='yes')return;
  const fromSearch=!!button.closest('[data-cm-results]');
  if(token.startsWith('person:')){
    const id=token.slice(7);
    if(state.reviewed.includes(id))cmForgetPerson(state,id);
    else if(cmAudience([token]).includes(id)){state.people.add(id);state.excluded.delete(id);}
  }else if(state.groups.has(token)){
    state.groups.delete(token);
    for(const id of state.excluded)if(!Array.from(state.groups.values()).some(ids=>ids.has(id)))state.excluded.delete(id);
  }else{
    const ids=cmAudience([token]);
    if(ids.length)state.groups.set(token,new Set(ids));
  }
  if(fromSearch)form.elements.recipientSearch.value='';
  cmRefreshPicker(form);
  if(fromSearch)form.elements.recipientSearch.focus();
}
function cmRemoveRecipient(button){
  if(button.form.dataset.sending==='yes')return;
  cmForgetPerson(cmPickerState(button.form),button.dataset.cmRemove);
  cmRefreshPicker(button.form);
}
function cmClearAudience(form){
  if(form.dataset.sending==='yes')return;
  const state=cmPickerState(form);state.groups.clear();state.people.clear();state.excluded.clear();
  cmRefreshPicker(form);form.elements.recipientSearch.focus();
}
function cmRefreshPicker(form){
  const state=cmPickerState(form);
  const focus=form.contains(document.activeElement)?document.activeElement:null;
  const token=focus?.dataset.cmToken, removed=focus?.dataset.cmRemove;
  const source=token&&(focus.closest('[data-cm-results]')?'[data-cm-results]':'[data-cm-quick]');
  const members=new Set();
  for(const [group,ids] of state.groups){
    const current=new Set(cmAudience([group]));
    for(const id of ids){if(current.has(id))members.add(id);else ids.delete(id);}
    if(!ids.size)state.groups.delete(group);
  }
  const eligible=cmAudience(['everyone']);
  const eligibleIds=new Set(eligible);
  for(const id of state.people){
    if(eligibleIds.has(id))members.add(id);else state.people.delete(id);
  }
  state.reviewed=eligible.filter(id=>members.has(id)&&!state.excluded.has(id));
  form.querySelector('[data-cm-chips]').innerHTML=state.reviewed.map(id=>'<button class="cm-chip cm-remove" type="button" '+
    'data-cm-remove="'+e(id)+'" aria-label="Remove '+e(personName(id))+'" onclick="cmRemoveRecipient(this)"><span>'+e(personName(id))+
    '</span><span aria-hidden="true">×</span></button>').join('');
  form.querySelector('[data-cm-clear]').hidden=!state.groups.size&&!state.people.size;
  form.querySelector('[data-cm-quick]').innerHTML=cmQuickPicks(state);
  cmSearch(form);cmUpdateAudience(form);
  if(source&&form.contains(focus)===false){
    const target=Array.from(form.querySelectorAll(source+' button')).find(btn=>btn.dataset.cmToken===token&&!btn.disabled);
    (target||form.elements.recipientSearch).focus();
  }else if(removed&&form.contains(focus)===false){
    const chips=Array.from(form.querySelectorAll('[data-cm-remove]'));
    (chips.find(btn=>btn.dataset.cmRemove===removed)||chips[0]||form.elements.recipientSearch).focus();
  }
}
function cmUpdateAudience(form){
  const n=cmPickerState(form).reviewed.length;
  form.querySelector('[data-count]').textContent=n+' recipient'+(n===1?'':'s')+' selected';
  form.querySelector('[data-mode]').hidden=n<2;
  form.querySelector('[data-routing]').textContent=form.elements.delivery.value==='group'?'Everyone in this conversation can read and reply.':'Each person replies just to you.';
  form.querySelector('[type="submit"]').disabled=!n||!form.elements.text.value.trim()||form.dataset.sending==='yes';
}
function cmOpenComposer(){dialog('New message',cmComposer());}
function cmSelectThread(key){
  if(!cmThreads().some(t=>t.key===key))return;
  opThread={owner:personId,key};
  render();
}
function viewMessages(){
  const threads=cmThreads();
  if(!threads.length)return opPanel('New message','',cmComposer());
  const selected=threads.find(t=>opThread.owner===personId&&t.key===opThread.key)||threads[0];
  opThread={owner:personId,key:selected.key};
  const inbox=threads.map(t=>{
    const last=t.messages.at(-1);
    return '<button type="button" class="cm-thread-link" data-thread="'+e(t.key)+'" onclick="cmSelectThread(this.dataset.thread)"'+
      (selected.key===t.key?' aria-current="true"':'')+'><strong>'+e(t.label)+'</strong><small>'+e(last.text.slice(0,80))+'</small></button>';
  }).join('');
  const isGroup=selected.key.startsWith('group:');
  const membership=isGroup?'<details><summary>'+selected.members.length+' people in this conversation</summary><p>'+e(selected.members.map(personName).join(', '))+'</p></details>':'';
  const history=selected.messages.map(m=>'<article class="cm-message'+(m.from===personId?' mine':'')+'"><strong>'+e(m.from===personId?'You':personName(m.from))+'</strong> <small>'+e(opDate(m.date))+'</small><p>'+e(m.text)+'</p></article>').join('');
  const reply='<form class="cm-reply stack" data-thread="'+e(selected.key)+'" onsubmit="event.preventDefault();cmSubmit(this)">'+
    opField(isGroup?'Reply to group':'Reply to '+selected.label,'<textarea name="text" rows="2" maxlength="1000" required></textarea>')+
    '<div class="actions"><button type="submit" class="primary">Send reply</button></div></form>';
  return opPanel('Conversations',uiBtn('New message','cmOpenComposer()','primary'),
    '<div class="cm-layout"><nav class="cm-inbox" aria-label="Conversations">'+inbox+'</nav>'+
    '<section class="cm-thread"><div class="cm-thread-heading"><h3>'+e(selected.label)+'</h3>'+membership+
    '</div><div class="cm-messages">'+history+'</div>'+reply+'</section></div>');
}
async function cmSubmit(form){
  if(form.dataset.sending==='yes')return;
  const data=new FormData(form), text=String(data.get('text')||'').trim();
  const key=form.dataset.thread, selection=key?null:cmPickerState(form);
  const tokens=selection?[...selection.groups.keys(),...Array.from(selection.people,id=>'person:'+id)]:[];
  const reviewed=selection?[...selection.reviewed]:[];
  const mode=reviewed.length>1?data.get('delivery')||'separate':'separate';
  const signature=JSON.stringify([personId,key,tokens,reviewed,mode,text]);
  if(!text)return toast('Enter a message.');
  if(selection){
    const eligible=new Set(cmAudience(tokens));
    if(reviewed.some(id=>!eligible.has(id))){
      cmRefreshPicker(form);
      return toast('The roster changed. Review the recipients before sending.');
    }
  }
  let delivery=form.pendingDelivery;
  if(!delivery||delivery.signature!==signature){
    const before=(S.messages||[]).length;
    const result=key?(cmReply(key,text)?{key,count:1}:null):cmSend(tokens,mode,text,reviewed);
    if(!result)return toast(key?'This conversation is unavailable.':'Choose at least one recipient.');
    delivery={signature,result,added:S.messages.slice(before)};
    form.pendingDelivery=delivery;
  }
  const owner=personId;
  const submit=form.querySelector('[type="submit"]');
  form.dataset.sending='yes';
  submit.disabled=true;
  const count=delivery.result.count;
  const confirmation=key?'Reply sent.':'Message sent to '+count+' '+(count===1?'person.':'people.');
  try{
    if(!await persistCrewMessages(delivery.added,confirmation,key?undefined:{tokens,sender:owner}))return;
    delete form.pendingDelivery;
    if(personId!==owner||tab!=='Messages')return;
    opThread={owner,key:delivery.result.key};
    closeDialog();render();
    if(remote)toast(confirmation);
  }finally{
    delete form.dataset.sending;
    if(key)submit.disabled=false;else cmUpdateAudience(form);
  }
}
