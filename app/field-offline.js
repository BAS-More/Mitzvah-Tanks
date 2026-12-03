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
  // Deletes the copy that was opened and the alias slots that still point at it, in one transaction: all or nothing. The salt
  // says it is the same copy, because another one can sit in the same slot at the same revision.
  async function eraseVault(id, opened, aliases, current) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults','readwrite'),table=tx.objectStore('vaults'),req=table.get(id);let stale=false;
      req.onsuccess=()=>{
        if(!current()){tx.abort();return;}
        if(!req.result||req.result.alias||req.result.salt!==opened.salt||req.result.revision!==opened.revision){stale=true;tx.abort();return;}
        table.delete(id);
        for(const a of aliases)if(a!==id){const at=table.get(a);at.onsuccess=()=>{if(at.result?.alias===id)table.delete(a);};}
      };
      tx.oncomplete=resolve;tx.onabort=()=>reject(stale?Error('The saved cards changed in another tab, so they were not erased. Try again to erase the latest copy.'):notStored(tx.error));
    });
  }
  // Every key and record of the store, read in one transaction.
  async function allEntries() {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults'),table=tx.objectStore('vaults'),keys=table.getAllKeys(),values=table.getAll();
      tx.oncomplete=()=>resolve(keys.result.map((k,i)=>[k,values.result[i]]));tx.onerror=()=>reject(tx.error);
    });
  }
  const changedElsewhere = 'The saved cards changed in another tab. Lock and reopen them to load the latest copy.';
  // A write the browser stopped (no room, or anything else): the transaction was undone, so the copy is as it was.
  const notStored = error => Error(error?.name==='QuotaExceededError' ? 'There is not enough room on this device. The saved copy on this device was not changed. Free some space and try again.' : 'This device could not store the change. The saved copy on this device was not changed. Try again.');
  const lockedMeanwhile = 'The device copy was locked while it was being saved, so it was not changed. Try again.';
  const sameRecord = value => JSON.stringify(value ?? null);
  // The whole save (new or moved primary, alias slots, slots to free) is one transaction. Every slot it looked at must be
  // byte-identical to what was read before sealing, or nothing is written: an interruption or a second tab can never lose
  // the vault or its unsent actions, and a slot that changed meanwhile is never overwritten.
  async function persist(plan, current) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults','readwrite'),table=tx.objectStore('vaults'),names=Object.keys(plan.seen),now={};let left=names.length,reason='';
      const apply=()=>{
        if(!current())reason=lockedMeanwhile;
        else if(names.some(name=>sameRecord(now[name])!==plan.seen[name]))reason='The saved cards changed in another tab. Try saving again.';
        if(reason){tx.abort();return;}
        table.put(plan.record,plan.primary);
        for(const a of plan.alias)table.put({alias:plan.primary},a);
        for(const d of plan.drop)table.delete(d);
      };
      for(const name of names){const req=table.get(name);req.onsuccess=()=>{now[name]=req.result;if(--left===0)apply();};}
      tx.oncomplete=resolve;tx.onabort=()=>reject(reason?Error(reason):notStored(tx.error));
    });
  }
  // Compare the copy (its salt) and revision inside one read/write transaction. Concurrent tabs cannot drop a queued action.
  async function write(id, previous, next, current) {
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vaults','readwrite'),table=tx.objectStore('vaults'),req=table.get(id);let stale=false;
      req.onsuccess=()=>{
        if (!current()) {tx.abort();return;}
        if (!req.result || req.result.alias || req.result.salt!==next.salt || (req.result.revision||0)!==previous) {stale=true;tx.abort();return;}
        table.put({...next,revision:previous+1},id);
      };
      tx.oncomplete=resolve;tx.onabort=()=>reject(stale?Error(changedElsewhere):notStored(tx.error));
    });
  }
  async function api(path, body) {
    const res=await fetch(path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const value=await res.json().catch(error=>{if(res.ok)throw new TypeError('The answer from the workspace could not be read. The device copy is unchanged. Try again.');return {};});return {status:res.status,value};
  }
  async function validate(actorId) {
    const {status,value}=await api('/api/account/session');
    if (status===401) return null;
    // Only a 401, or an account that can be read, says who is signed in. Anything else says nothing.
    if (status!==200 || !value.account) throw Error('Workspace unavailable. The device copy is unchanged.');
    return value.account.status==='active' && value.account.id===actorId && ['driver','bochur'].includes(value.account.role) ? value.account : null;
  }
  function disconnected(error) {
    return error instanceof TypeError || error?.name==='TimeoutError' || error?.name==='AbortError' || error?.name==='NetworkError';
  }
  const defaultCommunity={name:'Melbourne',timeZone:'Australia/Melbourne',locale:'en-AU'};
  function summary(actor,s,tanks,community=defaultCommunity) {
    const crew=s.crew?.find(m=>m.memberId===actor.id);
    if (actor.role==='driver' ? s.driverId!==actor.id : !crew) return null;
    return {id:s.id,version:s.version,community:{name:community.name,timeZone:community.timeZone,locale:community.locale},tank:tanks.find(t=>t.id===s.tankId)?.name||'Tank',role:actor.role,date:s.date,start:s.start,end:s.end,pickup:s.pickup,destination:s.destination,returnTo:s.returnTo,status:actor.role==='driver'?s.driverStatus:crew.status,travel:crew?.travel||'',syncedAt:new Date().toISOString()};
  }
  function panel(shift) {
    if(typeof account==='undefined'||!['driver','bochur'].includes(account?.role)||!shift?.id)return '';
    return '<details class="card"><summary>Save a private offline shift card</summary><p>Save the times, locations and your assignment on this device. Unlock with your verified phone number or email and a separate device passphrase. Pending actions require your account to reconnect.</p><form data-offline-save="'+text(shift.id)+'"><label>Device passphrase <input type="password" name="passphrase" autocomplete="off" minlength="12" required></label> <button type="submit">Save on this device</button><div data-offline-separate hidden><label>Type the passphrase again <input type="password" name="again" autocomplete="off"></label> <button type="submit" data-offline-separate-submit>Create a separate copy</button></div><p role="status" data-offline-feedback></p></form><a href="/offline-shift">Open offline shift cards</a></details>';
  }
  const conflict = message => Object.assign(Error(message), {occupied: true});
  async function save(form, separate = false) {
    const started=epoch,password=form.elements.passphrase.value,again=form.elements.again.value; // read now: locking empties the form
    const actor=await validate(account.id);
    if(started!==epoch)throw Error(lockedMeanwhile);
    if(!actor)throw Error('Sign in to your active field account to save this card.');
    if(password.length<12)throw Error('Use at least 12 characters for your device passphrase.');
    if(separate&&again!==password)throw Error('The two passphrases do not match. Type the same passphrase twice to create a separate copy.');
    if(!('serviceWorker' in navigator))throw Error('This browser does not support offline shift cards.');
    await navigator.serviceWorker.register('/sw.js');
    await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Offline support is unavailable on this device.')),10000))]);
    const roster=await api('/api/field/roster'),shift=roster.value.shifts?.find(s=>s.id===form.dataset.offlineSave);
    if(typeof fieldCommunityReady!=='undefined')await fieldCommunityReady;
    const card=shift&&summary(actor,shift,roster.value.tanks,typeof fieldCommunityInfo==='undefined'?defaultCommunity:fieldCommunityInfo);
    if(roster.status!==200||!card)throw Error('This account no longer has that shift.');
    const contacts=[...new Set(await verifiedContacts())],entries=[];
    for(const value of contacts){const id=await slot(value);if(!entries.some(x=>x.id===id))entries.push({value,id});}
    const ids=entries.map(x=>x.id),seen={},vaults=new Map();
    // One consistent read of the whole store. Every slot this save depends on or writes is noted in `seen`, and persist
    // refuses to write unless each of them is still byte-identical.
    const snapshot=new Map(await allEntries());
    const note=id=>{seen[id]=sameRecord(snapshot.get(id));};
    // A copy is this member's only if it opens with this passphrase AND its sealed member id matches. Copies that do not
    // open, or belong to someone else, are never written, moved, deleted or mentioned unless they sit in one of the
    // member's current contact slots.
    const classify=async id=>{
      if(!vaults.has(id)){
        const record=snapshot.get(id);let result={state:'unopened'};
        if(record?.salt){try{const key=await derive(password,record.salt),vault=await open(key,record);result={state:vault.memberId===actor.id?'own':'foreign',key,vault};}catch{}}
        vaults.set(id,{id,record,...result});
      }
      return vaults.get(id);
    };
    const owned=[];
    for(const [id,record] of snapshot){if(record?.salt&&!record.alias){const v=await classify(id);if(v.state==='own')owned.push(v);}}
    const infos=[];
    for(const id of ids){
      const record=snapshot.get(id);note(id);
      if(!record){infos.push({id,state:'free'});continue;}
      if(record.alias){
        const target=snapshot.get(record.alias);note(record.alias);
        if(!target||target.alias||!target.salt){infos.push({id,state:'free'});continue;} // a dangling alias counts as free (rechecked in the transaction)
        infos.push({id,vault:await classify(record.alias)});
      }else infos.push({id,vault:await classify(id)});
    }
    const state=info=>info.state||info.vault.state,isFree=info=>info.state==='free';
    if(!owned.length&&!separate&&infos.some(i=>state(i)==='unopened'))
      throw conflict('A saved copy on this device already uses one of your contacts. It may be yours, saved with a different passphrase. Enter that passphrase to refresh it, or create a separate copy.');
    // Every unsent action of every copy of this member blocks a refresh of that card; two copies with an action for the
    // same card cannot be combined. Both refuse before anything is written.
    const owners=new Map();
    for(const o of owned)for(const key of Object.keys(o.vault.pending||{})){
      if(key===card.id)throw Error('Resolve the queued action in Offline shift cards before refreshing this card.');
      if(owners.has(key))throw Error('Two saved copies of yours on this device each hold an unsent action for the same shift card, so they cannot be combined. Open each copy, send or discard the action, then save again. Nothing was changed.');
      owners.set(key,o.id);
    }
    let primary,base=null;
    if(owned.length){
      base=ids.map(id=>owned.find(o=>o.id===id)).find(Boolean)||null;
      if(base)primary=base.id;
      else{
        const spot=infos.find(i=>isFree(i)||state(i)==='own');
        if(!spot)throw Error('None of your current contacts has a free slot for this copy, so it stays where it is. Nothing was changed.');
        primary=spot.id;base=owned.reduce((a,b)=>(b.record.revision||0)>(a.record.revision||0)?b:a);
      }
    }else{
      const spot=infos.find(isFree);
      if(!spot)throw Error('Your current contacts are already used by saved copies on this device. Nothing was changed.');
      primary=spot.id;
    }
    const salt=base?base.record.salt:b64(crypto.getRandomValues(new Uint8Array(16)));
    const key=base?base.key:await derive(password,salt),vault=base?structuredClone(base.vault):{memberId:actor.id,cards:{},pending:{}};
    // Merge the member's other copies into this one: every unsent action, the newest version of each card, anything else they hold.
    const stamp=c=>Date.parse(c?.syncedAt)||0;
    for(const o of owned)if(o!==base){
      for(const [k,c] of Object.entries(o.vault.cards||{}))if(!vault.cards[k]||stamp(c)>stamp(vault.cards[k]))vault.cards[k]=c;
      Object.assign(vault.pending,o.vault.pending||{});
      for(const k of Object.keys(o.vault))if(!(k in vault))vault[k]=o.vault[k];
    }
    const place=infos.filter(i=>i.id!==primary&&(isFree(i)||state(i)==='own')).map(i=>i.id);
    const skipped=entries.filter(x=>x.id!==primary&&!place.includes(x.id)).map(x=>x.value);
    const sources=new Set(owned.map(o=>o.id));
    const drop=owned.filter(o=>o.id!==primary&&!place.includes(o.id)).map(o=>o.id); // a merged slot that is still a current contact becomes an alias instead
    for(const [id,record] of snapshot)if(record?.alias&&sources.has(record.alias)&&id!==primary&&!place.includes(id)&&!drop.includes(id))drop.push(id);
    for(const id of [...sources,...drop,primary])note(id);
    if(started!==epoch)throw Error(lockedMeanwhile);
    if(!await validate(actor.id))throw Error('The active account changed. Reopen this shift to save a card.');
    // The live check above proved the same active account, so a "reconnect first" flag on any merged copy is cleared, as for a single copy.
    vault.requireActive=false;vault.cards[card.id]=card;vault.aliases=place;
    const record={salt,...await seal(key,vault),revision:(base?.record.revision||0)+1};
    await persist({seen,primary,record,alias:place,drop},()=>started===epoch);
    const opensWith=entries.filter(x=>x.id===primary||place.includes(x.id)).map(x=>shown(x.value)).join(' or ');
    const extra=(skipped.length?' It unlocks with '+opensWith+' only; '+skipped.map(shown).join(' and ')+' is already used by a saved copy on this device.':'')+(base&&base.id!==primary?' It was moved to your current contacts.':'')+(owned.length>1?' Your '+owned.length+' saved copies on this device were combined into one.':'');
    form.reset();if(form.querySelector('[data-offline-separate]'))form.querySelector('[data-offline-separate]').hidden=true;
    form.querySelector('[data-offline-feedback]').textContent='Saved on this device. Last synced '+time(card.syncedAt,card.community)+'.'+extra;
  }
  function time(at,community=defaultCommunity) {return new Date(at).toLocaleString(community.locale,{timeZone:community.timeZone,dateStyle:'medium',timeStyle:'short'})+' '+community.name+' time';}
  function lock(message='Device copy locked.') {
    epoch++;unlocked=null;clearTimeout(lockTimer);
    const cards=document.querySelector('#offline-cards'),form=document.querySelector('#offline-unlock');
    const heldFocus=!!document.activeElement?.closest?.('#offline-cards');
    if(cards)cards.replaceChildren();if(form){form.hidden=false;form.reset();if(heldFocus)form.elements.login.focus();}announce(message);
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
    // A button for one card says which card it acts on; the visible words stay at the start of the name.
    const button=(op,label,id='')=>{const c=cards[id],who=c?' for '+c.tank+(c.date?' on '+c.date:''):'';return '<button type="button" data-offline-op="'+op+'" data-shift="'+text(id)+'"'+(who?' aria-label="'+text(label+who)+'"':'')+'>'+text(label)+'</button>';};
    // Redrawing removes the button that was pressed (or hides the sign-in form): keep focus on the same card, else the first control.
    const was=document.activeElement,wasOp=was?.dataset?.offlineOp,wasShift=was?.dataset?.shift;
    const carryFocus=!!was?.closest?.('#offline-cards,#offline-unlock');
    const rows=Object.values(cards).map(card=>{
      const p=pending[card.id];
      return '<article><h2>'+text(card.tank)+'</h2><p>'+text(card.date)+' · '+text(card.start)+'–'+text(card.end)+' '+text((card.community||defaultCommunity).name)+' time</p><dl>'+[['Pickup',card.pickup],['Destination',card.destination],['Return',card.returnTo],['Last known assignment',card.status+(card.travel?' · '+card.travel:'')],['Last synced',time(card.syncedAt,card.community)]].map(([a,b])=>'<dt>'+text(a)+'</dt><dd>'+text(b)+'</dd>').join('')+'</dl>'+(p?'<p><strong>'+text(p.status==='blocked'?'Needs review':'Queued on this device')+'</strong> · '+text(labels[p.body.action])+'. '+text(p.reason||'Awaiting server confirmation.')+'</p>'+button('discard','Discard pending action',card.id):actions(card).map(op=>button(op,'Queue · '+labels[op],card.id)).join('')+button('remove','Remove card',card.id))+'</article>';
    }).join('');
    document.querySelector('#offline-unlock').hidden=true;
    document.querySelector('#offline-cards').innerHTML=button('sync','Refresh cards and sync queued actions')+button('lock','Lock')+(rows||'<p>No shifts saved on this device.</p>');arm();
    if(carryFocus){
      const all=[...document.querySelectorAll('#offline-cards button')];
      (all.find(b=>b.dataset.offlineOp===wasOp&&b.dataset.shift===wasShift)||all.find(b=>wasShift&&b.dataset.shift===wasShift&&b.dataset.offlineOp!=='remove')||all[0])?.focus();
    }
  }
  async function commit(session,change) {
    if(session!==unlocked)throw Error('Unlock the device copy again.');
    const next=structuredClone(session.vault);change(next);
    const encrypted=await seal(session.key,next);
    if(session!==unlocked)throw Error('Unlock the device copy again.');
    await write(session.id,session.revision,{salt:session.salt,...encrypted},()=>session===unlocked);
    session.vault=next;session.revision++;
  }
  async function unlock(form,erase=false) {
    const started=epoch,typed=await slot(form.elements.login.value),found=await findVault([typed]);
    if(!found)throw Error('No saved cards for that account on this device.');
    const {id,record}=found;
    const key=await derive(form.elements.passphrase.value,record.salt),vault=await open(key,record);
    if(started!==epoch)return;
    if(erase){if(confirm('Erase all cards and unsent actions for this account on this device?')){await eraseVault(id,record,new Set([...(vault.aliases||[]),typed]),()=>started===epoch);lock('Device copy erased.');}return;}
    let liveActor=null,reachable=navigator.onLine;
    if(reachable){
      try {liveActor=await validate(vault.memberId);}
      catch(error){if(!disconnected(error))throw error;reachable=false;}
    }
    if(reachable && !liveActor){
      vault.requireActive=true;
      await write(id,record.revision,{salt:record.salt,...await seal(key,vault)},()=>started===epoch);
      throw Error('Sign in to the original active account to open this device copy. Unsent actions remain encrypted.');
    }
    if(!reachable && vault.requireActive)throw Error('Reconnect with the original active account to unlock this device copy.');
    if(started!==epoch)return;
    unlocked={id,key,salt:record.salt,revision:record.revision,vault};form.reset();
    if(liveActor && vault.requireActive)await commit(unlocked,v=>{v.requireActive=false;});
    if(started!==epoch)return;
    render();announce('Showing the last saved assignment.');
    if(reachable)await sync();
  }
  async function deny(session,message) {
    try{await commit(session,v=>{v.requireActive=true;});}
    finally{if(session===unlocked)lock(message);}
  }
  async function sync() {
    const s=unlocked;if(!s)return;
    const actor=await validate(s.vault.memberId);
    if(s!==unlocked)return;
    if(!actor){await deny(s,'Access changed. Your unsent actions remain encrypted for the original account.');return;}
    let done=0,blocked=0;
    for(const [id,item] of Object.entries(s.vault.pending)) {
      if(s!==unlocked)return;
      if(item.status==='blocked'){blocked++;continue;}
      const reply=await api('/api/field/roster',item.body);
      if(s!==unlocked)return;
      if(reply.status===401 || reply.value.error==='account_changed') {await deny(s,'Sign in to the original active account. Queued actions are still saved.');return;}
      if(reply.status>=500||reply.status===429)throw Error('Server unavailable. The pending action can be retried.');
      if(reply.status<200||reply.status>=300){
        await commit(s,v=>{v.pending[id].status='blocked';v.pending[id].reason='Server declined this change ('+(reply.value.error||reply.status)+'). Discard it and refresh before choosing another action.';});blocked++;continue;
      }
      await commit(s,v=>{delete v.pending[id];if(item.body.action.startsWith('cancel'))delete v.cards[id];else v.cards[id].status='accepted';});done++;
    }
    const roster=await api('/api/field/roster');
    if(s!==unlocked)return;
    if(roster.status===401||(roster.status===403&&!await validate(s.vault.memberId))){
      if(s!==unlocked)return;
      await deny(s,'Access changed. Saved actions remain encrypted.');return;}
    if(roster.status!==200)throw Error('Could not refresh the saved shift details.');
    // Check again before consuming a roster response in case the browser switched accounts.
    const still=await validate(s.vault.memberId);
    if(s!==unlocked)return;
    if(!still){await deny(s,'Account changed. Device copy locked.');return;}
    await commit(s,v=>{for(const id of Object.keys(v.cards)){
      const shift=roster.value.shifts.find(x=>x.id===id),card=shift&&summary(actor,shift,roster.value.tanks,v.cards[id].community||defaultCommunity);
      if(card)v.cards[id]=card;
      else if(v.pending[id])v.cards[id]={id,tank:'Unavailable shift',status:'access removed',date:'',start:'',end:'',syncedAt:new Date().toISOString()};
      else delete v.cards[id];
    }});
    if(s!==unlocked)return;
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
    if(s!==unlocked)return;
    render();announce(op==='discard'||op==='remove'?'Device copy updated.':'Action queued on this device. Server confirmation is pending.');
  }
  // A job that the copy was locked under stops quietly: 'locked' stays the last word.
  function run(job) {const started=epoch;serial=serial.then(()=>started===epoch?job():undefined).catch(error=>{if(started!==epoch)return;if(unlocked)render();announce(error.message||'Could not open the device copy.');});}
  document.addEventListener('submit',event=>{
    const form=event.target;
    if(form.matches('[data-offline-save]')){event.preventDefault();const buttons=[...form.querySelectorAll('button')],separate=event.submitter?.hasAttribute('data-offline-separate-submit')===true;const submitter=event.submitter;buttons.forEach(b=>{b.disabled=true;});save(form,separate).catch(error=>{form.querySelector('[data-offline-feedback]').textContent=error.message;if(error.occupied){const more=form.querySelector('[data-offline-separate]');more.hidden=false;more.querySelector('[name=again]').focus();}}).finally(()=>{buttons.forEach(b=>{b.disabled=false;});const at=document.activeElement;if((!at||at===document.body||at.closest('[hidden]'))&&submitter?.isConnected)(submitter.closest('[hidden]')?buttons[0]:submitter).focus();});}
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
