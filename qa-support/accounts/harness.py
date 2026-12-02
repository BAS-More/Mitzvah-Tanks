from pathlib import Path
import subprocess,os,signal,socket,sys,time,json,urllib.request,urllib.error
from contextlib import contextmanager
ROOT=Path(os.environ.get('MT_APP_ROOT', '.')).resolve()
def fixture(user):
 return {'oai-authenticated-user-id':'local-preview-admin' if user=='owner' else 'fixture-'+user, 'oai-authenticated-user-email':user+'@example.invalid','oai-authenticated-user-full-name':'Example '+user} if user else {'oai-authenticated-user-id':''}
@contextmanager
def server(env=None):
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 cmd=['npm','run','dev','--','--host','127.0.0.1','--port',str(port)]
 if env is not None:cmd.append('--local-admin-fixture')
 process=subprocess.Popen(cmd,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,start_new_session=True,env={**os.environ,'FIELD_INITIAL_ADMIN_ID':'fixture-other'})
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
