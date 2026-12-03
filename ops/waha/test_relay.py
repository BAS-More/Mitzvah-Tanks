"""Fully synthetic relay tests: no network contact with WhatsApp, WAHA, the Worker or a real phone."""
import contextlib
import io
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler,HTTPServer
from unittest.mock import patch

from relay import Client,HttpFailure,MACHINE_PATH,SESSION_INFO,Relay,ledger,read_config,worker_headers
import jobs
from host import DIGESTS,SESSION_CONFIG,pair,up,reviewed_container,container_env,NAME,NETWORK,VOLUME

SENDER='15550100100'
PHONE='15550100101'
OTHER='15550100102'
MID='true_15550100101@c.us_ABCD'
LEASE='a'*32
CONFIG={'businessNumber':SENDER,'approvedNumbers':[PHONE],'enableSends':True,'wahaKey':'dummy-private-'*4}


class FakeLocal:
    def __init__(self):
        self.messages=[];self.second_page=[];self.lid_only=False
        self.sent=[]
        self.ack=2;self.receipt_id=MID;self.receipt_from=PHONE+'@c.us';self.receipt_to=None
        self.lose_reply=False
        self.info={'name':'default','status':'WORKING','engine':{'engine':'GOWS'},'config':json.loads(json.dumps(SESSION_CONFIG))}
    def request(self,path,data=None,accept='application/json'):
        if path==SESSION_INFO:return self.info
        if path=='/api/sessions/default/me':return {'id':SENDER+'@c.us'}
        if path.startswith('/api/default/lids/'):return {'lid':'555@lid','pn':PHONE+'@c.us'}
        if path.startswith('/api/default/chats/') and '/messages?' in path:
            assert 'downloadMedia=false' in path and (PHONE in path or '555%40lid' in path) and 'filter.timestamp' in path
            offset=int(urllib.parse.parse_qs(urllib.parse.urlsplit(path).query)['offset'][0])
            if self.lid_only and PHONE in path:return []
            return self.messages if offset==0 else self.second_page if offset==50 else []
        if '/messages/' in path:
            return {'id':self.receipt_id,'to':self.receipt_to,'from':self.receipt_from,'participant':None,'fromMe':True,'ack':self.ack}
        if path=='/api/sendText':
            self.sent.append(data)
            if self.lose_reply:raise TimeoutError()
            return {'id':MID,'fromMe':True}
        raise AssertionError(path)


class FakeWorker:
    def __init__(self):
        self.job={'id':LEASE,'phone':PHONE,'text':'Synthetic pickup: 09:00','kind':'pickup'}
        self.allowed=True;self.events=[];self.results=[];self.calls=[];self.drop=False
    def request(self,path,data):
        assert path==MACHINE_PATH
        self.calls.append(data['action'])
        action=data['action']
        if action=='claim':
            j=self.job;self.job=None
            return {'job':j}
        if action=='validate':return {'valid':self.allowed}
        if action=='result':
            self.results.append(data)
            if self.drop:self.drop=False;raise TimeoutError()
        if action=='events':
            self.events+=data['events']
            if any(m.get('body','').upper()=='STOP' for m in data['events']):self.allowed=False
        return {'recorded':True}


class Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.dir=Path(self.temp.name);self.db=ledger(self.dir)
        self.local=FakeLocal();self.remote=FakeWorker();self.relay=Relay(CONFIG,self.db,self.local,self.remote)
    def tearDown(self):self.db.close();self.temp.cleanup()
    def test_health_only_reports_verified_identity_without_processing_messages(self):
        events=[]
        def clock_request(path,data):
            self.assertEqual(path,MACHINE_PATH);events.append(data);return {'recorded':True}
        with patch.object(self.remote,'request',side_effect=clock_request),patch('relay.time.monotonic',side_effect=[0,10,30,31,36,41,46]):
            self.assertEqual(self.relay.connection(),'paired')
            self.relay.connection();self.relay.connection()
            self.local.info['status']='SCAN_QR_CODE'
            self.assertEqual(self.relay.connection(),'unpaired');self.relay.connection()
            self.local.info['status']='WORKING'
            with patch.object(self.local,'request',side_effect=[self.local.info,{'id':OTHER+'@c.us'}]):
                with self.assertRaises(ValueError):self.relay.connection()
            with patch.object(self.local,'request',side_effect=OSError):
                with self.assertRaises(OSError):self.relay.connection()
        self.assertEqual(events,[{'action':'heartbeat','state':s,'engine':e} for s,e in
                        [('paired','GOWS'),('paired','GOWS'),('unpaired','GOWS'),('unavailable',None)]])
        self.assertEqual(self.local.sent,[]);self.assertIsNotNone(self.remote.job)
    def test_send_and_reconcile(self):
        job=dict(self.remote.job)
        self.relay.tick(1700000000)
        self.assertFalse(self.local.sent[0]['linkPreview']);self.assertEqual(self.local.sent[0]['chatId'],PHONE+'@c.us')
        self.assertEqual(self.remote.results[-1]['providerId'],MID)
        self.local.lid_only=True
        self.local.messages=[{'id':'msg1','from':'555@lid','fromMe':False,'timestamp':1700000010,
                     'body':'ACK','replyTo':{'id':'ABCD'}}]
        self.relay.tick(1700000015);self.relay.tick(1700000030)
        self.assertEqual(len(self.remote.events),2)
        self.assertEqual(self.remote.events[0]['replyTo'],MID)
        self.assertEqual(self.remote.events[1]['ack'],2)
        self.db.close();self.db=ledger(self.dir);self.relay=Relay(CONFIG,self.db,self.local,self.remote)
        self.remote.job=job;self.relay.tick(1700000045)
        self.assertEqual(len(self.local.sent),1)
        self.assertFalse(self.db.execute('SELECT payload FROM events WHERE payload IS NOT NULL').fetchall())
    def test_provider_id_alias_requires_same_direct_recipient(self):
        self.relay.tick();self.local.receipt_id='true_555@lid_ABCD';self.local.receipt_to=OTHER+'@c.us'
        self.relay.tick();self.assertFalse(self.remote.events)
        self.local.receipt_to=None;self.local.receipt_from='555@lid';self.relay.tick()
        self.assertEqual(self.remote.events,[{'type':'ack','id':MID,'to':PHONE,'ack':2}])
    def test_duplicate_merged_incoming_aliases(self):
        def incoming(jid):
            return {'id':'false_'+jid+'_12345','from':jid,'fromMe':False,'body':'Fixture reply','timestamp':1700000000}
        self.local.messages=[incoming('555@lid'),incoming(PHONE+'@c.us')]
        self.relay.tick(1700000005)
        self.assertEqual(len(self.remote.events),1)
        self.assertEqual(self.remote.events[0]['id'],'false_555@lid_12345')
    def test_short_history_page_still_reads_later_stop(self):
        def incoming(id,body):
            return {'id':id,'timestamp':1700000000,'from':PHONE+'@c.us','fromMe':False,'body':body}
        self.local.messages=[incoming('first','Fixture reply')]
        self.local.second_page=[incoming('stop','STOP')]
        self.relay.tick(1700000005)
        self.assertFalse(self.local.sent)
        self.assertEqual([e['body'] for e in self.remote.events],['STOP','Fixture reply'])
    def test_stop_before_send(self):
        self.local.messages=[{'id':'s','timestamp':1700000000,'from':PHONE+'@c.us','fromMe':False,'body':'STOP'}]
        self.relay.tick(1700000005)
        self.assertEqual(self.local.sent,[]);self.assertLess(self.remote.calls.index('events'),self.remote.calls.index('validate'))
    def test_disallowed(self):
        self.remote.job['phone']=OTHER
        self.local.messages=[{'id':'x','timestamp':1,'from':OTHER+'@c.us','fromMe':False,'body':'private'}]
        self.relay.tick();self.assertEqual((self.local.sent,self.remote.events),([],[]))
    def test_no_blind_retry(self):
        j=dict(self.remote.job);self.local.lose_reply=True
        self.relay.tick();self.assertEqual(self.remote.results[-1]['state'],'unknown')
        self.local.lose_reply=False;self.remote.job=j
        self.relay.tick();self.assertEqual(len(self.local.sent),1)
    def test_result_loss(self):
        self.remote.drop=True
        with self.assertRaises(TimeoutError):self.relay.tick()
        self.relay.tick();self.assertEqual(len(self.local.sent),1);self.assertEqual(self.remote.results[-1]['providerId'],MID)
    def test_crash_unsettled(self):
        j=dict(self.remote.job);self.remote.job=None
        self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES(?,?,?,'sending')",(j['id'],'old',PHONE));self.db.commit()
        self.relay.tick();self.assertEqual(self.remote.results[-1]['state'],'unknown');self.assertFalse(self.local.sent)
    def test_forbidden_callback(self):
        self.local.info['config']['webhooks']=[{'url':'https://untrusted.invalid'}]
        with self.assertRaises(ValueError):self.relay.tick()
        self.assertFalse(self.local.sent)
    def test_wrong_engine_and_store(self):
        self.local.info['engine']['engine']='WEBJS'
        with self.assertRaises(ValueError):self.relay.tick()
        self.local.info['engine']['engine']='GOWS'
        self.local.info['config']['gows']['storage']['messages']=False
        with self.assertRaises(ValueError):self.relay.tick()
        self.assertFalse(self.local.sent)
    def test_reused_container_drift(self):
        img='docker.io/devlikeapro/waha@'+DIGESTS['x86_64'];ev=container_env(CONFIG)
        record={'Config':{'Image':img,'Labels':{'au.mitzvah.waha.review':'2026.11.1'},'Env':[k+'='+v for k,v in ev.items()]},
            'HostConfig':{'PortBindings':{'3000/tcp':[{'HostIp':'127.0.0.1','HostPort':'3815'}]},
              'Privileged':False,'CapDrop':['ALL'],'SecurityOpt':['no-new-privileges'],'LogConfig':{'Type':'none'}},
            'Mounts':[{'Type':'volume','Name':VOLUME,'Destination':'/app/.sessions','RW':True}],
            'NetworkSettings':{'Networks':{NETWORK:{}}}}
        self.assertTrue(reviewed_container(record,img,ev))
        for change in [lambda d:d['Config']['Env'].append('WHATSAPP_HOOK_URL=https://untrusted.invalid'),
                       lambda d:d['HostConfig'].update(Privileged=True),lambda d:d['Mounts'][0].update(Name='untracked'),
                       lambda d:d['NetworkSettings']['Networks'].update(other={})]:
            dirty=json.loads(json.dumps(record));change(dirty);self.assertFalse(reviewed_container(dirty,img,ev))
    def test_container_defaults(self):
        def missing(*args):return subprocess.CompletedProcess(args,1,'','')
        with patch('host.engine',return_value='podman'),patch('host.capture',side_effect=missing),patch('host.subprocess.run') as run,patch('host.platform.machine',return_value='x86_64'),contextlib.redirect_stdout(io.StringIO()):
            up(CONFIG)
        args=run.call_args.args[0]
        self.assertIn('127.0.0.1:3815:3000',args);self.assertIn('none',args)
        self.assertIn('WAHA_PRINT_QR=False',args);self.assertIn('WAHA_API_DOWNLOAD_MEDIA=false',args)
        self.assertIn(DIGESTS['x86_64'],args[-1]);self.assertNotIn(CONFIG['wahaKey'],' '.join(args))
        self.assertEqual(SESSION_CONFIG['webhooks'],[])
    def test_no_qr_if_already_linked(self):
        with patch('host.waha',return_value=self.local),contextlib.redirect_stdout(io.StringIO()) as out:pair(CONFIG)
        self.assertEqual(out.getvalue().strip(),'The intended sender is already linked.')
    def test_pairing_portal(self):
        ready=threading.Event();metadata={};errors=[];output=io.StringIO()
        def server_factory(addr,handler):
            server=HTTPServer(('127.0.0.1',0),handler)
            metadata['origin']='http://127.0.0.1:'+str(server.server_port)
            ready.set()
            return server
        api=self.local
        api.info['status']='SCAN_QR_CODE'
        original=api.request
        png=b'\x89PNG\r\n\x1a\n' + b'synthetic-nonsecret-image'
        def request(path,data=None,accept='application/json'):
            if path=='/api/default/auth/qr?format=image':
                self.assertEqual(accept,'image/png')
                api.info['status']='WORKING'
                return png
            return original(path,data,accept)
        def serve():
            try:pair(CONFIG)
            except Exception as e:errors.append(e)
        with patch('host.waha',return_value=api),patch.object(api,'request',side_effect=request),patch('host.HTTPServer',side_effect=server_factory),patch('host.secrets.token_urlsafe',return_value='fixture-portal'),contextlib.redirect_stdout(output):
            thread=threading.Thread(target=serve,daemon=True);thread.start();self.assertTrue(ready.wait(3))
            origin=metadata['origin'];safe={'Host':'127.0.0.1:3816'}
            for path,headers in [('/unrelated',safe),('/fixture-portal',{'Host':'foreign.invalid'})]:
                with self.assertRaises(urllib.error.HTTPError) as fail:
                    urllib.request.urlopen(urllib.request.Request(origin+path,headers=headers),timeout=3)
                self.assertEqual(fail.exception.code,404)
            with urllib.request.urlopen(urllib.request.Request(origin+'/fixture-portal',headers=safe),timeout=3) as page:
                self.assertIn(b'Linked devices',page.read());self.assertEqual(page.headers['Cache-Control'],'no-store')
            with urllib.request.urlopen(urllib.request.Request(origin+'/fixture-portal/qr',headers=safe),timeout=3) as qr:
                self.assertEqual(qr.read(),png);self.assertEqual(qr.headers['Referrer-Policy'],'no-referrer')
            thread.join(3);self.assertFalse(thread.is_alive())
        self.assertFalse(errors);self.assertNotIn('synthetic-nonsecret-image',output.getvalue())
    def private(self,name,value):
        f=self.dir/name;f.write_text(json.dumps(value));f.chmod(0o600)
        return f
    def test_sign_in_gate_token_goes_only_to_the_worker(self):
        base={**CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}
        self.private('relay.json',base)
        self.assertEqual(worker_headers(read_config(self.dir)),{'Authorization':'Bearer '+'r'*40})
        self.private('relay.json',{**base,'sitesToken':'s'*40})
        cfg=read_config(self.dir)
        self.assertEqual(worker_headers(cfg),{'Authorization':'Bearer '+'r'*40,'OAI-Sites-Authorization':'Bearer '+'s'*40})
        from relay import waha
        self.assertEqual(list(waha(cfg).headers),['X-Api-Key'])
        for bad in ('','short','s'*40+chr(10)+'X-Evil: 1','s'*20+' '+'s'*20,'r'*40,5,None):
            self.private('relay.json',{**base,'sitesToken':bad})
            with self.assertRaises(ValueError):read_config(self.dir)
    def test_job_ticker(self):
        seen=[];replies=[(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok'}}),(503,{'jobs':{'reminders':'failed'}}),(302,{}),(403,{}),(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok','signin':'failed'}}),(200,{'jobs':{}}),(200,{'hello':'sign in'}),(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok'}}),(200,{'jobs':{**{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok'},'extra':'ok'}})]
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers['Content-Length']))
                seen.append((self.path,self.headers['Authorization'],self.headers['OAI-Sites-Authorization']))
                status,body=replies[len(seen)-1];raw=json.dumps(body).encode()
                self.send_response(status);self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
            def log_message(self,*args):pass
        self.private('jobs.json',{'workerOrigin':'https://fixture.invalid','jobsToken':'j'*40,'sitesToken':'s'*40})
        cfg=jobs.read_jobs_config(self.dir)
        with HTTPServer(('127.0.0.1',0),Handler) as srv:
            thr=threading.Thread(target=lambda:[srv.handle_request() for _ in replies]);thr.start()
            cfg['workerOrigin']='http://127.0.0.1:'+str(srv.server_port)
            got=[jobs.run_once(cfg) for _ in replies];thr.join(5)
        self.assertEqual(got,['ok','HTTP 503','HTTP 302','HTTP 403']+['unexpected reply']*5) # the old three-job report and an extra job are refused too
        self.assertEqual(set(seen),{('/api/v1/jobs/tick','Bearer '+'j'*40,'Bearer '+'s'*40)})
        for change in ({'workerOrigin':'http://fixture.invalid'},{'jobsToken':'short'},{'sitesToken':'j'*40}):
            self.private('jobs.json',{'workerOrigin':'https://fixture.invalid','jobsToken':'j'*40,**change})
            with self.assertRaises(ValueError):jobs.read_jobs_config(self.dir)
        (self.dir/'jobs.json').chmod(0o644)
        with self.assertRaises(ValueError):jobs.read_jobs_config(self.dir)
    def test_tls_and_redirects(self):
        calls=[]
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                calls.append(self.path)
                self.send_response(302);self.send_header('Location','/token-redirect');self.end_headers()
            def log_message(self,*args):pass
        with HTTPServer(('127.0.0.1',0),Handler) as srv:
            thr=threading.Thread(target=srv.handle_request);thr.start()
            with self.assertRaises(HttpFailure):Client('http://127.0.0.1:'+str(srv.server_port),{'Authorization':'Bearer synthetic'}).request('/first')
            thr.join();self.assertEqual(calls,['/first'])
        cert,key=self.dir/'fixture-cert.pem',self.dir/'fixture-key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-days','1','-out',str(cert),'-keyout',str(key)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
        with HTTPServer(('127.0.0.1',0),Handler) as srv:
            ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.load_cert_chain(cert,key)
            srv.socket=ctx.wrap_socket(srv.socket,server_side=True);srv.timeout=2
            thr=threading.Thread(target=srv.handle_request);thr.start()
            with self.assertRaises(OSError):Client('https://127.0.0.1:'+str(srv.server_port),{}).request('/must-reject')
            thr.join();self.assertEqual(calls,['/first'])


if __name__=='__main__':unittest.main()
