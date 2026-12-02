const settingsPositions = {
  admin: ['Admin', 'Manage the fleet, bookings, people, stock and finance. Approve drivers and assign organiser responsibilities.'],
  assistant: ['Organiser', 'Coordinate shifts and tasks. Additional responsibilities such as equipment, drivers and finance are assigned individually.'],
  driver: ['Driver', 'Set availability, accept driving shifts, record tank handovers and submit expenses.'],
  bochur: ['Bochur', 'Join shifts, record outreach and stock counts, invite visitors and submit expenses.']
};

function renderSettings() {
  if (role !== 'admin') return empty('Only the admin can manage positions and access.');
  const positions = Object.values(settingsPositions).map(([name, access]) =>
    '<div class="card"><h3>'+e(name)+'</h3><p>'+e(access)+'</p></div>').join('');
  const organisers = S.people.filter(p => p.role === 'assistant');
  const grants = organisers.map(p => {
    const scopes = opScopes(p);
    return '<div class="row"><div><strong>'+e(p.name)+'</strong><p class="muted">'+
      e(scopes.length ? scopes.join(' · ') : 'No delegated responsibilities')+'</p></div>'+
      opButton('Edit responsibilities','opScopeEditor',p.id)+'</div>';
  }).join('');
  const choices = Object.entries(settingsPositions).map(([id,[name]]) =>
    '<option value="'+e(id)+'">'+e(name)+'</option>').join('');
  return '<div class="stack"><section class="panel stack"><h2>Role controls</h2>'+
    '<div class="grid2">'+positions+'</div></section>'+
    '<section class="panel stack"><h2>Organiser responsibilities</h2>'+
    (grants || empty('No organisers in this workspace.'))+'</section>'+
    '<section class="panel stack"><div class="sectionhead"><h2>Position preview</h2>'+tag('Design preview','blue')+'</div>'+
    '<p class="muted">Try a position and its permissions. Changes here apply only to this preview.</p>'+
    '<form class="stack" onsubmit="event.preventDefault()" oninput="settingsRefreshPreview(this,event.target)">'+
    field('Position','<select name="position">'+choices+'<option value="custom">Custom position</option></select>')+
    '<div data-position-preview>'+settingsPreviewFields('admin')+'</div>'+
    '<p class="muted" aria-live="polite" data-position-summary>Admin has full workspace access.</p>'+
    '</form></section></div>';
}

const settingsPreviewGrants = ['View stock','Manage stock','View expenses','Review expenses'];
function settingsPreviewFields(position) {
  if (position === 'admin') return '<p>All permissions · All tanks</p>';
  const tanks = S.tanks.map(t => '<option value="'+e(t.id)+'">'+e(t.name)+'</option>').join('');
  const checks = settingsPreviewGrants.map((permission,i) => {
    const checked = (position === 'driver' || position === 'bochur') && i === 0;
    return '<label class="row"><span>'+e(permission)+'</span><input type="checkbox" name="permission" value="'+
      e(permission)+'" '+(checked?'checked':'')+' style="width:1.2rem;height:1.2rem"></label>';
  }).join('');
  return '<div class="stack">'+(position === 'custom' ? field('Position name','<input name="positionName" maxlength="80" placeholder="e.g. Stock coordinator">') : '')+
    field('Tank access','<select name="tank"><option value="">All tanks</option>'+tanks+'</select>')+
    '<fieldset class="stack"><legend>Permissions</legend>'+checks+'</fieldset></div>';
}

function settingsRefreshPreview(form,changed) {
  if (role !== 'admin') return;
  const selected = form.elements.position.value;
  if (changed === form.elements.position) form.querySelector('[data-position-preview]').innerHTML = settingsPreviewFields(selected);
  const summary = form.querySelector('[data-position-summary]');
  if (selected === 'admin') {
    summary.textContent = 'Admin has full workspace access.';
    return;
  }
  const label = selected === 'custom' ? (form.elements.positionName.value.trim() || 'Custom position') : settingsPositions[selected][0];
  const tank = form.elements.tank.selectedOptions[0].textContent;
  const grants = [...form.querySelectorAll('[name="permission"]:checked')].map(input=>input.value);
  summary.textContent = [label, tank, grants.join(', ') || 'No permissions selected'].join(' · ');
}
