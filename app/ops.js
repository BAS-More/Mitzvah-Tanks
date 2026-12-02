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
function opTaskAccess(x){return role==='admin'||x.owner===personId||(role==='assistant'&&x.scope&&opScopes(opPerson(personId)).includes(x.scope));}
function opTaskCards(rows,list){
  return '<div class="stack">'+rows.map(x=>'<article class="card'+(x.severity==='sos'?' sos-issue':'')+'"><div class="row"><div><h3>'+e(x.title||x.text||'Crew issue')+'</h3><p class="muted">'+e([x.tank?tankName(x.tank):'Fleet',x.owner?personName(x.owner):'Unassigned',x.scope||'',x.due?'Due '+x.due:''].filter(Boolean).join(' · '))+'</p></div><div class="actions">'+tag(x.status||'Open')+(!opDone(x.status)&&opTaskAccess(x)?opButton(list==='issues'?'Resolve':'Mark done',list==='issues'?'opResolve':'opComplete',x.id):'')+(role==='admin'?opButton('Edit',list==='issues'?'opEditIssue':'opEditTask',x.id):'')+'</div></div>'+
    (x.severity==='sos'?'<p>'+e(x.description||'SOS sent without a description.')+'</p><p class="muted">'+e([x.place,opDate(x.at)].filter(Boolean).join(' · '))+'</p>':'')+
    '</article>').join('')+'</div>';
}
function viewOperations(){
  const tasks=S.tasks.filter(opTaskAccess).slice().sort((a,b)=>Number(opDone(a.status))-Number(opDone(b.status)));
  const issues=S.issues.filter(x=>opTaskAccess(x)||x.reporter===personId).sort((a,b)=>
    Number(b.severity==='sos'&&!opDone(b.status))-Number(a.severity==='sos'&&!opDone(a.status)));
  const assistants=S.people.filter(p=>p.role==='assistant');
  const assignments='<div class="stack">'+assistants.map(p=>'<article class="card"><div class="row"><div><h3>'+e(p.name)+'</h3><p class="muted">'+e(opScopes(p).join(' • ')||'No responsibility assigned')+'</p></div>'+opButton('Assign responsibilities','opScopeEditor',p.id)+'</div></article>').join('')+'</div>';
  return '<div class="stack">'+opPanel('Needs attention',opButton('Report issue','opNewIssue'),issues.length?opTaskCards(issues,'issues'):empty('There are no issues in your view.'))+opPanel(role==='admin'?'Task list':'Assigned tasks',opManager()?opButton('Add task','opNewTask','',true):'',tasks.length?opTaskCards(tasks,'tasks'):empty('Assigned tasks will appear here.'),'Track hire paperwork, equipment checks and crew preparation.')+(role==='admin'?opPanel('Assistant responsibilities','',assistants.length?assignments:empty('No assistants in this run.')):'')+'</div>';
}
function opTaskEditor(kind,id=''){
  const item=S[kind].find(x=>x.id===id);
  if(item&&role!=='admin')return;
  if(!item&&kind==='tasks'&&!opManager())return;
  const staff=S.people.filter(p=>p.role==='assistant'||p.role==='admin');
  const scopes=opScopes(opPerson(personId));
  const fields=opField('Description','<input name="title" required maxlength="140" value="'+e(item?.title||'')+'">')+
    opField('Tank',opSelect('tank',[['','Fleet-wide'],...opTanks()],item?.tank||''))+
    (opManager()?opField('Owner',opSelect('owner',[['','Unassigned'],...(role==='admin'?opPeople():[[personId,personName(personId)],...staff.filter(p=>p.role==='admin').map(p=>[p.id,p.name])])],item?.owner||(role==='assistant'?personId:''))):'')+
    opField('Responsibility',opSelect('scope',[['','General'],...(role==='assistant'?scopes:opScopeNames).map(x=>[x,x])],item?.scope||''))+
    opField('Due date (optional)','<input type="date" name="due" value="'+e(item?.due||'')+'">')+
    '<input type="hidden" name="kind" value="'+kind+'">';
  dialog((id?'Edit ':'Add ')+(kind==='tasks'?'task':'issue'),opForm('opSaveTask',fields,id?'Save changes':kind==='tasks'?'Create task':'Report issue',id));
}
function opNewTask(){opTaskEditor('tasks');} function opNewIssue(){opTaskEditor('issues');}
function opEditTask(id){opTaskEditor('tasks',id);} function opEditIssue(id){opTaskEditor('issues',id);}
function opSaveTask(form){
  const data=new FormData(form), title=String(data.get('title')||'').trim(), kind=data.get('kind');
  if(!title||!['tasks','issues'].includes(kind))return;
  const id=form.dataset.opId, item=S[kind].find(x=>x.id===id);
  if((id&&(!item||role!=='admin'))||(!item&&kind==='tasks'&&!opManager()))return;
  const values={title,tank:String(data.get('tank')||''),owner:String(data.get('owner')||''),scope:String(data.get('scope')||''),due:String(data.get('due')||'')};
  if(item)Object.assign(item,values);else S[kind].push({...values,id:uid(),reporter:personId,status:'Open'});
  opFinish((kind==='tasks'?'Task':'Issue')+' '+(id?'updated':'created')+' · '+title);
}
function opMark(kind,id){const x=S[kind].find(x=>x.id===id);if(!x||!opTaskAccess(x))return;x.status=kind==='issues'?'Resolved':'Done';x.completedBy=personId;persist(x.title+' · '+x.status);}
function opComplete(id){opMark('tasks',id);} function opResolve(id){opMark('issues',id);}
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
function opExpenseActions(x){
  const status=opExpenseStatus(x.status), own=x.who===personId, finance=opFinance();
  let html=x.receipt?opButton('View receipt','opSeeReceipt',x.id):'';
  if((own||finance)&&['Awaiting approval','Pre-approved'].includes(status))html+=opButton('Add receipt','opReceiptForm',x.id);
  if(finance&&status==='Awaiting approval')html+=opButton('Pre-approve','opPreapprove',x.id,true)+opButton('Decline','opDecline',x.id);
  if(finance&&status==='Receipt submitted')html+=opButton('Approve expense','opApprove',x.id,true)+opButton('Decline','opDecline',x.id);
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
  x.status=newStatus;x.reviewedBy=personId;x.reviewedAt=new Date().toISOString();persist(newStatus+' · '+x.category+' '+opMoney(x.amount));
}
function opPreapprove(id){opAdvanceExpense(id,['Awaiting approval'],'Pre-approved');}
function opDecline(id){opAdvanceExpense(id,['Awaiting approval','Receipt submitted'],'Declined');}
function opApprove(id){opAdvanceExpense(id,['Receipt submitted'],'Approved');}
function opPay(id){opAdvanceExpense(id,['Approved'],'Paid');}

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
