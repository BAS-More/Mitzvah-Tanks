let accountPositions=[];
let accountFeatures=[];
let accountPositionRead=0;
let accountPositionSelection='admin';
const accessLevels={none:'No access',view:'View',read:'Read',write:'Write'};
const accessScopes={own:'Own records',assigned:'Assigned records',fleet:'Fleet-wide records'};

function currentAdmin(){return account?.status==='active'&&account.role==='admin'}
function positionSettingsRoute(){return ['#settings','#positions'].includes(location.hash)}
function adminSectionNav(){
  return '<nav class="account-sections" aria-label="Admin workspace">'+
    '<a href="/home/admin">Admin home</a><a href="/home/admin#members">Members</a>'+
    '<a href="/home/admin#invite-people">Messaging</a><a href="/home/admin#positions">Settings</a></nav>';
}
function forgetAccountPositions(){
  accountPositionRead++;accountPositions=[];accountFeatures=[];accountPositionSelection='admin';
}
async function readAccountPositions(){
  const seq=++accountPositionRead;
  const data=await api('positions',{limit:accountSignInTimeoutMs});
  if(!currentAdmin()||seq!==accountPositionRead)return false;
  if(!Array.isArray(data.positions)||!Array.isArray(data.features))throw new Error('unreadable');
  accountPositions=data.positions;accountFeatures=data.features;
  return true;
}
function accountPositionOptions(selected){
  const choices=accountPositions.length?accountPositions:Object.entries(roles).map(([id,name])=>({id,name}));
  return choices.map(p=>'<option value="'+e(p.id)+'"'+(p.id===selected?' selected':'')+'>'+e(p.name)+'</option>').join('');
}
function scopeOptions(choices,selected){
  return Object.entries(choices).map(([id,label])=>'<option value="'+e(id)+'"'+(id===selected?' selected':'')+'>'+e(label)+'</option>').join('');
}
function accountPositionForm(){
  const host=document.getElementById('position-editor');if(!host||!currentAdmin())return;
  const selected=accountPositions.find(p=>p.id===accountPositionSelection);
  const creating=accountPositionSelection==='new';
  if(!creating&&!selected){host.textContent='Choose a position to edit.';return}
  if(selected?.id==='admin'){
    host.innerHTML='<h3>Admin</h3><p>Admin has fixed full access to member management and position settings.</p>';return;
  }
  const position=selected||{name:'',baseRole:'organiser',tank:'',grants:{}};
  const groups=new Map();
  for(const f of accountFeatures){if(!groups.has(f.group))groups.set(f.group,[]);groups.get(f.group).push(f)}
  const allRows=[...groups].map(([group,features],i)=>{
    return '<details class="grant-group"'+(i===0?' open':'')+'><summary>'+e(group)+'</summary>'+features.map(f=>{
      const [level='none',scope='own']=(position.grants?.[f.id]||'none').split(':');
      const key=e(f.id),name=e(f.label);
      if(f.adminOnly)return '<div class="grant-row fixed"><span>'+name+'</span><span>Admin only</span></div>';
      return '<div class="grant-row" data-grant="'+key+'"><span>'+name+'</span><select data-level aria-label="'+name+' access">'+
        scopeOptions(accessLevels,level)+'</select><select data-scope aria-label="'+name+' scope"'+
        (level==='none'?' disabled':'')+'>'+scopeOptions(accessScopes,scope)+'</select></div>';
    }).join('')+'</details>';
  }).join('');
  const bases={organiser:'Organiser',driver:'Driver',bochur:'Bochur'};
  host.innerHTML='<form id="position-form" data-version="'+e(String(position.version??''))+'"><h3>'+e(creating?'New custom position':position.name)+'</h3><div class="position-fields">'+
    field('Position name','<input name="positionName" required maxlength="80" value="'+e(position.name)+'">')+
    field('Home workspace','<select name="baseRole"'+(creating?'':' disabled')+'>'+scopeOptions(bases,position.baseRole)+'</select>')+
    field('Tank ID (optional)','<input name="tank" maxlength="80" pattern="[A-Za-z0-9_\\-]{1,80}" title="Use the tank ID with letters, numbers, hyphens or underscores." value="'+e(position.tank||'')+'" placeholder="All tanks">')+
    '</div><h3>Feature permissions</h3><p>Choose an access level and which records it covers. Permissions for practice-only workflows are saved for when those workflows go live.</p>'+
    allRows+'<div class="actions"><button class="primary" type="submit">Save position</button></div></form>';
}
function positionPickerOptions(){
  return accountPositionOptions(accountPositionSelection)+(accountPositionSelection==='new'?'<option value="new" selected>New custom position</option>':'');
}
function paintPositionSettings(){
  const host=document.getElementById('positions-content');if(!host||!currentAdmin())return;
  const old=document.getElementById('position-feedback');if(old)old.textContent='';
  if(!accountPositions.some(x=>x.id===accountPositionSelection)&&accountPositionSelection!=='new')accountPositionSelection='admin';
  host.innerHTML='<div class="position-toolbar"><label>Position to edit<select id="position-picker" aria-label="Position to edit">'+
    positionPickerOptions()+
    '</select></label><button type="button" data-add-position>Create position</button></div><div id="position-editor"></div>';
  accountPositionForm();
}
async function showAccountPositions(){
  if(!currentAdmin())return;
  main.innerHTML=adminSectionNav()+'<div class="lead"><div><h1>Settings</h1><p>'+e(account.name||account.email)+'</p></div><span class="role">Admin</span></div>'+
    card('Positions','<p>Create a named position or adjust an existing one. Assign a saved position in <a href="/home/admin#members">Members</a>.</p>'+
      '<div id="positions-content"><p>Loading positions…</p></div><p class="message" role="status" id="position-feedback"></p>','feature');
  pageShown('Settings');
  try{if(await readAccountPositions())paintPositionSettings()}catch(err){
    if(err.status===401||err.status===403){loadSession();return}
    const h=document.getElementById('positions-content');
    if(h)h.innerHTML='<button type="button" data-reload-positions>Try again</button>';
    const said=document.getElementById('position-feedback');if(said)said.textContent='Positions could not be loaded.'; // the live line, so it is announced
  }
}
async function saveAccountPosition(form){
  if(!currentAdmin())return;
  const original=accountPositions.find(p=>p.id===accountPositionSelection),creating=!original;
  if(!creating&&original.id==='admin')return;
  const grants={};
  for(const row of form.querySelectorAll('[data-grant]')){
    const level=row.querySelector('[data-level]').value;
    if(level!=='none')grants[row.dataset.grant]=level+':'+row.querySelector('[data-scope]').value;
  }
  const fields=form.elements;
  const payload={name:fields.positionName.value.trim(),tank:fields.tank.value.trim(),grants};
  if(!payload.name){fields.positionName.focus();return}
  if(creating)payload.baseRole=fields.baseRole.value;
  else payload.version=Number(form.dataset.version); // the version this form was drawn from: the list may have been read again since
  // The message line is not part of the form, so it survives the repaint and its text change is announced.
  const save=form.querySelector('[type="submit"]'),feedback=document.getElementById('position-feedback'),back=focusKeeper(),who=account.id;
  let held=[];
  feedback.textContent='';save.disabled=true;
  try{
    const result=await api('positions'+(creating?'':'/'+encodeURIComponent(original.id)),{method:creating?'POST':'PATCH',body:JSON.stringify(payload),limit:accountSignInTimeoutMs});
    if(!result.position)throw new Error('unreadable');
    if(!feedback.isConnected||!currentAdmin()||account.id!==who)return;
    // Use the acknowledged record immediately, even if a later refresh is unavailable.
    accountPositions=accountPositions.filter(p=>p.id!==result.position.id).concat(result.position);
    if(!form.isConnected){ // another position was opened meanwhile: its form stays
      const picker=document.getElementById('position-picker');if(picker)picker.innerHTML=positionPickerOptions();
      feedback.textContent=result.position.name+' was saved.';return;
    }
    accountPositionSelection=result.position.id;
    paintPositionSettings();
    feedback.textContent='Position saved.';back(document.querySelector('#position-form [type="submit"]'));
  }catch(err){
    const unknown=accountSignInUnknown(err.status,err.message);
    if(!form.isConnected){
      // Another position was opened meanwhile: say what became of this one, without touching that form.
      if(feedback.isConnected&&account?.id===who&&currentAdmin())feedback.textContent=unknown?'It is not known whether '+payload.name+' was saved. Open it again to check.':payload.name+' could not be saved. Open it again to try once more.';
      return;
    }
    if(unknown){feedback.textContent='It is not known whether the position was saved. Your edits are still here. Open Settings in a new tab to check before you save again.';return}
    if(err.message==='check_required'){feedback.textContent='The extra check was not completed. Nothing changed. Your edits are still here.';return}
    if(err.status===401||err.status===403){loadSession();return}
    if(err.message==='stale_version'){
      // The list may arrive after another position was opened: then that form and what is typed in it stay.
      held=[...form.elements].filter(el=>!el.disabled);for(const el of held)el.disabled=true; // nothing can be typed that the latest settings would replace
      const here=()=>form.isConnected&&accountPositionSelection===original?.id;
      try{if(await readAccountPositions()&&here()){paintPositionSettings();feedback.textContent='Another Admin changed this position. The latest settings are shown.';back(document.querySelector('#position-form [type="submit"]'))}}catch{if(here())feedback.textContent='This position has changed. Reopen Settings before saving again.'}
    }else{
      const messages={reserved_position_name:'That name is reserved for a default position.',duplicate_position_name:'A position with that name already exists. Choose another name.',invalid_tank:'Use a tank ID made up of letters, numbers, hyphens or underscores.'};
      feedback.textContent=messages[err.message]||'The position could not be saved. Check its name and permissions, then try again.';
    }
  }finally{
    save.disabled=false;for(const el of held)el.disabled=false;
    // Disabling the focused Save button dropped focus; the repaint path above already moved it to the message.
    if(save.isConnected)back(save);
  }
}
main.addEventListener('click',event=>{
  if(!currentAdmin())return;
  if(event.target.closest('[data-add-position]')){accountPositionSelection='new';paintPositionSettings();document.querySelector('#position-form [name="positionName"]')?.focus()}
  if(event.target.closest('[data-reload-positions]'))showAccountPositions();
});
main.addEventListener('change',event=>{
  if(!currentAdmin())return;
  if(event.target.id==='position-picker'){accountPositionSelection=event.target.value;paintPositionSettings();document.getElementById('position-picker')?.focus()}
  if(event.target.matches('[data-level]'))event.target.closest('[data-grant]').querySelector('[data-scope]').disabled=event.target.value==='none';
});
main.addEventListener('submit',event=>{if(event.target.id==='position-form'){event.preventDefault();saveAccountPosition(event.target)}});
