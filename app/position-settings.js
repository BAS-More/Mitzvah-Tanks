const settingsPositions = {
  admin: ['Admin', 'Manage the fleet, bookings, people, stock and finance. Approve drivers and assign organiser responsibilities.'],
  assistant: ['Organiser', 'Coordinate shifts and tasks. Responsibilities such as equipment, driver management and finance can be delegated individually.'],
  driver: ['Driver', 'Set availability, accept driving shifts, record tank handovers and submit expenses.'],
  bochur: ['Bochur', 'Join shifts, record outreach and stock counts, invite visitors and submit expenses.']
};

// Each row lists the proposed Organiser, Driver and Bochur defaults. Admin has fixed full access.
const settingsFeatures = {
  'Fleet and shifts': [
    ['overview', 'Fleet overview and dispatch', 'read:fleet', 'view:assigned', 'view:assigned'],
    ['tanks', 'Tank details and capacity', 'read:fleet', 'read:assigned', 'read:assigned'],
    ['bookings', 'Organisation bookings', 'read:fleet', 'view:assigned', 'view:assigned'],
    ['cutoff', 'Fleet return deadline', 'read:fleet', 'read:assigned', 'read:assigned'],
    ['roster', 'Weekly roster and shift details', 'read:fleet', 'read:fleet', 'read:fleet'],
    ['schedule', 'Schedule shifts and assign drivers', 'write:assigned', 'none', 'none'],
    ['crew', 'Assign crew and review standby', 'write:assigned', 'none', 'none'],
    ['availability', 'Availability windows', 'read:assigned', 'write:own', 'write:own'],
    ['signup', 'Accept or join shifts', 'read:assigned', 'write:own', 'write:own']
  ],
  'People and custody': [
    ['profiles', 'Participant profiles and skills', 'read:assigned', 'write:own', 'write:own'],
    ['licence', 'Driver licence records', 'read:assigned', 'write:own', 'none'],
    ['approveDriver', 'Approve a driver', 'none', 'none', 'none'],
    ['handover', 'Plan tank handovers', 'write:assigned', 'read:assigned', 'none'],
    ['custody', 'Release, receive and return keys', 'read:assigned', 'write:assigned', 'none'],
    ['condition', 'Condition reports and walkaround videos', 'read:assigned', 'write:assigned', 'none'],
    ['checkins', 'Driver check-ins and pickup reminders', 'read:assigned', 'write:assigned', 'none']
  ],
  'Stock and equipment': [
    ['stock', 'Consumable stock catalogue', 'write:assigned', 'read:assigned', 'read:assigned'],
    ['transfers', 'Restock and transfer items', 'write:assigned', 'none', 'none'],
    ['stocktake', 'Shift stocktakes and discrepancies', 'write:assigned', 'write:assigned', 'write:assigned'],
    ['equipment', 'Reusable equipment catalogue', 'write:assigned', 'read:assigned', 'read:assigned'],
    ['checklists', 'Equipment setup and pack-down', 'write:assigned', 'write:assigned', 'write:assigned']
  ],
  'Outreach and visitors': [
    ['activities', 'Outreach activity and shift debriefs', 'none', 'none', 'write:assigned'],
    ['photos', 'Shift photos and captions', 'none', 'none', 'write:assigned'],
    ['invites', 'Personal invitations and QR codes', 'none', 'none', 'write:own'],
    ['templates', 'Visitor page templates', 'none', 'none', 'none'],
    ['followup', 'Visitor follow-up records', 'write:assigned', 'none', 'write:assigned'],
    ['reassignFollowup', 'Reassign a visitor follow-up', 'none', 'none', 'none'],
    ['export', 'Export and share a follow-up', 'write:assigned', 'none', 'write:assigned']
  ],
  'Team and safety': [
    ['tasks', 'To-do list, assignments and issues', 'write:assigned', 'write:assigned', 'write:assigned'],
    ['messages', 'Crew messages and group conversations', 'write:own', 'write:own', 'write:own'],
    ['sos', 'Raise an SOS', 'none', 'write:own', 'write:own'],
    ['sosReview', 'Review and resolve SOS incidents', 'none', 'none', 'none']
  ],
  'Expenses and administration': [
    ['claims', 'Expense claims and receipt photos', 'write:own', 'write:own', 'write:own'],
    ['repayment', 'Personal reimbursement preferences', 'write:own', 'write:own', 'write:own'],
    ['finance', 'Finance overview and claim details', 'read:assigned', 'read:own', 'read:own'],
    ['approveExpense', 'Pre-approve, approve or decline expenses', 'write:assigned', 'none', 'none'],
    ['markPaid', 'Record a reimbursement as paid', 'write:assigned', 'none', 'none'],
    ['delegation', 'Delegate organiser responsibilities', 'none', 'none', 'none'],
    ['roleAdmin', 'Manage positions and permissions', 'none', 'none', 'none']
  ]
};
const settingsLevels = {none:'None',view:'View',read:'Read',write:'Write'};
const settingsScopes = {own:'Own',assigned:'Assigned',fleet:'Fleet'};
const settingsRows = Object.values(settingsFeatures).flat();
const settingsStorageKey = 'mt-fieldbook-position-drafts-v1';
let settingsSelection = 'admin';
const settingsSessions = new Map();

function settingsDefault(row, position) {
  if (position === 'admin') return 'write:fleet';
  return row[{assistant:2,driver:3,bochur:4}[position]] || 'none';
}
function settingsDescription(value) {
  const [level,scope] = value.split(':');
  return scope ? settingsLevels[level]+' · '+settingsScopes[scope] : 'None';
}
function settingsDefaultGrid() {
  const columns = Object.values(settingsPositions).map(([name])=>'<th scope="col">'+e(name)+'</th>').join('');
  return Object.entries(settingsFeatures).map(([area,rows],i)=>
    '<details class="card" data-permission-group'+(i===0?' open':'')+'><summary><strong>'+e(area)+'</strong></summary>'+
    '<div class="tablewrap" role="region" aria-label="'+e(area)+' default permissions" tabindex="0"><table>'+
    '<thead><tr><th scope="col">Feature</th>'+columns+'</tr></thead><tbody>'+
    rows.map(row=>'<tr data-position-feature="'+row[0]+'"><th scope="row">'+e(row[1])+'</th>'+
      Object.keys(settingsPositions).map(position=>'<td>'+e(settingsDescription(settingsDefault(row,position)))+'</td>').join('')+
      '</tr>').join('')+'</tbody></table></div></details>').join('');
}
function settingsSavedDrafts() {
  try {
    const drafts = JSON.parse(localStorage.getItem(settingsStorageKey) || '[]');
    return Array.isArray(drafts) ? drafts.filter(d=>d && typeof d.id==='string' && d.id.startsWith('draft-') &&
      typeof d.name==='string' && ['assistant','driver','bochur','custom'].includes(d.base) && d.grants && typeof d.grants==='object') : [];
  } catch { return []; }
}
function settingsDraft(selection,saved) {
  if (!settingsSessions.has(selection)) {
    const existing = saved.find(d=>d.id===selection);
    const base = existing?.base || selection;
    const grants = {};
    for (const row of settingsRows) {
      const stored = existing?.grants[row[0]];
      grants[row[0]] = typeof stored==='string' && /^(none|(view|read|write):(own|assigned|fleet))$/.test(stored)
        ? stored : settingsDefault(row,base);
    }
    settingsSessions.set(selection,{base,name:existing?.name || (settingsPositions[base]?.[0] ? settingsPositions[base][0]+' draft' : ''),
      tank:existing?.tank || '',grants});
  }
  return settingsSessions.get(selection);
}
function settingsOptions(options,selected) {
  return Object.entries(options).map(([value,label])=>'<option value="'+e(value)+'"'+(selected===value?' selected':'')+'>'+e(label)+'</option>').join('');
}
function settingsEditRows(draft) {
  return Object.entries(settingsFeatures).map(([area,rows],index)=>
    '<details class="card"'+(index===0?' open':'')+'><summary><strong>'+e(area)+'</strong></summary>'+
    '<div class="tablewrap" role="region" aria-label="'+e(area)+' draft permissions" tabindex="0"><table>'+
    '<thead><tr><th scope="col">Feature</th><th scope="col">Access level</th><th scope="col">Record scope</th></tr></thead><tbody>'+
    rows.map(([id,label])=>{
      const [level,scope] = draft.grants[id].split(':');
      const select = (control,options,value,disabled=false)=>'<select data-feature="'+id+'" data-control="'+control+
        '" aria-label="'+e(label+' '+(control==='level'?'access level':'record scope'))+'"'+(disabled?' disabled':'')+'>'+
        settingsOptions(options,value)+'</select>';
      return '<tr><th scope="row">'+e(label)+'</th><td>'+select('level',settingsLevels,level)+'</td><td>'+
        select('scope',settingsScopes,scope || 'own',level==='none')+'</td></tr>';
    }).join('')+'</tbody></table></div></details>').join('');
}
function settingsEditor(saved) {
  const choices = Object.fromEntries(Object.entries(settingsPositions).map(([key,[name]])=>[key,name]));
  choices.custom = 'Custom position';
  const savedChoices = saved.map(d=>'<option value="'+e(d.id)+'"'+(settingsSelection===d.id?' selected':'')+'>'+e(d.name)+'</option>').join('');
  const picker = field('Position','<select name="position" onchange="settingsChoosePosition(this)">'+
    '<optgroup label="Starting positions">'+settingsOptions(choices,settingsSelection)+'</optgroup>'+
    (savedChoices?'<optgroup label="Saved drafts">'+savedChoices+'</optgroup>':'')+'</select>');
  if(settingsSelection==='admin') return picker+'<p>Admin has fixed full workspace access. Choose another position to edit a draft.</p>';
  const draft = settingsDraft(settingsSelection,saved);
  const tankChoices = {'':'All tanks'};
  for(const tank of S.tanks) tankChoices[tank.id]=tank.name;
  if(draft.tank && !Object.hasOwn(tankChoices,draft.tank)) tankChoices[draft.tank]='Unavailable tank';
  return picker+'<div class="gridform">'+field('Position name','<input name="positionName" value="'+e(draft.name)+'" maxlength="80" required>')+
    field('Tank access','<select name="tank">'+settingsOptions(tankChoices,draft.tank)+'</select>')+'</div>'+
    '<p class="muted">Tank access limits tank-related rows. Personal actions, such as confirming receipt of keys, also depend on the person’s assignment.</p>'+
    settingsEditRows(draft)+'<div class="actions"><button type="submit" class="primary">Save draft</button></div>';
}
function settingsSummary(draft) {
  if (!draft) return 'Admin has full workspace access.';
  const count = Object.values(draft.grants).filter(value=>value!=='none').length;
  const tankLabel = draft.tank ? S.tanks.find(t=>t.id===draft.tank)?.name || 'Unavailable tank' : 'All tanks';
  return [draft.name.trim()||'Custom position',tankLabel,count+' of '+settingsRows.length+' features enabled'].join(' · ');
}
function settingsChoosePosition(select) {
  if (role !== 'admin') return;
  const saved = settingsSavedDrafts();
  const choice = select.value;
  if(!Object.hasOwn(settingsPositions,choice) && choice!=='custom' && !saved.some(d=>d.id===choice)) return;
  const form = select.form;
  settingsSelection = choice;
  settingsDrawEditor(form,saved);
  form.elements.position.focus();
}
function settingsDrawEditor(form,saved) {
  form.querySelector('[data-position-editor]').innerHTML = settingsEditor(saved);
  form.querySelector('[data-position-summary]').textContent = settingsSummary(settingsSelection==='admin'?null:settingsDraft(settingsSelection,saved));
}
function settingsUpdateDraft(form,input) {
  if(role!=='admin'||settingsSelection==='admin'||input.name==='position')return;
  const draft=settingsSessions.get(settingsSelection);
  if(!draft)return;
  if(input.name==='positionName') draft.name=input.value;
  if(input.name==='tank') draft.tank=input.value;
  const id=input.dataset.feature;
  if(id && Object.hasOwn(draft.grants,id)) {
    const line=input.closest('tr'), level=line.querySelector('[data-control="level"]'), scope=line.querySelector('[data-control="scope"]');
    scope.disabled=level.value==='none';
    draft.grants[id]=scope.disabled?'none':level.value+':'+scope.value;
  }
  form.querySelector('[data-position-summary]').textContent=settingsSummary(draft);
}
function settingsSaveDraft(form) {
  if(role!=='admin'||settingsSelection==='admin') return;
  const draft=settingsSessions.get(settingsSelection);
  const name=draft?.name.trim();
  if(!name||name.length>80) return toast('Enter a position name up to 80 characters.');
  const saved=settingsSavedDrafts();
  const existing=saved.findIndex(d=>d.id===settingsSelection);
  if(saved.some((d,i)=>i!==existing && d.name.trim().toLowerCase()===name.toLowerCase())) return toast('A saved position draft already has this name.');
  const record={...draft,name,id:existing>=0?settingsSelection:'draft-'+uid()};
  if(existing>=0)saved[existing]=record;else saved.push(record);
  try { localStorage.setItem(settingsStorageKey,JSON.stringify(saved)); }
  catch {
    form.querySelector('[data-position-summary]').textContent='Browser storage is unavailable. This draft is still open. Use the workspace in its own tab to save it.';
    return;
  }
  settingsSessions.delete(settingsSelection);
  settingsSelection=record.id;
  settingsDrawEditor(form,saved);
  form.querySelector('[data-position-summary]').textContent='Saved '+name+' in this browser. '+settingsSummary(record);
}
function renderSettings() {
  if (role !== 'admin') return empty('Only the admin can manage positions and access.');
  const positions=Object.values(settingsPositions).map(([name,access])=>'<div class="card"><h3>'+e(name)+'</h3><p>'+e(access)+'</p></div>').join('');
  const organisers=S.people.filter(p=>p.role==='assistant');
  const grants=organisers.map(p=>{
    const scopes=opScopes(p);
    return '<div class="row"><div><strong>'+e(p.name)+'</strong><p class="muted">'+
      e(scopes.length?scopes.join(' · '):'No delegated responsibilities')+'</p></div>'+
      opButton('Edit responsibilities','opScopeEditor',p.id)+'</div>';
  }).join('');
  const saved=settingsSavedDrafts();
  if(settingsSelection.startsWith('draft-')&&!saved.some(d=>d.id===settingsSelection))settingsSelection='admin';
  return '<div class="stack"><section class="panel stack"><h2>Role controls</h2><div class="grid2">'+positions+'</div></section>'+
    '<section class="panel stack"><h2>Default positions</h2><p>Compare the four proposed positions. Organiser permissions marked Assigned depend on the responsibilities delegated to each person.</p>'+
    '<p class="muted"><strong>None</strong> hides the feature. <strong>View</strong> shows a summary. <strong>Read</strong> opens details. <strong>Write</strong> allows changes or the named action. Own covers personal records, Assigned covers allocated work and Fleet covers the workspace.</p>'+
    settingsDefaultGrid()+'</section>'+
    '<section class="panel stack"><div class="sectionhead"><h2>Position preview</h2>'+tag('Design preview','blue')+'</div>'+
    '<p>Start from a default or create a custom position. Saved drafts stay in this browser. Only the organiser responsibilities below change access in the walkthrough.</p>'+
    '<form class="stack" onsubmit="event.preventDefault();settingsSaveDraft(this)" oninput="settingsUpdateDraft(this,event.target)">'+
    '<div class="stack" data-position-editor>'+settingsEditor(saved)+'</div>'+
    '<p class="muted" aria-live="polite" data-position-summary>'+e(settingsSummary(settingsSelection==='admin'?null:settingsDraft(settingsSelection,saved)))+'</p></form></section>'+
    '<section class="panel stack"><h2>Organiser responsibilities</h2>'+
    (grants||empty('No organisers in this workspace.'))+'</section></div>';
}
