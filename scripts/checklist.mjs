const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
function inline(value) {
  return escape(value).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
}

export function reviewChecklist(markdown) {
  const sections=[];
  const intro=[];
  const ids=new Set();
  let title='', current;
  for(const raw of markdown.split(/\r?\n/)) {
    const line=raw.trim();
    if(!line) continue;
    if(line.startsWith('# ')){title=line.slice(2);continue;}
    if(line.startsWith('## ')){current={name:line.slice(3),items:[],notes:[],route:[]};sections.push(current);continue;}
    if(line.startsWith('- [ ]')) {
      const m=/^- \[ \] \*\*(\d+) · (Working|Partial|Simulated|Planned) · (.+?)\*\*\s*(.*)$/.exec(line);
      if(!m||!current||ids.has(m[1]))throw Error('Invalid checklist item or duplicate ID: '+line);
      const [,id,status,name,detail]=m;ids.add(id);
      current.items.push({id,status,name:name.replace(/\.$/,''),detail});continue;
    }
    if(/^\d+\. /.test(line)&&current){current.route.push(line.replace(/^\d+\. /,''));continue;}
    (current?current.notes:intro).push(line);
  }
  if(!title||!ids.size)throw Error('Checklist title or rows are missing');
  // Retain existing browser ticks when a new item is added. Item IDs stay stable.
  const storageKey='fieldbook-acceptance-2b3cd6b0cb2e';
  const index=sections.map((s,i)=>`<a href="#group-${i+1}">${escape(s.name)}</a>`).join('');
  const content=sections.map((s,i)=>`<section id="group-${i+1}" aria-labelledby="heading-${i+1}"><h2 id="heading-${i+1}">${escape(s.name)}</h2>${s.notes.map(x=>`<p>${inline(x)}</p>`).join('')}${s.items.map(x=>`<article class="row"><input type="checkbox" id="accept-${x.id}" data-item="${x.id}" aria-describedby="detail-${x.id}"><div><label for="accept-${x.id}"><span class="num">${x.id}</span> ${escape(x.name)} <span class="chip" data-status="${x.status}">${x.status}</span></label><p id="detail-${x.id}">${inline(x.detail)}</p></div></article>`).join('')}${s.route.length?`<ol>${s.route.map(x=>`<li>${inline(x)}</li>`).join('')}</ol>`:''}</section>`).join('');
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Acceptance checklist · Mitzvah Tank Melbourne</title><style>
  *{box-sizing:border-box}html{scroll-padding-top:1rem}body{margin:0;background:#f3f6fb;color:#172b46;font:16px/1.5 'Segoe UI',Arial,sans-serif}header{background:#122541;color:white;padding:.8rem max(1rem,calc((100% - 940px)/2));display:flex;flex-wrap:wrap;gap:1.2rem;align-items:center}header strong{margin-right:auto}header a{color:#e2edff}a{color:#214fbb}a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #c98219;outline-offset:3px}main{max-width:980px;margin:auto;padding:20px 16px 52px}h1{font-size:clamp(1.55rem,4vw,2.3rem);line-height:1.12;letter-spacing:-.035em;margin:2px 0 12px}header,details,section,.progress{border-radius:0}section,.progress,details{background:white;border:1px solid #d4e0f1;border-radius:12px;padding:14px 18px;margin:14px 0}h2{font-size:1.18rem;margin:0 0 12px}.row{display:flex;gap:12px;align-items:flex-start;border-top:1px solid #e2ebf9;padding:13px 0}.row:last-child{padding-bottom:2px}input{accent-color:#214fbb;width:23px;height:23px;flex:0 0 auto;cursor:pointer}label{font-weight:700;cursor:pointer}p{margin:5px 0 12px}.row p{color:#36517b;margin:3px 0}.num{font-size:.85em;color:#536684}.chip{display:inline-block;vertical-align:middle;border:1px solid #aebfd9;padding:1px 8px;border-radius:20px;font-size:.72rem;line-height:1.5;background:#e9f1ff;color:#254a8b}.chip[data-status=Partial]{background:#fff1d5;color:#704c13;border-color:#debe7b}.chip[data-status=Planned],.chip[data-status=Simulated]{background:#eeeeef;color:#454d50;border-color:#bec3c3}.progress strong,.progress small{display:block}.progress small{color:#52637a}progress{width:100%;height:12px;accent-color:#2d63c7}details summary{cursor:pointer;font-weight:650}details nav{margin:.6rem 0;display:flex;flex-wrap:wrap;gap:.4rem 1rem}li{margin:.55rem 0}code{overflow-wrap:anywhere}@media(max-width:600px){main{padding:15px 12px 35px}section,details,.progress{padding:11px 12px}header{gap:.4rem .9rem}header strong{width:100%}}@media print{header,details{display:none}body{background:white}.row{break-inside:avoid}section{border:0}}
  </style></head><body><header><strong>Mitzvah Tank Melbourne</strong><a href="/">Back to workspace</a><a href="/tour">Guided tour</a></header><main><h1>${escape(title)}</h1>${intro.map(x=>`<p>${inline(x)}</p>`).join('')}<div class="progress"><strong id="count" aria-live="polite">0 of ${ids.size} items accepted</strong><progress id="meter" value="0" max="${ids.size}" aria-label="Acceptance progress"></progress><small id="storage-note">Your ticks are saved in this browser for this version of the checklist.</small></div><details><summary>Jump to a section</summary><nav aria-label="Checklist sections">${index}</nav></details>${content}</main><script>
  (function(){const key=${JSON.stringify(storageKey)}, boxes=Array.from(document.querySelectorAll('[data-item]'));let storageOK=true;try{const accepted=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(accepted))boxes.forEach(x=>{x.checked=accepted.includes(x.dataset.item);});}catch{storageOK=false;}const refresh=()=>{const checked=boxes.filter(x=>x.checked);document.getElementById('count').textContent=checked.length+' of '+boxes.length+' items accepted';document.getElementById('meter').value=checked.length;if(!storageOK)document.getElementById('storage-note').textContent='Browser storage is unavailable. Your ticks last until this page closes.';return checked.map(x=>x.dataset.item);};refresh();boxes.forEach(b=>b.addEventListener('change',()=>{const next=refresh();try{localStorage.setItem(key,JSON.stringify(next));}catch{storageOK=false;refresh();}}));})();
  </script></body></html>`;
}
