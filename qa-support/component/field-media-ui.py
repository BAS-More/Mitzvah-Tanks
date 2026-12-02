"""Exercise the actual file picker, network choice and retry controls with synthetic HTTP responses."""
import hashlib
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
script = (root / 'app/field-media.js').read_text()
base = 'http://127.0.0.1:16496'
page_html = '<div id="root"></div><script>const e = s=>String(s??""); let account={id:"driver"}; let fieldCommunityInfo={currency:"KWD",locale:"en-AU"};'+script+"""
document.getElementById('root').innerHTML=fieldMediaPanel()+fieldMediaPanel({id:'shift'});
Object.defineProperty(navigator,'connection',{configurable:true,value:{type:'cellular',saveData:true}});
</script>"""
original = b'\xff\xd8\xff' + b'a' * (1024*1024+12)
state = {'start':[], 'parts':[], 'received':set(), 'lost':False, 'completed':False, 'claim':None}
def serve(route):
    req=route.request
    path=req.url.removeprefix(base)
    if path=='/':return route.fulfill(content_type='text/html',body=page_html)
    if path=='/api/field/media/profile':return route.fulfill(json={'mode':'unavailable'})
    if req.method=='GET' and path.startswith('/api/field/media'):
        shift='?shiftId=' in path
        return route.fulfill(json={'canUpload':{'licence':not shift,'receipt':shift},'storageAvailable':True,'documents':[],'expenses':[]})
    if path=='/api/field/media/expenses':
        state['claim']=req.post_data_json
        return route.fulfill(json={'expense':{}})
    if path=='/api/field/media' and req.method=='POST':
        info=req.post_data_json;state['start'].append(info)
        assert info['sha256']==hashlib.sha256(original).hexdigest()
        return route.fulfill(json={'media':info,'received':sorted(state['received']),'chunkSize':1024*1024})
    if '/parts/' in path:
        part=int(path.split('/')[-1]);state['parts'].append(part)
        bs=req.post_data_buffer
        assert req.headers['x-chunk-sha256']==hashlib.sha256(bs).hexdigest()
        if part==1 and not state['lost']:
            state['lost']=True
            return route.fulfill(status=503,json={'error':'synthetic_interruption'})
        state['received'].add(part)
        return route.fulfill(json={'part':part})
    if path.endswith('/complete'):
        state['completed']=True
        return route.fulfill(json={'media':{'id':state['start'][-1]['id'],'uploadedAt':'synthetic'}})
    return route.fulfill(status=404)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--disable-dev-shm-usage'])
    ctx=browser.new_context();ctx.route('**/*',serve)
    tab=ctx.new_page();tab.set_default_timeout(7000);tab.goto(base)
    p=tab.locator('[data-field-media-panel=""]');p.locator('summary').click()
    form=p.locator('[data-document-upload="licence"]');file={'name':'fixture.jpg','mimeType':'image/jpeg','buffer':original}
    form.locator('[name="file"]').set_input_files(file)
    action=form.get_by_role('button',name='Upload driver licence')
    tab.once('dialog',lambda d:d.dismiss()); action.click()
    expect(p.get_by_role('status')).to_contain_text('Upload paused'); assert not state['start']
    tab.once('dialog',lambda d:d.accept()); action.click()
    expect(p.get_by_role('status')).to_have_text('synthetic interruption'); assert state['parts']==[0,1]
    tab.reload();p.locator('summary').click();form.locator('[name="file"]').set_input_files(file)
    tab.once('dialog',lambda d:d.accept());action.click()
    expect(p.get_by_role('status')).to_have_text('Saved.')
    assert state['completed'] and state['parts']==[0,1,1] and state['start'][0]['id']==state['start'][1]['id']
    q=tab.locator('[data-field-media-panel="shift"]');q.locator('summary').click()
    f=q.locator('[data-document-claim]');f.get_by_label('Purpose').fill('Synthetic reimbursement')
    amount=f.get_by_label('Amount (KWD)');assert amount.get_attribute('step')=='0.001';amount.fill('1.234')
    f.get_by_role('button').click();expect(q.get_by_role('status')).to_have_text('Saved.')
    assert state['claim']['requestedCents']==1234
    assert tab.evaluate("fmScale('JPY')")==1 and tab.evaluate("fmScale('AUD')")==100
    browser.close()
print('PASS Chromium private upload: metered denial, deliberate override, interrupted original, refresh/reselect/deduplicated resume, SHA-256 and three currency precision cases.')
