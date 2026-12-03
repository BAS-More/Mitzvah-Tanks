import os
from datetime import datetime
from playwright.sync_api import sync_playwright,expect
from account_page_fixture import built_account_page, fulfill_shared_account_request

html=built_account_page()
base='https://mt-account.test'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-gpu']+(['--single-process'] if os.name=='posix' else []))
 c=b.new_context(service_workers='block');p=c.new_page();p.set_default_timeout(2000)
 errors=[]
 p.on('pageerror',lambda err:errors.append(str(err)))
 mine={'id':'a1','subject':'private-self','status':'active','role':'driver','version':1,'email':'crew@example.invalid','name':'Fixture Member'}
 member={'id':'p2','status':'pending','role':None,'version':1,'email':'r@example.org','name':'Rachel'}
 def route(r):
  uri=r.request.url[len(base):]
  if fulfill_shared_account_request(r,uri):return
  if uri=='/api/account/session':r.fulfill(json={'account':dict(mine)});return
  if uri=='/api/account/contacts':r.fulfill(json={'contacts':[],'checkedAt':None,'checkRecent':False});return
  assert uri!='/api/account/request','the retired request route is never called'
  if uri=='/api/account/positions':
   positions=[{'id':name,'name':name.title(),'baseRole':name,'builtin':True,'version':1,'tank':'','grants':{}} for name in ('admin','organiser','driver','bochur')]
   r.fulfill(json={'features':[], 'positions':positions});return
  if uri=='/api/account/members':
   if r.request.method=='GET':r.fulfill(json={'members':[dict(member),dict(mine)]});return
   payload=r.request.post_data_json;assert member['version']==payload['version'];member.update(payload);member['version']+=1;r.fulfill(json={'member':dict(member)});return
  r.fulfill(body=html if uri.startswith('/home/') or uri=='/' else '',content_type='text/html')
 c.route(base+'/**',route)
 p.goto(base+'/');expect(p.get_by_role('heading',name='Driver home')).to_be_visible()
 assert p.get_by_role('button',name='Request access').count()==0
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

 # ---- Sign in by phone or email, the extra check, sign-out and contacts (375 px and desktop) ----
 shots=os.environ.get('MT_SHOTS')
 def sign_in_scenario(width,height):
  tag='w%d'%width
  st={'session':None,'starts':[],'verifies':[],'checks':[],'checkVerifies':[],'outs':[],'patches':0,'added':[],'confirms':[],'contacts':[{'kind':'phone','value':'61412345678','verified':True}],'checked':False,'whatsapp':True,'urls':[],'checkFail':[(409,'check_unavailable')],'confirmDown':True,'outEnded':True}
  admin={'id':'a1','subject':'member:a1','status':'active','role':'admin','version':1,'email':'','name':'Admin Person','positionId':'admin','positionName':'Admin',
   'contacts':[{'kind':'phone','value':'61412345678','verified':True},{'kind':'email','value':'admin@example.invalid','verified':True}]}
  rachel={'id':'p2','status':'active','role':'driver','positionId':'driver','version':1,'email':'r@example.org','name':'Rachel'}
  cx=b.new_context(service_workers='block',viewport={'width':width,'height':height});pg=cx.new_page();pg.set_default_timeout(3000);errs=[]
  pg.on('pageerror',lambda err:errs.append(str(err)));pg.on('request',lambda q:st['urls'].append(q.url));pg.clock.install(time=datetime(2026,12,3,12,0,0))
  def handle(r):
   uri=r.request.url[len(base):];method=r.request.method
   if fulfill_shared_account_request(r,uri):return
   if uri=='/api/account/session':
    r.fulfill(status=200,json={'account':dict(admin)}) if st['session'] else r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri=='/api/auth/options':r.fulfill(json={'whatsapp':st['whatsapp']});return
   if uri=='/api/auth/start':
    body=r.request.post_data_json;st['starts'].append(body)
    if '@' not in body['contact'] and not st['whatsapp']:r.fulfill(status=503,json={'error':'whatsapp_unavailable'});return
    r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/auth/verify':
    body=r.request.post_data_json;st['verifies'].append(body)
    if body['code'].replace(' ','')=='123456':st['session']=True;r.fulfill(json={'signedIn':True});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/auth/sign-out-everywhere' and st['outEnded']:st['outEnded']=False;st['outs'].append(uri);st['session']=None;r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri in('/api/auth/sign-out','/api/auth/sign-out-everywhere'):st['outs'].append(uri);st['session']=None;r.fulfill(json={'signedOut':True});return
   if uri=='/api/auth/check/start':
    st['checks'].append(r.request.post_data_json)
    if st['checkFail']:code,err=st['checkFail'].pop(0);r.fulfill(status=code,json={'error':err});return
    r.fulfill(status=202,json={'sent':True,'kind':'email'});return
   if uri=='/api/auth/check/verify':
    body=r.request.post_data_json;st['checkVerifies'].append(body)
    if body['code'].replace(' ','')=='654321':st['checked']=True;r.fulfill(json={'checked':True,'checkedAt':1790000000000});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/account/contacts' and method=='GET':r.fulfill(json={'contacts':list(st['contacts']),'checkedAt':None,'checkRecent':False});return
   if uri=='/api/account/contacts':st['added'].append(r.request.post_data_json);r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/account/contacts/verify':
    body=r.request.post_data_json;st['confirms'].append(body)
    if st['confirmDown'] and body['code'].replace(' ','')=='777777':st['confirmDown']=False;r.fulfill(status=503,json={'error':'account_store_unavailable'});return
    if body['code'].replace(' ','')!='777777':r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
    replaced=any(c['kind']==body['kind'] for c in st['contacts'])
    st['contacts']=[c for c in st['contacts'] if c['kind']!=body['kind']]+[{'kind':body['kind'],'value':body['value'],'verified':True}]
    if replaced:st['session']=None
    r.fulfill(json={'verified':True,'signedOut':replaced});return
   if uri=='/api/account/positions':
    r.fulfill(json={'features':[],'positions':[{'id':n,'name':n.title(),'baseRole':n,'builtin':True,'version':1,'tank':'','grants':{}} for n in('admin','organiser','driver','bochur')]});return
   if uri=='/api/account/members':
    if method=='GET':r.fulfill(json={'members':[dict(admin),dict(rachel)]});return
    st['patches']+=1
    if not st['checked']:r.fulfill(status=403,json={'error':'check_required'});return
    payload=r.request.post_data_json;rachel.update(status=payload['status'],version=rachel['version']+1);r.fulfill(json={'member':dict(rachel)});return
   r.fulfill(body=html if uri.startswith('/home/') or uri=='/' else '',content_type='text/html')
  cx.route(base+'/**',handle)
  def shot(name):
   if shots and width==375:pg.screenshot(path=os.path.join(shots,'sign-in-'+name+'.png'))
  def no_overflow():assert pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),tag
  pg.goto(base+'/');expect(pg.get_by_role('heading',name='Sign in to your workspace')).to_be_visible()
  assert 'chatgpt' not in pg.content().lower(),'no ChatGPT text on the sign-in screen'
  assert pg.locator('a[href*="signin-with"]').count()==0
  field=pg.get_by_label('Phone number or email');expect(field).to_be_visible();no_overflow();shot('1-entry')
  # phone entry
  pg.clock.pause_at(datetime(2026,12,3,12,5,0))  # time stands still until run_for, so 'Resend in 60 s' cannot tick away
  field.fill('0412 345 678');pg.get_by_role('button',name='Send code').click()
  expect(pg.get_by_text('We sent a code if that number or email has access.')).to_be_visible()
  assert st['starts']==[{'contact':'0412 345 678'}],st['starts']
  code=pg.get_by_label('6-digit code');assert code.get_attribute('autocomplete')=='one-time-code' and code.get_attribute('inputmode')=='numeric'
  expect(pg.get_by_text('Resend in 60 s')).to_be_visible();assert pg.get_by_role('button',name='Send code again').is_disabled()
  pg.clock.run_for(1000);expect(pg.get_by_text('Resend in 59 s')).to_be_visible()
  pg.clock.run_for(60000);expect(pg.get_by_role('button',name='Send code again')).to_be_enabled()
  no_overflow();shot('2-code')
  pg.get_by_role('button',name='Send code again').click();expect(pg.get_by_text('Resend in 60 s')).to_be_visible();assert len(st['starts'])==2
  # wrong code, then a correct one typed with a space
  code.fill('000000');pg.get_by_role('button',name='Sign in',exact=True).click()
  expect(pg.get_by_text('That code is wrong or has expired.')).to_be_visible();assert st['session'] is None
  code.fill('123 456');pg.get_by_role('button',name='Sign in',exact=True).click()
  expect(pg.get_by_role('heading',name='Admin home')).to_be_visible()
  assert st['verifies']==[{'code':'000000'},{'code':'123 456'}],st['verifies']
  # a code never appears in a URL or in browser storage
  assert not any(('123456' in u or '123%20456' in u or '000000' in u) for u in st['urls']),st['urls']
  assert '123' not in pg.evaluate('JSON.stringify([localStorage,sessionStorage])') and '000000' not in pg.evaluate('JSON.stringify([localStorage,sessionStorage])')
  # My account lists both contacts and offers sign-out everywhere
  pg.get_by_text('My account').click()
  box=pg.locator('[data-account-contacts]');expect(box).to_contain_text('+61412345678');expect(box).to_contain_text('Not added');expect(box).to_contain_text('Verified')
  expect(pg.get_by_role('button',name='Sign out everywhere')).to_be_visible();no_overflow();shot('3-my-account')
  # adding a missing kind: saved, confirmed by the code sent to it, and the person stays signed in
  cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  expect(pg.get_by_label('6-digit code sent to the new contact')).to_be_visible();assert st['added']==[{'kind':'email','value':'admin@example.invalid'}],st['added']
  # the code step can resend after the countdown, and can be cancelled back to the form
  expect(pg.get_by_text('Resend in 60 s')).to_be_visible();assert pg.get_by_role('button',name='Send code again').is_disabled()
  pg.clock.run_for(60000);pg.get_by_role('button',name='Send code again').click();expect(pg.get_by_text('We sent a new code if that value can be added.')).to_be_visible();assert len(st['added'])==2
  pg.get_by_role('button',name='Cancel').click();expect(pg.locator('[data-contact-form]')).to_be_visible();assert pg.get_by_label('6-digit code sent to the new contact').count()==0
  cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  # a server that is down is not a wrong code
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  expect(pg.get_by_text('The workspace is unavailable, so it is not known whether the contact was verified.')).to_be_visible();assert pg.get_by_text('wrong or has expired').count()==0
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  expect(box).to_contain_text('admin@example.invalid');expect(pg.locator('[data-contact-form]')).to_be_visible();assert st['confirms']==[{'kind':'email','value':'admin@example.invalid','code':'777777'}]*2,st['confirms']
  assert not any('777777' in u for u in st['urls']) and 'Sign in to your workspace' not in pg.locator('h1').inner_text()
  # an action that needs the extra check asks in place, then retries once
  pg.on('dialog',lambda d:d.accept())
  row=pg.locator('[data-member-id="p2"]');row.get_by_role('combobox').select_option('organiser');row.get_by_role('button',name='Revoke access').click()
  dlg=pg.get_by_role('dialog');expect(dlg).to_contain_text('Confirm it is you');assert len(st['checks'])==1,st['checks'];assert st['patches']==1
  expect(dlg).to_contain_text('could not choose a saved contact');assert dlg.get_by_text('wrong or has expired').count()==0
  pg.evaluate('window.__mark=1');sessions=sum(1 for u in st['urls'] if u.endswith('/api/account/session'))
  dlg.get_by_role('button',name='Cancel').click();expect(pg.get_by_text('The extra check was not completed. Nothing changed.')).to_be_visible()
  assert pg.evaluate('window.__mark')==1 and sum(1 for u in st['urls'] if u.endswith('/api/account/session'))==sessions,'a cancelled check does not reload the page'
  assert row.get_by_role('combobox').input_value()=='organiser' and st['patches']==1,'unsaved edits stay and nothing was sent again'
  row.get_by_role('button',name='Revoke access').click();dlg=pg.get_by_role('dialog');expect(dlg).to_contain_text('Confirm it is you');assert len(st['checks'])==2 and st['patches']==2
  prompt=pg.get_by_label('6-digit code');assert prompt.get_attribute('autocomplete')=='one-time-code' and prompt.get_attribute('inputmode')=='numeric';no_overflow();shot('4-check')
  prompt.fill('111111');dlg.get_by_role('button',name='Confirm').click();expect(dlg).to_contain_text('wrong or has expired');assert st['patches']==2
  prompt.fill('654 321');dlg.get_by_role('button',name='Confirm').click()
  expect(row).to_contain_text('Revoked');assert st['patches']==3 and st['checkVerifies'][-1]=={'code':'654 321'},(st['patches'],st['checkVerifies'])
  assert not any('654321' in u or '654%20321' in u for u in st['urls'])
  # sign-out is a POST and returns to the sign-in screen
  pg.get_by_role('button',name='Sign out',exact=True).click();expect(pg.get_by_role('heading',name='Sign in to your workspace')).to_be_visible()
  assert st['outs']==['/api/auth/sign-out'],st['outs']
  # email entry
  pg.get_by_label('Phone number or email').fill('Name@Example.com');pg.get_by_role('button',name='Send code').click()
  expect(pg.get_by_label('6-digit code')).to_be_visible();assert st['starts'][-1]=={'contact':'Name@Example.com'}
  pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();expect(pg.get_by_role('heading',name='Admin home')).to_be_visible()
  pg.get_by_text('My account').click();pg.get_by_role('button',name='Sign out everywhere').click();expect(pg.get_by_role('heading',name='Sign in to your workspace')).to_be_visible()
  assert pg.get_by_text('Could not sign out').count()==0,'a 401 from sign-out-everywhere means the session was already over'
  assert st['outs'][-1]=='/api/auth/sign-out-everywhere'
  # replacing an existing contact ends every session: back to the sign-in screen with a clear message
  pg.get_by_label('Phone number or email').fill('name@example.com');pg.get_by_role('button',name='Send code').click();pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();expect(pg.get_by_role('heading',name='Admin home')).to_be_visible()
  pg.get_by_text('My account').click();cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('phone');cf.get_by_label('Phone number or email').fill('0499 888 777');cf.get_by_role('button',name='Save contact').click()
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.evaluate('accountSignInMissing=true');pg.get_by_role('button',name='Verify contact').click()
  expect(pg.get_by_role('heading',name='Sign in to your workspace')).to_be_visible();assert pg.evaluate('accountSignInMissing')==False,'signing out everywhere clears the missing-contact flag';expect(pg.get_by_text('Your phone was replaced, so you were signed out everywhere.')).to_be_visible();expect(pg.get_by_text('Wait a minute before you ask for a new code')).to_be_visible()
  assert st['confirms'][-1]=={'kind':'phone','value':'0499 888 777','code':'777777'}
  # WhatsApp unavailable: the same message for any number, and no code step
  st['whatsapp']=False;messages=[]
  pg.reload();expect(pg.get_by_text('WhatsApp is unavailable. Use email instead.')).to_be_visible()  # shown before anything is typed
  for number in('0412 345 678','0499 888 777'):
   # the message from the page load is cleared first, so it cannot stand in for the answer to this submission
   pg.evaluate("document.getElementById('signin-status').textContent=''");pg.get_by_label('Phone number or email').fill(number)
   with pg.expect_response('**/api/auth/start') as asked:pg.get_by_role('button',name='Send code').click()
   assert asked.value.status==503
   note=pg.get_by_text('WhatsApp is unavailable. Use email instead.');expect(note).to_be_visible();messages.append(note.inner_text());assert pg.get_by_label('6-digit code').count()==0
  assert messages[0]==messages[1];shot('5-whatsapp-unavailable')
  pg.get_by_label('Phone number or email').fill('name@example.com');pg.get_by_role('button',name='Send code').click();expect(pg.get_by_label('6-digit code')).to_be_visible()
  assert not errs,errs;cx.close()
 sign_in_scenario(375,740);sign_in_scenario(1000,800)
 print('PASS sign in by phone and email, wrong code, 60 s resend, one-time-code field, WhatsApp-unavailable message, extra-check prompt with one retry, sign-out by POST, contacts, no ChatGPT text, no code in URL or storage (375 px and desktop)')

 # ---- contact link page, Admin replace-contact, missing-contact prompt (Task 5 and Task 7 response shapes) ----
 TOKEN='L'*43
 def admin_scenario(width,height):
  tag='w%d'%width
  st={'session':True,'urls':[],'starts':[],'redeems':[],'checked':False,'checks':[],'checkVerifies':[],'replaces':[],'contacts':[{'kind':'phone','value':'61412345678','verified':True},{'kind':'email','value':'admin@example.invalid','verified':True}],'need':False,'added':[],'confirms':[],'lapse':False,'replaceFail':[(503,'email_unavailable')],'linkFail':['invalid_contact','invalid_link']}
  admin={'id':'a1','subject':'member:a1','status':'active','role':'admin','version':1,'email':'admin@example.invalid','name':'Admin Person','positionId':'admin','positionName':'Admin'}
  rachel={'id':'p2','status':'active','role':'driver','positionId':'driver','version':1,'email':'r@example.org','name':'Rachel'}
  cx=b.new_context(service_workers='block',viewport={'width':width,'height':height},permissions=['clipboard-read','clipboard-write'],base_url=base);pg=cx.new_page();pg.set_default_timeout(3000);errs=[]
  pg.on('pageerror',lambda err:errs.append(str(err)));pg.on('request',lambda q:st['urls'].append(q.url))
  def handle(r):
   uri=r.request.url[len(base):];method=r.request.method
   if fulfill_shared_account_request(r,uri):return
   if uri=='/api/account/session':
    r.fulfill(json={'account':dict(admin)}) if st['session'] else r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri=='/api/auth/options':r.fulfill(json={'whatsapp':True});return
   if uri=='/api/auth/contact-link/start':
    st['starts'].append(r.request.post_data_json)
    if st['linkFail']:r.fulfill(status=400,json={'error':st['linkFail'].pop(0)});return
    r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/auth/contact-link/redeem':
    body=r.request.post_data_json;st['redeems'].append(body)
    if body['code']=='123456':st['session']=True;r.fulfill(json={'signedIn':True});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/auth/check/start':st['checks'].append(r.request.post_data_json);r.fulfill(status=202,json={'sent':True,'kind':'email'});return
   if uri=='/api/auth/check/verify':
    body=r.request.post_data_json;st['checkVerifies'].append(body)
    if body['code']=='654321':st['checked']=True;r.fulfill(json={'checked':True,'checkedAt':1790000000000});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/account/contacts' and method=='GET':r.fulfill(json={'contacts':list(st['contacts']),'checkedAt':None,'checkRecent':False});return
   if uri=='/api/account/contacts':st['added'].append(r.request.post_data_json);r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/account/contacts/verify':
    body=r.request.post_data_json;st['confirms'].append(body)
    if st['lapse']:st['lapse']=False;r.fulfill(status=403,json={'error':'check_required'});return
    st['contacts'].append({'kind':body['kind'],'value':body['value'],'verified':True});st['need']=False
    r.fulfill(json={'verified':True,'signedOut':False});return
   if uri=='/api/account/members/p2/contact':
    st['replaces'].append(r.request.post_data_json)
    if st['replaceFail'] and st['replaceFail'][0][1]=='email_unavailable':code,err=st['replaceFail'].pop(0);r.fulfill(status=code,json={'error':err});return
    if not st['checked']:r.fulfill(status=403,json={'error':'check_required'});return
    r.fulfill(status=201,json={'contact':{'kind':r.request.post_data_json['kind'],'value':r.request.post_data_json['value'],'verified':False},'token':'T'*43,'expiresAt':'2026-12-10T00:00:00.000Z'});return
   if uri=='/api/account/positions':
    if st['need']:r.fulfill(status=403,json={'error':'contacts_required'});return
    r.fulfill(json={'features':[],'positions':[{'id':n,'name':n.title(),'baseRole':n,'builtin':True,'version':1,'tank':'','grants':{}} for n in('admin','organiser','driver','bochur')]});return
   if uri=='/api/account/members':
    if st['need']:r.fulfill(status=403,json={'error':'contacts_required'});return
    r.fulfill(json={'members':[dict(admin),dict(rachel)]});return
   r.fulfill(body=html if uri.startswith('/home/') or uri.startswith('/join') or uri=='/' else '',content_type='text/html')
  cx.route(base+'/**',handle)
  def shot(name):
   if shots and width==375:pg.screenshot(path=os.path.join(shots,'sign-in-'+name+'.png'))
  def no_overflow():assert pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'),tag
  # contact link: the token leaves the address bar at once, stays in this tab only, and is cleared after sign-in
  st['session']=False;pg.goto(base+'/join#contact='+TOKEN)
  expect(pg.get_by_label('Phone number or email')).to_be_visible();assert '#' not in pg.url and TOKEN not in pg.url,pg.url
  assert pg.evaluate("sessionStorage.getItem('mitzvah-pending-contact-link')")==TOKEN;no_overflow();shot('6-contact-link')
  # a mistyped contact is not a bad link, and a bad link is not a mistyped contact
  pg.get_by_label('Phone number or email').fill('0499 888');pg.get_by_role('button',name='Send code').click()
  expect(pg.get_by_text('Enter a phone number (04… or starting with +) or an email address.')).to_be_visible();assert pg.get_by_text('not valid any more').count()==0
  pg.get_by_role('button',name='Send code').click();expect(pg.get_by_text('That link is not valid any more.')).to_be_visible()
  st['starts'].clear()
  pg.get_by_label('Phone number or email').fill('0499 888 777');pg.get_by_role('button',name='Send code').click()
  expect(pg.get_by_label('6-digit code')).to_be_visible();assert st['starts']==[{'token':TOKEN,'contact':'0499 888 777'}],st['starts']
  pg.get_by_label('6-digit code').fill('000000');pg.get_by_role('button',name='Sign in',exact=True).click();expect(pg.get_by_text('That code is wrong or has expired.')).to_be_visible()
  pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();expect(pg.get_by_role('heading',name='Admin home')).to_be_visible()
  assert st['redeems']==[{'token':TOKEN,'code':'000000'},{'token':TOKEN,'code':'123456'}],st['redeems']
  assert pg.evaluate("sessionStorage.getItem('mitzvah-pending-contact-link')") is None
  assert not any(TOKEN in u or '123456' in u for u in st['urls']),'token and code never in a URL'
  # Admin replaces another member's contact behind the extra check and sees the one-time link once
  assert pg.locator('[data-member-id="a1"]').get_by_role('button',name='Replace contact').count()==0
  row=pg.locator('[data-member-id="p2"]');row.get_by_role('button',name='Replace contact').click()
  box=pg.get_by_role('dialog');expect(box).to_contain_text('Replace contact for Rachel')
  box.get_by_label('Kind').select_option('email');box.get_by_label('New phone number or email').fill('rachel@example.invalid');box.get_by_role('button',name='Create link').click()
  expect(box.get_by_text('Email codes are unavailable right now.')).to_be_visible()  # the error name decides the message
  box.get_by_role('button',name='Create link').click()
  prompt=pg.get_by_role('dialog').get_by_label('6-digit code');expect(prompt).to_be_visible();assert len(st['checks'])==1
  pg.locator('#check-dialog').get_by_role('button',name='Cancel').click()
  expect(box.get_by_text('The extra check was not completed. Nothing changed.')).to_be_visible()
  members_before=st['urls'].count(base+'/api/account/members');box.get_by_role('button',name='Create link').click()
  prompt=pg.get_by_role('dialog').get_by_label('6-digit code');expect(prompt).to_be_visible();assert len(st['checks'])==2
  prompt.fill('654321');pg.get_by_role('dialog').get_by_role('button',name='Confirm').click()
  link=pg.get_by_label('One-time link');expect(link).to_have_value(base+'/join#contact='+'T'*43)
  expect(pg.get_by_role('dialog')).to_contain_text('7 days');expect(pg.get_by_role('dialog')).to_contain_text('signed out until');no_overflow();shot('7-replace-link')
  assert st['replaces']==[{'kind':'email','value':'rachel@example.invalid'}]*4,st['replaces']
  for _ in range(30):
   if st['urls'].count(base+'/api/account/members')>members_before:break
   pg.wait_for_timeout(100)
  assert st['urls'].count(base+'/api/account/members')>members_before,'the member list is read again after a replacement'
  pg.get_by_role('button',name='Copy link').click();expect(pg.get_by_text('Copied.')).to_be_visible();assert pg.evaluate('navigator.clipboard.readText()')==base+'/join#contact='+'T'*43
  pg.get_by_role('button',name='Done').click();assert pg.content().count('T'*43)==0,'the link is shown once'
  # an Admin missing a contact while WhatsApp is on: the server refuses all but My account; a plain prompt asks for it
  st['contacts']=[{'kind':'phone','value':'61412345678','verified':True}];st['need']=True;pg.goto(base+'/home/admin')
  expect(pg.get_by_role('heading',name='Add your missing contact')).to_be_visible();expect(pg.get_by_text('Admin tools stay locked until your account has both a verified phone and a verified email.')).to_be_visible();no_overflow();shot('8-missing-contact')
  # the 15 minutes lapsed between contact start and verify: the check replaces the code, so the step restarts with a message
  st['lapse']=True;cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  dlg=pg.get_by_role('dialog');expect(dlg).to_contain_text('Confirm it is you');dlg.get_by_label('6-digit code').fill('654321');dlg.get_by_role('button',name='Confirm').click()
  expect(pg.get_by_text('The extra check replaced your code. Save the contact again to get a new one.')).to_be_visible();assert len(st['confirms'])==1,'the old code is not retried'
  cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  expect(pg.get_by_role('heading',name='Admin home')).to_be_visible();assert len(st['confirms'])==2
  assert not errs,errs;cx.close()
 admin_scenario(375,740);admin_scenario(1000,800)
 print('PASS contact link page, Admin replace-contact with one-time link, missing-contact prompt (375 px and desktop)')

 # ---- accessibility: focus, titles, live regions, names, contrast (375 px; WCAG 2.2 AA audit of the sign-in screens) ----
 def a11y_scenario(width,height):
  st={'session':None,'checked':False,'urls':[],'startFail':[(503,'sign_in_unavailable')],'invites':[],'created':0,'contacts':[{'kind':'phone','value':'61412345678','verified':True}]}
  admin={'id':'a1','subject':'member:a1','status':'active','role':'admin','version':1,'email':'admin@example.invalid','name':'Admin Person','positionId':'admin','positionName':'Admin'}
  rachel={'id':'p2','status':'active','role':'driver','positionId':'driver','version':1,'email':'r@example.org','name':'Rachel'}
  sam={'id':'p3','status':'pending','role':None,'positionId':None,'version':1,'email':'sam@example.org','name':'Sam'}
  feats=[{'id':'stock','label':'Tank stock','group':'Inventories','adminOnly':False}]
  poss=[{'id':n,'name':n.title(),'baseRole':n,'builtin':True,'version':1,'tank':'','grants':{}} for n in('admin','organiser','driver','bochur')]
  cx=b.new_context(service_workers='block',viewport={'width':width,'height':height},base_url=base);pg=cx.new_page();pg.set_default_timeout(3000);errs=[]
  pg.on('pageerror',lambda err:errs.append(str(err)));pg.clock.install(time=datetime(2026,12,3,12,0,0))
  pg.add_init_script("""window.__live=[];new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes){if(n.nodeType!==1)continue;
    for(const r of [n,...n.querySelectorAll('[role=status],[aria-live]')])if(r.matches('[role=status],[aria-live]')&&r.textContent.trim())window.__live.push((r.id||r.tagName)+': '+r.textContent.trim().slice(0,40))}}).observe(document,{childList:true,subtree:true})""")
  def handle(r):
   uri=r.request.url[len(base):];method=r.request.method
   if fulfill_shared_account_request(r,uri):return
   if uri=='/api/account/session':
    st['sessionN']=st.get('sessionN',0)+1
    if st.get('sessionFail') and st['sessionN']>=2:r.fulfill(status=st['sessionFail'],json={'error':'unavailable'});return  # the page's own read works; the second one, made after the invitation was refused, does not
    r.fulfill(json={'account':dict(admin)}) if st['session'] else r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri=='/api/auth/options':r.fulfill(json={'whatsapp':True});return
   if uri=='/api/auth/start':
    if st['startFail']:code,err=st['startFail'].pop(0);r.fulfill(status=code,json={'error':err});return
    r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/auth/verify':
    if r.request.post_data_json['code']=='123456':st['session']=True;r.fulfill(json={'signedIn':True});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/auth/check/start' and st.get('out'):r.fulfill(status=202,json={'sent':True,'kind':'email','fallback':'whatsapp_unavailable'});return
   if uri=='/api/auth/check/start' and st.get('limit'):r.fulfill(status=429,json={'error':'too_many_requests','retryAt':'2026-12-31T22:00:00.000Z'});return
   if uri=='/api/auth/check/start':r.fulfill(status=202,json={'sent':True,'kind':'email'});return
   if uri=='/api/auth/check/verify':
    if r.request.post_data_json['code']=='654321':st['checked']=True;r.fulfill(json={'checked':True});return
    r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
   if uri=='/api/account/contacts' and method=='GET':r.fulfill(json={'contacts':list(st['contacts']),'checkedAt':None,'checkRecent':False});return
   if uri=='/api/account/contacts':r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/account/contacts/verify':
    body=r.request.post_data_json
    if body['code']!='777777':r.fulfill(status=401,json={'error':'wrong_or_expired_code'});return
    st['contacts'].append({'kind':body['kind'],'value':body['value'],'verified':True});r.fulfill(json={'verified':True,'signedOut':False});return
   if uri=='/api/account/members/p2/contact':
    if not st['checked']:r.fulfill(status=403,json={'error':'check_required'});return
    r.fulfill(status=201,json={'contact':{'kind':'email','value':'x@example.invalid','verified':False},'token':'T'*43,'expiresAt':'2026-12-10T00:00:00.000Z'});return
   if uri=='/api/account/positions':
    if method=='GET':r.fulfill(json={'features':feats,'positions':poss});return
    pos=dict(r.request.post_data_json,id='custom-id',version=1,builtin=False);poss.append(pos);r.fulfill(status=201,json={'position':pos});return
   if uri=='/api/account/members':
    if method=='GET':r.fulfill(json={'members':[dict(admin),dict(rachel),dict(sam)]});return
    if not st['checked']:r.fulfill(status=403,json={'error':'check_required'});return
    payload=r.request.post_data_json;target=rachel if payload['id']=='p2' else sam;target.update(status=payload['status'],version=target['version']+1);r.fulfill(json={'member':dict(target)});return
   if uri=='/api/invites/preview':
    mode=st.get('preview','unauth')
    if mode=='unauth':r.fulfill(status=401,json={'error':'unauthenticated'});return
    if mode=='expired':r.fulfill(status=410,json={'error':'invite_expired'});return
    r.fulfill(json={'invite':{'positionName':'Driver','name':'Dana'}});return
   if uri=='/api/invites/redeem':r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri=='/api/invites' and method=='GET':r.fulfill(json={'invites':list(st['invites'])});return
   if uri=='/api/invites':
    body=r.request.post_data_json
    if st.get('wa')=='off':r.fulfill(status=503,json={'error':'whatsapp_unavailable'});return
    st['created']+=1
    item={'id':'i%d'%st['created'],'email':body.get('email'),'phone':('61'+body['phone'].replace(' ','')[1:]) if body.get('phone') else None,'name':body.get('name',''),'role':body['role'],'positionId':body['positionId'],'status':'pending','expiresAt':'2026-12-31T22:00:00.000Z'}
    st['invites'].insert(0,item);r.fulfill(status=201,json={'invite':item,'token':'c'*43,**({'warning':'whatsapp_unreachable'} if st.get('wa')=='stale' else {})});return
   if uri.startswith('/api/invites/') and uri.endswith('/revoke'):
    for i in st['invites']:
     if i['id']==uri.split('/')[3]:i['status']='revoked'
    r.fulfill(json={'ok':True});return
   r.fulfill(body=html if uri.startswith('/home/') or uri.startswith('/join') or uri=='/' else '',content_type='text/html')
  cx.route(base+'/**',handle)
  fails=[]
  def ck(name,ok,detail=''):
   if not ok:fails.append(name+(' -> '+str(detail) if detail!='' else ''));print('  RED:',name,detail)
  ACT="(()=>{const a=document.activeElement;return a===document.body?'body':a.tagName.toLowerCase()+(a.id?'#'+a.id:'')+(a.name?'['+a.name+']':'')+' '+(a.getAttribute('aria-label')||a.textContent||'').trim().slice(0,40)})()"
  def act():return pg.evaluate(ACT)
  def focus_is(want,ms=1500):
   # polls: some focus moves happen after a request finishes
   got=act()
   for _ in range(ms//50):
    if got.startswith(want):return True,got
    pg.wait_for_timeout(50);got=act()
   return got.startswith(want),got
  def shot(name):
   if shots and width==375:pg.screenshot(path=os.path.join(shots,'a11y-'+name+'.png'))
  # -- sign-in: title, heading focus, focus back after a failed send and after a resend
  pg.goto(base+'/');expect(pg.get_by_role('heading',name='Sign in to your workspace')).to_be_visible()
  ck('M4 sign-in page title names the screen','Sign in' in pg.title(),pg.title())
  ck('M4 sign-in heading takes focus',focus_is('h1')[0],act())
  pg.keyboard.press('Tab');field=pg.get_by_label('Phone number or email')
  field.fill('0412 345 678');pg.get_by_role('button',name='Send code').click()
  expect(pg.get_by_text('Sign-in is unavailable. Try again later.')).to_be_visible()
  ck('M1 focus returns to the contact field after a failed send',focus_is('input[contact]')[0],act())
  pg.get_by_role('button',name='Send code').click();code=pg.get_by_label('6-digit code');expect(code).to_be_visible()
  pg.clock.run_for(61000);pg.get_by_role('button',name='Send code again').click();expect(pg.get_by_text('We sent a new code')).to_be_visible()
  ck('M1 focus goes to the code field after Send code again',focus_is('input[code]')[0],act())
  code.fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click()
  expect(pg.get_by_role('heading',name='Admin home')).to_be_visible()
  ck('M4 home page title names the page','Admin home' in pg.title(),pg.title())
  ck('M4 home heading takes focus after sign-in',focus_is('h1')[0],act())
  # -- members: list is not a live region, a short count is; names say who; colours
  expect(pg.locator('[data-member-id="p2"]')).to_be_visible()
  ck('M6 members list is not a live region',pg.locator('#members').get_attribute('aria-live') is None)
  ck('M6 a short count is announced separately',pg.locator('[role=status]',has_text='3 members shown').count()==1,[pg.locator('[role=status]').all_inner_texts()])
  row=pg.locator('[data-member-id="p2"]')
  ck('M8 member buttons name the person',row.get_by_role('button',name='Save position for Rachel').count()==1 and row.get_by_role('button',name='Revoke access for Rachel').count()==1 and row.get_by_role('button',name='Replace contact for Rachel').count()==1,[x.get_attribute('aria-label') for x in row.get_by_role('button').all()])
  ck('M8 pending member names the person',pg.locator('[data-member-id="p3"]').get_by_role('button',name='Approve access for Sam').count()==1)
  drawn=lambda sel:pg.evaluate("s=>{const c=getComputedStyle(document.querySelector(s));return c.outlineStyle!=='none'&&parseFloat(c.outlineWidth)>0}",sel)
  pg.locator('a.brand').focus();pg.keyboard.press('Tab')
  ck('M7 focus ring on the dark header is drawn',act().startswith('button#signout') and drawn('#signout'),act())
  lum=lambda c:pg.evaluate("""c=>{const m=c.match(/[\\d.]+/g).map(Number),f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4},l=(0.2126*f(m[0])+0.7152*f(m[1])+0.0722*f(m[2]));return l}""",c)
  ratio=lambda a,bg:(max(lum(a),lum(bg))+.05)/(min(lum(a),lum(bg))+.05)
  ring=pg.evaluate("getComputedStyle(document.getElementById('signout')).outlineColor")
  ck('M7 focus ring on the dark header is at least 3:1',ratio(ring,'rgb(18, 37, 65)')>=3,(ring,ratio(ring,'rgb(18, 37, 65)')))
  pg.locator('[data-reload-members]').focus();pg.keyboard.press('Tab')
  ck('M7 focus ring on a white card is drawn',act().startswith('input#member-search') and drawn('#member-search'),act())
  ring=pg.evaluate("getComputedStyle(document.getElementById('member-search')).outlineColor")
  ck('M7 focus ring on a white card is at least 3:1',ratio(ring,'rgb(255, 255, 255)')>=3 and ratio(ring,'rgb(245, 247, 250)')>=3,(ring,ratio(ring,'rgb(255, 255, 255)'),ratio(ring,'rgb(245, 247, 250)')))
  edge=pg.evaluate("getComputedStyle(document.getElementById('member-search')).borderTopColor")
  ck('M7 field border is at least 3:1 on white',ratio(edge,'rgb(255, 255, 255)')>=3,(edge,ratio(edge,'rgb(255, 255, 255)')))
  edge=pg.evaluate("getComputedStyle(document.querySelector('#member-filter')).borderTopColor")
  ck('M7 select border is at least 3:1 on white',ratio(edge,'rgb(255, 255, 255)')>=3,edge)
  shot('1-focus-count')
  # -- a cancelled extra check hands focus back; resend inside the check keeps focus in the dialog
  row.get_by_role('combobox').select_option('organiser');row.locator('[data-save-member]').click()
  dlg=pg.locator('#check-dialog');expect(dlg).to_be_visible()
  ck('L1 a sent check says so',dlg.get_by_text('We are sending one').count()==1);pg.clock.run_for(61000)
  st['limit']=True;dlg.get_by_role('button',name='Send a new code').click();expect(dlg.get_by_text('No new code was sent: too many codes were asked for. Try again at ')).to_be_visible()
  ck('L1 a refused check gives the time and does not say a code is being sent',dlg.get_by_text('We are sending').count()==0 and 'Melbourne' in dlg.inner_text(),dlg.inner_text());st['limit']=False;pg.clock.run_for(61000)
  st['out']=True;dlg.get_by_role('button',name='Send a new code').click();expect(dlg.get_by_text('WhatsApp is unavailable, so we are sending the code to your saved email.')).to_be_visible()
  ck('L3 an outage check says email because WhatsApp is unavailable',dlg.get_by_text('saved phone or email').count()==0,dlg.inner_text());st['out']=False;pg.clock.run_for(61000)
  dlg.get_by_role('button',name='Send a new code').click();expect(dlg.get_by_role('button',name='Send a new code')).to_be_disabled()
  ck('M1 focus stays in the check after Send a new code',focus_is('input[code]')[0],act())
  dlg.get_by_role('button',name='Cancel').click();expect(dlg).to_have_count(0)
  ck('M2 focus returns to Save position after the check is cancelled',focus_is('button Save position')[0],act())
  expect(pg.get_by_text('The extra check was not completed. Nothing changed.')).to_be_visible()
  # -- replace contact: the one-time link takes focus, Done returns to the member's button
  row.locator('[data-replace-contact]').click();box=pg.locator('#replace-dialog');box.get_by_label('Kind').select_option('email')
  box.get_by_label('New phone number or email').fill('x@example.invalid');box.get_by_role('button',name='Create link').click()
  dlg=pg.locator('#check-dialog');expect(dlg).to_be_visible();dlg.get_by_label('6-digit code').fill('654321');dlg.get_by_role('button',name='Confirm').click()
  expect(box.get_by_label('One-time link')).to_be_visible()
  ck('M3 the one-time link takes focus',focus_is('input[link]')[0],act());shot('2-one-time-link')
  box.get_by_role('button',name='Done').click();expect(box).to_have_count(0)
  ck('M3 Done returns focus to the member\'s Replace contact button',focus_is('button Replace contact')[0],act())
  # -- the one-time link is shown once, so the dialog stays until the answer is in: Cancel, Escape and Escape again
  held=[];pg.route('**/api/account/members/*/contact',lambda r:held.append(r))
  def submit_held():
    row.locator('[data-replace-contact]').click();box.get_by_label('Kind').select_option('email');box.get_by_label('New phone number or email').fill('y@example.invalid');box.get_by_role('button',name='Create link').click()
    for _ in range(200):
      if held:break
      pg.wait_for_timeout(20)
  submit_held();ck('M3 the replacement is on its way',len(held)==1,len(held))
  box.locator('[data-replace-close]').dispatch_event('click');ck('M3 Cancel does not close it while the link is made',box.evaluate('d=>d.open'))
  pg.keyboard.press('Escape');ck('M3 nor does Escape',box.evaluate('d=>d.open'));pg.keyboard.press('Escape');pg.keyboard.press('Escape')
  if held:held.pop().fulfill(status=201,json={'token':'U'*43})
  try:expect(pg.get_by_label('One-time link')).to_be_visible(timeout=3000);shown=True
  except AssertionError:shown=False
  ck('M3 the link is shown although closing was tried while it was made',shown)
  if shown:
    ck('M3 and it is the new link',pg.get_by_label('One-time link').input_value().endswith('U'*43));box.get_by_role('button',name='Done').click();expect(box).to_have_count(0)
  # a failed session read while the link is made does not lose it; a different person being signed in does
  submit_held();pg.evaluate("window.__was=account;account=null;0")
  if held:held.pop().fulfill(status=201,json={'token':'V'*43})
  try:expect(pg.get_by_label('One-time link')).to_be_visible(timeout=3000);shown=True
  except AssertionError:shown=False
  ck('M3 a failed session read does not lose the link',shown);pg.evaluate("account=window.__was;0")
  if shown:box.get_by_role('button',name='Done').click();expect(box).to_have_count(0)
  submit_held();pg.evaluate("account={...window.__was,id:'someone-else'};0")
  if held:held.pop().fulfill(status=201,json={'token':'W'*43})
  expect(box).to_have_count(0);ck('M3 another person does not see the link',pg.get_by_label('One-time link').count()==0);pg.evaluate("account=window.__was;0")
  # a failure leaves the dialog closable
  submit_held()
  if held:held.pop().fulfill(status=400,json={'error':'invalid_contact'})
  expect(box.locator('[data-replace-status]')).not_to_be_empty();ck('M3 the dialog stays open with the message',box.evaluate('d=>d.open'))
  pg.keyboard.press('Escape');expect(box).to_have_count(0)
  # no answer at all: after the time limit the dialog can be closed, and nothing is claimed about the replacement
  submit_held();pg.clock.fast_forward(31000);expect(box.locator('[data-replace-status]')).to_contain_text('not known whether')
  ck('A timeout never says nothing happened','nothing' not in box.inner_text().lower(),box.inner_text());ck('A timeout: Cancel and Create link work again',box.locator('[data-replace-close]').is_enabled() and box.get_by_role('button',name='Create link').is_enabled())
  pg.keyboard.press('Escape');expect(box).to_have_count(0);held.clear()
  # the browser closed the dialog and the answer comes before the queued close event
  FORCED="""async([status,body])=>{const f=window.fetch;let answer;window.fetch=(u,o)=>/members\/.*\/contact$/.test(String(u))?new Promise(r=>answer=r):f(u,o);
   document.querySelector('[data-member-id="p2"] [data-replace-contact]').click();const d=document.getElementById('replace-dialog'),form=d.querySelector('form');
   form.elements.kind.value='email';form.elements.value.value='z@example.invalid';form.requestSubmit();window.fetch=f;
   d.close();answer({ok:status<300,status,clone(){return this},json:async()=>body});await new Promise(r=>d.addEventListener('close',r,{once:true}));await 0}"""
  for status,body,sel in((201,{'token':'X'*43},'[name=link]'),(400,{'error':'invalid_contact'},'[data-replace-status]:not(:empty)')):
   pg.evaluate(FORCED,[status,body]);ck('A forced close: the %d answer is still shown'%status,box.count()==1 and box.evaluate('d=>d.open') and box.locator(sel).count()==1,box.count())
   if box.count():
    ck('A forced close: focus is in the dialog',pg.evaluate("!!document.activeElement.closest('#replace-dialog')"),act());box.locator('[data-replace-close]').click();expect(box).to_have_count(0)
  # (e) the session really ended: no link over the sign-in screen. A read that only failed keeps it; another person never sees it.
  def again(**kw):
   st.update(kw);pg.evaluate('loadSession()')
  def back():
   again(session=True,sessionFail=None);expect(row).to_be_visible()
  def made(letter):
   with pg.expect_response('**/api/account/members/*/contact'):held.pop().fulfill(status=201,json={'token':letter*43})
   pg.evaluate('new Promise(r=>{const c=new MessageChannel();c.port1.onmessage=r;c.port2.postMessage(0)})')
  signin=pg.get_by_role('heading',name='Sign in to your workspace')
  submit_held();again(session=None);expect(signin).to_be_attached();made('Y');ck('E an ended session: no link over the sign-in screen',box.count()==0 and pg.content().count('Y'*43)==0,box.count())
  if box.count():pg.evaluate("document.getElementById('replace-dialog').remove()")
  back();submit_held();again(sessionFail=503);expect(pg.get_by_role('heading',name='Workspace unavailable')).to_be_attached();made('Z');ck('E a failed read keeps the link',pg.get_by_label('One-time link').count()==1)
  again(sessionFail=None);expect(row).to_be_attached();ck('E and it stays when the same person is read again',pg.get_by_label('One-time link').count()==1);again(session=None);expect(signin).to_be_attached()
  ck('E a link on screen goes when the session ends',box.count()==0)
  if box.count():pg.evaluate("document.getElementById('replace-dialog').remove()")
  back();submit_held();made('Q');again(sessionFail=503);expect(pg.get_by_role('heading',name='Workspace unavailable')).to_be_attached()
  admin['id']='b9';again(sessionFail=None);expect(pg.get_by_role('heading',name='Admin home')).to_be_attached();ck('E a link on screen goes when another person is read after a failed read',box.count()==0)
  if box.count():pg.evaluate("document.getElementById('replace-dialog').remove()")
  admin['id']='a1';back()
  pg.unroute('**/api/account/members/*/contact')
  # -- Revoke keeps keyboard place
  pg.on('dialog',lambda d:d.accept())
  row.locator('[data-revoke-member]').click();expect(row).to_contain_text('Revoked')
  ck('M1 focus lands on the row\'s button after revoke',focus_is('button Restore access')[0],act())
  # -- contacts: cancel and save keep focus, saving says so
  pg.get_by_text('My account').click();cf=pg.locator('[data-contact-form]')
  cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  vf=pg.get_by_label('6-digit code sent to the new contact');expect(vf).to_be_visible();pg.clock.run_for(61000)
  pg.get_by_role('button',name='Send code again').click();expect(pg.get_by_text('We sent a new code if that value can be added.')).to_be_visible()
  ck('M1 focus goes to the contact code field after Send code again',focus_is('input[code]')[0],act())
  pg.get_by_role('button',name='Cancel').click();expect(pg.locator('[data-contact-form]')).to_be_visible()
  ck('M1 focus lands on the contact form after Cancel',focus_is('select[kind]')[0],act())
  cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  expect(pg.locator('[data-account-contacts]')).to_contain_text('admin@example.invalid')
  ck('M4 saving a contact says so',pg.locator('[data-contacts-status]',has_text='Contact saved and verified.').count()==1,pg.locator('[data-contacts-status]').all_inner_texts())
  ck('M1 focus lands on the contact form after saving',focus_is('select[kind]')[0],act());shot('3-contact-saved')
  # -- settings: title, heading, picker keeps focus, save puts focus on the message
  pg.evaluate("location.hash='#positions'");expect(pg.get_by_role('heading',name='Settings',exact=True)).to_be_visible()
  ck('M4 settings page title','Settings' in pg.title(),pg.title());ck('M4 settings heading takes focus',focus_is('h1')[0],act())
  ck('M6 positions editor is not a live region',pg.locator('#positions-content').get_attribute('aria-live') is None)
  picker=pg.locator('#position-picker');expect(picker).to_be_visible();picker.focus();pg.keyboard.press('ArrowDown');pg.wait_for_timeout(100)
  ck('H1 the position picker keeps focus after a change',focus_is('select#position-picker')[0],act())
  pg.keyboard.press('ArrowDown');pg.wait_for_timeout(100)
  ck('H1 a second arrow key still changes the position',pg.locator('#position-picker').input_value()=='driver',pg.locator('#position-picker').input_value())
  pg.get_by_role('button',name='Create position').click();pg.get_by_label('Position name',exact=True).fill('Stock Coordinator')
  pg.get_by_role('button',name='Save position',exact=True).click();expect(pg.get_by_text('Position saved.')).to_be_visible()
  ck('M1 focus goes back to Save position after saving, with the message announced by its live region',focus_is('button Save position')[0] and pg.locator('#position-feedback').get_attribute('tabindex') is None and pg.locator('#position-feedback').get_attribute('role')=='status',(act(),pg.locator('#position-feedback').get_attribute('tabindex')))
  # -- invitations
  pg.evaluate("location.hash='#invite-people'");expect(pg.get_by_role('heading',name='Invite people')).to_be_visible()
  ck('M4 invite heading takes focus',focus_is('h1')[0] and pg.locator('#invite-create').count()==1,act());ck('M4 invite page title','Invite people' in pg.title(),pg.title())
  pg.get_by_role('button',name='Add recipient').click();pg.get_by_role('button',name='Add recipient').click()
  pg.locator('[data-remove-invite-row]').nth(1).click()
  ck('M1 focus stays in the recipients after Remove',focus_is('input')[0] and pg.evaluate("!!document.activeElement.closest('#invite-recipients')"),act())
  ck('M8 Remove names the recipient',pg.get_by_role('button',name='Remove recipient 2').count()==1,[x.get_attribute('aria-label') for x in pg.locator('[data-remove-invite-row]').all()])
  pg.locator('[data-remove-invite-row]').first.click()
  r1=pg.locator('[data-invite-row]').first;r1.get_by_label('Phone').fill('0412 345 678');r1.get_by_label('Name (optional)').fill('Phone Person');r1.get_by_label('Position').select_option('driver')
  st['wa']='off';pg.get_by_role('button',name='Create invitation links').click();expect(pg.get_by_text('WhatsApp codes are not set up, so a phone number alone cannot be used')).to_be_visible();st['wa']='stale'
  pg.get_by_role('button',name='Create invitation links').click();expect(pg.locator('[data-invite-id]')).to_have_count(1)
  ck('L2 an unreachable relay is warned about',pg.locator('#invite-status').inner_text().find('WhatsApp codes cannot be sent right now, so Phone Person')>0,pg.locator('#invite-status').inner_text());st['wa']=''
  ck('M1 focus goes back to Create invitation links, and the status is a live region that is not focused',focus_is('button Create invitation links')[0] and pg.locator('#invite-status').get_attribute('tabindex') is None and pg.locator('#invite-status').get_attribute('role')=='status',(act(),pg.locator('#invite-status').get_attribute('tabindex')))
  r1=pg.locator('[data-invite-row]').first;r1.get_by_label('Email').fill('only@example.invalid');r1.get_by_label('Name (optional)').fill('Email Person');r1.get_by_label('Position').select_option('driver')
  pg.get_by_role('button',name='Create invitation links').click();expect(pg.locator('[data-invite-id]')).to_have_count(2);shot('4-invites')
  ck('M8 invitation buttons name the person',pg.get_by_role('button',name='Revoke invitation for Phone Person').count()==1 and pg.get_by_role('button',name='Copy link for Phone Person').count()==1 and pg.get_by_role('button',name='WhatsApp draft for Phone Person').count()==1,[x.get_attribute('aria-label') for x in pg.locator('[data-invite-id]').first.get_by_role('button').all()])
  # the draft asks phone invitees to save the sender and message it once; email-only drafts do not
  pg.evaluate("window.open=u=>{window.__wa=u}")
  pg.locator('[data-invite-id="i1"] [data-invite-whatsapp]').click();phone_text=pg.evaluate("decodeURIComponent(window.__wa)")
  pg.locator('[data-invite-id="i2"] [data-invite-whatsapp]').click();email_text=pg.evaluate("decodeURIComponent(window.__wa)")
  ck('item 2 phone invite asks to save the sender and message it once','save that number' in phone_text and 'send it a message once' in phone_text,phone_text)
  ck('Minor 1 the phone invite does not promise WhatsApp delivery',('arrives on WhatsApp' not in phone_text) and 'If your code arrives by WhatsApp' in phone_text,phone_text)
  ck('item 2 email-only invite does not',('save that number' not in email_text) and 'save the sender' not in email_text,email_text)
  pg.locator('[data-invite-id="i1"] [data-invite-revoke]').click();expect(pg.locator('[data-invite-id="i1"]')).to_contain_text('Revoked')
  ck('M1 focus goes to Refresh after revoke (the row is gone), the status is announced by its live region',focus_is('button Refresh')[0] and pg.locator('#invite-status').text_content()=='Invitation revoked.',(act(),pg.locator('#invite-status').text_content()))
  # -- a message known when the sign-in screen is drawn is plain text that takes focus: not an alert, not a live region holding text
  pg.evaluate("window.__live=[];accountSignInRender({message:'Your session ended. Sign in again.'})");expect(pg.get_by_text('Your session ended. Sign in again.')).to_be_visible()
  ck('Important 3 sign-in message is plain text with focus on it',focus_is('p#signin-notice')[0] and pg.locator('#signin-notice').get_attribute('role') is None,act())
  ck('Important 3 sign-in message is not also an alert or a live region',pg.locator('#signin-body [role=alert]').count()==0 and pg.locator('#signin-status').text_content()=='' and pg.locator('#signin-status').get_attribute('role')=='status')
  ck('Important 3 the contact field is described by the message',pg.locator('#signin-start [name=contact]').get_attribute('aria-describedby')=='signin-notice')
  early=[x for x in pg.evaluate('window.__live') if not x.endswith('…')]  # loading placeholders are not outcomes
  ck('M5 sign-in outcome regions are not inserted with their text already in them',early==[],early)
  # -- the join pages: signed in on a link that needs its own code, an expired link, a session check that fails, the name step with a problem, a redeem that is refused
  tok='t'*43
  def join(mode):
   st['sessionN']=0;st['preview']=mode;st['joins']=st.get('joins',0)+1;pg.goto(base+'/join?visit=%d#invite='%st['joins']+tok);pg.wait_for_timeout(300)
  join('unauth');expect(pg.locator('#invite-notice')).to_contain_text('needs its own code')
  ck('Important 1 the signed-in card is plain text with focus on it',focus_is('p#invite-notice')[0] and pg.locator('#invite-status').count()==0 and 'Join' in pg.title(),(act(),pg.title()));shot('5-join-own-code')
  ck('Important 1 it names the signed-in person and offers another account','Admin Person' in pg.locator('#invite-notice').inner_text() and pg.locator('[data-signin-switch]').count()==1)
  early=[x for x in pg.evaluate('window.__live') if not x.endswith('…')];ck('M5 the signed-in card holds no live region with text',early==[],early)
  join('expired');expect(pg.locator('#invite-notice')).to_contain_text('expired')
  ck('Important 1 the error card is plain text with focus on it',focus_is('p#invite-notice')[0] and pg.locator('#invite-status').count()==0,act())
  early=[x for x in pg.evaluate('window.__live') if not x.endswith('…')];ck('M5 the error card holds no live region with text',early==[],early)
  st['sessionFail']=503;join('unauth');expect(pg.locator('#invite-notice')).to_contain_text('could not check your sign-in')
  ck('Important 2 a failed session check is not reported as an ended session','sign-in ended' not in pg.locator('main').inner_text() and pg.locator('[data-invite-retry]').count()==1 and pg.locator('#signin-start').count()==0)
  st['sessionFail']=None
  join('ok');expect(pg.get_by_role('button',name='Finish setup')).to_be_visible()
  pg.get_by_role('button',name='Finish setup').click();expect(pg.locator('#invite-status')).to_contain_text('could not be finished with the account you are signed in to')
  ck('Important 2 a refused redeem for a signed-in account does not say the sign-in ended','sign-in ended' not in pg.locator('main').inner_text() and pg.get_by_role('button',name='Finish setup').is_enabled())
  early=[x for x in pg.evaluate('window.__live') if not x.endswith('…')];ck('M5 Finish setup holds no live region with text at draw time',early==[],early)
  pg.evaluate("window.__live=[]");st['preview']='expired';pg.evaluate("accountInviteName()");expect(pg.locator('#invite-notice')).to_contain_text('expired')
  ck('Important 1 the name step with a problem: text is plain, the name field keeps focus and is described by it',focus_is('input[name]')[0] and pg.locator('#invite-redeem [name=name]').get_attribute('aria-describedby')=='invite-notice' and pg.locator('#invite-status').text_content()=='',act())
  early=[x for x in pg.evaluate('window.__live') if not x.endswith('…')];ck('M5 the name step holds no live region with text at draw time',early==[],early)
  ck('no script errors',not errs,errs)
  cx.close()
  return fails
 # ---- answers that come late, or not at all ----
 def late_scenario():
  st={'session':None,'start':[],'confirm':[]};held=[]
  admin={'id':'a1','subject':'member:a1','status':'active','role':'admin','version':1,'email':'admin@example.invalid','name':'Admin Person','positionId':'admin','positionName':'Admin'}
  cx=b.new_context(service_workers='block',base_url=base);pg=cx.new_page();pg.set_default_timeout(3000);errs=[]
  pg.on('pageerror',lambda err:errs.append(str(err)));pg.clock.install(time=datetime(2026,12,3,12,0,0))
  # window.__bad=[path pattern, error name, method]: the answer arrives, its body stalls (AbortError) or is cut (TypeError)
  cx.add_init_script("""(()=>{const f=window.fetch.bind(window);window.fetch=async(u,o)=>{const r=await f(u,o),b=window.__bad;
   if(b&&new RegExp(b[0]).test(String(u))&&(o?.method||'GET')===b[2]){r.json=async()=>{throw b[1]==='TypeError'?new TypeError('cut'):new DOMException('stalled',b[1])};r.clone=()=>r}return r}})()""")
  def handle(r):
   uri=r.request.url[len(base):];method=r.request.method
   if fulfill_shared_account_request(r,uri):return
   if uri=='/api/account/session':
    r.fulfill(json={'account':dict(admin)}) if st['session'] else r.fulfill(status=401,json={'error':'unauthenticated'});return
   if uri=='/api/auth/options':r.fulfill(json={'whatsapp':True});return
   if uri=='/api/auth/start':
    if st['start']:held.append(r) if st['start'].pop(0)=='hold' else None;return
    r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/auth/check/start':r.abort();return
   if uri=='/api/auth/check/verify':r.fulfill(json={'checked':True});return
   if uri=='/api/auth/verify':r.fulfill(json={'signedIn':True});return
   if uri=='/api/account/members/p2/contact':r.fulfill(status=st.get('replace',201),json={'token':'R'*43} if st.get('replace',201)==201 else {'error':'account_store_unavailable'});return
   if uri=='/api/account/contacts' and method=='GET':r.fulfill(json={'contacts':[{'kind':'phone','value':'61412345678','verified':True}],'checkedAt':None,'checkRecent':False});return
   if uri=='/api/account/contacts':
    if st.get('contactHold'):st['contactHold']=False;held.append(r);return
    r.fulfill(status=202,json={'sent':True});return
   if uri=='/api/account/contacts/verify':
    if st.get('verifyHold'):held.append(r);return
    r.fulfill(status=403,json={'error':'check_required'});return
   if uri=='/api/account/positions':r.fulfill(json={'features':[],'positions':[]});return
   if uri=='/api/account/members' and method=='PATCH':r.fulfill(status=st.get('patch',200),json={'member':{}});return
   if uri=='/api/account/members':r.fulfill(json={'members':[dict(admin),{'id':'p2','status':'active','role':'driver','positionId':'driver','version':1,'email':'r@example.org','name':'Rachel'}]});return
   r.fulfill(body=html if uri.startswith('/home/') or uri=='/' else '',content_type='text/html')
  cx.route(base+'/**',handle)
  fails=[]
  def ck(name,ok,detail=''):
   if not ok:fails.append(name+' -> '+str(detail));print('  RED:',name,detail)
  def waiting():
   for _ in range(150):
    if held:return
    pg.wait_for_timeout(20)
   raise AssertionError('the request was not made')
  def turn():pg.evaluate('new Promise(r=>{const c=new MessageChannel();c.port1.onmessage=r;c.port2.postMessage(0)})')
  # a resend answered after the person chose another way to sign in
  for status,body in((202,{'sent':True}),(503,{'error':'sign_in_unavailable'})):
   pg.goto(base+'/');pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();expect(pg.get_by_label('6-digit code')).to_be_visible()
   pg.clock.run_for(61000);st['start']=['hold'];pg.get_by_role('button',name='Send code again').click();waiting()
   pg.locator('[data-signin-other]').click();expect(pg.locator('#signin-start')).to_be_visible();before=pg.locator('#signin-status').text_content()
   with pg.expect_response('**/api/auth/start'):held.pop().fulfill(status=status,json=body)
   turn();ck('a late resend answer (%d) leaves the new form alone'%status,pg.locator('#signin-status').text_content()==before and not errs,(pg.locator('#signin-status').text_content(),errs));errs.clear()
  # a code request that never answers
  pg.goto(base+'/');pg.get_by_label('Phone number or email').fill('0412 345 678');st['start']=['hold'];pg.get_by_role('button',name='Send code').click();waiting();pg.clock.fast_forward(31000)
  try:expect(pg.locator('#signin-status')).to_contain_text('not known whether a code was sent');ck('the form works again after the time limit',pg.get_by_role('button',name='Send code').is_enabled())
  except AssertionError:ck('a hung code request ends with a message',False,pg.locator('#signin-status').text_content())
  held.clear()
  # the extra check is cancelled while a contact is confirmed: the step stays, and nothing is claimed about the code
  st['session']=True;pg.goto(base+'/');expect(pg.get_by_role('heading',name='Admin home')).to_be_visible();pg.get_by_text('My account').click()
  cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  pg.get_by_label('6-digit code sent to the new contact').fill('777777');pg.get_by_role('button',name='Verify contact').click()
  dlg=pg.locator('#check-dialog');expect(dlg).to_contain_text('Could not reach');dlg.get_by_role('button',name='Cancel').click();expect(dlg).to_have_count(0)
  try:expect(pg.locator('[data-contact-verify] [data-contact-status]')).to_contain_text('not completed')
  except AssertionError:ck('a cancelled check keeps the contact step',False,pg.locator('[data-account-contacts]').inner_text())
  ck('it does not say the code was replaced for certain',pg.get_by_text('The extra check replaced your code.').count()==0)
  ck('the step works again',pg.locator('[data-contact-verify]').count()==1 and pg.get_by_role('button',name='Verify contact').is_enabled())
  # Cancel, then the verification of the check arrives before the queued close event: it stays cancelled
  late=pg.evaluate("""async()=>{const f=window.fetch;let answer;window.fetch=async(u,o)=>String(u).endsWith('/check/verify')?new Promise(r=>answer=r):String(u).endsWith('/check/start')?new Response('{"sent":true}',{status:202}):f(u,o);
   const done=accountSignInCheckPrompt(),d=document.getElementById('check-dialog'),form=d.querySelector('form');form.elements.code.value='654321';form.requestSubmit();
   await Promise.resolve();d.querySelector('[data-check-cancel]').click();answer({ok:true,status:200,json:async()=>({checked:true})});const value=await done;window.fetch=f;return value}""")
  ck('a late check answer does not undo Cancel',late is False,late)
  # ---- answers whose body stalls or is cut ----
  def says(sel,text,name):
   try:expect(pg.locator(sel)).to_contain_text(text,timeout=2500)
   except AssertionError:ck(name,False,pg.locator(sel).first.text_content() if pg.locator(sel).count() else 'missing')
  def bad(path=None,how='',method='GET'):pg.evaluate('b=>{window.__bad=b}',[path,how,method] if path else None)
  def my_account():
   st['session']=True;pg.goto(base+'/');expect(pg.get_by_role('heading',name='Admin home')).to_be_visible();pg.get_by_text('My account').click();expect(pg.locator('[data-contact-form]')).to_be_visible()
  def ask_contact():
   cf=pg.locator('[data-contact-form]');cf.get_by_label('Add or replace a contact').select_option('email');cf.get_by_label('Phone number or email').fill('admin@example.invalid');cf.get_by_role('button',name='Save contact').click()
  code_step=pg.get_by_label('6-digit code sent to the new contact')
  pg.on('dialog',lambda d:d.accept())
  for how in('AbortError','TypeError'):
   st['session']=None;pg.goto(base+'/');expect(pg.locator('#signin-start')).to_be_visible();bad('/auth/start$',how,'POST')
   pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();says('#signin-status','not known whether a code was sent',how+' start')
   bad();pg.goto(base+'/');pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();expect(pg.get_by_label('6-digit code')).to_be_visible();bad('/auth/verify$',how,'POST')
   pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();says('#signin-status','not known whether you were signed in',how+' verify')
   ck(how+' verify: focus goes back to the code',pg.evaluate("document.activeElement.name")=='code')
   my_account();bad('/contacts$',how,'POST');ask_contact();says('[data-contact-status]','not known whether a code was sent',how+' contact');bad()
   # a session read that cannot be read is a failed read: the link and the dialog stay, and nobody is signed out
   for answer in('cut','no account'):
    my_account();pg.evaluate("accountSignInReplaceDialog('p2','Rachel')")
    if answer=='cut':bad('/account/session$',how)
    else:pg.route('**/api/account/session',lambda r:r.fulfill(json={}))
    pg.evaluate('loadSession()');turn()
    try:expect(pg.get_by_role('heading',name='Workspace unavailable')).to_be_attached(timeout=2500)
    except AssertionError:pass
    ck(how+' '+answer+' session read keeps the dialog',pg.locator('#replace-dialog').count()==1 and pg.locator('#signin-start').count()==0,pg.locator('h1').text_content())
    pg.unroute('**/api/account/session')
   my_account();bad('/account/(members|positions)$',how);pg.locator('[data-reload-members]').dispatch_event('click');says('#members','could not be loaded',how+' members')
   ck(how+' lists stay lists',pg.evaluate('Array.isArray(members)&&Array.isArray(accountPositions)&&Array.isArray(accountFeatures)'))
   my_account();row=pg.locator('[data-member-id="p2"]');expect(row).to_be_visible();bad('/account/members$',how,'PATCH');row.locator('[data-revoke-member]').click();says('#account-notice','not known whether the access of Rachel was changed',how+' member access')
   my_account();pg.locator('[data-member-id="p2"] [data-replace-contact]').click();bad('/members/p2/contact$',how,'POST');pg.locator('#replace-form [name=value]').fill('0400 000 001');pg.get_by_role('button',name='Create link').click()
   says('[data-replace-status]','not known whether the link was created',how+' replace')
   my_account();bad('/check/verify$',how,'POST');pg.evaluate("void accountSignInCheckPrompt()");pg.locator('#check-form [name=code]').fill('654321');pg.locator('#check-form').get_by_role('button',name='Confirm').click();says('#check-status','not known whether the code was accepted',how+' check')
   bad()
  # a session read that hangs is a failed read: the one-time link stays, the vault is not locked, nobody is signed out
  def reading(how):
   my_account();pg.evaluate("accountSignInReplaceDialog('p2','Rachel');window.__locks=0;{const f=fieldOfflineLock;fieldOfflineLock=()=>{window.__locks++;f()}};0")
   pg.locator('#replace-form [name=value]').fill('0400 000 001');pg.get_by_role('button',name='Create link').click();expect(pg.get_by_label('One-time link')).to_be_visible();held.clear()
   pg.route('**/api/account/session',lambda r:held.append(r));pg.evaluate("void "+how);waiting();pg.clock.run_for(31000)
   try:expect(pg.get_by_role('heading',name='Workspace unavailable')).to_be_attached(timeout=2500)
   except AssertionError:ck('a hung session read ends as a failed read',False,pg.locator('h1').text_content())
   ck('hung session read ('+how+'): link and vault kept, not signed out',pg.locator('#replace-dialog').count()==1 and pg.get_by_label('One-time link').count()==1 and pg.evaluate('window.__locks')==0 and pg.locator('#signin-start').count()==0,pg.evaluate('window.__locks'))
   pg.unroute('**/api/account/session');held.clear()
  reading('loadSession()');pg.evaluate('loadSession()');expect(pg.locator('h1')).to_have_text('Admin home');ck('the same person again: the link and the vault stay',pg.locator('#replace-dialog').count()==1 and pg.evaluate('window.__locks')==0)
  reading('recheckAccess()');pg.route('**/api/account/session',lambda r:r.fulfill(json={'account':dict(admin,id='other',subject='other')}));pg.evaluate('loadSession()');turn();expect(pg.locator('#replace-dialog')).to_have_count(0)
  ck('someone else after a failed read: the vault is locked and the link is gone',pg.evaluate('window.__locks')==1,pg.evaluate('window.__locks'));pg.unroute('**/api/account/session')
  my_account();pg.evaluate("window.__locks=0;{const f=fieldOfflineLock;fieldOfflineLock=()=>{window.__locks++;f()}};0");st['session']=None;pg.evaluate('loadSession()');expect(pg.locator('#signin-start')).to_be_visible();ck('a 401 does lock the vault',pg.evaluate('window.__locks')==1)
  my_account();pg.route('**/api/account/session',lambda r:held.append(r));held.clear();pg.evaluate("window.__s='';void accountInviteSessionState().then(x=>{window.__s=x.state})");waiting();pg.clock.run_for(31000)
  try:pg.wait_for_function("window.__s",timeout=2500)
  except Exception:pass
  ck('hung invitation session check is unknown',pg.evaluate('window.__s')=='unknown',pg.evaluate('window.__s'));pg.unroute('**/api/account/session');held.clear()
  st['patch']=500;my_account();pg.locator('[data-member-id="p2"] [data-revoke-member]').click();says('#account-notice','not known whether',' a 500 on member access');st['patch']=200
  st['replace']=503;my_account();pg.locator('[data-member-id="p2"] [data-replace-contact]').click();pg.locator('#replace-form [name=value]').fill('0400 000 001');pg.get_by_role('button',name='Create link').click();says('[data-replace-status]','not known whether the link was created','503 replace');st['replace']=201
  # a browser without AbortSignal.timeout has the same limit
  st['session']=None;pg.goto(base+'/');pg.evaluate('AbortSignal.timeout=undefined');held.clear();st['start']=['hold'];pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();waiting();pg.clock.fast_forward(31000)
  says('#signin-status','did not answer in time','no AbortSignal.timeout');held.clear()
  # a resend answered after the step was left does not stop the next step's countdown
  my_account();ask_contact();expect(code_step).to_be_visible();pg.clock.run_for(61000);st['contactHold']=True;pg.get_by_role('button',name='Send code again').click();waiting()
  pg.locator('[data-contact-cancel]').click();expect(pg.locator('[data-contact-form]')).to_be_visible();ask_contact();expect(code_step).to_be_visible()
  with pg.expect_response('**/api/account/contacts'):held.pop().fulfill(status=202,json={'sent':True})
  turn();pg.clock.run_for(61000);ck('the new step counts down to the end',pg.locator('[data-contact-resend]').is_enabled(),pg.locator('[data-contact-note]').text_content())
  # an answer for someone else does nothing
  my_account();ask_contact();st['verifyHold']=True;code_step.fill('777777');pg.get_by_role('button',name='Verify contact').click();waiting();pg.evaluate("account={...account,id:'someone-else'};0")
  with pg.expect_response('**/api/account/contacts/verify'):held.pop().fulfill(json={'verified':True,'signedOut':True})
  turn();ck('another person is not signed out by it',pg.locator('#signin-start').count()==0);st['verifyHold']=False
  # the list of contacts: a failed refresh keeps what is being typed, and an older answer never replaces a newer one
  my_account();pg.locator('[data-contact-form] [name=value]').fill('half')
  pg.evaluate("async()=>{const f=accountSignInReadContacts;accountSignInReadContacts=async()=>{throw new Error('x')};await accountSignInFillContacts(false,true);accountSignInReadContacts=f}")
  ck('a failed refresh keeps the form',pg.locator('[data-contact-form] [name=value]').count()==1 and pg.locator('[data-contact-form] [name=value]').input_value()=='half')
  shown=pg.evaluate("async()=>{const q=[],f=accountSignInReadContacts;accountSignInReadContacts=()=>new Promise(r=>q.push(r));const c=v=>[{kind:'phone',value:v,verified:true}];const a=accountSignInFillContacts(),b=accountSignInFillContacts(false,true);q[1](c('61400000002'));await b;q[0](c('61400000001'));await a;accountSignInReadContacts=f;return document.querySelector('[data-account-contacts]').textContent}")
  ck('the newest list is shown','61400000002' in shown and '61400000001' not in shown,shown)
  # ---- after a failed read the session is still checked, quietly ----
  LOCKS="window.__locks=0;{const f=fieldOfflineLock;fieldOfflineLock=()=>{window.__locks++;f()}};0"
  def failed_read():
   pg.route('**/api/account/session',lambda r:r.abort());pg.evaluate('loadSession()');expect(pg.get_by_role('heading',name='Workspace unavailable')).to_be_visible()
  my_account();failed_read();pg.get_by_role('button',name='Try again').focus();pg.evaluate("window.__n=document.querySelector('main h1');0")
  with pg.expect_event('requestfailed'):pg.evaluate('recheckAccess()')
  turn();turn();ck('a repeated failure is not drawn again and does not move focus',pg.evaluate("window.__n.isConnected&&document.activeElement.hasAttribute('data-refresh')"))
  pg.unroute('**/api/account/session');pg.clock.run_for(31000)
  try:expect(pg.locator('h1')).to_have_text('Admin home',timeout=2500)
  except AssertionError:ck('the session is checked again after a failed read',False,pg.locator('h1').text_content())
  my_account();failed_read();pg.unroute('**/api/account/session');st['session']=None;pg.evaluate("window.dispatchEvent(new Event('focus'))")
  try:expect(pg.locator('#signin-start')).to_be_visible(timeout=2500)
  except AssertionError:ck('a session that ended after a failed read is noticed',False)
  else:
   pg.get_by_label('Phone number or email').fill('half');pg.clock.run_for(31000);turn();ck('the sign-in screen is not drawn again',pg.get_by_label('Phone number or email').input_value()=='half')
  # ---- every way a session ends locks the vault, forgets the invitation links, and the next person is compared with the last ----
  ended={'status':401,'json':{'error':'sign_in_required'}}
  def by_ask():pg.route('**/api/account/contacts',lambda r:r.fulfill(**ended) if r.request.method=='POST' else r.fallback());ask_contact()
  def by_verify():ask_contact();pg.route('**/api/account/contacts/verify',lambda r:r.fulfill(**ended));code_step.fill('777777');pg.get_by_role('button',name='Verify contact').click()
  def by_replace():pg.route('**/api/account/members/p2/contact',lambda r:r.fulfill(**ended));pg.locator('[data-member-id="p2"] [data-replace-contact]').click();pg.locator('#replace-form [name=value]').fill('0400 000 001');pg.get_by_role('button',name='Create link').click()
  def by_recovery():pg.evaluate('accountRecoverySignedOut()')
  def by_replaced():ask_contact();pg.route('**/api/account/contacts/verify',lambda r:r.fulfill(json={'verified':True,'signedOut':True}));code_step.fill('777777');pg.get_by_role('button',name='Verify contact').click()
  for end in(by_ask,by_verify,by_replace,by_recovery,by_replaced):
   my_account();pg.evaluate(LOCKS);pg.evaluate("accountInviteUrls.set('x','link');inviteAdminId='a1';0");end();expect(pg.locator('#signin-start')).to_be_visible()
   ck(end.__name__+': vault locked and links forgotten',pg.evaluate('window.__locks')==1 and pg.evaluate('accountInviteUrls.size')==0,(pg.evaluate('window.__locks'),pg.evaluate('accountInviteUrls.size')))
   pg.unroute_all();pg.route('**/api/account/session',lambda r:r.fulfill(json={'account':dict(admin,id='other',subject='other')}));n=pg.evaluate('window.__locks');pg.evaluate('loadSession()');expect(pg.locator('h1')).to_have_text('Admin home')
   ck(end.__name__+': another person afterwards locks it again',pg.evaluate('window.__locks')==n+1);pg.unroute_all()
  # ---- a server error without a name is 'not known' for every write ----
  def down(path):pg.route('**'+path,lambda r:r.fulfill(status=500,json={}) if r.request.method=='POST' else r.fallback())
  def up():pg.unroute_all()
  def code_page():
   st['session']=None;pg.goto(base+'/');pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();expect(pg.get_by_label('6-digit code')).to_be_visible()
  st['session']=None;pg.goto(base+'/');down('/api/auth/start');pg.get_by_label('Phone number or email').fill('0412 345 678');pg.get_by_role('button',name='Send code').click();says('#signin-status','not known whether a code was sent','500 start');up()
  code_page();down('/api/auth/verify');pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();says('#signin-status','not known whether you were signed in','500 verify');up()
  my_account();down('/api/account/contacts');ask_contact();says('[data-contact-status]','not known whether a code was sent','500 contact');up()
  my_account();ask_contact();down('/api/account/contacts/verify');code_step.fill('777777');pg.get_by_role('button',name='Verify contact').click();says('[data-contact-status]','not known whether the contact was verified','500 contact verify');up()
  my_account();down('/api/auth/check/start');down('/api/auth/check/verify');pg.evaluate('void accountSignInCheckPrompt()');says('#check-status','not known whether a code was sent','500 check start')
  pg.locator('#check-form [name=code]').fill('654321');pg.locator('#check-form').get_by_role('button',name='Confirm').click();says('#check-status','not known whether the code was accepted','500 check verify');up()
  my_account();down('/api/auth/sign-out');pg.locator('#signout').click();says('[data-signin-alert]','not known whether you were signed out','500 sign-out');up()
  my_account();pg.route('**/api/auth/sign-out',lambda r:r.abort());pg.locator('#signout').click();says('[data-signin-alert]','not known whether you were signed out','lost sign-out');up()
  # ---- answers after the step was left ----
  my_account();ask_contact();st['verifyHold']=True;code_step.fill('777777');held.clear();pg.get_by_role('button',name='Verify contact').click();waiting();pg.locator('[data-contact-cancel]').click();expect(pg.locator('[data-contact-form]')).to_be_visible()
  pg.locator('[data-contact-form] [name=value]').fill('half');held.pop().fulfill(json={'verified':True});says('[data-contacts-status]','Contact saved and verified','a contact verified after Cancel is said');st['verifyHold']=False
  turn();ck('and what is being typed stays',pg.locator('[data-contact-form] [name=value]').input_value()=='half')
  left=pg.evaluate("async()=>{let go;const f=accountSignInReadContacts;accountSignInReadContacts=()=>new Promise(r=>go=r);const a=accountSignInFillContacts();accountSignInForgetContacts(true);go([{kind:'phone',value:'61400000003',verified:true}]);await a;accountSignInReadContacts=f;return document.querySelector('[data-account-contacts]').textContent}")
  ck('a read begun before the contacts were forgotten is dropped',left=='',left)
  code_page();pg.evaluate('accountSignInVerified=()=>{window.__verified=1};0');pg.route('**/api/auth/verify',lambda r:held.append(r));held.clear();pg.get_by_label('6-digit code').fill('123456');pg.get_by_role('button',name='Sign in',exact=True).click();waiting();pg.locator('[data-signin-other]').click()
  with pg.expect_response('**/api/auth/verify'):held.pop().fulfill(json={'verified':True})
  turn();ck('a late verified answer does not act on a screen that was left',pg.evaluate('window.__verified')is None);up()
  # the same for the repayment details prompt, which runs on another page with a shared dialog
  source=open(os.path.join(os.environ.get('MT_APP_ROOT',os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..')),'app','reimbursement-profile.js'),encoding='utf-8').read()
  q=cx.new_page();q.set_content('<dialog id="dlg"><div class="modalBody"></div></dialog>')
  q.add_script_tag(content="function dialog(t,h){const d=document.getElementById('dlg');d.querySelector('.modalBody').innerHTML=h;if(!d.open)d.showModal()}\n"+source)
  late=q.evaluate("""async()=>{let answer;window.fetch=async u=>String(u).endsWith('/verify')?new Promise(r=>answer=r):new Response('{}',{status:202});
   const done=rbCheckPrompt(),d=document.getElementById('dlg');d.querySelector('form').elements.code.value='654321';d.querySelector('form').requestSubmit();
   await Promise.resolve();d.querySelector('[data-rb-check-cancel]').click();answer({ok:true,status:200,json:async()=>({})});return await done}""")
  ck('a late answer does not undo Cancel of the repayment check',late is False,late)
  texts=q.evaluate("""async()=>{const out=[],wait=()=>new Promise(r=>setTimeout(r,20));window.__signals=[];
   window.fetch=async(u,o)=>{window.__signals.push(!!o.signal);if(String(u).endsWith('/verify'))throw new DOMException('x','TimeoutError');throw new TypeError('x')};
   rbCheckPrompt();const form=document.getElementById('rb-check'),status=form.querySelector('[data-rb-check-status]');await wait();out.push(status.textContent);
   form.elements.code.value='123456';form.requestSubmit();await wait();out.push(status.textContent);return [...out,String(window.__signals)]}""")
  ck('the repayment check says what is not known, with a limit','a code was sent' in texts[0] and 'not known' in texts[0] and 'code was accepted' in texts[1] and 'false' not in texts[2],texts)
  # every request for repayment details has the limit; a save that got no clear answer says it is not known
  out=q.evaluate("""async()=>{window.S={people:[{id:'me'}]};window.personId='me';window.persist=()=>{};window.opMethodName=m=>m;window.toast=t=>{window.__toast=t};
   const out={signals:[]},cut=e=>({ok:true,status:200,clone(){return this},json:async()=>{throw e}});let reply;
   window.fetch=async(u,o)=>{out.signals.push(!!o?.signal);return reply()};
   rbProfileModes.set('me','linked');
   const form=document.createElement('form');form.innerHTML='<input name=rbMethod value=cash><input name=rbVersion value=r1>';
   const said=async p=>{try{await p;return 'no error'}catch(e){return e.message}};
   const bad={stalled:()=>cut(new DOMException('x','AbortError')),cut:()=>cut(new TypeError('x')),lost:()=>{throw new TypeError('x')},timeout:()=>{throw new DOMException('x','TimeoutError')},500:()=>new Response('{}',{status:500}),empty:()=>Response.json({})};
   for(const k of Object.keys(bad)){reply=bad[k];out['save '+k]=await said(rbSaveProfile(form,'me'));
    if(k!=='500'&&k!=='empty')out['load '+k]=await said(rbLoadProfile('me'));
    window.__toast='';await rbOpenPaymentDetails({who:'a',reimbursement:{profileRef:'r'}});out['open '+k]=window.__toast}
   reply=()=>new Response('{}',{status:409});out.conflict=await said(rbSaveProfile(form,'me'));
   const t=AbortSignal.timeout;AbortSignal.timeout=undefined;reply=bad.lost;await said(rbLoadProfile('me'));AbortSignal.timeout=t;
   return out}""")
  ck('every repayment request has a limit',all(out.pop('signals')))
  for k,v in out.items():ck('repayment '+k,('not known whether your repayment details were saved' if k.startswith('save') else 'Could not load' if k.startswith(('load','open')) else 'profile changed') in v,v)
  ck('no script errors',not errs,errs);cx.close()
  return fails
 for w,h in((375,740),):
  bad=late_scenario()+a11y_scenario(w,h)
 assert not bad,'accessibility checks failed:\n  '+'\n  '.join(bad)
 print('PASS accessibility: focus after re-renders, page titles and headings, live regions, names for repeated buttons, focus and border contrast, invite draft asks phone invitees to save the sender (375 px)')
 assert not errors,errors
 print('PASS late and missing answers: resend, code request, contact step, extra checks, one-time link')
 print('PASS four canonical homes, active Admin-only sample, install controls, approve, revoke and restore, settings redirect')
 b.close()
