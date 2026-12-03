"""Exercise the real offline card, IndexedDB, service worker and replay UI with synthetic API responses."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
module = (root / 'app/field-offline.js').read_text()
shell = (root / 'app/field-offline.html').read_text().replace('/*__FIELD_OFFLINE__*/', module)
sw = (root / 'worker/sw.js').read_text().replace('/*__OFFLINE_SHELL__*/ null', json.dumps(shell))
actor = dict(id='member1', role='driver', status='active', email='driver@example.invalid', subject='test-driver')
CONTACTS = {'member1': [dict(kind='phone', value='61412345678', verified=True), dict(kind='email', value='driver@example.invalid', verified=True), dict(kind='email', value='unverified@example.invalid', verified=False)]}
other = dict(actor, id='member2', email='other@example.invalid')
CONTACTS['member2'] = [dict(kind='email', value='other@example.invalid', verified=True)]
shift = dict(id='shift1', tankId='t1', driverId=actor['id'], driverStatus='assigned', date='2026-12-03', start='09:00', end='14:00', pickup='Private pickup', destination='Private destination', returnTo='Private return', version=1, crew=[{'memberId':'private-id','name':'Other private crew'}])
roster = dict(tanks=[{'id':'t1','name':'Caulfield Tank'}],shifts=[shift]); state = dict(actor=actor,posts=[],confirmed={},drop=False,contacts_fail=False)
class Handler(BaseHTTPRequestHandler):
    def send(self, data, status=200, content='application/json'):
        body = (json.dumps(data) if content=='application/json' else data).encode()
        self.send_response(status); self.send_header('Content-Type', content); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path=='/api/account/session': return self.send({'account':state['actor']})
        if self.path=='/api/account/contacts':
            if state['contacts_fail']: return self.send({'error':'unavailable'},503)
            return self.send({'contacts':CONTACTS.get(state['actor']['id'],[]),'checkedAt':None,'checkRecent':False})
        if self.path=='/api/field/roster': return self.send(roster)
        if self.path=='/sw.js': return self.send(sw,content='application/javascript')
        if self.path=='/offline-shift': return self.send(shell,content='text/html')
        if self.path=='/':
            html='<body><main></main><script>const account='+json.dumps(actor)+';const fieldCommunityInfo={name:"Auckland",timeZone:"Pacific/Auckland",locale:"en-NZ"};\n'+module+'\ndocument.querySelector("main").innerHTML=fieldOfflinePanel('+json.dumps(shift)+')</script></body>'
            return self.send(html,content='text/html')
        return self.send({},404)
    def do_POST(self):
        if self.path!='/api/field/roster':return self.send({},404)
        b=json.loads(self.rfile.read(int(self.headers['Content-Length'])));state['posts'].append(b)
        if state['actor']['id']!=b['expectedMemberId']:return self.send({'error':'account_changed'},403)
        if b['requestId'] in state['confirmed']:return self.send({'id':b['shiftId'],'replayed':True})
        if b['version']!=shift['version']:return self.send({'error':'stale_version'},409)
        state['confirmed'][b['requestId']]=b;shift['version']+=1;shift['driverStatus']='accepted'
        if state['drop']:state['drop']=False;return self.send({'error':'temporary_error'},503)
        return self.send({'id':b['shiftId']})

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
        shift['version']=2;ctx.set_offline(False);expect(p.locator('#offline-cards')).to_contain_text('stale_version');assert len(state['posts'])==1; p.get_by_role('button',name='Discard pending action').click();p.get_by_role('button',name='Queue · Accept driving shift').click();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device');state['drop']=True;p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('pending action can be retried');p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('1 action(s) confirmed');assert len(state['confirmed'])==1 and state['posts'][-1]==state['posts'][-2] and state['posts'][-1]['expectedMemberId']==actor['id'];expect(p.locator('#offline-cards')).to_contain_text('accepted')
        p.get_by_role('button',name='Queue · Withdraw as driver').click();expect(p.locator('#offline-cards')).to_contain_text('Queued on this device');posts=len(state['posts']);state['actor']=other;p.get_by_role('button',name='Refresh cards and sync queued actions').click();expect(p.locator('#offline-message')).to_contain_text('original account');expect(p.locator('body')).not_to_contain_text('Private pickup');assert len(state['posts'])==posts;ctx.set_offline(True);unlock();expect(p.locator('#offline-message')).to_contain_text('Reconnect with the original');assert len(state['posts'])==posts
        state['actor']=dict(actor,status='revoked');ctx.set_offline(False);unlock();expect(p.locator('#offline-message')).to_contain_text('Unsent actions remain encrypted');expect(p.locator('body')).not_to_contain_text('Private pickup');p.get_by_label('Phone number or email').fill('0412 345 678');p.get_by_label('Device passphrase').fill('fictional test passphrase');p.get_by_role('button',name='Erase this account’s device copy').click();expect(p.locator('#offline-message')).to_contain_text('Device copy erased')
        left=p.evaluate('''async()=>{const r=indexedDB.open('mitzvah-private-shift-cards',1);const db=await new Promise(ok=>r.onsuccess=()=>ok(r.result));const all=db.transaction('vaults').objectStore('vaults').getAllKeys();return new Promise(ok=>all.onsuccess=()=>ok(all.result.length));}''');assert left==0,'erasing by one contact leaves no record under the other';unlock(login=actor['email']);expect(p.locator('#offline-message')).to_contain_text('No saved cards');browser.close()
        print('PASS offline shell, opt-in encrypted storage, locked reload, private fields, conflict, same-account replay after lost acknowledgement, account switch/revocation lock and local removal.')
finally:
    server.shutdown();server.server_close()
