import os
from harness import server,fixture,member,mail_code,mail_count
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlparse,parse_qs
import re
import json
import http.client
with server({},members=[member('driver','driver'),member('other','driver')],real=True) as (origin,req),sync_playwright() as api:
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
 # Server rule kept: a link without the verified code for an invited contact is refused (401), whoever asks (auth-invites.mjs covers acceptance).
 assert req(None,'/api/invites/redeem','POST',{'token':token,'name':'Nobody'})[0]==401
 assert req('driver','/api/invites/redeem','POST',{'token':token,'name':'Wrong account'})[0]==401
 admin.on('dialog',lambda d:d.accept());row=admin.locator('#invite-history [data-invite-id]').filter(has_text='later@example.invalid');row.get_by_role('button',name='Revoke',exact=True).click();expect(row).to_contain_text(re.compile('revoked',re.I))
 history=req('owner','/api/invites')[1]['invites'];assert {v['status'] for v in history}=={'pending','revoked'},history

 # ---- Real sign-in end to end: the invited person has no session until the real code is entered. ----
 def plain():
  c=browser.new_context(permissions=['clipboard-read','clipboard-write']);c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
  p=c.new_page();p.on('pageerror',lambda e:errs.append(str(e)));p.set_default_timeout(4500);return c,p
 def ask(p,contact):
  p.get_by_label('Phone number or email').fill(contact);p.get_by_role('button',name='Send code').click();expect(p.get_by_label('6-digit code')).to_be_visible()
 def session_cookies(c):return [k for k in c.cookies() if k['name']=='__Host-mt_session']
 def new_invite(email):
  s,b=req('owner','/api/invites','POST',{'email':email,'name':'','role':'driver','positionId':pid});assert s==201,(s,b);return b['invite']['id'],b['token']
 # Finish setup: a wrong code is refused with a plain message, the right one shows the position, the name finishes it.
 inv,ip=plain();ip.goto(link)
 ask(ip,'Bochur@Example.INVALID')  # the sign-in compares addresses without case
 code=mail_code(origin,'bochur@example.invalid');bad=str((int(code)+1)%10**6).zfill(6)
 ip.get_by_label('6-digit code').fill(bad);ip.get_by_role('button',name='Sign in',exact=True).click()
 expect(ip.locator('#signin-status')).to_contain_text('wrong or has expired');assert not session_cookies(inv)
 ip.get_by_label('6-digit code').fill(code[:3]+' '+code[3:]);ip.get_by_role('button',name='Sign in',exact=True).click()  # spaces in a pasted code are fine
 expect(ip.get_by_role('button',name='Finish setup')).to_be_visible();expect(ip.locator('main')).to_contain_text('District driver')
 assert not session_cookies(inv),'no session before the name is saved'
 ip.get_by_label('Your display name').fill('Bochur Example');ip.get_by_role('button',name='Finish setup').click()
 expect(ip.locator('h1')).to_have_text('Driver home')
 cookie=session_cookies(inv);assert len(cookie)==1 and cookie[0]['httpOnly'] and cookie[0]['secure'] and cookie[0]['sameSite']=='Lax',cookie
 assert ip.evaluate("sessionStorage.getItem('mitzvah-pending-member-invite')")is None
 assert ip.evaluate("fetch('/api/account/session').then(r=>r.json())")['account']['role']=='driver'
 # Retry: the same person opens the used link again; a dropped preview request offers Try again, and the second try goes home.
 dropped=[0]
 def drop_once(route):
  if dropped[0]:route.continue_()
  else:dropped[0]=1;route.abort()
 ip.route('**/api/invites/preview',drop_once);ip.goto(origin+'/join#invite='+token)
 expect(ip.locator('#invite-status')).to_contain_text('could not be completed');ip.get_by_role('button',name='Try again').click()
 expect(ip.locator('h1')).to_have_text('Driver home')
 # The accepted link is spent for everyone else: another browser signs in with the invited address and gets no code.
 other,op=plain();op.goto(link);before=mail_count(origin,'bochur@example.invalid');ask(op,'bochur@example.invalid')
 assert mail_count(origin,'bochur@example.invalid')==before,'a used invitation sends no code';assert not session_cookies(other)
 # 410: verified, then the Admin revokes before the name is saved; no account appears.
 rid,rtoken=new_invite('late@example.invalid');rc,rp=plain();rp.goto(origin+'/join#invite='+rtoken)
 ask(rp,'late@example.invalid');rp.get_by_label('6-digit code').fill(mail_code(origin,'late@example.invalid'));rp.get_by_role('button',name='Sign in',exact=True).click()
 expect(rp.get_by_role('button',name='Finish setup')).to_be_visible()
 assert req('owner','/api/invites/'+rid+'/revoke','POST',{})[0]==200
 rp.get_by_label('Your display name').fill('Late Person');rp.get_by_role('button',name='Finish setup').click()
 expect(rp.locator('#invite-status')).to_contain_text('revoked this invitation');assert not session_cookies(rc)
 assert 'late@example.invalid' not in str(req('owner','/api/account/members')[1]),'a revoked invitation makes no member'
 # A revoked link sends nothing; neither does an address that was not invited, and the screen looks the same for both.
 gid,gone=new_invite('gone@example.invalid');assert req('owner','/api/invites/'+gid+'/revoke','POST',{})[0]==200
 _,fresh=new_invite('invited@example.invalid')
 for who,email,tok in (('revoked','gone@example.invalid',gone),('uninvited','stranger@example.invalid',fresh)):
  c,p=plain();p.goto(origin+'/join#invite='+tok);ask(p,email);expect(p.locator('main')).to_contain_text('We sent a code if that number or email has access.')
  assert mail_count(origin,email)==0,who;p.get_by_label('6-digit code').fill('000000');p.get_by_role('button',name='Sign in',exact=True).click();expect(p.locator('#signin-status')).to_contain_text('wrong or has expired');assert not session_cookies(c),who
 # History: the Admin sees one accepted, three revoked, one pending; the list carries no token.
 admin.reload();expect(admin.locator('h1')).to_have_text('Invite people')
 states=sorted(v['status'] for v in req('owner','/api/invites')[1]['invites']);assert states==['accepted','pending','revoked','revoked','revoked'],states
 expect(admin.locator('#invite-history [data-invite-id]').filter(has_text='bochur@example.invalid')).to_contain_text('Accepted')
 # Contact link: the Admin replaces the new member's email through the page; their session ends; the one-time link signs them in with the new address.
 members=client('owner');members.goto(origin+'/home/admin');members.get_by_role('button',name='Refresh members').click()
 row=members.locator('[data-member-id]').filter(has_text='bochur@example.invalid');row.get_by_role('button',name='Replace contact').click()
 dlg=members.locator('#replace-dialog');dlg.locator('[name=kind]').select_option('email');dlg.locator('[name=value]').fill('bochur.new@example.invalid');dlg.get_by_role('button',name='Create link').click()
 relink=dlg.locator('[name=link]').input_value();assert relink.startswith(origin+'/join#contact='),relink
 assert ip.evaluate("fetch('/api/account/session').then(r=>r.status)")==401,'replacing a contact ends the member\'s sessions'
 nc,np=plain();np.goto(relink);expect(np.locator('h1')).to_have_text('Sign in to your workspace');assert '#contact=' not in np.url
 ask(np,'bochur.new@example.invalid');np.get_by_label('6-digit code').fill(mail_code(origin,'bochur.new@example.invalid'));np.get_by_role('button',name='Sign in',exact=True).click()
 expect(np.locator('h1')).to_have_text('Driver home');assert len(session_cookies(nc))==1
 assert np.evaluate("fetch('/api/account/session').then(r=>r.json())")['account']['name']=='Bochur Example'
 old,oldp=plain();oldp.goto(origin);ask(oldp,'bochur@example.invalid');assert mail_count(origin,'bochur@example.invalid')==before,'the replaced address no longer gets codes'

 # A code proved for one invitation is no key to another: same address, first invitation revoked, a second one issued. The old browser state must not redeem the new token.
 def post(path,body,jar):
  c=http.client.HTTPConnection(origin.split('//')[1]);c.request('POST',path,json.dumps(body),{'Content-Type':'application/json','Origin':origin,'Cookie':'; '.join(k+'='+v for k,v in jar.items())});r=c.getresponse();text=r.read()
  for h in r.headers.get_all('Set-Cookie') or []:
   k,_,v=h.split(';')[0].partition('=')
   if 'Max-Age=0' in h:jar.pop(k,None)
   else:jar[k]=v
  return r.status,(json.loads(text) if text else {})
 firstid,firsttok=new_invite('twice@example.invalid');jar={}
 assert post('/api/auth/start',{'contact':'twice@example.invalid','inviteToken':firsttok},jar)[0]==202
 assert post('/api/auth/verify',{'code':mail_code(origin,'twice@example.invalid')},jar)[0]==200
 assert req('owner','/api/invites/'+firstid+'/revoke','POST',{})[0]==200
 _,secondtok=new_invite('twice@example.invalid')
 st,body=post('/api/invites/redeem',{'token':secondtok,'name':'Twice'},jar);assert (st,body.get('error'))==(403,'wrong_account'),(st,body)
 assert '__Host-mt_session' not in jar and 'twice@example.invalid' not in str(req('owner','/api/account/members')[1])
 assert not errs,errs
 print('PASS Admin created two separate invitations through actual UI; tokens absent from list endpoint; anonymous sign-in link; redemption without a session refused; revoke through the UI; invitation history accurate. Real sign-in end to end: wrong then right code, Finish setup, retry after a dropped request, used and revoked invitations (410), uninvited and revoked links send nothing, history, contact link. No real emails or WhatsApps sent.')
 browser.close()
