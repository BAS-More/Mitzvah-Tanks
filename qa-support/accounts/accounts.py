from harness import server,member
from concurrent.futures import ThreadPoolExecutor
def run():
 # Four people begin as pending rows with a session already made for them (what an accepted invitation will give);
 # 'viewer' is an active driver; 'other' has no row at all, so no session.
 pending=[member(k,None,'pending') for k in ('driver','organiser','bochur','admin')]
 with server({},members=pending+[member('viewer','driver')]) as (url,req):
  def session(user):
   status,r=req(user,'/api/account/session');assert status==200,(user,status,r)
   return r['account']
  def roster_rows():
   code,data=req('owner','/api/account/members');assert code==200,(code,data);return data['members']
  def row_for(key):
   return next(r for r in roster_rows() if r['email']==key+'@example.invalid')
  def update(actor,row,status='active',role=None,via='PATCH'):
   payload={'id':row['id'],'status':status,'version':row['version']}
   if role:payload['role']=role
   return req(actor,'/api/account/members',via,payload)
  anon,body=req(None,'/api/account/session');assert anon==401,(anon,body)
  for key in ['other','driver']:
   code,data=req(key,'/api/account/members');assert code==401,(key,code,data)
  assert req('viewer','/api/account/members')[0]==403
  assert req('owner','/api/account/request','POST',{})[0]==404
  owner=session('owner');assert (owner['role'],owner['status'])==('admin','active'),owner
  rows=roster_rows();assert len([r for r in rows if r['status']=='pending'])==4
  assert not any('subject' in r for r in rows)
  assert update('owner',owner,'revoked')[0]==409
  assert update('owner',owner,role='driver')[0]==409
  print('PASS anonymous and not-yet-approved people blocked, non-admin member list blocked, sole-admin guard')
  roster={}
  for role in ('driver','organiser','bochur','admin'):
   row=row_for(role);assert row['status']=='pending' and row['role'] is None
   assert req(role,'/api/account/session')[0]==401
   assert update(role,row,role='admin')[0] in (401,403)
   code,result=update('owner',row,role=role);assert 200<=code<300,(code,result)
   got=session(role);assert (got['id'],got['role'],got['status'])==(row['id'],role,'active'),got
   roster[role]=got
   assert update('owner',row,role='driver')[0]==409
  print('PASS pending → approval → four assigned roles with the session made earlier; stale update blocked')
  # Browser-local hints carry no authority. The session call is always for its requesting identity.
  for who,other in [('driver','bochur'),('bochur','owner'),('viewer','admin')]:
   st,res=req(who,'/api/account/session?person='+other+'&subject=fixture-'+other)
   who_account=session(who);assert st==200 and res['account']['subject']==who_account['subject'] and res['account']['role']==who_account['role'],res
   assert req(who,'/api/account/members')[0] in (401,403)
  code,body=update('owner',roster['driver'],role='organiser');assert code==200 and session('driver')['role']=='organiser'
  changed=session('driver');assert update('owner',changed,'revoked')[0]==200
  assert req('driver','/api/account/session')[0]==401 and req('driver','/api/account/members')[0]==401  # refused at once, same session
  revoked=row_for('driver');assert revoked['status']=='revoked' and revoked['role'] is None,revoked
  assert update('owner',revoked,role='driver')[0]==200
  assert (session('driver')['role'],session('driver')['status'])==('driver','active')
  print('PASS other account identifier ignored on current account API; transfer, revoke refused at once, restore')
  # Race two voluntary Admin demotions. At least one must remain.
  both=[session('owner'),session('admin')]
  with ThreadPoolExecutor(max_workers=2) as pool: results=list(pool.map(lambda pair:update(pair[0],pair[1],role='driver')[0],zip(('owner','admin'),both)))
  assert results.count(200)==1 and set(results)<=set((200,401,403,409)),results
  current=[req('owner','/api/account/session'),req('admin','/api/account/session')]
  admins=[r[1]['account'] for r in current if r[0]==200 and r[1]['account']['status']=='active' and r[1]['account']['role']=='admin'];assert len(admins)==1,current
  last=('owner','admin')[[r[0]==200 and r[1]['account']['role']=='admin' for r in current].index(True)]
  assert update(last,admins[0],'revoked')[0]==409
  print('PASS concurrent admin demotions left one administrator; last admin could not be revoked')
if __name__=='__main__':run()
