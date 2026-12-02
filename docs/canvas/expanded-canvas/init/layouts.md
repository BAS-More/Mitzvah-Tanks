# App shell
app/core.js renders a desktop sidebar and top bar with workspace, save status and role selector. On narrow screens a labelled native section selector replaces the sidebar.
## Navigation and branding
```js
const navMap={admin:['Overview','Roster','Handovers','Drivers','Stock','Mivtzoim','Connections','Operations','Expenses','Messages','Architecture'],assistant:['Overview','Roster','Handovers','Drivers','Stock','Connections','Operations','Expenses','Messages','Architecture'],driver:['Overview','Roster','Handovers','Drivers','Stock','Expenses','Messages','Architecture'],bochur:['Overview','Roster','Mivtzoim','Stock','Connections','Expenses','Messages','Architecture']};
const short={Drivers:'Driver profiles',Roster:'Weekly roster',Connections:'Let’s connect',Stock:'Tank stock',Operations:'Tasks & issues',Handovers:'Key handovers',Expenses:'Expenses',Architecture:'Build notes',Mivtzoim:'Mivtzoim',Messages:'Crew messages',Overview:'Overview'};
function go(t){if(!navMap[role].includes(t))return;tab=t;closeDialog();render();window.scrollTo(0,0)}
function choosePerson(id){const p=S.people.find(v=>v.id===id);if(!p)return;personId=id;role=p.role;try{sessionStorage.setItem(whoKey,id)}catch{}if(!navMap[role].includes(tab)||tab==='Overview')tab='Overview';render();window.scrollTo(0,0)}
function brand(){return '<div class="brand"><span class="brandmark">'+ico('bus')+'</span><span>Mitzvah Tank<small>Melbourne</small></span></div>'}
function linkBtn(label,t){return uiBtn(label,"go('"+t+"')")}
function intro(){return '<div class="panel"><div class="sectionhead"><h2>Try a complete handover</h2>'+tag('Guided demo','blue')+'</div><p>Switch views with the name selector. Daniel hands over Tank 01 to Eli. Mendel records outreach and invites someone to connect. Return as organiser to review the results.</p><div class="actions">'+uiBtn('Open driver handover',"choosePerson('d1');go('Handovers')",'primary')+uiBtn('Try a bochur’s shift',"choosePerson('b1');go('Mivtzoim')")+'</div></div>'}
```

## Complete shared layout renderer
```js
function render(){
const root=document.querySelector('#root');if(!loaded){root.innerHTML='<main class="visitor">'+brand()+'<p>Opening the sample workspace…</p></main>';return}
if(location.hash.startsWith('#visit=')){let token=location.hash.slice(7);root.innerHTML='<main class="visitor">'+brand()+viewVisitor(token)+'<div class="footerline"><span>Prototype · sample details only</span>'+uiBtn('Return to workspace',"location.hash=''")+'</div></main>';return}
const tabs=navMap[role];if(!tabs.includes(tab))tab='Overview';
const groups=[
  ['Operations',['Overview','Roster','Handovers','Drivers','Stock']],
  ['Outreach',['Mivtzoim','Connections']],
  ['Team',['Operations','Expenses','Messages']],
  ['Reference',['Architecture']]
];
const nav=groups.map(([label,keys])=>{
  const entries=keys.filter(t=>tabs.includes(t)).map(t=>'<button type="button" class="'+(t===tab?'active':'')+
    '" '+(t===tab?'aria-current="page"':'')+' onclick="go('+e(rosterArg(t))+')">'+ico(t)+e(short[t])+'</button>');
  return entries.length?'<div class="navGroup"><span class="navLabel">'+e(label)+'</span>'+entries.join('')+'</div>':'';
}).join('');
const opts=['admin','assistant','driver','bochur'].map(r=>'<optgroup label="'+roleNames[r]+'">'+S.people.filter(p=>p.role===r).map(p=>'<option '+(p.id===personId?'selected ':'')+'value="'+e(p.id)+'">'+e(roleNames[r]+' · '+p.name)+'</option>').join('')+'</optgroup>').join('');
root.innerHTML='<a class="skip" href="#main">Skip to content</a><div class="shell"><aside class="side">'+brand()+'<nav class="nav" aria-label="Sections">'+nav+'</nav><div class="sidefoot">Melbourne · Victoria<br>Sample workspace</div></aside><div class="main"><header class="top"><div class="workspaceMark"><b>Mitzvah Tank Melbourne</b><span class="saveState" id="saveLabel" role="status">'+e(savedLabel)+'</span></div><div class="identity"><label for="persona">Preview as</label><select id="persona" aria-label="Preview role and person" onchange="choosePerson(this.value)">'+opts+'</select></div></header><div class="mobileNav"><select aria-label="Choose section" onchange="go(this.value)">'+tabs.map(t=>'<option value="'+t+'" '+(t===tab?'selected':'')+'>'+e(short[t])+'</option>').join('')+'</select></div><main class="page" id="main"><div class="pageheader"><span class="kicker">'+e(roleNames[role])+' workspace</span><h1>'+e(tab==='Overview'?'Run dashboard':short[tab])+'</h1></div>'+renderer()+'<div class="footerline"><span>Prototype · fictional sample data only</span>'+(location.protocol==='file:'?'':'<a href="/fieldbook.html" download>Download offline demo</a>')+uiBtn('Reset sample data','confirmReset()','linkbtn')+'</div></main></div></div>';
}
```

