import os
from playwright.sync_api import sync_playwright,expect
from account_page_fixture import built_account_page, fulfill_shared_account_request

html=built_account_page()
base='https://mt-account.test'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-gpu']+(['--single-process'] if os.name=='posix' else []))
 c=b.new_context(service_workers='block',viewport={'width':390,'height':830});p=c.new_page();p.set_default_timeout(2500)
 mine={'id':'am','subject':'s','status':'active','role':'admin','positionId':'admin','positionName':'Admin','version':1,'email':'admin@example.org','name':'Avi'}
 member={'id':'bon','status':'active','role':'bochur','positionId':'bochur','positionName':'Bochur','version':1,'email':'demo@example.org','name':'Ben'}
 roles={'admin':'Admin','organiser':'Organiser','driver':'Driver','bochur':'Bochur'}
 features=[{'id':'stock','label':'Tank stock','group':'Inventories','adminOnly':False},{'id':'roleAdmin','label':'Manage positions','group':'Settings','adminOnly':True}]
 positions=[{'id':k,'name':n,'baseRole':k,'version':1,'builtin':True,'tank':'','grants':{}} for k,n in roles.items()]
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  uri=r.request.url[len(base):]
  if fulfill_shared_account_request(r,uri):return
  if uri=='/api/account/session':r.fulfill(json={'account':dict(mine)});return
  if uri=='/api/account/positions':
   if r.request.method=='GET':r.fulfill(json={'positions':positions,'features':features});return
   data=r.request.post_data_json;assert data=={'name':'Stock Coordinator','baseRole':'organiser','tank':'tank-one','grants':{'stock':'write:assigned'}},data
   pos=dict(data,id='custom-id',version=1,builtin=False);positions.append(pos);r.fulfill(status=201,json={'position':pos});return
  if uri=='/api/account/positions/custom-id':
   data=r.request.post_data_json;assert data['version']==1;positions[-1].update(**data);positions[-1]['version']+=1;r.fulfill(json={'position':positions[-1]});return
  if uri=='/api/account/members':
   if r.request.method=='GET':r.fulfill(json={'members':[member,mine]});return
   data=r.request.post_data_json;assert data=={'id':'bon','version':1,'status':'active','positionId':'custom-id'},data
   member.update(version=2,positionId='custom-id',positionName='Stock Coordinator',role='organiser');r.fulfill(json={'member':member});return
  r.fulfill(body=html if uri.startswith('/home/') else '',content_type='text/html')
 c.route(base+'/**',route)
 p.goto(base+'/home/admin')
 expect(p.get_by_role('link',name='Phone previews')).to_have_attribute('href','/phones')
 p.get_by_role('link',name='Manage positions').click()
 p.get_by_role('button',name='Create position').click()
 p.get_by_label('Position name',exact=True).fill('Stock Coordinator')
 p.get_by_label('Tank ID (optional)').fill('tank-one')
 p.get_by_label('Tank stock access').select_option('write');p.get_by_label('Tank stock scope').select_option('assigned')
 p.get_by_role('button',name='Save position').click()
 expect(p.get_by_text('Position saved.')).to_be_visible()
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 p.get_by_label('Tank stock access').select_option('read')
 p.get_by_role('button',name='Save position').click()
 expect(p.get_by_text('Position saved.')).to_be_visible()
 p.locator('nav').get_by_role('link',name='Members').click()
 row=p.locator('[data-member-id="bon"]');row.get_by_role('combobox').select_option('custom-id');row.get_by_role('button',name='Save position').click()
 expect(p.get_by_text('Access updated for Ben.')).to_be_visible()
 # a stale save whose fresh list arrives while another position is being edited
 other=dict(id='other-id',name='Other Crew',baseRole='organiser',version=1,builtin=False,tank='',grants={});positions.append(other)
 p.locator('nav').get_by_role('link',name='Settings').click();p.get_by_label('Position to edit').select_option('custom-id')
 saves=[];lists=[]
 p.route('**/api/account/positions/*',lambda r:(saves.append(r.request.post_data_json),r.fulfill(status=409,json={'error':'stale_version'})))
 p.route('**/api/account/positions',lambda r:lists.append(r))
 p.get_by_role('button',name='Save position').click()
 for _ in range(100):
  if lists:break
  p.wait_for_timeout(20)
 p.get_by_label('Position to edit').select_option('other-id');p.get_by_label('Position name',exact=True).fill('Half typed')
 other['version']=2
 lists.pop().fulfill(json={'positions':positions,'features':features});p.wait_for_function("accountPositions.find(x=>x.id==='other-id')?.version===2")
 expect(p.get_by_label('Position name',exact=True)).to_have_value('Half typed');expect(p.locator('#position-feedback')).not_to_contain_text('latest settings are shown')
 p.get_by_role('button',name='Save position').click()
 for _ in range(100):
  if len(saves)==2:break
  p.wait_for_timeout(20)
 assert saves[1]['version']==1 and saves[1]['name']=='Half typed','a draft is sent with the version it was made from, not the newer one'
 for _ in range(100):
  if lists:break
  p.wait_for_timeout(20)
 # the same position, not left: the latest settings are shown
 lists.pop().fulfill(json={'positions':positions,'features':features});expect(p.locator('#position-feedback')).to_contain_text('latest settings are shown')
 expect(p.get_by_label('Position name',exact=True)).to_have_value('Other Crew')
 # a list that cannot be read is announced by the live line; Try again stays with the content
 p.locator('nav').get_by_role('link',name='Members').click();p.locator('nav').get_by_role('link',name='Settings').click()
 for _ in range(100):
  if len(lists)>=2:break
  p.wait_for_timeout(20)
 for r in lists:r.fulfill(status=503,json={'error':'unavailable'})
 expect(p.locator('#position-feedback')).to_have_text('Positions could not be loaded.');expect(p.locator('#positions-content').get_by_role('button',name='Try again')).to_be_visible()
 expect(p.locator('#positions-content')).not_to_contain_text('could not be loaded')
 p.unroute('**/api/account/positions');p.get_by_role('button',name='Try again').click();expect(p.get_by_label('Position to edit')).to_be_visible();expect(p.locator('#position-feedback')).to_have_text('')
 # a save whose outcome is not known, with the same form and after another position was opened
 p.unroute('**/api/account/positions/*');kept=[];p.route('**/api/account/positions/*',lambda r:kept.append(r))
 def saving():
  p.get_by_role('button',name='Save position').click()
  for _ in range(100):
   if kept:break
   p.wait_for_timeout(20)
 p.get_by_label('Position to edit').select_option('other-id');saving();kept.pop().fulfill(status=503,json={'error':'account_store_unavailable'})
 expect(p.locator('#position-feedback')).to_contain_text('not known whether the position was saved')
 for code,want in((500,'not known whether Other Crew was saved'),(400,'Other Crew could not be saved')):
  p.get_by_label('Position to edit').select_option('other-id');saving();p.get_by_label('Position to edit').select_option('driver');kept.pop().fulfill(status=code,json={'error':'x'})
  expect(p.locator('#position-feedback')).to_contain_text(want)
 # a save that worked after another position was opened: the list has it, the open form stays
 p.get_by_label('Position to edit').select_option('other-id');saving();p.get_by_label('Position to edit').select_option('driver');p.get_by_label('Position name',exact=True).fill('Half typed')
 kept.pop().fulfill(json={'position':dict(other,name='Renamed Crew',version=3)});expect(p.locator('#position-feedback')).to_contain_text('Renamed Crew was saved')
 expect(p.locator('#position-picker option[value="other-id"]')).to_have_text('Renamed Crew');expect(p.get_by_label('Position name',exact=True)).to_have_value('Half typed');expect(p.get_by_label('Position to edit')).to_have_value('driver')
 # a save that gets no answer ends at the shared limit
 p.evaluate("()=>{const t=AbortSignal.timeout.bind(AbortSignal);window.__t=t;AbortSignal.timeout=ms=>{window.__ms=ms;return t(300)}}")
 p.get_by_label('Position to edit').select_option('other-id');saving();expect(p.locator('#position-feedback')).to_contain_text('not known whether the position was saved');assert p.evaluate('window.__ms')==30000
 kept.clear();p.evaluate('()=>{AbortSignal.timeout=window.__t}')
 # while the latest settings are read nothing can be typed; if they cannot be read the form works again
 lists.clear();p.route('**/api/account/positions',lambda r:lists.append(r));p.get_by_label('Position to edit').select_option('other-id');saving();kept.pop().fulfill(status=409,json={'error':'stale_version'})
 for _ in range(100):
  if lists:break
  p.wait_for_timeout(20)
 expect(p.get_by_label('Position name',exact=True)).to_be_disabled();lists.pop().fulfill(status=503,json={'error':'x'})
 expect(p.locator('#position-feedback')).to_contain_text('Reopen Settings');expect(p.get_by_label('Position name',exact=True)).to_be_enabled()
 assert not errors,errors
 print('PASS Admin-only Phones link, position creation with tank+scoped grants, edit version, assignment/readback, mobile layout')
 b.close()
