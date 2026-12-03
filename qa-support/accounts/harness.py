from pathlib import Path
import subprocess,os,signal,socket,sys,time,json,urllib.request,urllib.error
from contextlib import contextmanager
ROOT=Path(os.environ.get('MT_APP_ROOT', '.')).resolve()
sys.path.insert(0,str(ROOT/'qa-support'))
from session_fixture import fixture,member,members_env,member_id,OWNER_ID
def roster(roles):
 """Seed rows for {key: role}; each person is an active member with a real session."""
 return [member(key,role) for key,role in roles.items()]
@contextmanager
def server(env=None,members=(),real=False):  # real: add --real-sign-in; with no x-preview-member header a browser is anonymous and signs in for real, codes via mail_code()
 """Local preview. env None: no fixture (nobody is signed in). Otherwise the fixture flag is on and `members` are seeded."""
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 cmd=['npm','run','dev','--','--host','127.0.0.1','--port',str(port)]
 if env is not None:cmd.append('--local-admin-fixture')
 if real:cmd.append('--real-sign-in')
 process=subprocess.Popen(cmd,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,start_new_session=True,env={**os.environ,**(members_env(members) if env is not None else {})})
 try:
  origin='http://127.0.0.1:'+str(port)
  while True:
   line=process.stdout.readline()
   if 'Local preview listening on' in line:break
   if process.poll() is not None:raise RuntimeError('dev failed '+line)
  def req(user,path,method='GET',data=None,origin_header=True):
   request=urllib.request.Request(origin+path,method=method,headers=fixture(user))
   if method!='GET' and origin_header:request.add_header('Origin',origin)
   if data is not None:
    request.add_header('Content-Type','application/json');request.data=json.dumps(data).encode()
   try: response=urllib.request.urlopen(request)
   except urllib.error.HTTPError as e:response=e
   with response:
    body=response.read();payload=json.loads(body) if 'application/json' in response.headers.get('Content-Type','') else body.decode()
    return response.status,payload
  yield origin,req
 finally:
  if process.poll() is None:os.killpg(process.pid,signal.SIGTERM)
  process.wait(3)

def mail_code(origin,to,after=0):
 """The latest six-digit code the preview's captured email provider got for `to`; waits for at least `after`+1 messages."""
 import urllib.parse
 for _ in range(60):
  try:
   with urllib.request.urlopen(origin+'/__preview/mail?to='+urllib.parse.quote(to)) as r:
    body=json.loads(r.read())
    if body['count']>after:return body['code']
  except urllib.error.HTTPError:pass
  time.sleep(0.1)
 raise AssertionError('no email code for '+to)

def mail_count(origin,to):
 """How many captured emails the preview got for `to` (0 when none)."""
 import urllib.parse
 try:
  with urllib.request.urlopen(origin+'/__preview/mail?to='+urllib.parse.quote(to)) as r:return json.loads(r.read())['count']
 except urllib.error.HTTPError:return 0
