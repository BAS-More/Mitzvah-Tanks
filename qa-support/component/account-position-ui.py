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
 assert not errors,errors
 print('PASS Admin-only Phones link, position creation with tank+scoped grants, edit version, assignment/readback, mobile layout')
 b.close()
