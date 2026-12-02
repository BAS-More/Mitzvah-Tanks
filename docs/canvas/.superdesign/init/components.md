# Shared components
Vanilla JavaScript, HTML strings and CSS. Native dialog, select and buttons.
## app/core.js — button, field, tag, empty state and dialog


```js
function e(x){return String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function uiBtn(label,handler,variant='secondary'){return '<button type="button" class="'+e(variant)+'" onclick="'+e(handler)+'">'+e(label)+'</button>'}
function field(label,html){return '<label class="field">'+e(label)+html+'</label>'}
function tag(label,tone=''){return '<span class="pill '+e(tone)+'">'+e(label)+'</span>'}
function empty(s){return '<div class="empty">'+e(s)+'</div>'}
function personName(id){return S.people.find(x=>x.id===id)?.name||'Unassigned'}
function tankName(id){return S.tanks.find(x=>x.id===id)?.name||'All tanks'}
const roleNames={admin:'Organiser',assistant:'Assistant',driver:'Driver',bochur:'Bochur'};
function fmtDate(s){const d=new Date(s);return Number.isNaN(+d)?'':d.toLocaleString('en-AU',{timeZone:'Australia/Melbourne',weekday:'short',hour:'2-digit',minute:'2-digit'})}
function toast(msg){const feedback=document.querySelector('#dlg[open] .dialogStatus');if(feedback){feedback.hidden=false;feedback.textContent=String(msg);return}const t=document.querySelector('#toast');t.textContent=String(msg);t.hidden=false;clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>t.hidden=true,4000)}
function dialog(title,body){
 const d=document.querySelector('#dlg'), heading=d.querySelector('h2');
 heading.textContent=title;
 const status=d.querySelector('.dialogStatus');
 status.textContent='';status.hidden=true;
 d.querySelector('.modalBody').innerHTML=body;
 if(d.open)heading.focus();else d.showModal();
}
function closeDialog(){const d=document.querySelector('#dlg');if(d.open)d.close()}
```
## scripts/build.mjs — modal shell


```js
const body='<div id="root"></div><dialog id="dlg" aria-labelledby="dialog-title"><div class="modalHd"><h2 id="dialog-title" tabindex="-1"></h2><button aria-label="Close dialog" onclick="closeDialog()">Close</button></div><p class="dialogStatus" role="alert" hidden></p><div class="modalBody"></div></dialog><div id="toast" role="status" aria-live="polite" class="toast" hidden></div>';
```
