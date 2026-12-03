import os
from harness import server,fixture,member
from playwright.sync_api import sync_playwright,expect
with server({},members=[member('bochur',None,'pending'),member('other','driver')]) as (origin,req),sync_playwright() as api:
 browser=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
 ctx=browser.new_context(extra_http_headers=fixture('owner'));ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
 p=ctx.new_page();p.set_default_timeout(4000);errs=[];p.on('pageerror',lambda e:errs.append(str(e)))
 p.goto(origin+'/home/admin#positions');expect(p.get_by_role('heading',name='Positions',exact=True)).to_be_visible()
 status,ds=req('owner','/api/account/positions');assert status==200 and len(ds['features'])==39
 for who in (None,'other','driver'):assert req(who,'/api/account/positions')[0] in (401,403)
 p.get_by_role('button',name='Create position').click()
 f=p.locator('#position-form');f.locator('[name=positionName]').fill('Logistics coordinator')
 f.locator('[name=baseRole]').select_option('driver');f.locator('[name=tank]').fill('t2')
 g=f.locator('[data-grant="stock"]');g.evaluate("el=>el.closest('details').open=true")
 g.locator('[data-level]').select_option('write');g.locator('[data-scope]').select_option('assigned')
 assert f.get_by_text('Admin only',exact=True).count()>=2
 f.get_by_role('button',name='Save position').click();expect(p.locator('#position-feedback')).to_have_text('Position saved.')
 ds=req('owner','/api/account/positions')[1];pos=next(x for x in ds['positions'] if x['name']=='Logistics coordinator')
 assert pos['grants']['stock']=='write:assigned' and pos['tank']=='t2' and not pos['builtin']
 assert req('owner','/api/account/positions','POST',{'name':'Logistics coordinator','baseRole':'driver'})[0]==409
 for bad in [ {'name':'Imposter','baseRole':'admin'}, {'name':'Imposter','baseRole':'driver','grants':{'roleAdmin':'write:fleet'}}, {'name':'Imposter','baseRole':'driver','grants':{'delegation':'write:fleet'}} ]:
  assert req('owner','/api/account/positions','POST',bad)[0] in (400,403),bad
 assert req('owner','/api/account/positions/admin','PATCH',{'version':1,'name':'Rebrand'})[0] in (400,403)
 who='bochur';assert req(who,'/api/account/session')[0]==401  # pending: a session exists but grants nothing until approved
 p.goto(origin+'/home/admin');p.get_by_role('button',name='Refresh members').click()
 r=p.locator('[data-member-id]').filter(has_text='bochur@example.invalid')
 r.locator('select').select_option(pos['id']);r.get_by_role('button',name='Approve access').click();expect(r).to_contain_text('Active')
 account=req(who,'/api/account/session')[1]['account'];assert (account['role'],account['positionId'],account['positionName'],account['tank'],account['effectiveGrants']['stock'])==('driver',pos['id'],pos['name'],'t2','write:assigned'),account
 guest=browser.new_context(extra_http_headers=fixture(who));guest.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
 page=guest.new_page();page.goto(origin);expect(page.locator('h1')).to_have_text('Driver home');assert not page.locator('#members').count()
 assert req(who,'/api/account/positions','POST',{'name':'Another','baseRole':'driver'})[0]==403
 stale=pos['version']
 code,new=req('owner','/api/account/positions/'+pos['id'],'PATCH',{'version':stale,'name':'Dispatch coordinator','grants':{'stock':'read:assigned'}})
 assert code==200,(code,new)
 assert req('owner','/api/account/positions/'+pos['id'],'PATCH',{'version':stale,'name':'Earlier title'})[0]==409
 current=req(who,'/api/account/session')[1]['account'];assert current['positionName']=='Dispatch coordinator' and current['effectiveGrants']['stock']=='read:assigned' and current['id']==account['id']
 assert not errs,errs
 print('PASS custom position created via 39-feature editor; saved scopes applied to assigned account, later edits appeared on its session, stale and reserved Admin writes rejected, same canonical Driver home. Admin-only settings and member writes remained restricted.')
 browser.close()
