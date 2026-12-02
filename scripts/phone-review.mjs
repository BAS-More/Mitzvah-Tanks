import {readFile} from 'node:fs/promises';

const framePolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const positions = [
  {id:'admin', title:'Admin'},
  {id:'assistant', title:'Organiser'},
  {id:'driver', title:'Driver'},
  {id:'bochur', title:'Bochur'}
];

// The app runs in a sandbox with an opaque origin. Preview settings and payment
// preferences are kept in this frame and disappear when the review is reloaded.
const practiceStorage = `
for (const name of ['localStorage','sessionStorage']) {
  const values = new Map();
  Object.defineProperty(window,name,{value:{
    getItem(key){return values.get(String(key))??null},
    setItem(key,value){values.set(String(key),String(value))},
    removeItem(key){values.delete(String(key))},
    clear(){values.clear()}
  }});
}
`;
const phoneBridge = `
rbGuidePreference = async (person,save)=>save||S.practiceRepaymentProfiles?.[person]||null;
const phoneOriginalRender = render;
render = function(){
  phoneOriginalRender();
  parent.postMessage({type:'phone-position',person:personId,role},'*');
};
const phonePeople = S.people.map(({id,name,role})=>({id,name,role}));
tourPort('phone-directory',{people:phonePeople});
`;

export async function phoneReview(portable) {
  const marker='\nboot();</script>';
  if (!portable.includes(marker)) throw Error('Phone view could not locate the Fieldbook bootstrap.');
  const [practiceFrame,qr,mobileInstallScript]=await Promise.all([
    readFile(new URL('./tour/practice-frame.js',import.meta.url),'utf8'),
    readFile(new URL('../app/assets/qr.js',import.meta.url),'utf8'),
    readFile(new URL('../app/mobile-install.js',import.meta.url),'utf8')
  ]);
  const sandboxHead='<head><meta http-equiv="Content-Security-Policy" content="'+framePolicy+'"><script>'+practiceStorage+'</script>';
  const frame=portable.replace('<head>',()=>sandboxHead)
    .replace('</head>','<style>.identity:has(#persona){display:none}</style></head>')
    .replace(marker,()=>'\n'+practiceFrame+'\n'+phoneBridge+'\n</script>');
  const frame64=Buffer.from(frame,'utf8').toString('base64');
  const buttons=positions.map(({id,title})=>'<button type="button" data-role="'+id+'" aria-pressed="'+(id==='driver')+'">'+title+'</button>').join('');
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#142745"><link rel="manifest" href="/manifest.json" crossorigin="use-credentials"><link rel="apple-touch-icon" href="/icon-192.png"><link rel="icon" href="/icon-192.png"><title>Phone preview · Mitzvah Tanks</title>
<style>
*{box-sizing:border-box}html,body{margin:0;min-height:100%;color:#182c47;background:#f1f5fa;font:16px/1.45 system-ui,sans-serif}button,select,a{touch-action:manipulation}button,select{font:inherit}a{color:#164cab}button:focus-visible,select:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #ed9b36;outline-offset:2px}[hidden]{display:none!important}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;background:#142745;color:white;padding:12px max(18px,calc((100vw - 920px)/2));min-height:56px}header strong{font-size:1.08rem}header a{color:white;text-underline-offset:3px}header .phone-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:5px 14px}header [data-install-app]{border:1px solid #b9cff4;border-radius:7px;background:#f5f8ff;color:#173b74;padding:5px 10px;min-height:42px;font-weight:650;cursor:pointer}
main{display:grid;grid-template-columns:minmax(190px,280px) minmax(0,414px);align-items:start;justify-content:center;gap:clamp(24px,6vw,72px);padding:24px 18px}.panel{display:grid;gap:18px;padding-top:6px}.panel h1{font-size:clamp(1.5rem,3vw,2rem);line-height:1.12;margin:0}.panel p{margin:0;color:#4e6078}.roles{display:grid;grid-template-columns:1fr 1fr;gap:8px}.roles button,select{background:white;color:#1b3554;border:1px solid #9aacc2;border-radius:8px;min-height:44px}.roles button{font-weight:650;cursor:pointer}.roles button[aria-pressed="true"]{color:white;border-color:#234fad;background:#234fad}.pick{display:grid;gap:5px;font-weight:650}.pick select{padding:5px 8px;width:100%}details{font-size:.95rem}summary{cursor:pointer;padding:6px 0;font-weight:650;color:#1c4b92}.qr{margin:10px 0}.qr svg{display:block;width:144px;height:144px}.qr-link{overflow-wrap:anywhere}.status{font-size:.88rem}.device{background:white;border:5px solid #1c2f47;border-radius:22px;overflow:hidden;box-shadow:0 14px 32px #172e4a25;width:100%}.device iframe{display:block;border:0;height:calc(100vh - 120px);height:calc(100dvh - 120px);min-height:460px;width:100%;background:white}
@media(max-width:650px){html,body{height:100%}body{display:flex;flex-direction:column}header{padding:8px 14px;min-height:42px}header strong{font-size:.94rem}main{display:flex;flex-direction:column;padding:0;gap:0;flex:1;min-height:0}.panel{display:block;padding:8px 14px;width:100%;background:#f1f5fa;border-bottom:1px solid #c4cfdc}.panel h1,.roles,.description,.phone-link{display:none}.pick{display:flex;align-items:center;gap:10px}.pick select{min-width:0;width:auto;flex:1}.status{margin-top:4px!important}.device{border:none;border-radius:0;box-shadow:none;flex:1;min-height:0;display:flex}.device iframe{height:100%;min-height:0;flex:1}}
</style></head><body>
<header><strong>Mitzvah Tanks · Phone preview</strong><div class="phone-actions"><span id="install"></span><a href="/">Back to account</a></div></header>
<main><section class="panel" aria-label="Phone preview controls"><h1>Phone preview</h1><p class="description">Try each position with the sample roster. Changes stay in this preview until you reload.</p>
<div class="roles" role="group" aria-label="Preview position">${buttons}</div>
<label class="pick" for="participant">Participant<select id="participant" disabled><option>Opening practice roster…</option></select></label>
<p class="status" id="status" role="status">Opening the practice workspace…</p>
<details class="phone-link" id="phoneLink" hidden><summary>Open on my phone</summary><div class="qr" id="qr"></div><p>Scan with your phone camera and sign in if prompted.</p><a class="qr-link" id="permalink">Open this phone preview</a></details></section>
<section class="device" aria-label="Interactive phone"><iframe title="Interactive Mitzvah Tanks phone" id="device" referrerpolicy="no-referrer" sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups"></iframe></section></main>
<noscript>This interactive preview needs JavaScript.</noscript>
<script type="application/octet-stream" id="frame">${frame64}</script><script>${qr.replace(/<\/script/gi,'<\\/script')}</script>
<script>${mobileInstallScript.replace(/<\/script/gi,'<\\/script')}</script>
<script>
const installEntry=document.getElementById('install');
installEntry.innerHTML=mobileInstallButton();
if(window.top!==window.self&&!window.matchMedia('(display-mode: standalone)').matches&&navigator.standalone!==true){
  installEntry.innerHTML='<a href="/phones" target="_blank" rel="noopener">Open to install</a>';
}
if(window.top===window.self&&window.isSecureContext&&'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
const roles=${JSON.stringify(positions)};
const frame=document.getElementById('device'),picker=document.getElementById('participant'),statusLine=document.getElementById('status');
const remembered=new Map();
let people=[],selectedRole='driver',selectedId='',ready=false,sequence=0;
function roleFromHash(){
  const tag=location.hash.slice(1).toLowerCase();
  return roles.find(role=>role.id===tag||role.title.toLowerCase()===tag)?.id||'driver';
}
function showSelection(id){
  const person=people.find(p=>p.id===id);
  if(!person)return;
  selectedId=person.id;selectedRole=person.role;remembered.set(person.role,person.id);picker.value=id;
  for(const button of document.querySelectorAll('[data-role]'))button.setAttribute('aria-pressed',String(button.dataset.role===person.role));
  const role=roles.find(r=>r.id===person.role);
  if(location.protocol==='https:'||location.protocol==='http:'){
    const url=new URL('/phones',location.origin);url.hash=role.title.toLowerCase();
    const link=document.getElementById('permalink');
    if(link.href!==url.href){link.href=url.href;document.getElementById('qr').innerHTML=qrImage(url.href);}
    document.getElementById('phoneLink').hidden=false;
  }
}
function activate(id){
  if(!ready||!people.some(person=>person.id===id))return;
  showSelection(id);
  statusLine.textContent='Opening '+roles.find(r=>r.id===selectedRole).title+' home…';statusLine.hidden=false;
  frame.contentWindow.postMessage({type:'tour-step',person:id,page:'Overview',seq:++sequence,visitor:false,hostURL:location.protocol==='https:'||location.protocol==='http:'?new URL('/tour',location.href).href:''},'*');
}
function chooseRole(key){activate(remembered.get(key)||people.find(p=>p.role===key)?.id);}
for(const button of document.querySelectorAll('[data-role]'))button.onclick=()=>chooseRole(button.dataset.role);
picker.onchange=()=>activate(picker.value);
window.addEventListener('hashchange',()=>chooseRole(roleFromHash()));
window.addEventListener('message',event=>{
  if(event.source!==frame.contentWindow||event.origin!=='null')return;
  const data=event.data||{};
  if(data.type==='phone-directory'&&!people.length){
    people=data.people.filter(person=>roles.some(role=>role.id===person.role));
    picker.replaceChildren();
    for(const role of roles){
      const group=document.createElement('optgroup');group.label=role.title;
      for(const person of people.filter(p=>p.role===role.id))group.append(new Option(role.title+' · '+person.name,person.id));
      picker.append(group);
    }
    picker.disabled=!people.length;ready=true;chooseRole(roleFromHash());
  }else if(data.type==='phone-position'&&ready){
    showSelection(data.person);
  }else if(data.type==='tour-view'&&data.seq===sequence){
    statusLine.textContent='';statusLine.hidden=true;
  }else if(data.type==='tour-fault'&&data.seq===sequence){
    statusLine.textContent='The practice workspace could not open this position. Reload to try again.';statusLine.hidden=false;
  }
});
setTimeout(()=>{if(!ready)statusLine.textContent='The phone preview could not start. Reload to try again.';},12000);
const bytes=Uint8Array.from(atob(document.getElementById('frame').textContent),c=>c.charCodeAt(0));
frame.srcdoc=new TextDecoder().decode(bytes);
</script></body></html>`;
}
