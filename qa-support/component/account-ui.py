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
  expect(pg.get_by_text('The workspace is unavailable. Try again later.')).to_be_visible();assert pg.get_by_text('wrong or has expired').count()==0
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
   pg.get_by_label('Phone number or email').fill(number);pg.get_by_role('button',name='Send code').click()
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
 assert not errors,errors
 print('PASS four canonical homes, active Admin-only sample, install controls, approve, revoke and restore, settings redirect')
 b.close()
