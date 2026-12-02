import os
from playwright.sync_api import sync_playwright,expect
from account_page_fixture import built_account_page, fulfill_shared_account_request

html=built_account_page()
base='https://mt-account.test'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-gpu']+(['--single-process'] if os.name=='posix' else []))
 c=b.new_context(service_workers='block');p=c.new_page();p.set_default_timeout(2000)
 errors=[]
 p.on('pageerror',lambda err:errors.append(str(err)))
 mine={'id':'a1','subject':'private-self','status':'unassigned','role':None,'version':1,'email':'crew@example.invalid','name':'Fixture Member'}
 member={'id':'p2','status':'pending','role':None,'version':1,'email':'r@example.org','name':'Rachel'}
 def route(r):
  uri=r.request.url[len(base):]
  if fulfill_shared_account_request(r,uri):return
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
  expect(p.locator('#field-home')).to_contain_text('No tanks have been added' if role in ('admin','organiser') else 'No shifts assigned.')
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
 assert not errors,errors
 print('PASS request/pending, four canonical homes, active Admin-only sample, install controls, approve, revoke and restore, settings redirect')
 b.close()
