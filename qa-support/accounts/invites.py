import os
from harness import server,fixture,member
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlparse,parse_qs
import re
with server({},members=[member('driver','driver'),member('other','driver')]) as (origin,req),sync_playwright() as api:
 browser=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
 errs=[]
 def client(key):
  headers=fixture(key)
  c=browser.new_context(extra_http_headers=headers,permissions=['clipboard-read','clipboard-write']);c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
  p=c.new_page();p.on('pageerror',lambda e:errs.append(str(e)));p.set_default_timeout(4500);return p
 status,pos=req('owner','/api/account/positions','POST',{'name':'District driver','baseRole':'driver','tank':'t2','grants':{'handover':'read:assigned'}});assert status==201,(status,pos)
 pid=pos['position']['id'];admin=client('owner');admin.goto(origin+'/home/admin#invite-people')
 expect(admin.locator('h1')).to_have_text('Invite people')
 r=admin.locator('[data-invite-row]').first;r.locator('[name=email]').fill('Bochur@example.invalid');r.locator('[name=positionId]').select_option(pid)
 admin.get_by_role('button',name='Add recipient').click();r2=admin.locator('[data-invite-row]').nth(1);r2.locator('[name=email]').fill('later@example.invalid');r2.locator('[name=positionId]').select_option('organiser')
 admin.get_by_role('button',name='Create invitation links').click()
 expect(admin.locator('#invite-history [data-invite-id]')).to_have_count(2)
 def copyemail(email):
  row=admin.locator('#invite-history [data-invite-id]').filter(has_text=email)
  row.get_by_role('button',name='Copy link').click()
  if row.locator('[data-invite-link] input').is_visible():link=row.locator('[data-invite-link] input').input_value()
  else:link=admin.evaluate('navigator.clipboard.readText()')
  assert link.startswith(origin+'/join#invite=')
  return link
 link=copyemail('bochur@example.invalid');later=copyemail('later@example.invalid')
 assert link!=later
 token=parse_qs(urlparse(link).fragment)['invite'][0]
 assert token not in str(req('owner','/api/invites')[1])
 assert req('other','/api/invites')[0]==403
 anon=client(None);anon.goto(link);expect(anon.get_by_label('Phone number or email')).to_be_visible();assert 'chatgpt' not in anon.content().lower() and not anon.locator('a[href*="signin-with"]').count()
 # the invitation survives sign-in in this tab only: kept in session storage, never in a URL the sign-in sends
 assert anon.evaluate("sessionStorage.getItem('mitzvah-pending-member-invite')")==token and anon.url.split('#invite=')[1]==token
 # Redeeming by a person who is not a member yet needs the invite-redemption task (token plus a verified code); until then it answers 401.
 assert req(None,'/api/invites/redeem','POST',{'token':token,'name':'Nobody'})[0]==401
 assert req('driver','/api/invites/redeem','POST',{'token':token,'name':'Wrong account'})[0] in (403,409)
 admin.on('dialog',lambda d:d.accept());row=admin.locator('#invite-history [data-invite-id]').filter(has_text='later@example.invalid');row.get_by_role('button',name='Revoke',exact=True).click();expect(row).to_contain_text(re.compile('revoked',re.I))
 history=req('owner','/api/invites')[1]['invites'];assert {v['status'] for v in history}=={'pending','revoked'},history
 assert not errs,errs
 print('PASS Admin created two separate invitations through actual UI; tokens absent from list endpoint; anonymous sign-in link; redemption without a session refused; revoke through the UI; invitation history accurate. No real emails or WhatsApps sent.')
 browser.close()
