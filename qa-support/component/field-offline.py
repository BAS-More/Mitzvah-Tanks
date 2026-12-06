"""Exercise the real offline card, IndexedDB, service worker and replay UI with synthetic API responses."""
import base64
import hashlib
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, expect, sync_playwright

root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
module = (root / 'app/field-offline.js').read_text(encoding='utf-8')
shell = (root / 'app/field-offline.html').read_text(encoding='utf-8').replace('/*__FIELD_OFFLINE__*/', module)
sw = (root / 'worker/sw.js').read_text(encoding='utf-8').replace('/*__OFFLINE_SHELL__*/ null', json.dumps(shell))
actor = dict(id='member1', role='driver', status='active', email='driver@example.invalid', subject='test-driver')
CONTACTS = {'member1': [dict(kind='phone', value='61412345678', verified=True), dict(kind='email', value='driver@example.invalid', verified=True), dict(kind='email', value='unverified@example.invalid', verified=False)]}
other = dict(actor, id='member2', email='other@example.invalid')
CONTACTS['member2'] = [dict(kind='email', value='other@example.invalid', verified=True)]
shift = dict(id='shift1', tankId='t1', driverId=actor['id'], driverStatus='assigned', date='2026-12-03', start='09:00', end='14:00', pickup='Private pickup', destination='Private destination', returnTo='Private return', version=1, crew=[{'memberId':'private-id','name':'Other private crew'}])
roster = dict(tanks=[{'id':'t1','name':'Caulfield Tank'}],shifts=[shift]); state = dict(actor=actor,posts=[],confirmed={},drop=False,contacts_fail=False,follow=False,versions={})
class Handler(BaseHTTPRequestHandler):
    def send(self, data, status=200, content='application/json'):
        body = (json.dumps(data) if content=='application/json' else data).encode()
        self.send_response(status); self.send_header('Content-Type', content); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path=='/api/account/session':
            how=state.get('session')
            if how=='cut':  # the body stops before its stated length
                self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length','500');self.end_headers();self.wfile.write(b'{"account":');self.wfile.flush();self.close_connection=True;return
            if how=='empty':return self.send({})
            if how:return self.send({'error':'x'},how)
            return self.send({'account':state['actor']})
        if self.path=='/api/account/contacts':
            if state['contacts_fail']: return self.send({'error':'unavailable'},503)
            return self.send({'contacts':CONTACTS.get(state['actor']['id'],[]),'checkedAt':None,'checkRecent':False})
        if self.path=='/api/field/roster': return self.send(dict(roster,shifts=[dict(shift,driverId=state['actor']['id'])]) if state['follow'] else roster)
        if self.path=='/sw.js': return self.send(sw,content='application/javascript')
        if self.path=='/offline-shift': return self.send(shell,content='text/html')
        if self.path=='/':
            html='<body><main></main><script>const account='+json.dumps(state['actor'] if state['follow'] else actor)+';const fieldCommunityInfo={name:"Auckland",timeZone:"Pacific/Auckland",locale:"en-NZ"};\n'+module+'\ndocument.querySelector("main").innerHTML=fieldOfflinePanel('+json.dumps(dict(shift,driverId=state['actor']['id']) if state['follow'] else shift)+')</script></body>'
            return self.send(html,content='text/html')
        return self.send({},404)
    def do_POST(self):
        if self.path!='/api/field/roster':return self.send({},404)
        b=json.loads(self.rfile.read(int(self.headers['Content-Length'])));state['posts'].append(b)
        if state['actor']['id']!=b['expectedMemberId']:return self.send({'error':'account_changed'},403)
        if b['requestId'] in state['confirmed']:return self.send({'id':b['shiftId'],'replayed':True})
        own=b['shiftId']==shift['id'];now=shift['version'] if own else state['versions'].get(b['shiftId'],1)  # each shift has its own version
        if b['version']!=now:return self.send({'error':'stale_version'},409)
        state['confirmed'][b['requestId']]=b
        if own:shift['version']+=1;shift['driverStatus']='accepted'
        else:state['versions'][b['shiftId']]=now+1
        if state['drop']:state['drop']=False;return self.send({'error':'temporary_error'},503)
        return self.send({'id':b['shiftId']})

DUMP='''async()=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const st=db.transaction('vaults').objectStore('vaults');
  const keys=await new Promise(ok=>{const q=st.getAllKeys();q.onsuccess=()=>ok(q.result)}),vals=await new Promise(ok=>{const q=st.getAll();q.onsuccess=()=>ok(q.result)});
  return Object.fromEntries(keys.map((k,i)=>[k,JSON.stringify(vals[i])]))}'''
RAWPUT='''async([key,value])=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);r.onupgradeneeded=()=>r.result.createObjectStore('vaults');const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));
  await new Promise(ok=>{const tx=db.transaction('vaults','readwrite');if(value)tx.objectStore('vaults').put(value,key);else tx.objectStore('vaults').delete(key);tx.oncomplete=ok})}'''
SEED='''async([key,passphrase,vault,salt])=>{const enc=new TextEncoder(),b64=b=>btoa(Array.from(new Uint8Array(b),c=>String.fromCharCode(c)).join('')),un=v=>Uint8Array.from(atob(v),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
  const k=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:un(salt),iterations:600000},base,{name:'AES-GCM',length:256},false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12)),data=b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,enc.encode(JSON.stringify(vault))));
  const r=indexedDB.open('mitzvah-private-shift-cards',1);r.onupgradeneeded=()=>r.result.createObjectStore('vaults');const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));
  await new Promise(ok=>{const tx=db.transaction('vaults','readwrite');tx.objectStore('vaults').put({salt,iv:b64(iv),data,revision:1},key);tx.oncomplete=ok})}'''
OPEN='''async([record,passphrase])=>{const enc=new TextEncoder(),un=v=>Uint8Array.from(atob(v),c=>c.charCodeAt(0));
  const base=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
  const k=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:un(record.salt),iterations:600000},base,{name:'AES-GCM',length:256},false,['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un(record.iv)},k,un(record.data))))}'''
# Runs `code(arg)` in the page once, at the last live check of a save: after the save has read and sealed everything, before it writes.
ARM='''([code,arg])=>{const run=eval('('+code+')'),f=window.fetch;let armed=false;window.fetch=async(u,o)=>{const s=String(u);
  if(s.includes('/api/account/contacts'))armed=true;
  if(armed&&s.includes('/api/account/session')){armed=false;await run(arg)}
  return f(u,o)}}'''
def slot(value):return base64.b64encode(hashlib.sha256(('field-offline-v1|'+value).encode()).digest()).decode()
def verified(*values):return [dict(kind='email' if '@' in v else 'phone',value=v,verified=True) for v in values]
def who(name):return dict(actor,id='member-'+name,email=name+'@example.invalid',subject='s-'+name)
X,Y,Z='shared@example.invalid','second@example.invalid','third@example.invalid'

def defect_scenarios(browser):
    """Another member's offline copy is never overwritten or deleted, whatever contacts moved. Real IndexedDB, sealed records compared byte for byte."""
    state['follow']=True;state['contacts_fail']=False
    shift.update(driverStatus='assigned',version=1);state['posts'].clear()
    P1,P2='first fictional passphrase','second fictional passphrase'
    A,B,C=who('a'),who('b'),who('c')
    def raw(page):return page.evaluate(DUMP)
    def new_page():
        shift.update(driverStatus='assigned',version=1);state['versions'].clear();ctx=browser.new_context();pg=ctx.new_page();pg.set_default_timeout(20000);pg.on('dialog',lambda d:d.accept());return ctx,pg
    def save_as(pg,member,values,phrase):
        state['actor']=member;CONTACTS[member['id']]=verified(*values)
        pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(phrase);pg.get_by_role('button',name='Save on this device').click()
        feedback=pg.locator('[data-offline-feedback]');expect(feedback).to_have_text(re.compile(r'\S'));return feedback.inner_text()
    def open_copy(pg,member,login,phrase):
        state['actor']=member;pg.goto(url+'/offline-shift');pg.get_by_label('Phone number or email').fill(login);pg.get_by_label('Device passphrase').fill(phrase)
    def unlock_as(pg,member,login,phrase):
        open_copy(pg,member,login,phrase);pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-cards')).to_contain_text('Private pickup',timeout=20000)
    def queue_for(pg,member,login,phrase):
        unlock_as(pg,member,login,phrase);pg.get_by_role('button',name='Queue · Accept driving shift').click();expect(pg.locator('#offline-cards')).to_contain_text('Queued on this device')
    def same(before,after,keys):
        for k in keys:assert before[k]==after.get(k),('record changed',k)
    # 1. B holds a copy under X (and an alias under Y) with an unsent action. X moves to A, who saves with the same passphrase.
    ctx,pg=new_page()
    save_as(pg,B,[X,Y],P1);queue_for(pg,B,X,P1);before=raw(pg);assert slot(X) in before and slot(Y) in before and 'alias' in before[slot(Y)]
    note=save_as(pg,A,[X,'61400000011'],P1)
    assert 'Saved on this device' in note and 'only' in note and 'already used by a saved copy' in note,note
    after=raw(pg);same(before,after,[slot(X),slot(Y)]);assert slot('61400000011') in after and 'alias' not in after[slot('61400000011')]
    unlock_as(pg,A,'0400 000 011',P1)
    state['posts'].clear();unlock_as(pg,B,X,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert [b['expectedMemberId'] for b in state['posts']]==[B['id']],'B unsent action still there and sent on unlock'
    # 2. A's only contact is B's primary slot: nothing is saved and both copies stay.
    before=raw(pg);note=save_as(pg,who('d'),[X],P1);assert 'already used by saved copies' in note,note;assert raw(pg)==before
    ctx.close()
    # 3. A's alias for X went stale (X is B's primary now). A's later save and erase must leave B's copy alone.
    ctx,pg=new_page()
    save_as(pg,A,['61400000011',X],P2);assert 'alias' in raw(pg)[slot(X)]
    pg.evaluate(RAWPUT,[slot(X),None])
    save_as(pg,B,[X],P1);queue_for(pg,B,X,P1);before=raw(pg)
    save_as(pg,A,['61400000011'],P2);same(before,raw(pg),[slot(X)])
    open_copy(pg,A,'61400000011',P2);pg.get_by_role('button',name='Erase this account’s device copy').click();expect(pg.locator('#offline-message')).to_contain_text('Device copy erased')
    after=raw(pg);same(before,after,[slot(X)]);assert slot('61400000011') not in after
    state['posts'].clear();unlock_as(pg,B,X,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert [b['expectedMemberId'] for b in state['posts']]==[B['id']],'B unsent action still there and sent on unlock'
    ctx.close()
    # 4. Another member's alias is never replaced; an alias whose target is gone, a chain and a loop all end as "no saved cards".
    ctx,pg=new_page()
    save_as(pg,C,['61400000033',Z],P1);before=raw(pg);assert 'alias' in before[slot(Z)]
    save_as(pg,A,['61400000011',Z],P1);same(before,raw(pg),[slot(Z),slot('61400000033')])
    pg.evaluate(RAWPUT,[slot('61400000033'),None])
    for login in (Z,):
        open_copy(pg,C,login,P1);pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-message')).to_contain_text('No saved cards')
    for key,target in (('loop1','loop2'),('loop2','loop1'),('chain1','chain2'),('chain2',Z)):pg.evaluate(RAWPUT,[slot(key+'@example.invalid'),{'alias':slot(target+'@example.invalid') if target!=Z else slot(Z)}])
    for login in ('loop1@example.invalid','chain1@example.invalid'):
        open_copy(pg,A,login,P1);pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-message')).to_contain_text('No saved cards')
    ctx.close()
    # 4b. A dangling alias (its target is gone) counts as free for a save.
    ctx,pg=new_page();Z2='fourth@example.invalid'
    pg.goto(url);pg.evaluate(RAWPUT,[slot(Z2),{'alias':slot('gone@example.invalid')}])
    note=save_as(pg,A,['61400000011',Z2],P1);assert 'only' not in note,note;after=raw(pg);assert json.loads(after[slot(Z2)])=={'alias':slot('61400000011')},after[slot(Z2)]
    ctx.close()
    SALT=base64.b64encode(b'0123456789abcdef').decode()
    def card(shift_id='shift1',status='assigned'):return dict(id=shift_id,version=1,community=dict(name='Auckland',timeZone='Pacific/Auckland',locale='en-NZ'),tank='Caulfield Tank',role='driver',date='2026-12-03',start='09:00',end='14:00',pickup='Private pickup',destination='Private destination',returnTo='Private return',status=status,travel='',syncedAt='2026-12-03T00:00:00.000Z')
    def pending(member,shift_id,request_id):return {shift_id:dict(status='queued',body=dict(action='acceptDriver',requestId=request_id,shiftId=shift_id,version=1,expectedMemberId=member['id']))}
    def seed(pg,value,member,phrase,cards,pend,aliases=None,require=False):
        pg.evaluate(SEED,[slot(value),phrase,dict(memberId=member['id'],cards=cards,pending=pend,requireActive=require,**({'aliases':aliases} if aliases else {})),SALT])
    # 4c. A mistyped passphrase must not silently create a second copy and hide the unsent action.
    ctx,pg=new_page()
    save_as(pg,A,[X],P1);queue_for(pg,A,X,P1);before=raw(pg)
    state['posts'].clear();note=save_as(pg,A,[X,'61400000044'],P1);assert 'Resolve the queued action' in note,note
    note=save_as(pg,A,[X,'61400000044'],P2)
    assert 'may be yours' in note and 'separate copy' in note and not re.search('someone else|another account|another person',note,re.I),note
    expect(pg.get_by_role('button',name='Create a separate copy')).to_be_visible();assert raw(pg)==before,'nothing was created or changed'
    pg.get_by_label('Type the passphrase again').fill('not the same passphrase');pg.get_by_role('button',name='Create a separate copy').click()
    expect(pg.locator('[data-offline-feedback]')).to_contain_text('do not match');assert raw(pg)==before
    pg.get_by_label('Device passphrase').fill(P2);pg.get_by_label('Type the passphrase again').fill(P2);pg.get_by_role('button',name='Create a separate copy').click()
    expect(pg.locator('[data-offline-feedback]')).to_contain_text('Saved on this device');after=raw(pg);same(before,after,[slot(X)]);assert slot('61400000044') in after
    pg.wait_for_function("document.activeElement?.textContent==='Save on this device'")  # the button that was pressed is hidden now
    unlock_as(pg,A,'0400 000 044',P2);expect(pg.locator('[data-offline-cards]') if False else pg.locator('#offline-cards')).not_to_contain_text('Queued on this device')
    state['posts'].clear();unlock_as(pg,A,X,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert [b['expectedMemberId'] for b in state['posts']]==[A['id']]
    ctx.close()
    # 4d. A replaced contact stops unlocking: the copy moves to a current contact in one step, with its unsent action.
    ctx,pg=new_page();pg.goto(url);B1,Y1='61400000055','moved@example.invalid'
    seed(pg,X,A,P1,{'other':card('other')},pending(A,'other','r-other'),aliases=[slot(B1)]);pg.evaluate(RAWPUT,[slot(B1),{'alias':slot(X)}])
    note=save_as(pg,A,[Y1,B1],P1);assert 'moved' in note.lower(),note
    after=raw(pg);assert slot(X) not in after and 'salt' in json.loads(after[slot(Y1)]) and json.loads(after[slot(B1)])=={'alias':slot(Y1)},after.keys()
    open_copy(pg,A,X,P1);pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-message')).to_contain_text('No saved cards')
    state['posts'].clear();unlock_as(pg,A,Y1,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert [b['requestId'] for b in state['posts']]==['r-other'],state['posts']
    ctx.close()
    # 4e. An old-format copy keyed by the email alone, with an unsent action, opens, sends and is re-saved under both contacts.
    ctx,pg=new_page();pg.goto(url);EM='old@example.invalid'
    seed(pg,EM,A,P1,{'shift1':card()},pending(A,'shift1','r-old'))
    state['posts'].clear();unlock_as(pg,A,EM,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert [b['requestId'] for b in state['posts']]==['r-old']
    shift.update(driverStatus='assigned',version=1)
    note=save_as(pg,A,[EM,'61400000066'],P1);assert 'Saved on this device' in note and 'only' not in note,note
    after=raw(pg);assert json.loads(after[slot('61400000066')])=={'alias':slot(EM)} and 'salt' in json.loads(after[slot(EM)])
    unlock_as(pg,A,'0400 000 066',P1)
    ctx.close()
    # ---- Round 2: the member's own copies are found wherever they sit, and merged, never overwritten ----
    E1,E2,PH='old1@example.invalid','new2@example.invalid','61400000071'
    WATCH='''(shifts)=>{window.__saw=Object.fromEntries(shifts.map(id=>[id,false]));
      const check=()=>{for(const article of document.querySelectorAll('#offline-cards article')){const t=article.textContent;
        for(const id of shifts)if(article.querySelector('button[data-shift="'+id+'"]')&&t.includes('Private pickup')&&t.includes('Queued on this device'))window.__saw[id]=true}};
      check();new MutationObserver(check).observe(document,{subtree:true,childList:true,characterData:true})}'''
    def posted(pg,member,login,phrase,sent):
        """Unlock a copy that holds unsent actions. `sent` maps each expected request id to the shift card that holds it.
        Each of those cards must be shown on unlock with its pickup AND its queued action in the same article; then the sync sends every action and none is left queued.
        The cards are watched from the page (the sync replaces them within milliseconds) instead of waiting for their text; the record is made fresh for each unlock."""
        state['posts'].clear();open_copy(pg,member,login,phrase);pg.evaluate(WATCH,sorted(set(sent.values())));pg.get_by_role('button',name='Unlock this device copy').click()
        expect(pg.locator('#offline-message')).to_have_text('Server refresh complete. %d action(s) confirmed. 0 need review.'%len(sent));expect(pg.locator('#offline-cards')).not_to_contain_text('Needs review')
        saw=pg.evaluate('window.__saw');assert saw and all(saw.values()),('each saved card was shown after unlock with its queued action',saw)
        expect(pg.locator('#offline-cards')).not_to_contain_text('Queued on this device') # the sync sent the actions
        assert sorted(b['requestId'] for b in state['posts'])==sorted(sent),state['posts']
    # A1 (critical). Phone copy with a queued action for this shift, a second own copy under E2, then save with [E2, phone]: refused, nothing changes.
    ctx,pg=new_page()
    save_as(pg,A,[PH],P1);queue_for(pg,A,PH,P1);pg.goto(url);seed(pg,E2,A,P1,{'other':card('other')},{});before=raw(pg)
    note=save_as(pg,A,[E2,PH],P1);assert 'Resolve the queued action' in note,note;assert raw(pg)==before,'byte-identical records'
    state['posts'].clear();unlock_as(pg,A,PH,P1);expect(pg.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert len(state['posts'])==1
    ctx.close()
    # A2. Same, but the unsent action is for another card: the copies are combined in one step and either contact opens it with the action.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,PH,A,P1,{'other':card('other')},pending(A,'other','r-a2'));seed(pg,E2,A,P1,{'third':card('third')},{});before=raw(pg)
    note=save_as(pg,A,[E2,PH],P1);assert 'combined' in note,note
    after=raw(pg);assert json.loads(after[slot(PH)])=={'alias':slot(E2)} and 'salt' in json.loads(after[slot(E2)]) and len(after)==2,after.keys()
    posted(pg,A,PH,P1,{'r-a2':'other'});ctx.close()
    # B1 (finding 6). The only contact was replaced: the old copy is found by passphrase and moved. A queued action for this shift stops the save first.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'shift1':card()},pending(A,'shift1','r-b1'));before=raw(pg)
    note=save_as(pg,A,[E2],P1);assert 'Resolve the queued action' in note,note;assert raw(pg)==before
    ctx.close()
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'other':card('other')},pending(A,'other','r-b1b'))
    note=save_as(pg,A,[E2],P1);assert 'moved' in note.lower(),note
    after=raw(pg);assert slot(E1) not in after and 'salt' in json.loads(after[slot(E2)]) and len(after)==1,after.keys()
    open_copy(pg,A,E1,P1);pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-message')).to_contain_text('No saved cards')
    posted(pg,A,E2,P1,{'r-b1b':'other'});ctx.close()
    # B2. Old format (email-only slot) whose email was replaced by a phone: found, moved, old slot freed, action sent from the new contact.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,'oldformat@example.invalid',A,P1,{'other':card('other')},pending(A,'other','r-b2'))
    note=save_as(pg,A,[PH],P1);assert 'moved' in note.lower(),note
    after=raw(pg);assert slot('oldformat@example.invalid') not in after and 'salt' in json.loads(after[slot(PH)]),after.keys()
    posted(pg,A,'0400 000 071',P1,{'r-b2':'other'});ctx.close()
    # C. Two copies each with a different unsent action: both survive the merge.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'p1':card('p1')},pending(A,'p1','r-c1'));seed(pg,E2,A,P1,{'p2':card('p2')},pending(A,'p2','r-c2'))
    note=save_as(pg,A,[E2,PH],P1);assert 'combined' in note,note
    after=raw(pg);assert slot(E1) not in after and json.loads(after[slot(PH)])=={'alias':slot(E2)},after.keys()
    posted(pg,A,PH,P1,{'r-c1':'p1','r-c2':'p2'});ctx.close()
    # C2. Two requests for the same shift still conflict: the second is stale.
    ctx,pg=new_page();pg.goto(url)
    for at,req in ((E1,'r-c3'),(E2,'r-c4')):seed(pg,at,A,P1,{'p1':card('p1')},pending(A,'p1',req))
    posted(pg,A,E1,P1,{'r-c3':'p1'});open_copy(pg,A,E2,P1);pg.get_by_role('button',name='Unlock this device copy').click()
    expect(pg.locator('#offline-message')).to_contain_text('0 action(s) confirmed. 1 need review');expect(pg.locator('#offline-cards')).to_contain_text('stale_version');ctx.close()
    # D. A pending action for the same card in both copies cannot be merged: refused, records byte-identical.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'p1':card('p1')},pending(A,'p1','r-d1'));seed(pg,E2,A,P1,{'p1':card('p1')},pending(A,'p1','r-d2'));before=raw(pg)
    note=save_as(pg,A,[E2,PH],P1);assert 'cannot be combined' in note,note;assert raw(pg)==before
    ctx.close()
    # E. Another member's copy with the same passphrase, and one with a different passphrase, are never touched or mentioned.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,'foreign1@example.invalid',B,P1,{'f':card('f')},pending(B,'f','r-f1'));seed(pg,'foreign2@example.invalid',B,P2,{'f':card('f')},{});seed(pg,E1,A,P1,{'other':card('other')},{})
    before=raw(pg);note=save_as(pg,A,[E2],P1);assert 'moved' in note.lower() and 'foreign' not in note.lower() and 'another' not in note.lower(),note
    after=raw(pg);same(before,after,[slot('foreign1@example.invalid'),slot('foreign2@example.invalid')]);assert slot(E1) not in after
    ctx.close()
    # F. A second tab changes a slot between the read and the transaction: nothing is written.
    ctx,pg=new_page();pg.goto(url);seed(pg,E1,A,P1,{'other':card('other')},pending(A,'other','r-f'));before=raw(pg)
    state['actor']=A;CONTACTS[A['id']]=verified(E2)
    pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(P1)
    pg.evaluate('''(slotKey)=>{const f=window.fetch;let armed=false;window.fetch=async(u,o)=>{const s=String(u);
      if(s.includes('/api/account/contacts'))armed=true;
      if(armed&&s.includes('/api/account/session')){armed=false;await new Promise(ok=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);r.onsuccess=()=>{const tx=r.result.transaction('vaults','readwrite');tx.objectStore('vaults').put({alias:'elsewhere'},slotKey);tx.oncomplete=ok}})}
      return f(u,o)}}''',slot(E2))
    pg.get_by_role('button',name='Save on this device').click();feedback=pg.locator('[data-offline-feedback]');expect(feedback).to_have_text(re.compile(r'\S'))
    assert 'changed in another tab' in feedback.inner_text(),feedback.inner_text()
    after=raw(pg);expected=dict(before);expected[slot(E2)]=json.dumps({'alias':'elsewhere'},separators=(',',':'));assert after==expected,(after.keys(),expected.keys())
    ctx.close()
    # ---- Round 3: what a save must note, delete, choose and clear while merging ----
    OLDA='oldalias@example.invalid'
    def open_vault(pg,value,phrase):return pg.evaluate(OPEN,[json.loads(raw(pg)[slot(value)]),phrase])
    def save_during(pg,member,values,phrase,code,arg):
        """Save as `member`; while it runs, another tab changes the store (`code(arg)` in this page). Returns the feedback."""
        state['actor']=member;CONTACTS[member['id']]=verified(*values)
        pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(phrase)
        pg.evaluate(ARM,[code,arg]);pg.get_by_role('button',name='Save on this device').click()
        feedback=pg.locator('[data-offline-feedback]');expect(feedback).to_have_text(re.compile(r'\S'));return feedback.inner_text()
    # I. Aliases that pointed at a merged-away copy are deleted with it, so no dangling alias is left behind.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'other':card('other')},{});seed(pg,E2,A,P1,{'third':card('third')},{});pg.evaluate(RAWPUT,[slot(OLDA),{'alias':slot(E1)}]);pg.evaluate(RAWPUT,[slot('foreignalias@example.invalid'),{'alias':slot('foreigntarget@example.invalid')}])
    note=save_as(pg,A,[E2],P1);assert 'combined' in note,note
    after=raw(pg);assert slot(OLDA) not in after and slot(E1) not in after,'the merged copy and its alias are gone'
    assert set(after)=={slot(E2),slot('foreignalias@example.invalid')},'only the merged copy and a slot that is not ours remain'
    ctx.close()
    # H. A second tab queues an action into a copy that this save would merge away (it is outside the current contacts):
    # the save aborts, the copy keeps the action, and the action still sends.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'other':card('other')},{});seed(pg,E2,A,P1,{'third':card('third')},{});before=raw(pg)
    changed=dict(memberId=A['id'],cards={'other':card('other')},pending=pending(A,'other','r-h'),requireActive=False)
    note=save_during(pg,A,[E2],P1,SEED,[slot(E1),P1,changed,SALT]);assert 'changed in another tab' in note,note
    after=raw(pg);same(before,after,[slot(E2)]);assert after[slot(E1)]!=before[slot(E1)] and set(after)==set(before),'the second tab\'s copy survives, nothing else moved'
    posted(pg,A,E1,P1,{'r-h':'other'});ctx.close()
    # H2. A second tab changes an alias slot that points at a copy being merged away: that slot is read and compared too, never deleted over the change.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'other':card('other')},{});seed(pg,E2,A,P1,{'third':card('third')},{});pg.evaluate(RAWPUT,[slot(OLDA),{'alias':slot(E1)}]);before=raw(pg)
    note=save_during(pg,A,[E2],P1,RAWPUT,[slot(OLDA),{'alias':'elsewhere'}]);assert 'changed in another tab' in note,note
    after=raw(pg);assert json.loads(after[slot(OLDA)])=={'alias':'elsewhere'},after[slot(OLDA)];same(before,after,[slot(E1),slot(E2)])
    ctx.close()
    # H3. The device copy is locked while the save does its last live check, or while it seals: nothing is written.
    LOCKED='The device copy was locked while it was being saved, so it was not changed. Try again.'
    LOCK="()=>{window.dispatchEvent(new Event('pagehide'))}"
    ctx,pg=new_page();pg.goto(url);seed(pg,E2,A,P1,{'third':card('third')},{});before=raw(pg)
    note=save_during(pg,A,[E2],P1,LOCK,None);assert note==LOCKED,note;assert raw(pg)==before
    state['actor']=A;pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(P1)
    pg.evaluate("()=>{const f=crypto.subtle.encrypt.bind(crypto.subtle);crypto.subtle.encrypt=async(...a)=>{const v=await f(...a);window.dispatchEvent(new Event('pagehide'));return v}}")
    pg.get_by_role('button',name='Save on this device').click();feedback=pg.locator('[data-offline-feedback]');expect(feedback).to_have_text(LOCKED);assert raw(pg)==before
    # locked during the first check: the reason is the lock, not an empty passphrase
    note=None;state['actor']=A;pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(P1)
    pg.evaluate("()=>{const f=window.fetch;let done=false;window.fetch=async(u,o)=>{if(!done&&String(u).includes('/session')){done=true;window.dispatchEvent(new Event('pagehide'))}return f(u,o)}}")
    pg.get_by_role('button',name='Save on this device').click();expect(feedback).to_have_text(LOCKED);assert raw(pg)==before
    ctx.close()
    # H4. A write that aborts for another reason is not called a change in another tab, and nothing is written.
    BREAK='''([method,name])=>{const p=IDBObjectStore.prototype,f=p[method];p[method]=function(...a){const r=f.apply(this,a),tx=this.transaction;if(name)Object.defineProperty(tx,'error',{value:new DOMException('x',name)});tx.abort();return r}}'''
    for name,want in (('QuotaExceededError','room'),(None,'could not store')):
        ctx,pg=new_page();pg.goto(url);seed(pg,E2,A,P1,{'third':card('third')},{});before=raw(pg);state['actor']=A;CONTACTS[A['id']]=verified(E2)
        pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(P1);pg.evaluate(BREAK,['put',name])
        pg.get_by_role('button',name='Save on this device').click();feedback=pg.locator('[data-offline-feedback]');expect(feedback).to_have_text(re.compile(r'\S'));note=feedback.inner_text()
        assert want in note and 'another tab' not in note,note;assert raw(pg)==before
        save_as(pg,A,[E2],P1);unlock_as(pg,A,E2,P1);expect(pg.locator('#offline-message')).to_contain_text('Server refresh complete',timeout=20000);before=raw(pg);pg.evaluate(BREAK,['put',name])
        pg.get_by_role('button',name='Queue · Accept driving shift').click();message=pg.locator('#offline-message');expect(message).to_contain_text(want);assert 'another tab' not in message.inner_text();assert raw(pg)==before
        open_copy(pg,A,E2,P1);pg.evaluate(BREAK,['delete',name]);pg.get_by_role('button',name='Erase this account’s device copy').click()
        expect(message).to_contain_text(want);assert 'another tab' not in message.inner_text();assert raw(pg)==before
        ctx.close()
    # H5. Locked while a write is under way: the transaction writes nothing, and 'locked' stays the last word.
    LOCKTX="()=>{const p=IDBObjectStore.prototype,f=p.get;p.get=function(...a){if(this.transaction.mode==='readwrite')window.dispatchEvent(new Event('pagehide'));return f.apply(this,a)}}"
    LOCKSEAL="()=>{const f=crypto.subtle.encrypt.bind(crypto.subtle);crypto.subtle.encrypt=async(...a)=>{const v=await f(...a);window.dispatchEvent(new Event('pagehide'));return v}}"
    for hook in (LOCKTX,LOCKSEAL):
        ctx,pg=new_page();save_as(pg,A,[E2],P1);unlock_as(pg,A,E2,P1);expect(pg.locator('#offline-message')).to_contain_text('Server refresh complete',timeout=20000);before=raw(pg);pg.evaluate(hook)
        pg.get_by_role('button',name='Queue · Accept driving shift').click();message=pg.locator('#offline-message');expect(message).to_have_text('Device copy locked.');pg.wait_for_timeout(300)
        expect(message).to_have_text('Device copy locked.');expect(pg.locator('#offline-cards')).to_be_empty();assert raw(pg)==before
        ctx.close()
    ctx,pg=new_page();save_as(pg,A,[E2],P1);before=raw(pg);open_copy(pg,A,E2,P1);pg.evaluate(LOCKTX);pg.get_by_role('button',name='Erase this account’s device copy').click()
    message=pg.locator('#offline-message');expect(message).to_have_text('Device copy locked.');pg.wait_for_timeout(300);expect(message).to_have_text('Device copy locked.');assert raw(pg)==before;ctx.close()
    # The same for the write made by unlock itself (no longer active) and for the one made by a refresh.
    ctx,pg=new_page();save_as(pg,A,[E2],P1);before=raw(pg);open_copy(pg,A,E2,P1);state['session']=401;pg.evaluate(LOCKTX);pg.get_by_role('button',name='Unlock this device copy').click()
    message=pg.locator('#offline-message');expect(message).to_have_text('Device copy locked.',timeout=20000);pg.wait_for_timeout(300);expect(message).to_have_text('Device copy locked.');state['session']=None;assert raw(pg)==before;ctx.close()
    ctx,pg=new_page();save_as(pg,A,[E2],P1);unlock_as(pg,A,E2,P1);message=pg.locator('#offline-message');expect(message).to_contain_text('Server refresh complete',timeout=20000);before=raw(pg);pg.evaluate(LOCKTX)
    pg.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(message).to_have_text('Device copy locked.');pg.wait_for_timeout(300);expect(message).to_have_text('Device copy locked.');expect(pg.locator('#offline-cards')).to_be_empty();assert raw(pg)==before;ctx.close()
    # H6. Only a 401 or another account that can be read sets "reconnect first". Anything unclear leaves the copy as it was.
    for how in ('cut','empty',429,403,503):
        ctx,pg=new_page();save_as(pg,A,[E2],P1);before=raw(pg);open_copy(pg,A,E2,P1);state['session']=how;pg.get_by_role('button',name='Unlock this device copy').click()
        if how=='cut':expect(pg.locator('#offline-cards')).to_contain_text('Private pickup')  # as good as no connection
        else:expect(pg.locator('#offline-message')).to_contain_text('Workspace unavailable')
        pg.wait_for_function("!document.querySelector('#offline-unlock').hidden||document.querySelector('#offline-cards article')")
        state['session']=None;assert raw(pg)==before,how
        if how=='cut':
            state['session']=429;pg.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(pg.locator('#offline-message')).to_contain_text('Workspace unavailable');state['session']=None;assert raw(pg)==before
        ctx.close()
    # a request the browser gave up on (AbortError) is no connection: the copy opens as offline
    ctx,pg=new_page();save_as(pg,A,[E2],P1);before=raw(pg);open_copy(pg,A,E2,P1)
    pg.evaluate("()=>{const f=window.fetch;window.fetch=async(u,o)=>{if(String(u).includes('/api/'))throw new DOMException('stopped','AbortError');return f(u,o)}}")
    pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-cards')).to_contain_text('Private pickup',timeout=20000);assert raw(pg)==before;ctx.close()
    ctx,pg=new_page();save_as(pg,A,[E2],P1);open_copy(pg,A,E2,P1);state['session']=401;pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-message')).to_contain_text('Sign in to the original active account');state['session']=None
    assert open_vault(pg,E2,P1)['requireActive'] is True;ctx.close()
    # J. The newest copy of each card wins, whichever vault holds it: E1 is newer for one card and older for another.
    def stamped(card_id,pickup,at):return dict(card(card_id),pickup=pickup,syncedAt=at)
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E2,A,P1,{'shared':stamped('shared','Older pickup','2026-12-01T00:00:00.000Z'),'keep':stamped('keep','Newest pickup','2026-12-03T00:00:00.000Z')},{})
    seed(pg,E1,A,P1,{'shared':stamped('shared','Newer pickup','2026-12-02T00:00:00.000Z'),'keep':stamped('keep','Stale pickup','2026-12-01T00:00:00.000Z')},{})
    note=save_as(pg,A,[E2],P1);assert 'combined' in note,note
    cards=open_vault(pg,E2,P1)['cards'];assert cards['shared']['pickup']=='Newer pickup' and cards['keep']['pickup']=='Newest pickup',{k:c['pickup'] for k,c in cards.items()}
    ctx.close()
    # K. A merged copy that was marked "reconnect first" opens again after the save, which just proved the same active account.
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E2,A,P1,{'third':card('third')},{},require=True);seed(pg,E1,A,P1,{'other':card('other')},{},require=True)
    assert open_vault(pg,E2,P1)['requireActive'] is True
    note=save_as(pg,A,[E2],P1);assert 'combined' in note,note
    assert open_vault(pg,E2,P1)['requireActive'] is False,'cleared on save'
    pg.wait_for_function('!!navigator.serviceWorker.controller');ctx.set_offline(True);open_copy(pg,A,E2,P1);pg.get_by_role('button',name='Unlock this device copy').click()
    expect(pg.locator('#offline-cards')).to_contain_text('Private pickup');expect(pg.locator('#offline-message')).not_to_contain_text('Reconnect with the original')
    ctx.close()
    # L. Between opening a copy and confirming Erase, another tab moves it and saves a different copy in the same slot at the
    # same revision. The erase must not delete the copy it never opened, nor any alias.
    def erase_during(pg,member,login,phrase,code,arg):
        open_copy(pg,member,login,phrase)
        pg.evaluate("""([code,arg])=>{const run=eval('('+code+')'),f=crypto.subtle.decrypt.bind(crypto.subtle);let done=false;
          crypto.subtle.decrypt=async(...a)=>{const v=await f(...a);if(!done){done=true;await run(arg)}return v}}""",[code,arg])
        pg.get_by_role('button',name='Erase this account’s device copy').click();message=pg.locator('#offline-message');expect(message).to_have_text(re.compile(r'erased|another tab'),timeout=20000);return message.inner_text()
    ctx,pg=new_page();pg.goto(url)
    seed(pg,E1,A,P1,{'other':card('other')},{},aliases=[slot(OLDA)]);pg.evaluate(RAWPUT,[slot(OLDA),{'alias':slot(E1)}])
    newer=dict(memberId=B['id'],cards={'third':card('third')},pending=pending(B,'third','r-l'),requireActive=False)
    OTHERSALT=base64.b64encode(bytes(range(40,56))).decode()
    note=erase_during(pg,A,E1,P1,SEED,[slot(E1),P2,newer,OTHERSALT]);assert 'another tab' in note and 'Lock and reopen' not in note,note
    left=raw(pg);assert json.loads(left[slot(E1)])['salt']==OTHERSALT,'the newer copy survives';assert slot(OLDA) in left,'and so does the alias';ctx.close()
    # L2. An unchanged copy is erased with the aliases that point at it; an alias that now points elsewhere stays.
    ctx,pg=new_page();pg.goto(url);ALIAS2='alias2@example.invalid'
    seed(pg,E1,A,P1,{'other':card('other')},{},aliases=[slot(OLDA),slot(ALIAS2)]);pg.evaluate(RAWPUT,[slot(OLDA),{'alias':slot(E1)}]);pg.evaluate(RAWPUT,[slot(ALIAS2),{'alias':'elsewhere'}])
    open_copy(pg,A,E1,P1)
    pg.evaluate("window.__tx=0;const t1=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(n,m,...r){if(m==='readwrite')window.__tx++;return t1.call(this,n,m,...r)};0")
    pg.get_by_role('button',name='Erase this account’s device copy').click();expect(pg.locator('#offline-message')).to_contain_text('Device copy erased')
    assert pg.evaluate('window.__tx')==1,'one transaction';left=raw(pg);assert set(left)=={slot(ALIAS2)},left;ctx.close()
    # 5. Two tabs save the same member's copy at once: one copy results and either contact opens it.
    ctx,pg=new_page();pg2=ctx.new_page();pg2.set_default_timeout(20000);state['actor']=A;CONTACTS[A['id']]=verified('61400000011',X)
    for page in (pg,pg2):page.goto(url);page.get_by_text('Save a private offline shift card').click();page.get_by_label('Device passphrase').fill(P1)
    pg.get_by_role('button',name='Save on this device').click();pg2.get_by_role('button',name='Save on this device').click()
    notes=[]
    for page in (pg,pg2):
        feedback=page.locator('[data-offline-feedback]');expect(feedback).to_have_text(re.compile(r'\S'));notes.append(feedback.inner_text())
    assert any(n.startswith('Saved on this device') for n in notes),notes
    both=raw(pg);assert sorted(('alias' in v) for v in both.values())==[False,True],both
    unlock_as(pg,A,'61400000011',P1);unlock_as(pg,A,X,P1)
    ctx.close()
    state['follow']=False

def reconnect(page):
    """Take the page's context back online and make sure the page hears it, as a real reconnect would.
    Chromium 151 (build 1234, the browser Playwright 1.62.0 installs) does not fire `online` in a page that the
    service worker served while the context was offline, although navigator.onLine turns true. Later builds
    (1243, 1255) fire it. When the browser stays silent, send the event it owes, once, so this checks the app."""
    page.evaluate("window.__onlineEvents=0;addEventListener('online',()=>{window.__onlineEvents++});1")
    page.context.set_offline(False)
    try:page.wait_for_function('window.__onlineEvents>0',timeout=2000)
    except PlaywrightTimeoutError:
        assert page.evaluate('navigator.onLine'),'the context went online but the page still reports offline'
        page.evaluate("dispatchEvent(new Event('online'))")

def a11y_scenarios(browser):
    """Keyboard focus and button names on the offline cards (audit M1, M8). Nothing here changes what is saved, queued or deleted."""
    state.update(actor=actor,contacts_fail=False,follow=False);shift.update(driverStatus='assigned',version=1);state['posts'].clear()
    ctx=browser.new_context(viewport={'width':375,'height':740});pg=ctx.new_page();pg.set_default_timeout(20000);pg.on('dialog',lambda d:d.accept());fails=[]
    def ck(name,ok,detail=''):
        if not ok:fails.append(name+' -> '+str(detail));print('  RED:',name,detail)
    ACT="(()=>{const a=document.activeElement;return a===document.body?'body':a.tagName.toLowerCase()+(a.name?'['+a.name+']':'')+' '+(a.getAttribute('aria-label')||a.textContent||'').trim().slice(0,50)+(a.closest('#offline-cards')?' @cards':'')})()"
    def act():return pg.evaluate(ACT)
    def focus_is(want):
        got=act()
        for _ in range(40):
            if want in got:return True,got
            pg.wait_for_timeout(50);got=act()
        return want in got,got
    P1,P2='first fictional passphrase','second fictional passphrase'
    pg.goto(url);pg.get_by_text('Save a private offline shift card').click();pg.get_by_label('Device passphrase').fill(P1)
    pg.get_by_role('button',name='Save on this device').click();expect(pg.locator('[data-offline-feedback]')).to_contain_text('Saved on this device')
    ck('M1 focus stays on the Save button after saving',focus_is('Save on this device')[0],act())
    pg2=ctx.new_page();pg2.set_default_timeout(20000);pg2.goto(url);pg2.get_by_text('Save a private offline shift card').click();pg2.get_by_label('Device passphrase').fill(P2)
    pg2.get_by_role('button',name='Save on this device').click();expect(pg2.get_by_role('button',name='Create a separate copy')).to_be_visible()
    got=pg2.evaluate("document.activeElement.name||document.activeElement.tagName");ck('M1 focus moves to the repeated-passphrase field when it appears',got=='again',got);pg2.close()
    pg.goto(url+'/offline-shift');pg.get_by_label('Phone number or email').fill(actor['email']);pg.get_by_label('Device passphrase').fill(P1)
    ck('the field says an older copy opens with the account reference',pg.get_by_label('older copy').count()==1)
    pg.get_by_role('button',name='Unlock this device copy').click();expect(pg.locator('#offline-cards')).to_contain_text('Private pickup')
    ck('M1 focus lands in the cards after unlock',focus_is('@cards')[0],act())
    names=[b.get_attribute('aria-label') for b in pg.locator('#offline-cards button[data-shift]:not([data-shift=""])').all()]
    ck('M8 queue and remove buttons name the card',all(n and 'Caulfield Tank' in n and '2026-12-03' in n for n in names) and len(names)>=3,names)
    pg.get_by_role('button',name=re.compile(r'^Queue · Accept driving shift')).click();expect(pg.locator('#offline-cards')).to_contain_text('Queued on this device')
    ck('M1 focus stays on the card after queueing',focus_is('Discard pending action')[0],act())
    ck('M8 discard names the card',pg.get_by_role('button',name=re.compile(r'^Discard pending action for Caulfield Tank')).count()==1)
    pg.get_by_role('button',name=re.compile(r'^Discard pending action')).click();expect(pg.locator('#offline-cards')).not_to_contain_text('Queued on this device')
    ck('M1 focus stays on the card after discarding',focus_is('@cards')[0] and 'body' not in act(),act())
    pg.get_by_role('button',name=re.compile(r'^Remove card for Caulfield Tank')).click();expect(pg.locator('#offline-cards')).to_contain_text('No shifts saved')
    ck('M1 focus stays in the cards after removing the card',focus_is('@cards')[0],act())
    pg.screenshot(path=os.path.join(os.environ['MT_SHOTS'],'a11y-5-offline-cards.png')) if os.environ.get('MT_SHOTS') else None
    pg.get_by_role('button',name='Lock',exact=True).click()
    got=pg.evaluate("document.activeElement.name||document.activeElement.tagName");ck('M1 focus goes to the sign-in field after Lock',got=='login',got)
    ctx.close();assert not fails,'offline accessibility checks failed: '+'; '.join(fails)

server=ThreadingHTTPServer(('127.0.0.1',0),Handler);Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}'
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage']);ctx=browser.new_context();p=ctx.new_page();p.set_default_timeout(12000);p.on('dialog',lambda d:d.accept())
        p.goto(url);p.get_by_text('Save a private offline shift card').click();p.get_by_label('Device passphrase').fill('fictional test passphrase');p.get_by_role('button',name='Save on this device').click();expect(p.locator('[data-offline-feedback]')).to_contain_text('Saved on this device');p.wait_for_function('!!navigator.serviceWorker.controller')
        state['contacts_fail']=True;p.get_by_label('Device passphrase').fill('fictional test passphrase');p.get_by_role('button',name='Save on this device').click();expect(p.locator('[data-offline-feedback]')).to_contain_text('Could not read your verified contacts');state['contacts_fail']=False
        stored=p.evaluate('''async()=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const all=db.transaction('vaults').objectStore('vaults').getAll();return new Promise(ok=>all.onsuccess=()=>ok(JSON.stringify(all.result)));}'''); assert 'unverified@example' not in stored and 'Private pickup' not in stored and 'member1' not in stored and 'driver@example' not in stored and '61412345678' not in stored and '0412' not in stored and 'passphrase' not in stored
        def unlock(phrase='fictional test passphrase',login=actor['email']):
            p.get_by_label('Phone number or email').fill(login);p.get_by_label('Device passphrase').fill(phrase);p.get_by_role('button',name='Unlock this device copy').click()
        ctx.set_offline(True);p.reload();p.get_by_role('link',name='Unlock saved shift cards').click();unlock('wrong passphrase');expect(p.locator('#offline-message')).to_contain_text('Unable to unlock');expect(p.locator('body')).not_to_contain_text('Private pickup');unlock();expect(p.locator('#offline-cards')).to_contain_text('Private pickup');p.get_by_role('button',name='Lock',exact=True).click();unlock(login='unverified@example.invalid');expect(p.locator('#offline-message')).to_contain_text('No saved cards');unlock(login='0412 345 678');expect(p.locator('#offline-cards')).to_contain_text('Private pickup');p.get_by_role('button',name='Lock',exact=True).click();unlock(login='  +61 412 345 678 ');expect(p.locator('#offline-cards')).to_contain_text('Private pickup');p.get_by_role('button',name='Lock',exact=True).click();unlock(login='Driver@Example.invalid');expect(p.locator('#offline-cards')).to_contain_text('Private pickup');expect(p.locator('body')).not_to_contain_text('Other private crew');expect(p.locator('#offline-cards')).to_contain_text('Last synced');expect(p.locator('#offline-cards')).to_contain_text('Auckland time');p.get_by_role('button',name='Queue · Accept driving shift').click();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device');assert not state['posts'];p.reload();unlock();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device')
        shift['version']=2;reconnect(p);expect(p.locator('#offline-cards')).to_contain_text('stale_version');assert len(state['posts'])==1; p.get_by_role('button',name='Discard pending action').click();p.get_by_role('button',name='Queue · Accept driving shift').click();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device');state['drop']=True;p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('pending action can be retried');p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert len(state['confirmed'])==1 and state['posts'][-1]==state['posts'][-2] and state['posts'][-1]['expectedMemberId']==actor['id'];expect(p.locator('#offline-cards')).to_contain_text('accepted')
        p.get_by_role('button',name='Queue · Withdraw as driver').click();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device');posts=len(state['posts']);state['actor']=other;p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('original account');expect(p.locator('body')).not_to_contain_text('Private pickup');assert len(state['posts'])==posts;ctx.set_offline(True);unlock();expect(p.locator('#offline-message')).to_contain_text('Reconnect with the original');assert len(state['posts'])==posts
        state['actor']=dict(actor,status='revoked');ctx.set_offline(False);unlock();expect(p.locator('#offline-message')).to_contain_text('Unsent actions remain encrypted');expect(p.locator('body')).not_to_contain_text('Private pickup');p.get_by_label('Phone number or email').fill('0412 345 678');p.get_by_label('Device passphrase').fill('fictional test passphrase');p.get_by_role('button',name='Erase this account’s device copy').click();expect(p.locator('#offline-message')).to_contain_text('Device copy erased')
        left=p.evaluate('''async()=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const all=db.transaction('vaults').objectStore('vaults').getAllKeys();return new Promise(ok=>all.onsuccess=()=>ok(all.result.length));}''');assert left==0,'erasing by one contact leaves no record under the other';unlock(login=actor['email']);expect(p.locator('#offline-message')).to_contain_text('No saved cards');defect_scenarios(browser);browser.close()
        print('PASS offline shell, opt-in encrypted storage, locked reload, private fields, conflict, same-account replay after lost acknowledgement, account switch/revocation lock and local removal.')
    with sync_playwright() as pw2:
        browser2=pw2.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage']);a11y_scenarios(browser2);browser2.close()
        print('PASS offline focus and button names (keyboard)')
finally:
    server.shutdown();server.server_close()
