// Store only opted-in shift summaries. Unlocked data and keys live in this page’s memory.
const fieldOffline = (() => {
  const enc = new TextEncoder();
  let unlocked = null, lockTimer, connection = null, serial = Promise.resolve(), epoch = 0;
  const locks = typeof BroadcastChannel==='function' ? new BroadcastChannel('field-private-cards-lock') : null;
  if(locks)locks.onmessage = () => lock();
  const text = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  // Contacts come from GET /api/account/contacts ({contacts:[{kind,value,verified}]}, own rows only; A1 in
  // account-sign-in.js). Only contacts verified when saving can unlock the copy. If the read fails nothing is saved.
  async function verifiedContacts() {
    let reply;
    try { reply = await api('/api/account/contacts'); } catch { reply = null; }
    const list = reply?.status === 200 && Array.isArray(reply.value?.contacts) ? reply.value.contacts : [];
    const values = list.filter(c => c && typeof c.value === 'string' && c.verified === true).map(c => c.value);
    if (!values.length) throw Error('Could not read your verified contacts, so nothing was saved. Try again.');
    return values;
  }
  const shown = value => /^[0-9]+$/.test(value) ? '+' + value : value;
  // One form for what a person types: emails lower-case; phones as the stored 614... digits (04 and +61 forms agree).
  function loginKey(value) {
    const t = String(value ?? '').trim();
    if (t.includes('@')) return t.toLowerCase();
    const plus = t.startsWith('+'), d = (plus ? t.slice(1) : t).replace(/[\s().-]/g, '');
    if (!/^[0-9]+$/.test(d)) return t.toLowerCase();
    if (!plus && /^04[0-9]{8}$/.test(d)) return '61' + d.slice(1);
    return /^610[0-9]{9}$/.test(d) ? '61' + d.slice(3) : d;
  }
  const announce = msg => {const el=document.querySelector('#offline-message');if(el)el.textContent=msg;};
  const b64 = bytes => btoa(Array.from(new Uint8Array(bytes), b=>String.fromCharCode(b)).join(''));
  const bytes = value => Uint8Array.from(atob(value), c=>c.charCodeAt(0));
  async function slot(login) { return b64(await crypto.subtle.digest('SHA-256',enc.encode('field-offline-v1|'+loginKey(login)))); }
  async function derive(passphrase, salt) {
    const key = await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations:600000},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function seal(key, value) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    return {iv:b64(iv), data:b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(value))))};
  }
  async function open(key, record) {
    try {return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(record.iv)},key,bytes(record.data))));}
    catch {throw Error('Unable to unlock this device copy. Check the account and its device passphrase.');}
  }
  function database() {
    if (!connection) connection=new Promise((resolve,reject)=>{
      const req=indexedDB.open('mitzvah-private-shift-cards',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('vaults');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    return connection;
  }
  async function read(id) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const req=db.transaction('vaults').objectStore('vaults').get(id);
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
  }
  // The vault sits under one slot. Each other verified contact gets an alias slot holding only the
  // primary slot's hash, so either contact finds it and no contact value is stored in the clear.
  // A slot is a vault ({salt,...}), an alias ({alias}) or empty. An alias must point straight at a vault: a
  // missing target, a chain or a loop counts as "no saved copy", never followed further.
  async function findVault(ids) {
    for (const id of ids) {
      const record = await read(id);
      if (!record) continue;
      if (record.alias) {
        const target = await read(record.alias);
        if (target && !target.alias && target.salt) return {id: record.alias, record: target};
      } else if (record.salt) return {id, record};
    }
    return null;
  }
  // One readwrite transaction that looks at the slot first. An alias is written only into an empty slot or one that is
  // already an alias to this same vault, and deleted only if it is an alias to this vault. A vault (or another vault's
  // alias) is never overwritten or deleted. Resolves true when the slot now is, or no longer is, this vault's alias.
  async function putAlias(id, primary, remove = false) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults','readwrite'),table=tx.objectStore('vaults'),req=table.get(id);let done=false;
      req.onsuccess=()=>{
        const current=req.result,mine=!!current&&current.alias===primary;
        if(remove){if(mine){table.delete(id);done=true;}}
        else if(!current||mine){if(!mine)table.put({alias:primary},id);done=true;}
      };
      tx.oncomplete=()=>resolve(done);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Could not update the device copy.'));
    });
  }
  // Compare revisions inside one read/write transaction. Concurrent tabs cannot drop a queued action.
  async function write(id, previous, next) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults','readwrite'),table=tx.objectStore('vaults'),req=table.get(id);
      req.onsuccess=()=>{
        if (req.result?.alias || (req.result?.revision||0)!==previous) {tx.abort();return;}
        if(next)table.put({...next,revision:previous+1},id);else table.delete(id);
      };
      tx.oncomplete=resolve;tx.onabort=()=>reject(Error('The saved cards changed in another tab. Lock and reopen them to load the latest copy.'));tx.onerror=()=>reject(tx.error);
    });
  }
  async function api(path, body) {
    const res=await fetch(path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const value=await res.json().catch(()=>({}));return {status:res.status,value};
  }
  async function validate(actorId) {
    const {status,value}=await api('/api/account/session');
    if (status>=500) throw Error('Workspace unavailable. The device copy is unchanged.');
    return status===200 && value.account?.status==='active' && value.account.id===actorId && ['driver','bochur'].includes(value.account.role) ? value.account : null;
  }
  function disconnected(error) {
    return error instanceof TypeError || error?.name==='TimeoutError' || error?.name==='NetworkError';
  }
  const defaultCommunity={name:'Melbourne',timeZone:'Australia/Melbourne',locale:'en-AU'};
  function summary(actor,s,tanks,community=defaultCommunity) {
    const crew=s.crew?.find(m=>m.memberId===actor.id);
    if (actor.role==='driver' ? s.driverId!==actor.id : !crew) return null;
    return {id:s.id,version:s.version,community:{name:community.name,timeZone:community.timeZone,locale:community.locale},tank:tanks.find(t=>t.id===s.tankId)?.name||'Tank',role:actor.role,date:s.date,start:s.start,end:s.end,pickup:s.pickup,destination:s.destination,returnTo:s.returnTo,status:actor.role==='driver'?s.driverStatus:crew.status,travel:crew?.travel||'',syncedAt:new Date().toISOString()};
  }
  function panel(shift) {
    if(typeof account==='undefined'||!['driver','bochur'].includes(account?.role)||!shift?.id)return '';
    return '<details class="card"><summary>Save a private offline shift card</summary><p>Save the times, locations and your assignment on this device. Unlock with your verified phone number or email and a separate device passphrase. Pending actions require your account to reconnect.</p><form data-offline-save="'+text(shift.id)+'"><label>Device passphrase <input type="password" name="passphrase" autocomplete="off" minlength="12" required></label> <button type="submit">Save on this device</button><p role="status" data-offline-feedback></p></form><a href="/offline-shift">Open offline shift cards</a></details>';
  }
  async function save(form) {
    const started=epoch;let feedback='';
    const actor=await validate(account.id);
    if(!actor)throw Error('Sign in to your active field account to save this card.');
    const password=form.elements.passphrase.value;
    if(password.length<12)throw Error('Use at least 12 characters for your device passphrase.');
    if(!('serviceWorker' in navigator))throw Error('This browser does not support offline shift cards.');
    await navigator.serviceWorker.register('/sw.js');
    await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Offline support is unavailable on this device.')),10000))]);
    const roster=await api('/api/field/roster'),shift=roster.value.shifts?.find(s=>s.id===form.dataset.offlineSave);
    if(typeof fieldCommunityReady!=='undefined')await fieldCommunityReady;
    const card=shift&&summary(actor,shift,roster.value.tanks,typeof fieldCommunityInfo==='undefined'?defaultCommunity:fieldCommunityInfo);
    if(roster.status!==200||!card)throw Error('This account no longer has that shift.');
    const values=[...new Set(await verifiedContacts())],ids=await Promise.all(values.map(slot));
    // The copy is ours only if it opens with this passphrase and its sealed member id is this member's; a contact alone proves nothing.
    let own=null;const empty=[];
    for(const [n,slotId] of ids.entries()){
      if(ids.indexOf(slotId)!==n)continue;
      const record=await read(slotId);
      if(!record){empty.push(slotId);continue;}
      const targetId=record.alias||slotId,target=record.alias?await read(record.alias):record;
      if(!target||target.alias||!target.salt||(own&&own.id===targetId))continue;
      try{const key=await derive(password,target.salt),vault=await open(key,target);if(vault.memberId===actor.id)own={id:targetId,record:target,key,vault};}catch{}
      if(own)break;
    }
    if(!own&&!empty.length)throw Error('Your contacts are already used by another saved copy on this device, or this passphrase does not open your own copy. Nothing was changed.');
    const id=own?own.id:empty[0],old=own?.record,salt=old?.salt||b64(crypto.getRandomValues(new Uint8Array(16)));
    const key=own?own.key:await derive(password,salt),vault=own?own.vault:{memberId:actor.id,cards:{},pending:{}};
    if(vault.memberId!==actor.id)throw Error('This device copy belongs to a different account.');
    if(vault.pending[card.id])throw Error('Resolve the queued action in Offline shift cards before refreshing this card.');
    if(started!==epoch || !await validate(actor.id))throw Error('The active account changed. Reopen this shift to save a card.');
    const staleAliases=(vault.aliases||[]).filter(x=>!ids.includes(x)),kept=[],skipped=[];
    for(const [n,slotId] of ids.entries()){
      if(slotId===id||ids.indexOf(slotId)!==n)continue;
      if(await putAlias(slotId,id))kept.push(values[n]);else skipped.push(values[n]);
    }
    vault.requireActive=false;vault.cards[card.id]=card;vault.aliases=ids.filter((x,n)=>kept.includes(values[n])&&x!==id);
    await write(id,old?.revision||0,{salt,...await seal(key,vault)});
    for(const a of staleAliases)await putAlias(a,id,true);
    const opens=values.filter(v=>!skipped.includes(v)).map(shown).join(' or ');
    feedback=' '+(skipped.length?'It unlocks with '+opens+' only; '+skipped.map(shown).join(' and ')+' belongs to another saved copy on this device.':'');
    form.reset();form.querySelector('[data-offline-feedback]').textContent='Saved on this device. Last synced '+time(card.syncedAt,card.community)+'.'+feedback;
  }
  function time(at,community=defaultCommunity) {return new Date(at).toLocaleString(community.locale,{timeZone:community.timeZone,dateStyle:'medium',timeStyle:'short'})+' '+community.name+' time';}
  function lock(message='Device copy locked.') {
    epoch++;unlocked=null;clearTimeout(lockTimer);
    const cards=document.querySelector('#offline-cards'),form=document.querySelector('#offline-unlock');
    if(cards)cards.replaceChildren();if(form){form.hidden=false;form.reset();}announce(message);
    document.querySelectorAll('[data-offline-save]').forEach(f=>f.reset());
  }
  function arm() {clearTimeout(lockTimer);if(unlocked)lockTimer=setTimeout(()=>lock(),5*60*1000);}
  function actions(card) {
    if(card.status==='standby')return ['cancelCrew'];
    if(card.status==='assigned')return card.role==='driver'?['acceptDriver','cancelDriver']:['acceptCrew','cancelCrew'];
    return card.status==='accepted'?[card.role==='driver'?'cancelDriver':'cancelCrew']:[];
  }
  const labels={acceptDriver:'Accept driving shift',acceptCrew:'Accept crew shift',cancelDriver:'Withdraw as driver',cancelCrew:'Withdraw as crew'};
  function render() {
    if(!unlocked)return;
    const {cards,pending}=unlocked.vault;
    const button=(op,label,id='')=>'<button type="button" data-offline-op="'+op+'" data-shift="'+text(id)+'">'+text(label)+'</button>';
    const rows=Object.values(cards).map(card=>{
      const p=pending[card.id];
      return '<article><h2>'+text(card.tank)+'</h2><p>'+text(card.date)+' · '+text(card.start)+'–'+text(card.end)+' '+text((card.community||defaultCommunity).name)+' time</p><dl>'+[['Pickup',card.pickup],['Destination',card.destination],['Return',card.returnTo],['Last known assignment',card.status+(card.travel?' · '+card.travel:'')],['Last synced',time(card.syncedAt,card.community)]].map(([a,b])=>'<dt>'+text(a)+'</dt><dd>'+text(b)+'</dd>').join('')+'</dl>'+(p?'<p><strong>'+text(p.status==='blocked'?'Needs review':'Queued on this device')+'</strong> · '+text(labels[p.body.action])+'. '+text(p.reason||'Awaiting server confirmation.')+'</p>'+button('discard','Discard pending action',card.id):actions(card).map(op=>button(op,'Queue · '+labels[op],card.id)).join('')+button('remove','Remove card',card.id))+'</article>';
    }).join('');
    document.querySelector('#offline-unlock').hidden=true;
    document.querySelector('#offline-cards').innerHTML=button('sync','Refresh cards and sync queued actions')+button('lock','Lock')+(rows||'<p>No shifts saved on this device.</p>');arm();
  }
  async function commit(session,change) {
    if(session!==unlocked)throw Error('Unlock the device copy again.');
    const next=structuredClone(session.vault);change(next);
    const encrypted=await seal(session.key,next);
    if(session!==unlocked)throw Error('Unlock the device copy again.');
    await write(session.id,session.revision,{salt:session.salt,...encrypted});
    session.vault=next;session.revision++;
  }
  async function unlock(form,erase=false) {
    const started=epoch,typed=await slot(form.elements.login.value),found=await findVault([typed]);
    if(!found)throw Error('No saved cards for that account on this device.');
    const {id,record}=found;
    const key=await derive(form.elements.passphrase.value,record.salt),vault=await open(key,record);
    if(started!==epoch)return;
    if(erase){if(confirm('Erase all cards and unsent actions for this account on this device?')){await write(id,record.revision,null);for(const a of new Set([...(vault.aliases||[]),typed]))if(a!==id)await putAlias(a,id,true);lock('Device copy erased.');}return;}
    let liveActor=null,reachable=navigator.onLine;
    if(reachable){
      try {liveActor=await validate(vault.memberId);}
      catch(error){if(!disconnected(error))throw error;reachable=false;}
    }
    if(reachable && !liveActor){
      vault.requireActive=true;
      await write(id,record.revision,{salt:record.salt,...await seal(key,vault)});
      throw Error('Sign in to the original active account to open this device copy. Unsent actions remain encrypted.');
    }
    if(!reachable && vault.requireActive)throw Error('Reconnect with the original active account to unlock this device copy.');
    if(started!==epoch)return;
    unlocked={id,key,salt:record.salt,revision:record.revision,vault};form.reset();
    if(liveActor && vault.requireActive)await commit(unlocked,v=>{v.requireActive=false;});
    render();announce('Showing the last saved assignment.');
    if(reachable)await sync();
  }
  async function deny(session,message) {
    try{await commit(session,v=>{v.requireActive=true;});}
    finally{lock(message);}
  }
  async function sync() {
    const s=unlocked;if(!s)return;
    const actor=await validate(s.vault.memberId);
    if(!actor){await deny(s,'Access changed. Your unsent actions remain encrypted for the original account.');return;}
    let done=0,blocked=0;
    for(const [id,item] of Object.entries(s.vault.pending)) {
      if(s!==unlocked)return;
      if(item.status==='blocked'){blocked++;continue;}
      const reply=await api('/api/field/roster',item.body);
      if(reply.status===401 || reply.value.error==='account_changed') {await deny(s,'Sign in to the original active account. Queued actions are still saved.');return;}
      if(reply.status>=500)throw Error('Server unavailable. The pending action can be retried.');
      if(reply.status<200||reply.status>=300){
        await commit(s,v=>{v.pending[id].status='blocked';v.pending[id].reason='Server declined this change ('+(reply.value.error||reply.status)+'). Discard it and refresh before choosing another action.';});blocked++;continue;
      }
      await commit(s,v=>{delete v.pending[id];if(item.body.action.startsWith('cancel'))delete v.cards[id];else v.cards[id].status='accepted';});done++;
    }
    const roster=await api('/api/field/roster');
    if(roster.status===401||roster.status===403){await deny(s,'Access changed. Saved actions remain encrypted.');return;}
    if(roster.status!==200)throw Error('Could not refresh the saved shift details.');
    // Check again before consuming a roster response in case the browser switched accounts.
    if(!await validate(s.vault.memberId)){await deny(s,'Account changed. Device copy locked.');return;}
    await commit(s,v=>{for(const id of Object.keys(v.cards)){
      const shift=roster.value.shifts.find(x=>x.id===id),card=shift&&summary(actor,shift,roster.value.tanks,v.cards[id].community||defaultCommunity);
      if(card)v.cards[id]=card;
      else if(v.pending[id])v.cards[id]={id,tank:'Unavailable shift',status:'access removed',date:'',start:'',end:'',syncedAt:new Date().toISOString()};
      else delete v.cards[id];
    }});
    render();announce('Server refresh complete. '+done+' action(s) confirmed. '+blocked+' need review.');
  }
  async function choose(target) {
    const s=unlocked;if(!s)return;
    const op=target.dataset.offlineOp,id=target.dataset.shift;
    if(op==='lock'){lock();return;}if(op==='sync'){await sync();return;}
    const card=s.vault.cards[id];if(!card)return;
    if(op==='discard'||op==='remove'){
      if(!confirm(op==='discard'?'Discard this queued action on this device?':'Remove this saved card?'))return;
      await commit(s,v=>{if(op==='discard')delete v.pending[id];else if(!v.pending[id])delete v.cards[id];});
    }else{
      if(s.vault.pending[id]||!actions(card).includes(op))return;
      const body={action:op,requestId:crypto.randomUUID(),shiftId:id,version:card.version,expectedMemberId:s.vault.memberId};
      if(op==='acceptCrew')body.travel=card.travel;
      await commit(s,v=>{v.pending[id]={body,status:'queued'};});
    }
    render();announce(op==='discard'||op==='remove'?'Device copy updated.':'Action queued on this device. Server confirmation is pending.');
  }
  function run(job) {serial=serial.then(job).catch(error=>{if(unlocked)render();announce(error.message||'Could not open the device copy.');});}
  document.addEventListener('submit',event=>{
    const form=event.target;
    if(form.matches('[data-offline-save]')){event.preventDefault();const submit=form.querySelector('button');submit.disabled=true;save(form).catch(error=>{form.querySelector('[data-offline-feedback]').textContent=error.message;}).finally(()=>{submit.disabled=false;});}
    else if(form.id==='offline-unlock'){event.preventDefault();run(()=>unlock(form));}
  });
  document.addEventListener('click',event=>{
    if(event.target.closest?.('#signout')){locks?.postMessage('lock');lock();return;}
    const target=event.target.closest?.('button');if(!target)return;
    if(target.id==='offline-erase')run(()=>unlock(target.form,true));
    else if(target.dataset.offlineOp==='lock')lock();
    else if(target.dataset.offlineOp)run(()=>choose(target));
  });
  window.addEventListener('pagehide',()=>lock());
  document.addEventListener('visibilitychange',()=>{if(document.hidden)lock();});
  window.addEventListener('online',()=>{if(unlocked)run(sync);});
  return {panel,lockEveryone:()=>{locks?.postMessage('lock');lock();}};
})();
function fieldOfflinePanel(shift,tank) {return fieldOffline.panel(shift);}
function fieldOfflineLock() {fieldOffline.lockEveryone();}
