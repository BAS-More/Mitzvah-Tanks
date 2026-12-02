import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import json
root=Path(os.environ.get('MT_APP_ROOT', '.')).resolve() / 'app'
html=(root/'account.html').read_text()
for marker, module in {'MOBILE_INSTALL':'mobile-install','ACCOUNT_POSITIONS':'account-positions','ACCOUNT_INVITES':'account-invites'}.items():
 html=html.replace(f'/*__{marker}__*/',(root/f'{module}.js').read_text())
base='https://mt-account.test'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--single-process','--disable-gpu'])
 c=b.new_context(service_workers='block');p=c.new_page();p.set_default_timeout(2000)
 mine={'id':'a1','subject':'private-self','status':'unassigned','role':None,'version':1,'email':'crew@example.invalid','name':'Fixture Member'}
 member={'id':'p2','status':'pending','role':None,'version':1,'email':'r@example.org','name':'Rachel'}
 def route(r):
  uri=r.request.url[len(base):]
  if uri=='/api/account/session':r.fulfill(json={'account':dict(mine)});return
  if uri=='/api/account/request':mine.update(status='pending');r.fulfill(json={'account':dict(mine)});return
  if uri=='/api/account/positions':
   positions=[{'id':name,'name':name.title(),'baseRole':name,'builtin':True,'version':1,'tank':'','grants':{}} for name in ('admin','organiser','driver','bochur')]
   r.fulfill(json={'features':[], 'positions':positions});return
  if uri=='/api/account/members':
   if r.request.method=='GET':r.fulfill(json={'members':[dict(member),dict(mine)]});return
   payload=r.request.post_data_json;assert member['version']==payload['version'];member.update(payload);member['version']+=1;r.fulfill(json={'member':dict(member)});return
  r.fulfill(body=html if uri.startswith('/home/') or uri=='/' else '',content_type='text/html')
 c.route(base+'/**',route)
 p.goto(base+'/');p.get_by_role('button',name='Request access').click();expect(p.get_by_role('heading',name='Access request pending')).to_be_visible()
 p.get_by_text('My account').click();expect(p.get_by_text('private-self')).to_be_visible()
 for role in ['driver','bochur','organiser','admin']:
  mine.update(role=role,status='active')
  p.goto(base+'/')
  expect(p.get_by_role('heading',name=role.title()+' home')).to_be_visible()
  assert p.url==base+'/home/'+role
  assert p.get_by_role('link',name='Open practice workspace').count()==int(role=='admin')
  assert p.get_by_role('button',name='Install app').count()==1
 p.get_by_role('combobox',name='Position for Rachel').select_option('driver');p.get_by_role('button',name='Approve access').click()
 expect(p.locator('[data-member-id="p2"]')).to_contain_text('Active')
 p.on('dialog',lambda d:d.accept())
 p.locator('[data-member-id="p2"]').get_by_role('button',name='Revoke access').click()
 expect(p.locator('[data-member-id="p2"]')).to_contain_text('Revoked')
 p.locator('[data-member-id="p2"]').get_by_role('button',name='Restore access').click()
 expect(p.locator('[data-member-id="p2"]')).to_contain_text('Active')
 p.goto(base+'/#settings');p.wait_for_url(base+'/home/admin#settings')
 expect(p.get_by_role('heading',name='Positions',exact=True)).to_be_visible()
 print('PASS request/pending, four canonical homes, active Admin-only sample, install controls, approve, revoke and restore, settings redirect')
 b.close()
