# Organiser overview
- scripts/build.mjs: produces the fieldbook document used by the worker and offline demo
  - app/layout.css: shell, panels, mobile nav and responsive breakpoints
  - app/core.js: role-specific shared render, sidebar, update and dashboard dialogs
    - app/seed.js: fictional sampleState
    - app/crew.js: cbRoleManager/cbTanks visibility and outreach
    - app/roster.js: rosterDetails, rosterArg, rosterMember
    - app/driver.js: dvScope, dvPlaceLabel and handover detail
    - app/ops.js: operational actions
    - app/architecture.html: build reference panel
    - app/assets/qr.js: visitor invite QR
- app/assets/melbourne-map.js: available suburb outline data, not wired into the app
# Main overview render
```js
function dashboard(){
  const operator=cbRoleManager();
  const shifts=dashboardVisibleShifts();
  const tanks=cbTanks();
  const active=S.handovers.filter(dashboardOpenHandover);
  const low=dashboardLowStock();
  const followups=role==='admin'?S.contacts:S.contacts.filter(c=>c.owner===personId);
  const cards=operator?[
    ['Tanks in fleet',tanks.length,'dashboardFleet()','bus'],
    ['Rostered shifts',shifts.length,'dashboardShifts()','Roster'],
    ['Open handovers',active.length,'dashboardHandovers()','Handovers'],
    ['Follow-up requests',followups.length,"go('Connections')",'Connections']
  ]:[
    ['My shifts',shifts.length,'dashboardShifts()','Roster'],
    ['Assigned tanks',tanks.length,'dashboardFleet()','bus'],
    ['Stock alerts',low.length,'dashboardStockAlerts()','Stock'],
    role==='driver'?['Open handovers',active.length,'dashboardHandovers()','Handovers']:
      ['My follow-ups',followups.length,"go('Connections')",'Connections']
  ];
  const metrics=cards.map(([label,count,action,icon])=>
    '<button type="button" class="metric" onclick="'+e(action)+'"><span class="metricIcon">'+ico(icon)+'</span>'+
    '<strong>'+count+'</strong><span class="metricLabel">'+e(label)+'</span></button>').join('');
  const assignments=tanks.map(t=>{
    const shift=shifts.find(s=>s.tank===t.id);
    const action=shift?"go('Roster');rosterDetails("+rosterArg(shift.id)+")":'dashboardTank('+rosterArg(t.id)+')';
    return '<div class="routeRow"><span class="routeIcon">'+ico('bus')+'</span><div><strong>'+e(t.name)+
      '</strong><p class="muted">'+e(shift?.destination||t.org)+' · '+e(shift?personName(shift.driver):'Driver open')+
      '</p></div>'+uiBtn(shift?'View shift':'View tank',action)+'</div>';
  }).join('');
  const stockAlerts=low.map(i=>'<div class="routeRow"><span class="routeIcon alertIcon">'+ico('Stock')+
    '</span><div><strong>'+e(i.name)+' running low</strong><p class="muted">'+e(tankName(i.tank))+' · '+
    e(i.qty)+' '+e(i.unit)+' remaining</p></div>'+uiBtn('Stock','dashboardOpenStock('+rosterArg(i.tank)+')')+'</div>').join('');
  const keyAlerts=active.slice(0,2).map(h=>'<div class="routeRow"><span class="routeIcon alertIcon">'+ico('Handovers')+
    '</span><div><strong>Keys to '+e(personName(h.to))+'</strong><p class="muted">'+e(tankName(h.tank))+
    ' · '+e(dvPlaceLabel(h))+'</p></div>'+uiBtn('Review','dashboardHandovers('+rosterArg(h.id)+')')+'</div>').join('');
  const updates=operator?'<section class="panel"><h2>Activity timeline</h2><div class="feed">'+S.log.slice(0,6)
    .map(x=>'<div><p>'+e(x.text)+'</p><small>'+e(fmtDate(x.at))+'</small></div>').join('')+'</div></section>':'';
  return `<section class="summaryHero"><div><h2>${operator?'Fleet overview':'My shift overview'}</h2>
    <p>${operator?'Review tank assignments, handovers and open work.':'Review your shifts and assigned tanks.'}</p></div>
    ${uiBtn('Open weekly roster',"go('Roster')",'heroaction')}</section>
    <div class="metrics">${metrics}</div>
    <div class="grid2 dashboard-panels"><section class="panel"><h2>${operator?'Tank assignments':'My assignments'}</h2>
    ${assignments||empty('No assignments yet. Use the roster to see openings.')}</section>
    <section class="panel"><h2>Needs attention</h2>${stockAlerts+keyAlerts||empty('No stock or handover alerts.')}</section></div>
    ${intro()}${document.getElementById('hosted-review')?.innerHTML||''}
    ${role==='admin'?fieldbookCutoffPanel():''}${updates}`;
}
```

