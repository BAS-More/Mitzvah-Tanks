/* Staff coordination in the shared demonstration workspace. */
const opScopeNames = ['Hire agency','Equipment','Stock','Drivers','Bochrim','Finance'];
const opCategories = ['Petrol','Tank hire','Equipment','Stock','Parking','Other'];
let opThread = {owner:'', peer:''};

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
  if(x.receipt)html+=opButton('View receipt','opSeeReceipt',x.id);
  if((own||finance)&&['Awaiting approval','Pre-approved'].includes(status))html+=opButton('Add receipt','opReceiptForm',x.id);
  if(finance&&status==='Awaiting approval')html+=opButton('Pre-approve','opPreapprove',x.id,true)+opButton('Decline','opDecline',x.id);
  if(finance&&status==='Approved')html+=opButton('Mark paid','opPay',x.id,true);
  return html;
}
function viewExpenses(){
  const finance=opFinance(), list=S.expenses.filter(x=>finance||x.who===personId);
  const total=status=>opMoney(list.filter(x=>status.includes(opExpenseStatus(x.status))).reduce((n,x)=>n+Number(x.amount||0),0));
  const totals='<div class="row">'+[['For review',total(['Awaiting approval','Receipt submitted'])],['Approved to pay',total(['Approved'])],['Paid',total(['Paid'])]].map(([k,v])=>'<div class="card"><small class="muted">'+e(k)+'</small><h3>'+v+'</h3></div>').join('')+'</div>';
  const items=list.slice().reverse().map(x=>'<article class="card"><div class="row"><div><h3>'+e(x.category||'Expense')+' · '+opMoney(x.amount)+'</h3><p class="muted">'+e([personName(x.who),x.tank?tankName(x.tank):'Fleet'].join(' · '))+'</p></div>'+tag(opExpenseStatus(x.status))+'</div>'+(x.note?'<p>'+e(x.note)+'</p>':'')+(x.approvedLimit!=null?'<p class="muted">Pre-approved amount '+opMoney(x.approvedLimit)+'</p>':'')+'<div class="actions">'+opExpenseActions(x)+'</div></article>').join('');
  return opPanel(finance?'Fleet expenses':'My expenses',opButton('Request expense','opExpenseNew','',true),'<div class="stack">'+totals+(items||empty('No expenses recorded.'))+'</div>');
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
function opReimbursementForm(id){
  const x=S.expenses.find(x=>x.id===id);if(!x||!opCanSetReimbursement(x))return;
  const saved=x.reimbursement;
  const fields=opField('Preferred reimbursement method',opSelect('method',[['','Choose method'],...opReimbursementMethods],saved?.method,'required onchange="opReimbursementFields(this.form)"'))+
    '<fieldset class="op-assignment-fields" data-demo-bank '+(saved?.method==='bank'?'':'hidden disabled')+'><legend>Practice bank details</legend>'+
    '<p class="muted">Use BSB 000-000 and account 00000000. Enter sample details only.</p>'+
    opField('BSB','<input name="bsb" inputmode="numeric" required maxlength="7" value="'+(saved?.method==='bank'?'000-000':'')+'">')+
    opField('Account number','<input name="account" inputmode="numeric" required maxlength="8" value="'+(saved?.method==='bank'?'00000000':'')+'">')+'</fieldset>'+
    opField('Reimbursement instructions','<textarea name="instructions" rows="3" maxlength="600" '+(saved?.method==='other'?'required ':'')+'placeholder="For example, please arrange cash collection.">'+e(saved?.instructions||'')+'</textarea>');
  dialog('Reimbursement details',opForm('opSaveReimbursement',fields,'Save reimbursement details',id));
}
function opReimbursementFields(form){
  const bank=form.querySelector('[data-demo-bank]');
  bank.hidden=bank.disabled=form.elements.method.value!=='bank';
  form.elements.instructions.required=form.elements.method.value==='other';
}
function opSaveReimbursement(form){
  const x=S.expenses.find(x=>x.id===form.dataset.opId), data=new FormData(form);
  if(!x||!opCanSetReimbursement(x))return;
  const method=data.get('method'), instructions=String(data.get('instructions')||'').trim();
  if(!opMethodName(method))return toast('Choose a reimbursement method.');
  if(method==='other'&&!instructions)return toast('Add instructions for the other arrangement.');
  if(method==='bank'&&(String(data.get('bsb')||'').replace(/[-\s]/g,'')!=='000000'||data.get('account')!=='00000000')){
    return toast('Use the sample BSB and account number shown above.');
  }
  x.reimbursement={method,instructions};
  opFinish('Reimbursement details saved');
}
function opReviewClaim(id){
  const x=S.expenses.find(x=>x.id===id), finance=opFinance();
  if(!x||(!finance&&x.who!==personId))return;
  const status=opExpenseStatus(x.status), receipt=x.receipt, details=x.reimbursement, payment=x.payment;
  const rows=[['Claimant',personName(x.who)],['Expense',x.category||'Expense'],['Tank',x.tank?tankName(x.tank):'Fleet'],['Claim amount',opMoney(x.amount)],['Status',status]];
  if(x.approvedLimit!=null)rows.push(['Pre-approved amount',opMoney(x.approvedLimit)]);
  if(x.approvedAmount!=null)rows.push(['Approved reimbursement',opMoney(x.approvedAmount)]);
  if(receipt)rows.push(['Receipt',[receipt.merchant,receipt.reference,opMoney(receipt.amount??x.amount)].filter(Boolean).join(' · ')]);
  rows.push(['Preferred reimbursement',opMethodName(details?.method)||'No preference recorded']);
  if(details?.method==='bank')rows.push(['Practice bank account',personName(x.who)+' · BSB 000-000 · account ending 0000']);
  if(details?.instructions)rows.push(['Reimbursement instructions',details.instructions]);
  if(payment)rows.push(['Recorded reimbursement',[opMoney(payment.amount),opMethodName(payment.method),opDate(payment.at),payment.reference].filter(Boolean).join(' · ')]);
  const summary='<dl class="op-claim-details">'+rows.map(([label,value])=>'<div><dt>'+e(label)+'</dt><dd>'+e(value)+'</dd></div>').join('')+'</dl>';
  const notes=(x.claimNotes||[]).map(note=>'<li><strong>'+e(personName(note.by))+'</strong> <small class="muted">'+e(opDate(note.at))+'</small><p class="op-work-notes">'+e(note.text)+'</p></li>').join('');
  const actions=(opCanSetReimbursement(x)?opButton('Reimbursement details','opReimbursementForm',id):'')+
    (finance&&status==='Receipt submitted'?opButton('Approve expense','opApprove',id,true)+opButton('Decline','opDecline',id):'')+
    (finance&&status==='Approved'?opButton('Mark paid','opPay',id,true):'');
  const noteForm='<form class="stack" data-op-id="'+e(id)+'" onsubmit="event.preventDefault();opSaveClaimNote(this)">'+
    opField('Add a note','<textarea name="note" rows="2" maxlength="1000" required></textarea>')+
    '<div class="actions"><button type="submit" class="secondary">Save note</button></div></form>';
  dialog('Reimbursement claim',summary+(x.note?'<p class="op-work-notes">'+e(x.note)+'</p>':'')+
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
  const fields=opField('Merchant','<input name="merchant" value="Demo Service Station" required maxlength="80">')+opField('Receipt total (AUD)','<input name="amount" type="number" min="0.01" step="0.01" max="1000000" value="'+e(String(x.amount))+'" required>')+opField('Receipt reference','<input name="reference" required value="DEMO-001" maxlength="60">')+'<p class="muted">This prototype attaches a sample receipt using the details above.</p>';
  dialog('Attach sample receipt',opForm('opSaveReceipt',fields,'Attach receipt',id));
}
function opSaveReceipt(form){
  const x=S.expenses.find(x=>x.id===form.dataset.opId), d=new FormData(form), amount=Number(d.get('amount'));
  if(!x||(!opFinance()&&x.who!==personId)||!['Pre-approved','Awaiting approval'].includes(opExpenseStatus(x.status))||!(amount>0)||!Number.isFinite(amount))return;
  x.receipt={merchant:String(d.get('merchant')||'').trim(),reference:String(d.get('reference')||'').trim(),amount,date:new Date().toISOString()};
  x.amount=amount;x.status='Receipt submitted';opFinish('Receipt submitted · '+opMoney(amount));
}
function opSeeReceipt(id){
  const x=S.expenses.find(x=>x.id===id);if(!x||(!opFinance()&&x.who!==personId)||!x.receipt)return;
  const r=x.receipt;
  dialog('Sample receipt','<div class="card"><h3>'+e(r.merchant||'Demo merchant')+'</h3><p>'+e(r.reference||'Sample')+'</p><p class="muted">'+e(opDate(r.date))+'</p><strong>'+opMoney(r.amount||x.amount)+'</strong></div>');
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

function opRecipients(){
  if(opManager())return S.people.filter(p=>p.id!==personId);
  const ids=new Set(S.people.filter(p=>p.role==='admin'||p.role==='assistant').map(p=>p.id));
  const mine=S.shifts.filter(s=>s.driver===personId||(s.crew||[]).includes(personId));
  for(const sh of mine){
    for(const p of [sh.driver,...(sh.crew||[])])if(p)ids.add(p);
    if(role==='driver')for(const s of S.shifts.filter(s=>s.tank===sh.tank&&s.date===sh.date))if(s.driver)ids.add(s.driver);
  }
  for(const m of S.messages){if(m.to===personId)ids.add(m.from);if(m.from===personId)ids.add(m.to);}
  return S.people.filter(p=>p.id!==personId&&ids.has(p.id));
}
function viewMessages(){
  const people=opRecipients();
  if(opThread.owner!==personId||!people.some(p=>p.id===opThread.peer)){
    const latest=[...S.messages].reverse().find(m=>(m.from===personId||m.to===personId)&&people.some(p=>p.id===(m.from===personId?m.to:m.from)));
    opThread={owner:personId,peer:latest?(latest.from===personId?latest.to:latest.from):people[0]?.id||''};
  }
  if(!opThread.peer)return opPanel('Crew messages','',empty('There are no contacts assigned to this run.'));
  const peer=opThread.peer;
  const thread=S.messages.filter(m=>(m.from===personId&&m.to===peer)||(m.from===peer&&m.to===personId));
  const picker=opSelect('peer',people.map(p=>[p.id,p.name+' · '+({bochur:'Bochur',admin:'Organiser',driver:'Driver',assistant:'Assistant'}[p.role]||p.role)]),peer,'onchange="opSelectThread(this.value)"');
  const messages=thread.map(m=>'<article class="card" style="border-inline-start:3px solid '+(m.from===personId?'#22826d':'#b8c9c4')+'"><div class="row"><strong>'+e(m.from===personId?'You':personName(m.from))+'</strong><small class="muted">'+e(opDate(m.date))+'</small></div><p style="white-space:pre-wrap;overflow-wrap:anywhere">'+e(m.text)+'</p></article>').join('');
  const form='<form class="gridform" onsubmit="event.preventDefault();opSendMessage(this)">'+opField('Message to '+personName(peer),'<textarea name="text" rows="3" required maxlength="1000" placeholder="Write a crew update"></textarea>')+'<div class="actions"><button class="primary" type="submit">Send in app</button></div></form>';
  return opPanel('Crew messages','','<div class="stack">'+opField('Conversation',picker)+(messages||empty('Start a conversation with '+personName(peer)+'.'))+form+'</div>','Messages stay in the prototype. Switch to the recipient’s role to read and reply.');
}
function opSelectThread(peer){if(opRecipients().some(p=>p.id===peer)){opThread={owner:personId,peer};if(typeof render==='function')render();}}
function opSendMessage(form){
  const text=String(new FormData(form).get('text')||'').trim(),to=opThread.peer;
  if(!text||!opRecipients().some(p=>p.id===to))return;
  S.messages.push({id:uid(),from:personId,to,text,date:new Date().toISOString()});
  form.reset();persist('In-app message sent to '+personName(to));
}
