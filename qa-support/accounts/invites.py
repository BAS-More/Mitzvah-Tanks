import os
from harness import server,fixture
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlparse,parse_qs
import re
with server({'FIELD_INITIAL_ADMIN_ID':'fixture-owner'}) as (origin,req),sync_playwright() as api:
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
 admin.get_by_role('button',name='Add recipient').click();r2=admin.locator('[data-invite-row]').nth(1);r2.locator('[name=email]').fill('other@example.invalid');r2.locator('[name=positionId]').select_option('organiser')
 admin.get_by_role('button',name='Create invitation links').click()
 expect(admin.locator('#invite-history [data-invite-id]')).to_have_count(2)
 def copyemail(email):
  row=admin.locator('#invite-history [data-invite-id]').filter(has_text=email)
  row.get_by_role('button',name='Copy link').click()
  if row.locator('[data-invite-link] input').is_visible():link=row.locator('[data-invite-link] input').input_value()
  else:link=admin.evaluate('navigator.clipboard.readText()')
  assert link.startswith(origin+'/join#invite=')
  return link
 link=copyemail('bochur@example.invalid');later=copyemail('other@example.invalid')
 assert link!=later
 token=parse_qs(urlparse(link).fragment)['invite'][0]
 assert token not in str(req('owner','/api/invites')[1])
 assert req('other','/api/invites')[0]==403
 anon=client(None);anon.goto(link);expect(anon.get_by_role('link',name='Sign in with ChatGPT')).to_be_visible()
 wrong=client('driver');wrong.goto(link);expect(wrong.locator('#invite-status')).to_contain_text(re.compile('email|account',re.I));assert not wrong.get_by_role('button',name='Finish setup').count()
 assert req('driver','/api/account/session')[1]['account']['status']=='unassigned'
 good=client('bochur');good.goto(link);good.locator('#invite-redeem [name=name]').fill('Invited driver');good.get_by_role('button',name='Finish setup').click();expect(good.locator('h1')).to_have_text('Driver home')
 member=req('bochur','/api/account/session')[1]['account']
 assert (member['role'],member['positionId'],member['positionName'],member['name'],member['tank'],member['effectiveGrants']['handover'])==('driver',pid,'District driver','Invited driver','t2','read:assigned'),member
 retry=req('bochur','/api/invites/redeem','POST',{'token':token,'name':'Second attempt'});assert retry[0]==200 and retry[1]['account']['id']==member['id']
 denial=req('driver','/api/invites/redeem','POST',{'token':token,'name':'Wrong account'});assert denial[0] in (403,409)
 admin.on('dialog',lambda d:d.accept());row=admin.locator('#invite-history [data-invite-id]').filter(has_text='other@example.invalid');row.get_by_role('button',name='Revoke',exact=True).click();expect(row).to_contain_text(re.compile('revoked',re.I))
 newToken=parse_qs(urlparse(later).fragment)['invite'][0]
 reject=req('other','/api/invites/redeem','POST',{'token':newToken,'name':'Too late'});assert reject[0]==410,reject
 history=req('owner','/api/invites')[1]['invites'];assert {v['status'] for v in history}=={'accepted','revoked'},history
 assert not errs,errs
 print('PASS Admin created two separate invitations through actual UI; tokens absent from list endpoint; anonymous sign-in, wrong email rejected, matching person accepted custom Driver position and display name, retry idempotent, revoked link rejected, invitation history accurate. No real emails or WhatsApps sent.')
 browser.close()
