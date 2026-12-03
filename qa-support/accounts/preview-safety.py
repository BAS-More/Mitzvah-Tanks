from harness import *
import http.client
def call(url,path,headers=None):
 try:response=urllib.request.urlopen(urllib.request.Request(url+path,headers=headers or {}))
 except urllib.error.HTTPError as e:response=e
 with response:return response.status,response.read()
FORGED={'oai-authenticated-user-id':'local-preview-admin','oai-authenticated-user-email':'admin@example.invalid','oai-authenticated-user-full-name':'Local preview admin'}
with server() as (url,req):
 assert req(None,'/api/account/session')[0]==401
 for k in ['owner','other']:
  # x-preview-member is read only by the local fixture; here it is just an unknown header.
  assert req(k,'/api/account/session')[0]==401
  assert req(k,'/api/account/members')[0]==401
  assert req(k,'/api/account/request','POST',{})[0]==404
 assert call(url,'/api/account/session',{**FORGED,**fixture('owner')})[0]==401
 assert call(url,'/api/account/session')[0]==401
with server({},members=[member('pending-one',None,'pending'),member('revoked-one',None,'revoked'),member('viewer','driver')]) as (url,req):
 st,body=call(url,'/api/account/session');assert st==200
 st=json.loads(body)['account'];assert st['status']=='active' and st['role']=='admin' and st['id']==OWNER_ID
 # the fixture signs in whoever x-preview-member names, and nobody otherwise: platform identity headers are not read at all
 assert req('viewer','/api/account/session')[1]['account']['role']=='driver'
 assert req(None,'/api/account/session')[0]==401
 assert req('nobody-seeded','/api/account/session')[0]==401
 for key in ('pending-one','revoked-one'):assert req(key,'/api/account/session')[0]==401
 assert call(url,'/api/account/session',{**FORGED,**fixture(None)})[0]==401
 assert json.loads(call(url,'/api/account/session',{**FORGED,**fixture('viewer')})[1])['account']['id']==member_id('viewer')
 one=urllib.request.Request(url+'/api/account/session',headers={'X-Forwarded-Host':'preview.example.invalid'})
 try:urllib.request.urlopen(one)
 except urllib.error.HTTPError as e:assert e.code==403
 else:assert False
# --real-sign-in: the real routes work, mail is captured locally, nobody is the Admin by default, and only the flag turns any of it on.
with server({},members=[member('viewer','driver')]) as (url,req):
 st,body=call(url,'/__preview/mail?to=x@example.invalid');assert st!=200 or b'"code"' not in body,'the mail read-back exists only with --real-sign-in'
 assert req(None,'/api/account/session')[0]==401
with server({},members=[member('viewer','driver')],real=True) as (url,req):
 assert call(url,'/api/account/session')[0]==401,'with the flag a request without a header is anonymous, not the Admin'
 assert req('owner','/api/account/session')[1]['account']['id']==OWNER_ID and req('viewer','/api/account/session')[1]['account']['role']=='driver'
 assert call(url,'/__preview/mail?to=x@example.invalid')[0]==404
 pid=req('owner','/api/account/positions','POST',{'name':'Cookie driver','baseRole':'driver','tank':'t2','grants':{'handover':'read:assigned'}})[1]['position']['id']
 s,inv=req('owner','/api/invites','POST',{'email':'Cookie@Example.invalid','name':'','role':'driver','positionId':pid});assert s==201,(s,inv)
 def post(path,body,cookie=''):
  c=http.client.HTTPConnection(url.split('//')[1]);c.request('POST',path,json.dumps(body),{'Content-Type':'application/json','Origin':url,'Cookie':cookie});r=c.getresponse();r.read();return r.status,r.headers.get_all('Set-Cookie') or []
 s,cookies=post('/api/auth/start',{'contact':'cookie@example.invalid','inviteToken':inv['token']});assert s==202 and len(cookies)==1 and cookies[0].startswith('__Host-mt_challenge='),(s,cookies)
 jar='; '.join(c.split(';')[0] for c in cookies);code=mail_code(url,'cookie@example.invalid')
 s,cookies=post('/api/auth/verify',{'code':code},jar);assert s==200,s
 jar='; '.join(c.split(';')[0] for c in cookies) or jar
 s,cookies=post('/api/invites/redeem',{'token':inv['token'],'name':'Cookie Person'},jar)
 assert s==200 and sorted(c.split('=')[0] for c in cookies)==['__Host-mt_challenge','__Host-mt_session'],(s,cookies)  # both Set-Cookie headers reach the browser
 assert 'Max-Age=0' in [c for c in cookies if c.startswith('__Host-mt_challenge')][0]
r=subprocess.run(['node','scripts/preview.mjs','--host','127.0.0.1','--real-sign-in'],cwd=ROOT,capture_output=True,timeout=5);assert r.returncode!=0 and b'--real-sign-in requires --local-admin-fixture' in r.stderr
r=subprocess.run(['node','scripts/preview.mjs','--host','0.0.0.0','--local-admin-fixture'],cwd=ROOT,capture_output=True,timeout=2);assert r.returncode!=0 and b'requires a loopback host' in r.stderr
print('PASS real sign-in mode (anonymous by default, mail captured locally, both cookies delivered, off without its flag), signed-out preview, x-preview-member and platform headers ignored without the fixture flag, fixture session only for an active named member, forwarded and non-loopback fixture rejected')
