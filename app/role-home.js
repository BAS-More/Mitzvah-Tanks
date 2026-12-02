function roleHome() {
  const shared = '<div class="actions role-home-actions" role="group" aria-label="Personal tools">' +
    linkBtn('Crew messages', 'Messages') + linkBtn('Expenses', 'Expenses') + mobileInstallButton() + '</div>';
  if (role === 'admin') return shared + organiserDashboard();
  const body = role === 'assistant' ? organiserHome() : fieldRoleHome();
  return '<div class="stack role-home">' + body + shared + '</div>';
}

function organiserHome() {
  const duties = [];
  if (rosterScope('Drivers')) duties.push(linkBtn('Driver profiles', 'Drivers'), linkBtn('Tank handovers', 'Handovers'));
  if (rosterScope('Bochrim')) duties.push(linkBtn('Crew roster', 'Roster'));
  else duties.push(linkBtn('Weekly roster', 'Roster'));
  if (eqManager()) duties.push(linkBtn('Equipment inventory', 'Equipment'));
  if (rosterScope('Stock')) duties.push(linkBtn('Tank stock', 'Stock'));
  if (opFinance()) duties.push(linkBtn('Review reimbursements', 'Expenses'));
  const open = [];
  for (const kind of ['tasks', 'issues']) {
    for (const item of S[kind] || []) {
      if (opDone(item.status) || !opTaskAccess(item)) continue;
      open.push('<li class="role-home-row"><span>' + e(opWorkTitle(item)) + '</span>' +
        uiBtn('View details', 'opTaskEditor(' + rosterArg(kind) + ',' + rosterArg(item.id) + ')') + '</li>');
    }
  }
  const assigned = open.length ? '<ul class="role-home-list">' + open.slice(0, 5).join('') + '</ul>' : empty('You have no open tasks or issues.');
  return opPanel('Assigned work', linkBtn('Tasks & issues', 'Operations'), assigned) +
    opPanel('My responsibilities', '', '<div class="actions">' + duties.join('') + '</div>');
}

function fieldRoleHome() {
  const driver = role === 'driver';
  const rows = S.shifts.filter(s => rosterMember(s, personId) && !/cancelled|canceled|completed/i.test(s.status || ''))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const actions = uiBtn(driver ? 'Choose driving shifts' : 'Join a shift', "go('Roster');rosterOpenPersonalChoice('shifts')", 'primary') +
    uiBtn('My availability', "go('Roster');rosterOpenPersonalChoice('availability')");
  const list = rows.slice(0, 3).map(s => {
    const meet = !driver && s.travel?.[personId] === 'meet';
    const place = (meet ? s.destination : s.pickup) || '';
    const when = [s.date && rosterDay(s.date, true), [s.start, s.end].filter(Boolean).join('–')].filter(Boolean).join(' · ');
    const detail = [when, driver ? '' : meet ? 'Join on site' : 'Join the tank', place].filter(Boolean).join(' · ');
    return '<li class="role-home-row"><div><strong>' + e(rosterTank(s).name) + '</strong><div class="muted">' + e(detail) +
      '</div></div>' + uiBtn('Shift details', 'rosterDetails(' + rosterArg(s.id) + ')') + '</li>';
  }).join('');
  const shifts = opPanel(driver ? 'My driving shifts' : 'My shifts', linkBtn('Weekly roster', 'Roster'),
    (list ? '<ul class="role-home-list">' + list + '</ul>' : empty('You have no assigned shifts.')) + '<div class="actions">' + actions + '</div>');
  if (driver) return shifts + opPanel('Driver tools', '', '<div class="actions">' +
    linkBtn('Tank handovers', 'Handovers') + uiBtn('My driver profile', 'dvProfile(' + rosterArg(personId) + ')') + '</div>');
  return shifts + opPanel('Outreach', '', '<div class="actions">' + linkBtn('Log outreach', 'Mivtzoim') +
    linkBtn('Visitor follow-ups', 'Connections') + '</div>');
}
