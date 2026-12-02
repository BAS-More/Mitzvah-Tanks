import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const logo = 'https://vgbujcuwptvheqijyjbe.supabase.co/storage/v1/object/public/hmac-uploads/projects/4376f6c2-d6a5-494a-81fe-009ec2eb6469/brand-assets/app-assets-brandmark.svg/brandmark.svg';
const sources = ['seed', 'core', 'roster', 'driver', 'crew', 'ops']
  .map(name => readFileSync('app/' + name + '.js', 'utf8')).join('\n;\n');
const css = readFileSync('app/layout.css', 'utf8');
const output = {};
const code = `loaded=true;savedLabel='Sample workspace';render();output.state=S;
output.tanks=S.tanks.map(t=>({id:t.id,name:t.name,shifts:dashboardVisibleShifts().filter(s=>s.tank===t.id).map(s=>({id:s.id,day:rosterDay(s.date,true),start:s.start,end:s.end,driver:personName(s.driver),location:s.destination,pickup:s.pickup,returnTo:s.returnTo}))}));`;
const root = {};
vm.runInNewContext(sources + '\n' + code, {
  output, addEventListener: () => {}, document: { querySelector: () => root, getElementById: () => null },
  location: { hash:'', protocol:'file:' }
});
const brand = '<img class="draft-logo" src="'+logo+'" width="39" height="39" alt="">';
let baseline = root.innerHTML.replace(/<span class="brandmark">.*?<\/svg><\/span>/s, brand);
baseline = baseline.replace('href="#main"','id="skip-content" href="#main"');
const contrast = '.draft-logo{display:block;flex:none;border-radius:10px;background:#a8caff}';
function documentFor(title,body,extra=''){
  return '<!DOCTYPE html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>'+css+'\n'+contrast+extra+'</style></head><body><div id="draft">'+body+'</div></body></html>';
}
writeFileSync('.superdesign/tmp/current-dashboard.html', documentFor('Mitzvah Tank Melbourne · current dashboard',baseline));
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const directions = place => 'https://www.google.com/maps/dir/?api=1&amp;travelmode=driving&amp;destination='+encodeURIComponent(place);
const tankRows = output.tanks.map(t=>{
  const s=t.shifts[0];
  const open = s.driver === 'Unassigned';
  return `<button class="tank-row" type="button" onclick="showPanel('${t.id}')"><span><strong>${escape(t.name)}</strong><small>${escape(s.location)}</small></span><span><strong>${escape(s.driver)}</strong><small>${escape(s.day)} · ${s.start}–${s.end}</small></span><span class="pill ${open?'warn':''}">${open?'Needs driver':'Driver assigned'}</span><span class="tank-action">View tank</span></button>`;
}).join('');
const metrics=[['fleet','3','Tanks in fleet'],['shifts','4','Rostered shifts'],['handover','1','Open handovers'],['followups','0','Follow-up requests']].map(([id,count,label])=>`<button type="button" class="metric" onclick="showPanel('${id}')"><strong>${count}</strong><span class="metricLabel">${label}</span></button>`).join('');
const alerts=[
  ['s4','Driver needed','Tank 03 · Bayside'],
  ['handover','Key handover pending','Tank 01 · Caulfield'],
  ['doughnuts','Doughnuts running low','Tank 01 · Caulfield'],
  ['speaker','Check portable speaker stock','Tank 03 · Bayside']
].map(([id,label,detail])=>`<button type="button" class="alert-row" onclick="showPanel('${id}')"><span><strong>${label}</strong><small>${detail}</small></span><span aria-hidden="true">›</span></button>`).join('');
const panels = {};
const action=(id,label)=>`<button type="button" onclick="showPanel('${id}')">${escape(label)}</button>`;
panels.fleet=['Tanks in fleet',output.tanks.map(t=>action(t.id,t.name)).join('')];
const allShifts = output.tanks.flatMap(t=>t.shifts.map(s=>({...s,tank:t.name})));
panels.shifts=['Rostered shifts',allShifts.map(s=>action(s.id,s.tank+' · '+s.day+' · '+s.start)).join('')];
for (const tank of output.tanks) {
  panels[tank.id]=[tank.name,'<p>Rostered locations</p>'+tank.shifts.map(s=>`<article class="card"><strong>${escape(s.location)}</strong><p>${escape(s.day)} · ${s.start}–${s.end} · ${escape(s.driver)}</p><div class="actions">${action(s.id,'View shift')}<a id="directions-${s.id}" class="btn" href="${directions(s.location)}">Directions</a></div></article>`).join('')+action('fleet','Back to tanks')];
}
for (const s of allShifts) {
  panels[s.id]=[s.tank+' · Shift details',`<p><strong>${escape(s.day)} · ${s.start}–${s.end}</strong></p><p>Driver · ${escape(s.driver)}</p><p>Pickup · ${escape(s.pickup)}</p><p>Destination · ${escape(s.location)}</p><p>Return by ${s.end} · ${escape(s.returnTo)}</p>`];
}
panels.handover=['Open handovers','<p><strong>Tank 01 · Caulfield</strong></p><p>Daniel Stein to Eli Rosen</p><p>Thursday, 3 December · 14:00 · Caulfield Park</p><p>Awaiting key release</p>'];
panels.followups=['Follow-up requests','<p>No follow-up requests yet.</p>'];
panels.doughnuts=['Doughnuts · Tank 01','<p>7 pieces on board · low-stock threshold 12.</p>'];
panels.speaker=['Portable speaker · Tank 03','<p>1 on board · check spare speaker cable.</p>'];
const dashboard = `<div class="pageheader redesign-title"><div><h1>Run dashboard</h1></div><button class="primary" type="button" onclick="showPanel('shifts')">Open weekly roster</button></div><div class="metrics">${metrics}</div><div class="dashboard-columns"><section class="panel"><div class="sectionhead"><h2>Tank assignments</h2><span class="muted">Rostered locations</span></div>${tankRows}</section><section class="panel"><h2>Needs attention</h2>${alerts}</section></div><div class="grid2"><section class="panel"><h2>Fleet return deadline</h2><p>Friday, 4 December · 16:30 Melbourne time</p><p class="muted">All rostered shifts finish before the cutoff.</p></section><section class="panel"><h2>Recent activity</h2><p>Weekly roster prepared for Melbourne.</p></section></div><div class="footerline"><span>Fictional sample data</span><a id="guided-tour" href="https://mitzvahtankmel.avi770771415.chatgpt.site/tour">Guided walkthrough</a></div>`;
panels.stock=['Tank stock',action('doughnuts','Tank 01 · Doughnuts')+action('speaker','Tank 03 · Portable speaker')];
panels.prototype=['Open the workspace','<p>This preview covers the organiser dashboard. For other sample workflows, open the current workspace.</p><a id="prototype-link" href="https://mitzvahtankmel.avi770771415.chatgpt.site/">Open Mitzvah Tank Melbourne</a>'];
const modal = `<dialog id="draft-dialog" aria-labelledby="draft-dialog-title"><div class="modalHd"><h2 id="draft-dialog-title" tabindex="-1"></h2><button type="button" onclick="document.getElementById('draft-dialog').close()">Close</button></div><div class="modalBody stack" id="draft-dialog-body"></div></dialog><script>const panels=${JSON.stringify(panels)};function go(tab){if(tab==='Overview'){window.scrollTo(0,0);return;}showPanel(({Roster:'shifts',Handovers:'handover',Connections:'followups',Stock:'stock'})[tab] || 'prototype');};function showPanel(id){const [title,body]=panels[id];const dialog=document.getElementById('draft-dialog');const heading=document.getElementById('draft-dialog-title');heading.textContent=title;document.getElementById('draft-dialog-body').innerHTML=body;if(!dialog.open)dialog.showModal();heading.focus();}</script>`;
const designCss = `
.redesign-title{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:22px}
.redesign-title h1{font-size:clamp(1.9rem,3.4vw,2.75rem)}
.metrics .metric{min-height:87px;box-shadow:none;gap:3px}
.metrics .metric strong{font-size:1.7rem}
.dashboard-columns{display:grid;grid-template-columns:minmax(0,1.75fr) minmax(0,1fr);gap:14px;align-items:start}
.tank-row,.alert-row{width:100%;text-align:left;border:0;border-radius:0;border-top:1px solid var(--line);padding:.95rem 0;background:transparent;min-width:0}
.tank-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto auto;gap:10px;align-items:center}
.tank-row:hover,.alert-row:hover{background:var(--soft)}
.tank-row small,.alert-row small{display:block;margin-top:3px;font-weight:450;overflow-wrap:anywhere}
.tank-action{color:var(--blue);white-space:nowrap}
.alert-row{display:flex;justify-content:space-between;gap:12px;align-items:center}
@media(max-width:1080px){.tank-row{grid-template-columns:repeat(2,minmax(0,1fr))}.tank-row .pill{justify-self:start}.tank-action{justify-self:end}}
@media(max-width:980px){.dashboard-columns{grid-template-columns:1fr}}
@media(max-width:490px){.redesign-title{align-items:flex-start;flex-direction:column}.redesign-title button{min-height:44px}}
`;
const mainStart=baseline.indexOf('<main class="page"');
const shell=baseline.slice(0,mainStart)
  .replace(/<div class="identity">.*?<\/select><\/div>/s, '<span class="pill">Organiser preview</span>');
const newUI=shell+'<main class="page" id="main">'+dashboard+'</main></div></div>'+modal;
writeFileSync('.superdesign/tmp/redesigned-dashboard.html',documentFor('Mitzvah Tank Melbourne · organiser dashboard design',newUI,designCss));
