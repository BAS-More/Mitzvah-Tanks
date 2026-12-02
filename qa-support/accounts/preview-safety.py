from harness import *
with server() as (url,req):
 assert req(None,'/api/account/session')[0]==401
 for k in ['owner','other']:
  assert req(k,'/api/account/session')[1]['account']['status']=='unassigned'
  assert req(k,'/api/account/request','POST',{})[1]['account']['status']=='pending'
  assert req(k,'/api/account/members')[0]==403
with server({}) as (url,req):
 st=json.load(urllib.request.urlopen(url+'/api/account/session'))['account'];assert st['status']=='active' and st['role']=='admin'
 one=urllib.request.Request(url+'/api/account/session',headers={'X-Forwarded-Host':'preview.example.invalid'})
 try:urllib.request.urlopen(one)
 except urllib.error.HTTPError as e:assert e.code==403
 else:assert False
r=subprocess.run(['node','scripts/preview.mjs','--host','0.0.0.0','--local-admin-fixture'],cwd=ROOT,capture_output=True,timeout=2);assert r.returncode!=0 and b'requires a loopback host' in r.stderr
print('PASS default signed-out preview, unassigned signed-in participants, no environment Admin override, explicit local-only fixture, forwarded and non-loopback fixture rejected')
