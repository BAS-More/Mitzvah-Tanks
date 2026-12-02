from harness import server,fixture
from concurrent.futures import ThreadPoolExecutor
def run():
 with server({'FIELD_INITIAL_ADMIN_ID':'fixture-owner'}) as (url,req):
  def session(user):
   status,r=req(user,'/api/account/session');assert status==200,(user,status,r)
   return r['account']
  def request(user):
   status,r=req(user,'/api/account/request','POST',{});assert 200<=status<300,(user,status,r);return r['account']
  def update(actor,row,status='active',role=None,via='PATCH'):
   payload={'id':row['id'],'status':status,'version':row['version']}
   if role:payload['role']=role
   return req(actor,'/api/account/members',via,payload)
  anon,body=req(None,'/api/account/session');assert anon in [200,401],(anon,body)
  if anon==200:assert body.get('account') is None
  for key in ['owner','driver','other']:
   code,data=req(key,'/api/account/members') if key!='owner' else (None,{})
   if key!='owner':assert code in (401,403),(key,code,data)
  owner=session('owner');assert (owner['role'],owner['status'])==('admin','active'),owner
  outsider=session('other');assert outsider['status']=='unassigned' and outsider['role'] is None,outsider
  for key in ('admin','driver','organiser','bochur'):assert session(key)['status']=='unassigned'
  code,data=req('owner','/api/account/members');assert code==200
  ids=[r['id'] for r in data['members']];assert outsider['id'] not in ids
  assert not any('subject' in r for r in data['members'])
  assert update('owner',owner,'revoked')[0]==409
  assert update('owner',owner,role='driver')[0]==409
  print('PASS anonymous, unassigned, non-admin member list blocked, bootstrap Admin & sole-admin guard')
  roster={}
  for role in ('driver','organiser','bochur','admin'):
   row=request(role);assert row['status']=='pending' and row['role'] is None
   repeat=request(role);assert repeat['id']==row['id'] and repeat['version']==row['version']
   assert update(role,row,role='admin')[0] in (401,403)
   code,rows=req('owner','/api/account/members');assert any(r['id']==row['id'] and r['status']=='pending' for r in rows['members'])
   code,result=update('owner',row,role=role);assert 200<=code<300,(code,result)
   got=session(role);assert (got['id'],got['role'],got['status'])==(row['id'],role,'active'),got
   roster[role]=got
   assert update('owner',row,role='driver')[0]==409
  print('PASS request → approval → four assigned roles; second request is idempotent, stale update blocked')
  # Browser-local hints carry no authority. The session call is always for its requesting identity.
  for who,other in [('driver','bochur'),('bochur','owner'),('other','admin')]:
   st,res=req(who,'/api/account/session?person='+other+'&subject=fixture-'+other)
   who_account=session(who);assert st==200 and res['account']['subject']==who_account['subject'] and res['account']['role']==who_account['role'],res
   assert req(who,'/api/account/members')[0] in (401,403)
  code,body=update('owner',roster['driver'],role='organiser');assert code==200 and session('driver')['role']=='organiser'
  changed=session('driver');assert update('owner',changed,'revoked')[0]==200
  revoked=session('driver');assert revoked['status']=='revoked' and revoked['role'] is None,revoked
  code,d=req('driver','/api/account/request','POST',{})
  assert code in (403,409) or d.get('account',{}).get('status')=='revoked',(code,d)
  assert update('owner',revoked,role='driver')[0]==200
  assert (session('driver')['role'],session('driver')['status'])==('driver','active')
  print('PASS other account identifier ignored on current account API; transfer, revoke, re-request/review boundary, restore')
  # Race two voluntary Admin demotions. At least one must remain.
  both=[session('owner'),session('admin')]
  with ThreadPoolExecutor(max_workers=2) as pool: results=list(pool.map(lambda pair:update(pair[0],pair[1],role='driver')[0],zip(('owner','admin'),both)))
  assert results.count(200)==1 and set(results)<=set((200,403,409)),results
  current=[session('owner'),session('admin')];assert sum(r['status']=='active' and r['role']=='admin' for r in current)==1,current
  last=next((u,a) for u,a in zip(('owner','admin'),current) if a['role']=='admin')
  assert update(last[0],last[1],'revoked')[0]==409
  print('PASS concurrent admin demotions left one administrator; last admin could not be revoked')
if __name__=='__main__':run()
