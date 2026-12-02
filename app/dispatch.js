const dispatchViews = {
  map: 'Map & Dispatch',
  fleet: 'Fleet Board',
  timeline: 'Shift Timeline',
  evening: 'Evening Operations',
  overview: 'Overview'
};

let dispatchView = 'map';
let dispatchDate = '';

function selectDispatchView(view) {
  if (!cbRoleManager() || !Object.hasOwn(dispatchViews, view)) return;
  dispatchView = view;
  render();
  document.querySelector('[data-dispatch-view][aria-pressed="true"]')?.focus();
}

function organiserDashboard() {
  if (!cbRoleManager()) return dashboard();
  const views = { map: dispatchMapView, fleet: dispatchFleetView, timeline: dispatchTimeline, evening: dispatchEvening, overview: dashboard };
  const controls = Object.entries(dispatchViews).map(([key, label]) =>
    '<button type="button" data-dispatch-view="'+key+'" aria-pressed="'+(dispatchView===key)+
    '" onclick="selectDispatchView(\''+key+'\')">'+e(label)+'</button>').join('');
  return '<div class="dispatch-switch" role="group" aria-label="Organiser dashboard views">'+controls+'</div>'+
    '<div id="dispatch-view">'+views[dispatchView]()+'</div>';
}

function dispatchShiftOrder(a, b) {
  return (a.date+a.start).localeCompare(b.date+b.start);
}

function dispatchWeek() {
  const first = rosterGetWeek(), last = rosterDate(first, 6);
  return {
    first, last,
    shifts: dashboardVisibleShifts().filter(s => s.date >= first && s.date <= last).sort(dispatchShiftOrder)
  };
}

function dispatchMoveWeek(days) {
  rosterWeek = rosterDate(rosterGetWeek(), days);
  render();
  document.querySelector('[data-week-change="'+days+'"]')?.focus();
}

function dispatchWeekControls(week) {
  return '<div class="dispatch-week"><button data-week-change="-7" type="button" aria-label="Previous week" onclick="dispatchMoveWeek(-7)">‹</button>'+
    '<span>'+e(rosterDay(week.first,true))+' – '+e(rosterDay(week.last,true))+'</span>'+
    '<button data-week-change="7" type="button" aria-label="Next week" onclick="dispatchMoveWeek(7)">›</button></div>';
}

function dispatchMetrics(week) {
  const values = [
    ['Tanks in fleet', cbTanks().length, 'dashboardFleet()'],
    ['Rostered shifts', week.shifts.length, 'dispatchWeekDetails()'],
    ['Open handovers', S.handovers.filter(dashboardOpenHandover).length, 'dashboardHandovers()'],
    ['Follow-up requests', S.contacts.length, "go('Connections')"]
  ];
  return '<div class="dispatch-metrics">'+values.map(([label, count, action]) =>
    '<button class="dispatch-metric" type="button" onclick="'+e(action)+'"><strong>'+count+
    '</strong><span>'+e(label)+'</span><span class="dispatch-arrow" aria-hidden="true">'+ico('Arrow')+'</span></button>').join('')+'</div>';
}

function dispatchWeekDetails() {
  const week = dispatchWeek();
  dialog('Rostered shifts', dashboardShiftRows(week.shifts, true)+'<div class="actions">'+linkBtn('Open weekly roster','Roster')+'</div>');
}

function dispatchAlerts(week) {
  const handovers = S.handovers.filter(dashboardOpenHandover).map(h => [
    'Handovers', 'Tank handover · '+tankName(h.tank), dvPlaceLabel(h)+' · '+dvTime(h.due),
    'dashboardHandovers('+rosterArg(h.id)+')'
  ]);
  const openings = week.shifts.filter(s => !s.driver).map(s => [
    'Drivers', 'Driver needed · '+tankName(s.tank), rosterDay(s.date,true)+' · '+s.start+'–'+s.end,
    'rosterDetails('+rosterArg(s.id)+')'
  ]);
  const stock = dashboardLowStock().map(item => [
    'Stock', item.name+' running low', tankName(item.tank)+' · '+item.qty+' '+(Number(item.qty)===1&&item.unit.endsWith('s')?item.unit.slice(0,-1):item.unit)+' remaining',
    'dashboardOpenStock('+rosterArg(item.tank)+')'
  ]);
  const items = [...openings, ...handovers, ...stock];
  return '<section class="dispatch-panel dispatch-attention"><header class="dispatch-section-title"><h2>Needs attention</h2>'+
    '<span class="dispatch-count" aria-label="'+items.length+' items">'+items.length+'</span></header>'+
    (items.length ? '<div class="dispatch-alerts">'+items.map(([icon,title,detail,action]) =>
      '<button type="button" class="dispatch-alert" onclick="'+e(action)+'"><span class="dispatch-alert-icon">'+ico(icon)+'</span>'+
      '<span><strong>'+e(title)+'</strong><small>'+e(detail)+'</small></span><span aria-hidden="true">›</span></button>').join('')+'</div>'
      : empty('No stock, driver or handover alerts.'))+'</section>';
}

// Only recognised, pre-mapped sample destinations receive a pin.
const dispatchPlaces = new Map([
  ['melbourne cbd, victoria', { label:'Melbourne CBD', coordinates:[144.9631, -37.8136] }],
  ['caulfield park, caulfield north vic', { label:'Caulfield Park', coordinates:[145.0257, -37.8735] }],
  ['carnegie, victoria', { label:'Carnegie', coordinates:[145.0563, -37.8880] }],
  ['brighton, victoria', { label:'Brighton', coordinates:[145.0040, -37.9050] }]
]);

function dispatchPlaceKey(shift) {
  return String(shift.destination || shift.pickup || '').trim().toLowerCase();
}

function dispatchProject([lon, lat]) {
  return [1000*(lon-144.90)/0.18, 660*(-37.786-lat)/0.147];
}

let dispatchOutlines;
function dispatchMapBase() {
  if (!dispatchOutlines) {
    const paths = melbourneOutlines.map(outline => outline.map(dispatchProject)).filter(points =>
      points.some(([x,y]) => x >= 0 && x <= 1000 && y >= 0 && y <= 660));
    dispatchOutlines = paths.map(points => '<path d="M'+points.map(p => p.map(n => n.toFixed(1)).join(',')).join(' L')+' Z"/>').join('');
  }
  return '<svg class="dispatch-geography" viewBox="0 0 1000 660" preserveAspectRatio="none" aria-hidden="true">'+dispatchOutlines+'</svg>';
}

function dispatchMappedShifts(week) {
  const locations = new Map();
  for (const shift of week.shifts) {
    const key = dispatchPlaceKey(shift);
    if (!dispatchPlaces.has(key)) continue;
    if (!locations.has(key)) locations.set(key, []);
    locations.get(key).push(shift);
  }
  return locations;
}

function dispatchOpenPlace(key) {
  if (!cbRoleManager() || !dispatchPlaces.has(key)) return;
  const shifts = dispatchMappedShifts(dispatchWeek()).get(key) ?? [];
  dialog(dispatchPlaces.get(key).label, dashboardShiftRows(shifts,true));
}

function dispatchMapView() {
  const week = dispatchWeek();
  const locations = dispatchMappedShifts(week);
  const pins = [...locations].map(([key, shifts]) => {
    const place = dispatchPlaces.get(key);
    const [x,y] = dispatchProject(place.coordinates);
    const tone = shifts.some(s => !s.driver) ? ' needs-driver' : '';
    const alignment = x > 730 ? ' pin-label-left' : '';
    const tankIds = [...new Set(shifts.map(s=> s.tank))];
    const marker = tankIds.map(id => tankName(id).match(/\d+/)?.[0] || '•').join('·');
    return '<button type="button" class="dispatch-pin'+tone+alignment+'" style="--pin-x:'+x/10+'%;--pin-y:'+y/6.6+
      '%" aria-label="'+e(place.label+', '+shifts.length+' rostered '+(shifts.length===1?'shift':'shifts'))+
      '" onclick="'+e('dispatchOpenPlace('+rosterArg(key)+')')+'"><span aria-hidden="true">'+e(marker)+'</span>'+
      '<strong>'+e(place.label)+'</strong></button>';
  }).join('');
  const unmapped = week.shifts.length - [...locations.values()].flat().length;
  const map = '<section class="dispatch-panel dispatch-map-panel"><header class="dispatch-section-title"><div><h2>Rostered locations</h2>'+
    '<p>Melbourne · '+e(rosterDay(week.first,true))+' – '+e(rosterDay(week.last,true))+'</p></div>'+tag('Scheduled stops','blue')+'</header>'+
    '<div class="dispatch-map">'+dispatchMapBase()+'<span class="dispatch-water" aria-hidden="true">Port Phillip Bay</span>'+pins+
    '<a class="dispatch-map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a></div>'+
    (unmapped||!locations.size?'<div class="dispatch-map-note">'+(unmapped ? uiBtn('See '+unmapped+' '+(unmapped===1?'shift':'shifts')+' without a map pin','dispatchWeekDetails()','linkbtn') : 'No mapped shifts this week.')+'</div>':'')+'</section>';
  return '<div class="dispatch-toolbar"><h2>Map &amp; Dispatch</h2><div>'+dispatchWeekControls(week)+linkBtn('Open weekly roster','Roster')+'</div></div>'+
    dispatchMetrics(week)+'<div class="dispatch-map-grid">'+map+dispatchAlerts(week)+'</div>'+
    dispatchFleetCards(week, 'Fleet schedule')+
    (role==='admin'?fieldbookCutoffPanel():'')+(document.getElementById('hosted-review')?.innerHTML||'');
}

function dispatchFleetCards(week, title) {
  const cards = cbTanks().map((tank, index) => {
    const shifts = week.shifts.filter(s=>s.tank===tank.id);
    const rows = shifts.map(s =>
      '<button class="dispatch-shift-row" type="button" onclick="'+e('rosterDetails('+rosterArg(s.id)+')')+'">'+
      '<span><strong>'+e(rosterDay(s.date,true)+' · '+s.start+'–'+s.end)+'</strong>'+
      '<small>'+e(s.destination || s.pickup || 'Location to be confirmed')+'</small></span>'+
      '<span class="'+(!s.driver?'dispatch-unassigned':'')+'">'+e(s.driver?personName(s.driver):'Driver needed')+'</span>'+
      '<span aria-hidden="true">›</span></button>').join('');
    return '<section class="dispatch-panel dispatch-tank"><header class="dispatch-section-title"><div><h3>'+e(tank.name)+'</h3>'+
      '<p>'+e(tank.org || '')+'</p></div><span class="dispatch-tank-number" aria-hidden="true">'+
      e(tank.name.match(/^Tank (\d+)/i)?.[1] || String(index+1).padStart(2,'0'))+'</span></header>'+rows+
      (shifts.length ? '' : empty('No shifts rostered this week.'))+'</section>';
  }).join('');
  return '<section class="dispatch-fleet"><h2>'+e(title)+'</h2><div class="dispatch-fleet-grid">'+
    (cards||empty('No tanks to show.'))+'</div></section>';
}

function dispatchFleetView() {
  const week = dispatchWeek();
  return '<div class="dispatch-toolbar"><div><h2>Fleet Board</h2><p>Shifts grouped by tank.</p></div><div>'+
    dispatchWeekControls(week)+linkBtn('Open weekly roster','Roster')+'</div></div>'+
    dispatchMetrics(week)+dispatchFleetCards(week, 'Tank schedules');
}

function dispatchSetDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const date = new Date(value+'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) return;
  dispatchDate = value;
  render();
  document.getElementById('dispatch-date')?.focus();
}

function dispatchShiftMinutes(time) {
  const [h, m] = String(time).split(':').map(Number);
  return 60*h+m;
}

function dispatchTimeline() {
  // The existing roster is available to each role. The shift dialog decides which signup actions apply.
  const allShifts = S.shifts.slice().sort(dispatchShiftOrder);
  const date = dispatchDate || allShifts.find(s=>s.date>=rosterGetWeek())?.date || rosterGetWeek();
  const shifts = allShifts.filter(s=>s.date===date);
  const first = Math.min(9, ...shifts.map(s=>Math.floor(dispatchShiftMinutes(s.start)/60)));
  const last = Math.max(17, ...shifts.map(s=>Math.ceil(dispatchShiftMinutes(s.end)/60)));
  const hours = Array.from({length:last-first+1}, (_,i)=>'<span>'+String(first+i).padStart(2,'0')+':00</span>').join('');
  const tanks = S.tanks;
  const duration = (last-first)*60;
  const lanes = tanks.map(tank => {
    const entries = shifts.filter(s=>s.tank===tank.id).map(s => {
      const start = (dispatchShiftMinutes(s.start)-first*60)/duration*100;
      const width = (dispatchShiftMinutes(s.end)-dispatchShiftMinutes(s.start))/duration*100;
      const label = (s.driver?personName(s.driver):'Driver needed')+' · '+s.start+'–'+s.end;
      return '<button type="button" class="dispatch-slot'+(!s.driver?' open-slot':'')+
        '" style="--slot-start:'+start+'%;--slot-width:'+width+'%" onclick="'+e('rosterDetails('+rosterArg(s.id)+')')+
        '" aria-label="'+e(tank.name+' · '+label)+'"><strong>'+e(s.driver?personName(s.driver):'Driver needed')+
        '</strong><small>'+e(s.start+'–'+s.end)+'</small></button>';
    }).join('');
    return '<div class="dispatch-timeline-row"><strong>'+e(tank.name)+'</strong><div class="dispatch-time-lane">'+entries+'</div></div>';
  }).join('');
  const due = S.handovers.filter(h=>dashboardOpenHandover(h)&&String(h.due).slice(0,10)===date);
  const dateField = '<input type="date" id="dispatch-date" aria-label="Timeline date" value="'+e(date)+'" onchange="dispatchSetDate(this.value)">';
  return '<div class="dispatch-toolbar"><div><h2>Shift Timeline</h2><p>Melbourne time · '+e(rosterDay(date))+'</p></div>'+
    '<div><div class="dispatch-week"><button type="button" aria-label="Previous day" onclick="'+
    e('dispatchSetDate('+rosterArg(rosterDate(date,-1))+')')+'">‹</button>'+dateField+
    '<button type="button" aria-label="Next day" onclick="'+e('dispatchSetDate('+rosterArg(rosterDate(date,1))+')')+'">›</button></div>'+
    linkBtn('Open weekly roster','Roster')+'</div></div>'+
    (shifts.length ? '<section class="dispatch-panel dispatch-timeline"><div class="dispatch-time-scroll" role="region" aria-label="Tank shifts by time" tabindex="0">'+
      '<div class="dispatch-time-grid" style="--hour-step:'+100/(last-first)+'%"><div class="dispatch-timeline-row dispatch-time-scale"><strong>Tank</strong>'+
      '<div>'+hours+'</div></div>'+lanes+'</div></div></section>'+
      '<section class="dispatch-mobile-agenda dispatch-panel"><h3>Shifts for '+e(rosterDay(date,true))+'</h3>'+dashboardShiftRows(shifts,true)+'</section>'
      : '<section class="dispatch-panel">'+empty('No shifts rostered on this date.')+'</section>')+
    (due.length ? '<section class="dispatch-panel dispatch-timeline-handover"><h3>Tank handovers</h3>'+due.map(h =>
      uiBtn(tankName(h.tank)+' · '+dvTime(h.due)+' · '+dvPlaceLabel(h),'dashboardHandovers('+rosterArg(h.id)+')')).join('')+'</section>' : '');
}

function dispatchEvening() {
  const week = dispatchWeek();
  const cutoff = S.cutoff||{date:'2026-12-04',time:'16:30'};
  const rows = week.shifts.map(s => '<tr><th scope="row">'+e(tankName(s.tank))+'</th><td>'+e(s.destination||s.pickup||'To be confirmed')+
    '</td><td>'+e(s.driver?personName(s.driver):'Driver needed')+'</td><td>'+e(rosterDay(s.date,true)+' · '+s.start+'–'+s.end)+
    '</td><td>'+uiBtn('View shift','rosterDetails('+rosterArg(s.id)+')')+'</td></tr>').join('');
  return '<div class="dispatch-evening"><div class="dispatch-toolbar"><div><h2>Evening Operations</h2><p>Fleet return · '+
    e(rosterDay(cutoff.date,true))+' at '+e(cutoff.time)+' Melbourne time</p></div><div>'+dispatchWeekControls(week)+
    linkBtn('Open weekly roster','Roster')+'</div></div>'+dispatchMetrics(week)+
    '<div class="dispatch-night-grid"><section class="dispatch-panel"><header class="dispatch-section-title"><h2>Dispatch table</h2></header>'+
    (rows?'<div class="tablewrap" role="region" aria-label="Dispatch table" tabindex="0"><table><thead><tr>'+
      '<th scope="col">Tank</th><th scope="col">Rostered location</th><th scope="col">Driver</th><th scope="col">Shift</th><th scope="col">Details</th>'+
      '</tr></thead><tbody>'+rows+'</tbody></table></div>':empty('No shifts rostered this week.'))+
    '</section>'+dispatchAlerts(week)+'</div></div>';
}
