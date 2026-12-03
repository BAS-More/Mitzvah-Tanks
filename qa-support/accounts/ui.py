import os
from harness import server,fixture,member
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlparse
import json
with server({},members=[member(k,None,'pending') for k in ('driver','bochur','organiser','admin')]) as (origin,req),sync_playwright() as api:
 browser=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
 contexts=[];errs=[]
 def client(user):
  c=browser.new_context(extra_http_headers=fixture(user),viewport={'width':900,'height':800})
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
  p=c.new_page();p.set_default_timeout(4000);p.on('pageerror',lambda e:errs.append(str(e)))
  p.goto(origin);contexts.append(c);return p
 def heading(p,title):expect(p.locator('h1')).to_have_text(title)
 def checkRole(p,role):
  heading(p,role.title()+' home')
  assert urlparse(p.url).path=='/home/'+role,p.url
  assert not p.locator('#persona').count()
 def row(user):
  admin.get_by_role('button',name='Refresh members').click()
  r=admin.locator('[data-member-id]').filter(has_text=user+'@example.invalid')
  expect(r).to_have_count(1)
  return r
 anon=client(None);heading(anon,'Sign in to your workspace');expect(anon.get_by_label('Phone number or email')).to_be_visible();expect(anon.get_by_role('button',name='Send code')).to_be_visible();assert 'chatgpt' not in anon.content().lower() and not anon.locator('a[href*="signin-with"]').count()
 admin=client('owner');checkRole(admin,'admin');admin.on('dialog',lambda diag:diag.accept())
 unknown=client('other');heading(unknown,'Sign in to your workspace')  # no row, so no session
 unknown.evaluate("sessionStorage.setItem('mt-fieldbook-seat-2','a1');sessionStorage.setItem('fieldbook-person-v1','a1');localStorage.setItem('role','admin')")
 unknown.goto(origin+'/home/admin');heading(unknown,'Sign in to your workspace');assert not unknown.locator('#members').count()
 people={}
 for role in ('driver','bochur','organiser','admin'):
  person=client(role);people[role]=person
  heading(person,'Sign in to your workspace')  # a pending member's session grants nothing yet
  r=row(role);r.locator('select').select_option(role);r.get_by_role('button',name='Approve access').click()
  expect(r).to_contain_text('Active')
  person.reload();checkRole(person,role)
  if role!='admin':
   assert not person.get_by_role('link',name='Open practice workspace').count() and not person.locator('#members').count()
   person.goto(origin+'/home/admin');checkRole(person,role)
   assert role+'@example.invalid' in person.locator('main').inner_text() or person.get_by_text('Example '+role,exact=True).count()
   assert not person.get_by_text('owner@example.invalid').count()
 print('PASS real browser anonymous and pending -> on-screen admin approval -> all four account-specific homes, role-bound redirects and reload')
 for user in (None,'other','driver','bochur','organiser'):
  for route in ('/practice','/phones','/tour','/checklist','/fieldbook.html','/api/demo','/api/sos','/api/expense-receipt','/api/handover-video'):
   st,data=req(user,route)
   # An account shell offering sign-in or the user's home is also acceptable on browser navigation.
   if route.startswith('/api/'):assert st in (401,403),(user,route,st)
   else:assert 'function sampleState()' not in str(data) and 'id="lessons"' not in str(data) and 'Private review checklist' not in str(data),(user,route,st)
  assert req(user,'/api/account/members')[0] in (401,403)
  st,prof=req(user,'/api/reimbursement-profile?person=d1')
  assert st in (401,403) or (st==200 and prof=={'mode':'practice','profile':None}),(user,st,prof)
 print('PASS anonymous and three non-admin roles denied access to practice, tour, offline app and live staff endpoints')
 # A member list that arrives after an unsaved choice keeps it, unless that account changed on the server.
 r=row('driver')
 def late_refresh(choice,change=None):
  held=[]
  pattern='**/api/account/members'
  admin.route(pattern,lambda x:held.append(x) if x.request.method=='GET' else x.fallback())
  with admin.expect_request(lambda q:q.url.endswith('/api/account/members') and q.method=='GET'):admin.get_by_role('button',name='Refresh members').click()
  r.locator('select').select_option(choice)
  r.evaluate("row=>row.dataset.beforeRefresh='1'")
  if change:change()
  while not held:admin.wait_for_timeout(20)
  for route in held:route.continue_()
  admin.unroute(pattern)
  expect(admin.locator('[data-before-refresh]')).to_have_count(0)
 late_refresh('organiser');expect(r.locator('select')).to_have_value('organiser')
 member,version=r.get_attribute('data-member-id'),int(r.get_attribute('data-version'))
 def patch(position,at):
  st,data=req('owner','/api/account/members','PATCH',{'id':member,'version':at,'status':'active','positionId':position});assert st==200,(st,data)
 late_refresh('bochur',lambda:patch('organiser',version));expect(r.locator('select')).to_have_value('organiser')
 patch('driver',version+1);row('driver')
 expect(r).to_have_attribute('data-version',str(version+2));expect(r.locator('select')).to_have_value('driver')
 print('PASS late member refresh keeps an unsaved position choice and drops it when that account changed')
 person=people['driver'];r=row('driver');r.locator('select').select_option('organiser');r.get_by_role('button',name='Save position').click()
 expect(r.locator('select')).to_have_value('organiser')
 person.evaluate("window.dispatchEvent(new Event('focus'))");checkRole(person,'organiser');r=row('driver');r.get_by_role('button',name='Revoke access').click();expect(r).to_contain_text('Revoked')
 person.evaluate("window.dispatchEvent(new Event('focus'))");heading(person,'Sign in to your workspace');assert not person.locator('#members').count()  # a revoked member's session stops working at once
 assert req('driver','/api/account/members')[0]==401
 r=row('driver');r.locator('select').select_option('bochur');r.get_by_role('button',name='Restore access').click();expect(r).to_contain_text('Active')
 person.reload();checkRole(person,'bochur')
 former=people['admin'];expect(former.locator('#members')).to_be_visible();r=row('admin');r.get_by_role('button',name='Revoke access').click();expect(r).to_contain_text('Revoked')
 former.evaluate("window.dispatchEvent(new Event('focus'))");heading(former,'Sign in to your workspace');assert not former.locator('#members').count()
 assert req('admin','/api/account/members')[0]==401
 print('PASS on-focus role change, revocation including cleared old Admin roster, and restoration via real administration screen')
 admin.goto(origin+'/practice');expect(admin.locator('#persona')).to_be_visible()
 assert admin.evaluate("S.people.some(p=>p.id==='d1')") and admin.evaluate('remote')
 # Only testing the fictional practice view. No sample data written from real accounts.
 admin.goto(origin+'/phones');heading(admin,'Phone preview');assert admin.locator('iframe').count()>=1
 admin.goto(origin+'/tour');admin.wait_for_function("typeof ready!=='undefined'&&ready")
 frame=admin.frames[-1];lessons=json.loads(admin.locator('#lessons').text_content())
 assert len(lessons)==19
 for i,l in enumerate(lessons):
  admin.locator('#pick').select_option(str(i))
  frame.wait_for_function("([r,t])=>personId===r&&tab===t",arg=[l['role'],l['page']])
  assert not admin.locator('#error').is_visible()
 assert not errs,errs
 print('PASS separately authorized Admin practice opens correctly; all nineteen walkthrough steps landed on correct fictional role and tab')
 browser.close()
