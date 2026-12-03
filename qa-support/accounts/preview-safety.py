from harness import *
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
r=subprocess.run(['node','scripts/preview.mjs','--host','0.0.0.0','--local-admin-fixture'],cwd=ROOT,capture_output=True,timeout=2);assert r.returncode!=0 and b'requires a loopback host' in r.stderr
print('PASS signed-out preview, x-preview-member and platform headers ignored without the fixture flag, fixture session only for an active named member, forwarded and non-loopback fixture rejected')
