"""Fully synthetic relay tests: no network contact with WhatsApp, WAHA, the Worker or a real phone."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import sqlite3
import ssl
import subprocess
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler,HTTPServer
from unittest.mock import patch

import relay as relay_module
from relay import Client,HttpFailure,MACHINE_PATH,SESSION_INFO,Relay,ledger,read_config,worker_headers,full_due,FULL_INTERVAL,WAKE_INTERVAL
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
        # With a clock, heartbeats follow worker/field-whatsapp-relay.mjs: recorded only if the stored one is 30 s old
        # (5 s if state, engine or codes changed), in whole seconds. beats lists (time, state) of recorded ones.
        self.clock=None;self.stored=None;self.beats=[];self.rejected=0;self.attempts=[];self.skew=lambda n:0
    def heartbeat(self,data):
        if self.clock is None:return {'recorded':True}
        self.arrivals=getattr(self,'arrivals',0)+1
        now=int(self.clock()+self.skew(self.arrivals));key=(data['state'],data.get('engine'),data.get('codes'))
        if self.stored is None or self.stored[0]<=now-30 or (self.stored[0]<=now-5 and self.stored[1]!=key):
            self.stored=(now,key);self.beats.append((self.clock(),data['state']));self.attempts.append((self.clock(),True));return {'recorded':True}
        self.rejected+=1;self.attempts.append((self.clock(),False));return {'recorded':False}
    def request(self,path,data):
        assert path==MACHINE_PATH
        self.calls.append(data['action'])
        action=data['action']
        if action=='heartbeat':return self.heartbeat(data)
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
    def reset(self):self.tearDown();self.setUp()
    def test_health_only_reports_verified_identity_without_processing_messages(self):
        events=[]
        def clock_request(path,data):
            self.assertEqual(path,MACHINE_PATH);events.append(data);return {'recorded':True}
        with patch.object(self.remote,'request',side_effect=clock_request),patch('relay.time.monotonic',side_effect=[0,10,31,31,36,41,46]):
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
        seen=[];replies=[(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok','recovery':'ok'}}),(503,{'jobs':{'reminders':'failed'}}),(302,{}),(403,{}),(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok','signin':'failed','recovery':'ok'}}),(200,{'jobs':{}}),(200,{'hello':'sign in'}),(200,{'jobs':{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok'}}),(200,{'jobs':{**{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok','recovery':'ok'},'recovery':'failed'}}),(200,{'jobs':{**{'reminders':'ok','messaging':'ok','archive':'ok','signin':'ok','recovery':'ok'},'extra':'ok'}})]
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
        self.assertEqual(got,['ok','HTTP 503','HTTP 302','HTTP 403']+['unexpected reply']*6) # the old four-job report and an extra job are refused too
        self.assertEqual(set(seen),{('/api/v1/jobs/tick','Bearer '+'j'*40,'Bearer '+'s'*40)})
        for change in ({'workerOrigin':'http://fixture.invalid'},{'jobsToken':'short'},{'sitesToken':'j'*40}):
            self.private('jobs.json',{'workerOrigin':'https://fixture.invalid','jobsToken':'j'*40,**change})
            with self.assertRaises(ValueError):jobs.read_jobs_config(self.dir)
        (self.dir/'jobs.json').chmod(0o644)
        with self.assertRaises(ValueError):jobs.read_jobs_config(self.dir)
    def test_user_agent(self):
        # The hosted site sits behind Cloudflare, which refuses Python's default User-Agent with error 1010
        # before the Worker sees the request. Every request, read or write, names the relay instead.
        agents=[]
        class Handler(BaseHTTPRequestHandler):
            def reply(self):
                agents.append(self.headers['User-Agent'])
                if self.command=='POST':self.rfile.read(int(self.headers['Content-Length']))
                raw=b'{}';self.send_response(200);self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
            do_GET=do_POST=reply
            def log_message(self,*args):pass
        with HTTPServer(('127.0.0.1',0),Handler) as srv:
            thr=threading.Thread(target=lambda:[srv.handle_request() for _ in range(2)]);thr.start()
            client=Client('http://127.0.0.1:'+str(srv.server_port),{'Authorization':'Bearer synthetic'})
            client.request('/read');client.request(MACHINE_PATH,{'action':'heartbeat'});thr.join(5)
        self.assertEqual(agents,['mitzvah-tank-relay']*2)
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


CODE_TOKEN='c'*40
CODE_CONFIG={**CONFIG,'enableCodes':True,'codeToken':CODE_TOKEN}
CODE_TEXT='Your Mitzvah Tank sign-in code is {}. It expires in 10 minutes. Do not share it.'


class FakeCodes:
    """Stands in for the Worker's claim-code action. Jobs are handed out once, as the Worker erases them."""
    def __init__(self):
        self.jobs=[];self.calls=[]
    def request(self,path,data):
        assert path==MACHINE_PATH
        self.calls.append(data)
        if data!={'action':'claim-code'}:raise AssertionError(data)
        return {'job':self.jobs.pop(0) if self.jobs else None}


def code_job(n=0,code='482915',phone=PHONE):
    return {'id':'code-job-%d'%n,'phone':phone,'code':code}


class CodeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.dir=Path(self.temp.name);self.db=ledger(self.dir)
        self.local=FakeLocal();self.remote=FakeWorker();self.codes=FakeCodes()
        self.relay=self.make()
    def make(self,cfg=CODE_CONFIG):
        return Relay(cfg,self.db,self.local,self.remote,None,self.codes)
    def tearDown(self):self.db.close();self.temp.cleanup()
    def reset(self):self.tearDown();self.setUp()
    def private(self,value):
        f=self.dir/'relay.json';f.write_text(json.dumps(value));f.chmod(0o600)
    def test_text_is_fixed_and_goes_only_to_the_code_phone(self):
        self.remote.job=None;self.codes.jobs=[code_job(0,'123456',OTHER)]
        self.relay.tick_codes()
        self.assertEqual(len(self.local.sent),1)
        self.assertEqual(self.local.sent[0],{'session':'default','chatId':OTHER+'@c.us','text':CODE_TEXT.format('123456'),
                                             'linkPreview':False,'linkPreviewHighQuality':False})
        self.assertEqual(CODE_TEXT.format('123456'),'Your Mitzvah Tank sign-in code is 123456. It expires in 10 minutes. Do not share it.')
        # The code action goes only through the code client: exactly one claim per job and one to learn there is no more.
        # The reminder client carries nothing but the heartbeat.
        self.assertEqual(self.codes.calls,[{'action':'claim-code'},{'action':'claim-code'}])
        self.assertEqual(self.remote.calls,['heartbeat'])
    def test_bad_reply_sends_nothing(self):
        bad_codes=['12345','1234567','12345a','123456\n','123456\x00',' 123456','123 456','\uff11\uff12\uff13\uff14\uff15\uff16','','1e5555',123456,None,['123456']]
        bad_phones=['0412345678','+15550100101','1555010010x',PHONE+'\n',' '+PHONE,'1234567','1'*16,'05550100101',15550100101,None,SENDER]
        jobs=[code_job(i,c) for i,c in enumerate(bad_codes)]+[code_job(50+i,'482915',p) for i,p in enumerate(bad_phones)]
        jobs+=[{'id':'x1','phone':PHONE},{'id':'x2','phone':PHONE,'code':'482915','extra':1},{'phone':PHONE,'code':'482915'},
               {'id':'','phone':PHONE,'code':'482915'},{'id':'a b','phone':PHONE,'code':'482915'},{'id':5,'phone':PHONE,'code':'482915'},
               'job',['x'],5,True]
        for j in jobs:
            self.codes.jobs=[j]
            with contextlib.redirect_stderr(io.StringIO()) as err:self.relay.tick_codes()
            self.assertNotIn('482915',err.getvalue())
        self.assertEqual(self.local.sent,[])
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],0)
    def test_bad_reply_envelope_sends_nothing(self):
        for reply in ({'job':code_job(),'extra':1},{},{'jobs':[code_job()]},[code_job()],'x',None):
            with patch.object(self.codes,'request',return_value=reply),contextlib.redirect_stderr(io.StringIO()):
                self.relay.tick_codes()
        self.assertEqual(self.local.sent,[])
    def test_hourly_cap_is_rolling_and_survives_restart(self):
        self.codes.jobs=[code_job(i,'%06d'%(100000+i)) for i in range(31)]
        for _ in range(12):self.relay.tick_codes()
        self.assertEqual(len(self.local.sent),30)
        # The 31st stays unclaimed: refusing after claiming would waste a live code.
        self.assertEqual(len(self.codes.jobs),1)
        self.db.close();self.db=ledger(self.dir);self.relay=self.make()
        self.relay.tick_codes();self.assertEqual(len(self.local.sent),30);self.assertEqual(len(self.codes.jobs),1)
        # Sends age out of the window one at a time, not all at once.
        self.db.execute("UPDATE codes SET created=unixepoch()-3601 WHERE id='code-job-0'");self.db.commit()
        self.relay.tick_codes();self.assertEqual(len(self.local.sent),31);self.assertEqual(self.codes.jobs,[])
        self.codes.jobs=[code_job(99)]
        self.relay.tick_codes();self.assertEqual(len(self.local.sent),31)
    def test_cap_is_enforced_inside_the_write_not_by_a_prior_read(self):
        # Another writer fills the hour between the pre-claim check and the reservation. Only the guard inside
        # the INSERT can stop this send; a read-then-write cap would let the 31st code out.
        other=ledger(self.dir);self.addCleanup(other.close)
        original=self.relay.claim_code
        def claim_then_fill():
            job=original()
            with other:other.executemany("INSERT INTO codes(id,state) VALUES(?,'accepted')",[('rival-%d'%i,) for i in range(30)])
            return job
        self.codes.jobs=[code_job(0)]
        with patch.object(self.relay,'claim_code',side_effect=claim_then_fill):self.relay.tick_codes()
        self.assertEqual(self.local.sent,[])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM codes WHERE id='code-job-0'").fetchone()[0],0)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],30)
    def test_send_code_alone_refuses_the_31st(self):
        # Called directly, so the pre-claim check in code_pass cannot be what stops it.
        for i in range(30):self.relay.send_code(code_job(i,'%06d'%(300000+i)))
        self.assertEqual(len(self.local.sent),30)
        self.relay.send_code(code_job(30,'999999'))
        self.assertEqual(len(self.local.sent),30)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],30)
    def test_cap_keeps_a_reservation_until_the_hour_is_really_over(self):
        # created is whole seconds. A reservation made at 0.9 s is still inside the hour at 3600.1 s, when unixepoch() says 3600.
        for _ in range(5):
            t0=self.db.execute('SELECT unixepoch()').fetchone()[0]
            self.db.execute('DELETE FROM codes');self.local.sent.clear();self.codes.calls.clear()
            self.db.executemany("INSERT INTO codes(id,state,created) VALUES(?,'accepted',?)",[('old-%d'%i,t0-3600) for i in range(30)]);self.db.commit()
            self.relay.send_code(code_job(40));self.codes.jobs=[code_job(41)];self.relay.tick_codes()
            if self.db.execute('SELECT unixepoch()').fetchone()[0]==t0:break
        else:self.fail('the clock second kept changing')
        self.assertEqual(self.local.sent,[]);self.assertEqual(self.codes.calls,[])
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],30)
        self.db.execute('UPDATE codes SET created=created-2');self.db.commit()
        self.relay.send_code(code_job(42));self.assertEqual(len(self.local.sent),1)
    def test_cap_does_not_depend_on_send_outcome(self):
        self.local.lose_reply=True
        self.codes.jobs=[code_job(i,'%06d'%(200000+i)) for i in range(31)]
        for _ in range(12):self.relay.tick_codes()
        self.assertEqual(len(self.local.sent),30)
    def test_ledger_holds_neither_code_nor_hash(self):
        code='907351';job=code_job(0,code)
        self.codes.jobs=[job];err=io.StringIO();out=io.StringIO()
        with contextlib.redirect_stderr(err),contextlib.redirect_stdout(out):self.relay.tick_codes()
        self.assertEqual(len(self.local.sent),1)
        self.db.execute('PRAGMA wal_checkpoint(FULL)')
        needles=[code.encode()]+[getattr(hashlib,h)(code.encode()).hexdigest().encode() for h in ('md5','sha1','sha256','sha512')]
        needles+=[getattr(hashlib,h)((job['id']+code).encode()).hexdigest().encode() for h in ('sha256',)]
        found=0
        for f in self.dir.iterdir():
            data=f.read_bytes();found+=1
            for n in needles:self.assertNotIn(n,data,f.name)
        self.assertGreater(found,1)
        self.assertEqual(sorted(r[1] for r in self.db.execute('PRAGMA table_info(codes)')),['created','id','state'])
        self.assertNotIn(code,err.getvalue()+out.getvalue())
    def test_timeout_is_never_resent(self):
        self.local.lose_reply=True;self.codes.jobs=[code_job(0)]
        self.relay.tick_codes()
        self.assertEqual(self.db.execute("SELECT state FROM codes WHERE id='code-job-0'").fetchone()[0],'unknown')
        self.local.lose_reply=False
        for _ in range(3):
            self.codes.jobs=[code_job(0)];self.relay.tick_codes()
        self.assertEqual(len(self.local.sent),1)
    def test_crash_before_result_is_unknown_and_not_resent(self):
        self.db.execute("INSERT INTO codes(id,state) VALUES('code-job-0','sending')");self.db.commit()
        self.codes.jobs=[code_job(0)];self.relay.tick_codes()
        self.assertEqual(self.local.sent,[])
        self.assertEqual(self.db.execute("SELECT state FROM codes WHERE id='code-job-0'").fetchone()[0],'unknown')
    def test_job_is_recorded_before_the_send(self):
        seen=[]
        original=self.local.request
        def request(path,data=None,accept='application/json'):
            if path=='/api/sendText':seen.append(self.db.execute("SELECT state FROM codes WHERE id='code-job-0'").fetchone()[0])
            return original(path,data,accept)
        self.codes.jobs=[code_job(0)]
        with patch.object(self.local,'request',side_effect=request):self.relay.tick_codes()
        self.assertEqual(seen,['sending'])
        self.assertEqual(self.db.execute("SELECT state FROM codes").fetchone()[0],'accepted')
    def test_send_failures_are_final(self):
        for n,status in enumerate((400,403,429,500)):
            with patch.object(self.local,'request',side_effect=lambda p,d=None,a='application/json',s=status:
                              (_ for _ in ()).throw(HttpFailure(s)) if p=='/api/sendText' else FakeLocal.request(self.local,p,d,a)):
                self.codes.jobs=[code_job(n)];self.relay.tick_codes()
        self.assertEqual([r[0] for r in self.db.execute('SELECT state FROM codes ORDER BY id')],['failed','failed','failed','unknown'])
        self.assertEqual(self.local.sent,[])
    def test_codes_go_while_a_reminder_is_pending(self):
        self.codes.jobs=[code_job(0)]
        self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state,reported) VALUES('old','f',?,'retry',1)",(PHONE,));self.db.commit()
        self.relay.tick(1700000000)
        texts=[m['text'] for m in self.local.sent]
        self.assertEqual(texts,[CODE_TEXT.format('482915'),'Synthetic pickup: 09:00'])
    def test_code_is_sent_even_if_the_reminder_pass_fails(self):
        self.codes.jobs=[code_job(0)]
        with patch.object(self.relay,'collect',side_effect=OSError):
            with self.assertRaises(OSError):self.relay.tick(1700000000)
        self.assertEqual([m['text'] for m in self.local.sent],[CODE_TEXT.format('482915')])
    def test_reminder_allowlist_still_blocks_reminders_but_not_codes(self):
        self.remote.job['phone']=OTHER;self.codes.jobs=[code_job(0,'482915',OTHER)]
        self.relay.tick(1700000000)
        self.assertEqual([(m['chatId'],m['text']) for m in self.local.sent],[(OTHER+'@c.us',CODE_TEXT.format('482915'))])
        self.assertEqual(self.remote.results[-1]['state'],'failed')
    def test_codes_off_never_claims(self):
        for cfg in (CONFIG,{**CODE_CONFIG,'enableCodes':False}):
            relay=self.make(cfg);self.codes.jobs=[code_job()]
            relay.tick(1700000000);relay.tick_codes()
        self.assertEqual(self.codes.calls,[]);self.assertEqual(len(self.codes.jobs),1)
        self.assertEqual([m['text'] for m in self.local.sent],['Synthetic pickup: 09:00'])
    def test_codes_not_claimed_unless_paired(self):
        self.codes.jobs=[code_job()];self.local.info['status']='SCAN_QR_CODE'
        self.relay.tick_codes();self.relay.tick(1700000000)
        self.assertEqual(self.codes.calls,[]);self.assertEqual(self.local.sent,[])
    def test_heartbeat_reports_codes_only_when_enabled(self):
        beats=[]
        def record(path,data):
            beats.append(data);return {'recorded':True}
        with patch.object(self.remote,'request',side_effect=record):
            self.relay.connection()
            self.local.info['status']='SCAN_QR_CODE';self.relay.heartbeat.clear();self.relay.connection()
            plain=self.make(CONFIG);plain.connection()
        self.assertEqual(beats,[{'action':'heartbeat','state':'paired','engine':'GOWS','codes':True},
                                {'action':'heartbeat','state':'unpaired','engine':'GOWS','codes':False},
                                {'action':'heartbeat','state':'unpaired','engine':'GOWS'}])
    def test_same_job_id_twice_sends_once(self):
        self.codes.jobs=[code_job(0),code_job(0,'111111')]
        self.relay.tick_codes();self.assertEqual(len(self.local.sent),1)
        self.assertEqual(self.local.sent[0]['text'],CODE_TEXT.format('482915'))
    def test_config_rules(self):
        base={**CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}
        for cfg in ({**base,'codeToken':CODE_TOKEN,'enableCodes':True},{**base,'codeToken':CODE_TOKEN},{**base,'sitesToken':'s'*40,'codeToken':CODE_TOKEN,'enableCodes':False}):
            self.private(cfg);self.assertEqual(read_config(self.dir).get('codeToken'),cfg['codeToken'])
        self.private({**base,'codeToken':'c'*512});self.assertEqual(len(read_config(self.dir)['codeToken']),512)
        self.private(base);self.assertFalse(read_config(self.dir).get('enableCodes',False))
        for change in ({'codeToken':'short','enableCodes':True},{'codeToken':'r'*40},{'codeToken':'w'*40,'sitesToken':'w'*40},
                       {'codeToken':CONFIG['wahaKey']},{'codeToken':'c'*31},{'codeToken':'c'*513},{'codeToken':'c'*40+chr(10)+'X: 1'},{'codeToken':'c'*20+' '+'c'*20},
                       {'codeToken':5},{'codeToken':None},{'codeToken':''},{'enableCodes':True},{'enableCodes':'yes','codeToken':CODE_TOKEN},
                       {'enableCodes':1,'codeToken':CODE_TOKEN}):
            self.private({**base,**change})
            with self.assertRaises(ValueError,msg=str(change)):read_config(self.dir)
        # Header for the code action carries the code token, never the reminder token.
        self.private({**base,'sitesToken':'s'*40,'codeToken':CODE_TOKEN,'enableCodes':True})
        cfg=read_config(self.dir)
        self.assertEqual(worker_headers(cfg,'codeToken'),{'Authorization':'Bearer '+CODE_TOKEN,'OAI-Sites-Authorization':'Bearer '+'s'*40})
        self.assertEqual(worker_headers(cfg)['Authorization'],'Bearer '+'r'*40)
    def test_failing_code_claim_never_stops_reminders_events_or_receipts(self):
        failures=[HttpFailure(500),HttpFailure(401),HttpFailure(404),TimeoutError(),json.JSONDecodeError('bad','x',0),OSError(),
                  sqlite3.OperationalError()]
        for n,failure in enumerate(failures):
            with self.subTest(failure=type(failure).__name__+str(n)):
                self.reset();self.local.lid_only=True
                self.codes.jobs=[code_job(0)]
                err=io.StringIO()
                with patch.object(self.codes,'request',side_effect=failure),contextlib.redirect_stderr(err):
                    self.relay.tick(1700000000)
                    self.local.messages=[{'id':'msg1','from':'555@lid','fromMe':False,'timestamp':1700000010,'body':'ACK','replyTo':{'id':'ABCD'}}]
                    self.relay.tick(1700000015);self.relay.tick(1700000030)
                self.assertEqual([m['text'] for m in self.local.sent],['Synthetic pickup: 09:00'])
                self.assertEqual([e.get('type') for e in self.remote.events],['message','ack'])
                self.assertIn('Code step failed ('+('HTTP '+str(failure.status) if isinstance(failure,HttpFailure) else type(failure).__name__)+')',err.getvalue())
                for secret in (CODE_TOKEN,PHONE,'482915','r'*8):self.assertNotIn(secret,err.getvalue())
    def test_code_send_failures_do_not_stop_reminders_or_resend(self):
        for failure in (HttpFailure(500),TimeoutError(),HttpFailure(429),ValueError()):
            self.reset();self.codes.jobs=[code_job(0),code_job(1,'111111')]
            original=self.local.request
            def request(path,data=None,accept='application/json',original=original,failure=failure):
                if path=='/api/sendText' and data['text']!='Synthetic pickup: 09:00':raise failure
                return original(path,data,accept)
            err=io.StringIO()
            with patch.object(self.local,'request',side_effect=request),contextlib.redirect_stderr(err):
                self.relay.tick(1700000000);self.relay.tick(1700000015)
            texts=[m['text'] for m in self.local.sent]
            self.assertEqual(texts,['Synthetic pickup: 09:00'])
            self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],2)
            for secret in ('482915','111111',PHONE,CODE_TOKEN):self.assertNotIn(secret,err.getvalue())
    def test_init_leaves_codes_off_with_their_own_token(self):
        import host
        old=os.umask(0o077);self.addCleanup(os.umask,old)
        answers=iter(['https://fixture.invalid',SENDER,PHONE])
        secrets_in=iter(['r'*40,'',CODE_TOKEN])
        with patch('builtins.input',lambda *_:next(answers)),patch('host.getpass.getpass',lambda *_:next(secrets_in)),contextlib.redirect_stdout(io.StringIO()):
            host.init(self.dir/'fresh')
        cfg=read_config(self.dir/'fresh')
        self.assertEqual((cfg['codeToken'],cfg['enableCodes'],cfg['enableSends']),(CODE_TOKEN,False,False))
        answers=iter(['https://fixture.invalid',SENDER,PHONE]);secrets_in=iter(['r'*40,'','r'*40])
        with patch('builtins.input',lambda *_:next(answers)),patch('host.getpass.getpass',lambda *_:next(secrets_in)):
            with self.assertRaises(ValueError):host.init(self.dir/'same')
        self.assertFalse((self.dir/'same'/'relay.json').exists())
    def test_wake_and_full_pass_cadence(self):
        self.assertEqual((WAKE_INTERVAL,FULL_INTERVAL),(5,15))
        self.assertFalse(full_due(100,104.9));self.assertFalse(full_due(100,114.9));self.assertTrue(full_due(100,115))
        self.assertTrue(full_due(float('-inf'),0))


class StopLoop(BaseException):
    pass


class Clock:
    """Fake monotonic clock. Local WAHA calls advance it, so a slow WAHA is a slow pass."""
    def __init__(self,start=1000.0):self.now=start
    def __call__(self):return self.now


class SlowLocal(FakeLocal):
    def __init__(self,clock,cost,on_tick=None):
        super().__init__();self.clock,self.cost,self.on_tick=clock,cost,on_tick
        self.fail=False
    def request(self,path,data=None,accept='application/json'):
        if self.fail:raise OSError()
        self.clock.now+=self.cost;self.last_path=path
        if self.on_tick:self.on_tick()
        return super().request(path,data,accept)


class PacingTests(unittest.TestCase):
    """Timing, logging and exit codes, driving relay.main() on a fake clock."""
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.dir=Path(self.temp.name);self.db=ledger(self.dir)
        self.local=FakeLocal();self.remote=FakeWorker();self.codes=FakeCodes()
        self.relay=Relay(CODE_CONFIG,self.db,self.local,self.remote,None,self.codes)
    def tearDown(self):self.db.close();self.temp.cleanup()
    def reset(self):self.tearDown();self.setUp()
    def main_run(self,argv,sleeps=None,seconds=None,schedule=None,cost=0,on_tick=None,cfg=None,real_rule=False,start=1000.0):
        """Run relay.main() against fakes. schedule(n,local,clock) runs before each wake n, so a test can change the world."""
        clock=Clock(start);self.clock=clock;local=SlowLocal(clock,cost,None)
        if real_rule:self.remote.clock=clock
        state={'n':0}
        local.on_tick=(lambda:on_tick(local,clock,start)) if on_tick else None
        if schedule:schedule(0,local,clock)
        def client(origin,headers):
            return self.codes if headers['Authorization'].endswith(CODE_TOKEN) else self.remote
        def sleep(seconds_):
            clock.now+=seconds_;state['n']+=1
            if (sleeps is not None and state['n']>=sleeps) or (seconds is not None and clock.now-start>=seconds):raise StopLoop()
            if schedule:schedule(state['n'],local,clock)
        cfg=cfg or {**CODE_CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40,'codeToken':CODE_TOKEN}
        out,err=io.StringIO(),io.StringIO();code=None
        with patch('relay.read_config',return_value=cfg),patch('relay.waha',return_value=local),patch('relay.Client',client),\
             patch('relay.time.monotonic',clock),patch('relay.time.sleep',sleep),patch('sys.argv',['relay.py','--state',str(self.dir)]+argv),\
             contextlib.redirect_stdout(out),contextlib.redirect_stderr(err):
            self.db.close()
            try:relay_module.main()
            except SystemExit as e:code=e.code
            except StopLoop:code='looped'
        self.db=ledger(self.dir);self.main_local=local
        return code,out.getvalue(),err.getvalue()
    def gaps(self):
        times=[t for t,_ in self.remote.beats]
        return [b-a for a,b in zip(times,times[1:])]
    def cadence(self,cost,codes,phase=0):
        """Recorded check-in gaps and rejected count over 15 minutes. phase delays the very first WAHA call, which
        moves every later pass relative to the 30 s check-in."""
        self.reset();self.remote.job=None;done=[False]
        def on_tick(local,clock,start):
            if not done[0]:done[0]=True;clock.now+=phase
        cfg=None if codes else {**CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}
        self.main_run([],seconds=600,cost=cost,real_rule=True,cfg=cfg,on_tick=on_tick)
        return self.gaps(),self.remote.rejected
    def test_recorded_checkins_stay_fresh_and_are_never_wasted_with_codes_on(self):
        # The Worker calls a relay down after 60 s without a RECORDED check-in and rejects one under 30 s old.
        # Measured limit: up to 8 s per WAHA call, whatever the phase. (At 10 s per call a gap reaches exactly 60.)
        for cost in (0.1,1,3,5,8):
            for phase in (0,4,11,22):
                gaps,rejected=self.cadence(cost,True,phase)
                self.assertGreater(len(gaps),8,(cost,phase))
                self.assertLess(max(gaps),60,(cost,phase,gaps));self.assertGreaterEqual(min(gaps),30,(cost,phase,gaps))
                self.assertEqual(rejected,0,(cost,phase))
    def test_recorded_checkins_stay_fresh_and_are_never_wasted_with_codes_off(self):
        # No code wakes: only passes and the repeats between their steps. Measured limit: up to 10 s per WAHA call.
        # (At 12 s per call a gap is 65 s: a codes-off host with that slow a WAHA looks offline.)
        for cost in (0.1,1,3,5,8,10):
            for phase in (0,4,11,22):
                gaps,rejected=self.cadence(cost,False,phase)
                self.assertGreater(len(gaps),8,(cost,phase))
                self.assertLess(max(gaps),60,(cost,phase,gaps));self.assertGreaterEqual(min(gaps),30,(cost,phase,gaps))
                self.assertEqual(rejected,0,(cost,phase))
    def test_a_rejected_checkin_is_retried_in_5_seconds(self):
        # The Worker holds a check-in newer than the relay expected (its clock, or a second sender). The relay must
        # retry soon, not wait a whole interval, so that it is recorded as soon as the Worker allows.
        self.remote.job=None;bumped=[False]
        def schedule(n,local,clock):
            if self.remote.beats and not bumped[0]:
                bumped[0]=True;self.remote.stored=(self.remote.stored[0]+25,self.remote.stored[1])
        self.main_run([],seconds=300,cost=0.1,real_rule=True,schedule=schedule)
        self.assertTrue(bumped[0]);self.assertGreaterEqual(self.remote.rejected,3)
        refused=[t for t,ok in self.remote.attempts if not ok]
        self.assertLessEqual(max(b-a for a,b in zip(refused,refused[1:])),6,refused)
        self.assertLess(max(self.gaps()),60,self.gaps())
    def test_a_failed_checkin_is_retried_before_the_recorded_one_expires(self):
        # The second check-in is lost on the way. The recorded one lasts 60 s, so the next try must not wait a whole interval.
        for codes in (True,False):
            self.reset();self.remote.job=None;real=self.remote.heartbeat;lost=[0]
            def heartbeat(data):
                if len(self.remote.beats)==1 and not lost[0]:lost[0]+=1;raise TimeoutError()
                return real(data)
            self.remote.heartbeat=heartbeat
            cfg=None if codes else {**CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}
            self.main_run([],seconds=300,cost=0.1,real_rule=True,cfg=cfg)
            self.assertEqual(lost[0],1);self.assertLess(max(self.gaps()),50,(codes,self.gaps()))
    def test_checkins_that_keep_failing_do_not_stop_codes_or_reminders(self):
        self.codes.jobs=[code_job(4)];real=self.remote.request
        def schedule(n,local,clock):
            if n==4:self.codes.jobs.append(code_job(5,'555123'))
        def request(path,data):
            if data['action']=='heartbeat':self.clock.now+=12;raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        _,_,err=self.main_run([],seconds=200,cost=0.1,schedule=schedule)
        texts=[m['text'] for m in self.main_local.sent]
        self.assertEqual(texts[0],CODE_TEXT.format('482915'));self.assertIn(CODE_TEXT.format('555123'),texts)
        self.assertIn('Synthetic pickup: 09:00',texts)
        self.assertIn('TimeoutError',err)
    def test_a_failed_checkin_still_fails_a_one_shot_run(self):
        self.remote.job=None;real=self.remote.request
        def request(path,data):
            if data['action']=='heartbeat':raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        self.assertEqual(self.main_run(['--once'])[0],1)
    def test_a_result_that_keeps_timing_out_does_not_stop_codes_or_checkins(self):
        self.remote.job=None;self.codes.jobs=[code_job(3)];real=self.remote.request
        self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES('old','f',?,'unknown')",(PHONE,));self.db.commit()
        def request(path,data):
            if data['action']=='result':self.clock.now+=12;raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        self.main_run([],seconds=200,cost=0.1,real_rule=True)
        self.assertEqual([m['text'] for m in self.main_local.sent],[CODE_TEXT.format('482915')])
        self.assertTrue(self.remote.beats);self.assertLess(max(self.gaps()),60,self.gaps())
        self.assertEqual(self.db.execute("SELECT reported FROM jobs WHERE id='old'").fetchone()[0],0)
    def test_results_are_still_reported_when_the_link_is_down(self):
        for how in ('unpaired','error'):
            self.reset();self.remote.job=None
            self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES('old','f',?,'unknown')",(PHONE,));self.db.commit()
            if how=='unpaired':self.local.info['status']='SCAN_QR_CODE';self.relay.tick(1700000000)
            else:
                with patch.object(self.local,'request',side_effect=OSError),self.assertRaises(OSError):self.relay.tick(1700000000)
            self.assertEqual([r['id'] for r in self.remote.results],['old'],how)
    def test_checkins_survive_arrival_jitter(self):
        # The Worker counts whole seconds on its own clock; every other request arrives 0.3 s early. Without the 1 s
        # guard 19 of these are refused (measured), each wasting a request and a retry.
        self.remote.job=None;self.remote.skew=lambda n:-0.3 if n%2 else 0
        self.main_run([],seconds=900,cost=2,real_rule=True,start=1000.1)
        self.assertEqual(self.remote.rejected,0);self.assertLess(max(self.gaps()),60)
    def test_fast_relay_beats_about_every_30_seconds(self):
        self.remote.job=None
        self.main_run([],seconds=600,cost=0.1,real_rule=True)
        self.assertLessEqual(max(self.gaps()),37,self.gaps())
    def test_slow_pass_does_not_delay_a_code(self):
        # A code becomes claimable while a slow reminder pass is running. It must not wait for the pass to end.
        seen={'at':None,'sent':None}
        def on_tick(local,clock,start):
            if seen['at'] is None and clock.now-start>=25:seen['at']=clock.now;self.codes.jobs.append(code_job(7,'555123'))
            sent=[m for m in local.sent if m['text']==CODE_TEXT.format('555123')]
            if sent and seen['sent'] is None:seen['sent']=clock.now
        self.remote.job=None
        self.main_run([],seconds=300,cost=6,on_tick=on_tick,real_rule=True)
        self.assertIsNotNone(seen['at']);self.assertIsNotNone(seen['sent'],'never sent')
        self.assertLessEqual(seen['sent']-seen['at'],25,seen)
        self.assertEqual(self.db.execute("SELECT state FROM codes WHERE id='code-job-7'").fetchone()[0],'accepted')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],1)
    def test_link_lost_mid_pass_reports_true_state_and_claims_nothing(self):
        lost={'at':None}
        def on_tick(local,clock,start):
            # The link drops during a history read, in the middle of a pass.
            if lost['at'] is None and clock.now-start>=100 and '%40c.us/messages?' in local.last_path:
                lost['at']=clock.now;local.info['status']='SCAN_QR_CODE'
                lost['claims']=len(self.codes.calls);self.codes.jobs.append(code_job(8,'777123'))
        self.remote.job=None
        code,out,err=self.main_run([],seconds=400,cost=12,on_tick=on_tick,real_rule=True)
        self.assertIsNotNone(lost['at'])
        after=[(t,st) for t,st in self.remote.beats if t>lost['at']]
        self.assertTrue(after);self.assertEqual({st for _,st in after},{'unpaired'},after)
        self.assertLessEqual(after[0][0]-lost['at'],45)
        # The job stays unclaimed (so it is not erased at the Worker) and nothing was sent.
        self.assertEqual(len(self.codes.calls),lost['claims']);self.assertEqual(len(self.codes.jobs),1)
        self.assertNotIn('777123',[m['text'] for m in self.main_local.sent].__str__())
        self.assertIn('LinkLost',err)
    def test_failing_code_step_logs_once_until_it_changes(self):
        err=io.StringIO()
        with patch.object(self.codes,'request',side_effect=HttpFailure(500)),contextlib.redirect_stderr(err):
            for n in range(6):self.relay.tick(1700000000+n)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 500)'),1,err.getvalue())
        with patch.object(self.codes,'request',side_effect=HttpFailure(401)),contextlib.redirect_stderr(err):
            for n in range(3):self.relay.tick(1700000100+n)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 401)'),1)
        # Once it works again that is logged once, and the same failure is news again.
        self.codes.jobs=[]
        with contextlib.redirect_stderr(err):self.relay.tick(1700000200)
        self.assertEqual(err.getvalue().count('Code step recovered'),1)
        with patch.object(self.codes,'request',side_effect=HttpFailure(500)),contextlib.redirect_stderr(err):
            self.relay.tick(1700000300)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 500)'),2)
    def test_rejected_job_logs_once(self):
        err=io.StringIO()
        with contextlib.redirect_stderr(err):
            for n in range(5):
                self.codes.jobs=[code_job(n,'12345')];self.relay.tick_codes()
        self.assertEqual(err.getvalue().count('Code job rejected'),1)
    def test_outage_is_logged_once_per_source_and_recovery_once(self):
        # Wakes 0-4 fail, 5-7 work, 8-10 fail again. Full passes and code-only wakes are different sources.
        def sched(n,local,clock):local.fail=(n<5 or n>=8)
        code,out,err=self.main_run([],sleeps=11,schedule=sched)
        self.assertEqual(code,'looped')
        for line in ('Relay unavailable (OSError)','Code check unavailable (OSError)'):self.assertEqual(err.count(line),2,err)
        self.assertEqual((err.count('Relay recovered'),err.count('Code check recovered')),(1,1),err)
    def test_recovered_is_said_only_when_the_pass_is_ready(self):
        # WAHA fails for 3 wakes, then the session needs a QR scan (no failure, but not working), then it is paired.
        def sched(n,local,clock):
            local.fail=n<3;local.info['status']='SCAN_QR_CODE' if 3<=n<6 else 'WORKING'
        code,out,err=self.main_run([],sleeps=6,schedule=sched)
        self.assertGreaterEqual(err.count('unavailable ('),2,err)
        self.assertNotIn('recovered',err)
        self.reset()
        code,out,err2=self.main_run([],sleeps=13,schedule=sched)
        self.assertEqual((err2.count('Relay recovered'),err2.count('Code check recovered')),(1,1),err2)
    def test_a_host_with_codes_off_logs_a_constant_outage_once(self):
        # Without codes the in-between wakes do nothing; they must not forget the failure of the full pass.
        cfg={**CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}
        code,out,err=self.main_run([],sleeps=14,schedule=lambda n,local,clock:setattr(local,'fail',True),cfg=cfg)
        self.assertEqual(err.count('Relay unavailable (OSError)'),1,err)
    def test_once_exits_non_zero_when_the_code_step_fails_but_reminders_still_run(self):
        for failure in (HttpFailure(500),TimeoutError(),sqlite3.OperationalError()):
            self.reset()
            with patch.object(self.codes,'request',side_effect=failure):
                code,out,err=self.main_run(['--once'])
            self.assertEqual(code,1,failure)
            self.assertIn('Code step failed',err)
            self.assertEqual([m['text'] for m in self.main_local.sent],['Synthetic pickup: 09:00'])
    def test_once_exits_non_zero_for_a_rejected_code_job(self):
        self.codes.jobs=[code_job(0,'12345')]
        code,out,err=self.main_run(['--once'])
        self.assertEqual(code,1);self.assertIn('Code job rejected',err);self.assertNotIn('12345',err+out)
    def test_once_exits_zero_when_everything_works(self):
        self.codes.jobs=[code_job(0)]
        code,out,err=self.main_run(['--once'])
        self.assertIsNone(code);self.assertEqual(out.strip(),'ready');self.assertEqual(err,'')
    def test_a_later_good_checkin_clears_a_failed_one_but_a_skipped_one_does_not(self):
        self.remote.job=None;clock=Clock(1000.0);fail=[True];real=self.remote.request
        def request(path,data):
            if data['action']=='heartbeat' and fail[0]:raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        with patch('relay.time.monotonic',clock):
            self.assertEqual(self.relay.connection(defer=True),'paired');self.assertIsInstance(self.relay.beat_error,TimeoutError)
            clock.now+=1;fail[0]=False
            self.relay.connection(defer=True);self.assertIsInstance(self.relay.beat_error,TimeoutError)  # throttled: nothing was sent
            clock.now+=5;self.relay.connection(defer=True);self.assertIsNone(self.relay.beat_error)
        self.relay.raise_beat()
    def test_a_failed_checkin_that_recovers_in_the_same_pass_is_not_raised(self):
        clock=Clock(1000.0);self.remote.job=None;real=self.remote.request;beats=[0]
        def request(path,data):
            if data['action']=='heartbeat':
                beats[0]+=1
                if beats[0]==1:raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        real_local=self.local.request
        def slow(path,data=None,accept='application/json'):clock.now+=4;return real_local(path,data,accept)
        self.local.request=slow
        with patch('relay.time.monotonic',clock):self.assertEqual(self.relay.tick(1700000000),'ready')
        self.assertGreaterEqual(beats[0],2)
    def test_a_report_failure_does_not_replace_the_link_error(self):
        self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES('old','f',?,'unknown')",(PHONE,));self.db.commit()
        real=self.remote.request
        def request(path,data):
            return {'recorded':False} if data['action']=='result' else real(path,data)
        with patch.object(self.local,'request',side_effect=OSError('link')),patch.object(self.remote,'request',side_effect=request):
            with self.assertRaises(OSError):self.relay.tick(1700000000)
    def test_slow_successful_results_do_not_delay_codes_or_checkins(self):
        clock=Clock(1000.0);self.remote.clock=clock;self.remote.job=None;log=[];real=self.remote.request;real_local=self.local.request
        for i in range(6):self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES(?,'f',?,'unknown')",('old-%d'%i,PHONE))
        self.db.commit()
        def request(path,data):
            if data['action']=='result':
                clock.now+=10;log.append('result')
                if log.count('result')==1:self.codes.jobs.append(code_job(0))
            return real(path,data)
        def local(path,data=None,accept='application/json'):
            if path=='/api/sendText':log.append('code')
            return real_local(path,data,accept)
        self.remote.request=request;self.local.request=local
        with patch('relay.time.monotonic',clock):self.relay.tick(1700000000)
        self.assertIn('code',log)
        self.assertLess(log.index('code'),len(log)-1-log[::-1].index('result'),log)
        self.assertLess(max(b-a for a,b in zip([t for t,_ in self.remote.beats],[t for t,_ in self.remote.beats][1:])),60,self.remote.beats)
    def batch(self,flip_after=None):
        """Five slow sign-in codes (6 s to claim, 7 s to send): 65 s with no other request."""
        clock=Clock(1000.0);self.remote.clock=clock;self.remote.job=None;seen={'depth':0,'max':0,'results':0,'sends':0}
        self.codes.jobs=[code_job(i,'%06d'%(400000+i)) for i in range(5)]
        self.db.execute("INSERT INTO jobs(id,fingerprint,phone,state) VALUES('old','f',?,'unknown')",(PHONE,));self.db.commit()
        real_claim=self.codes.request;real_local=self.local.request;real_remote=self.remote.request;original=self.relay.claim_codes
        def claim(path,data):clock.now+=6;return real_claim(path,data)
        def local(path,data=None,accept='application/json'):
            if path=='/api/sendText' and data['text']!='Synthetic pickup: 09:00':
                clock.now+=7;seen['sends']+=1
                if seen['sends']==flip_after:self.local.info['status']='SCAN_QR_CODE'
            return real_local(path,data,accept)
        def remote(path,data):
            if seen['depth'] and data['action']=='result':seen['results']+=1
            return real_remote(path,data)
        def counted():
            seen['depth']+=1;seen['max']=max(seen['max'],seen['depth'])
            try:return original()
            finally:seen['depth']-=1
        self.codes.request=claim;self.local.request=local;self.remote.request=remote;self.relay.claim_codes=counted
        return clock,seen
    def test_a_full_code_batch_keeps_the_checkin_fresh_without_reentering_codes_or_results(self):
        clock,seen=self.batch()
        with patch('relay.time.monotonic',clock):self.relay.tick(1700000000)
        self.assertEqual(seen['sends'],5);self.assertEqual(seen['max'],1);self.assertEqual(seen['results'],0)
        times=[t for t,_ in self.remote.beats]
        self.assertLess(max(b-a for a,b in zip(times,times[1:])),60,times)
    def test_link_lost_during_a_code_batch_stops_it_and_still_reports_results(self):
        clock,seen=self.batch(flip_after=2)
        with patch('relay.time.monotonic',clock),self.assertRaises(relay_module.LinkLost):self.relay.tick(1700000000)
        self.assertLess(seen['sends'],5);self.assertEqual(len(self.codes.jobs),5-seen['sends'])
        self.assertEqual([r['id'] for r in self.remote.results],['old']);self.assertEqual(self.remote.beats[-1][1],'unpaired')
    def test_once_exits_non_zero_for_a_refused_or_unknown_code_send(self):
        real=FakeLocal.request
        for how in ('refused','unknown'):
            self.reset();self.codes.jobs=[code_job(0)]
            def request(local,path,data=None,accept='application/json'):
                if path=='/api/sendText' and data['text'].startswith('Your Mitzvah'):
                    raise HttpFailure(429) if how=='refused' else TimeoutError()
                return real(local,path,data,accept)
            with patch.object(FakeLocal,'request',request):code,out,err=self.main_run(['--once'])
            self.assertEqual(code,1,how);self.assertIn('Code send',err);self.assertNotIn('482915',err+out);self.assertNotIn('recovered',err)
            self.assertEqual(self.db.execute("SELECT state FROM codes").fetchone()[0],'failed' if how=='refused' else 'unknown')
            self.assertEqual([m['text'] for m in self.main_local.sent],['Synthetic pickup: 09:00'])
    def test_a_failed_link_check_inside_a_code_batch_ends_it_and_nothing_follows(self):
        # The batch is started from between(), as in a slow pass. A wrong sender, bad settings or a WAHA error must not be
        # swallowed as a code-step problem: the caller would go on to read chats and send as the wrong account.
        for how in ('sender','settings','waha'):
            self.reset();clock,seen=self.batch();real_local=self.local.request;hit=[]
            def local(path,data=None,accept='application/json'):
                if seen['sends']>=2:
                    if how=='sender' and path=='/api/sessions/default/me':return {'id':OTHER+'@c.us'}
                    if how=='settings' and path==SESSION_INFO:return {**self.local.info,'config':{**self.local.info['config'],'proxy':'x'}}
                    if how=='waha' and path==SESSION_INFO:raise OSError()
                if '/messages' in path:hit.append(path)
                return real_local(path,data,accept)
            self.local.request=local
            with patch('relay.time.monotonic',clock),contextlib.redirect_stderr(io.StringIO()) as err:
                with self.assertRaises(relay_module.LinkLost,msg=how):self.relay.between()
            self.assertEqual(seen['sends'],3,how);self.assertEqual(hit,[],how);self.assertEqual(self.local.sent[-1]['text'][:12],'Your Mitzvah')
            self.assertEqual(len(self.codes.jobs),2,how)
    def test_a_failed_checkin_alone_does_not_end_a_code_batch(self):
        clock,seen=self.batch();real=self.remote.request
        def request(path,data):
            if data['action']=='heartbeat' and clock.now>1030:raise TimeoutError()
            return real(path,data)
        self.remote.request=request
        with patch('relay.time.monotonic',clock),contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(TimeoutError):self.relay.tick(1700000000)
        self.assertEqual(seen['sends'],5)
    def test_recovered_is_not_said_after_an_idle_wake_that_follows_a_refused_send(self):
        self.codes.jobs=[code_job(0)];err=io.StringIO()
        real=self.local.request
        def refuse(path,data=None,accept='application/json'):
            if path=='/api/sendText':raise HttpFailure(429)
            return real(path,data,accept)
        with patch.object(self.local,'request',refuse),contextlib.redirect_stderr(err):self.relay.tick_codes()
        self.assertIn('Code send refused (HTTP 429)',err.getvalue())
        with contextlib.redirect_stderr(err):self.relay.tick_codes();self.relay.tick_codes()
        self.assertNotIn('recovered',err.getvalue())
        self.codes.jobs=[code_job(1)]
        with contextlib.redirect_stderr(err):self.relay.tick_codes()
        self.assertEqual(err.getvalue().count('Code step recovered'),1)
    def test_recovered_needs_both_a_cleared_send_problem_and_a_cleared_step_problem(self):
        err=io.StringIO();real=self.local.request
        def refuse(path,data=None,accept='application/json'):
            if path=='/api/sendText':raise HttpFailure(429)
            return real(path,data,accept)
        self.codes.jobs=[code_job(0)]
        with patch.object(self.local,'request',refuse),contextlib.redirect_stderr(err):self.relay.tick_codes()
        with patch.object(self.codes,'request',side_effect=HttpFailure(500)),contextlib.redirect_stderr(err):self.relay.tick(1700000000)
        self.assertIn('Code step failed (HTTP 500)',err.getvalue())
        with contextlib.redirect_stderr(err):self.relay.tick_codes();self.relay.tick_codes()
        self.assertNotIn('recovered',err.getvalue())
        self.codes.jobs=[code_job(1)]
        with contextlib.redirect_stderr(err):self.relay.tick_codes()
        self.assertEqual(err.getvalue().count('Code step recovered'),1)
    def test_a_report_failure_does_not_replace_link_lost(self):
        clock,seen=self.batch(flip_after=2);real=self.remote.request
        def request(path,data):
            return {'recorded':False} if data['action']=='result' else real(path,data)
        self.remote.request=request
        with patch('relay.time.monotonic',clock),self.assertRaises(relay_module.LinkLost):self.relay.tick(1700000000)
    def test_an_interrupted_or_unsent_code_makes_a_one_shot_run_fail(self):
        self.db.execute("INSERT INTO codes(id,state) VALUES('code-job-0','sending')");self.db.commit()
        code,out,err=self.main_run(['--once'])
        self.assertEqual(code,1);self.assertIn('Code send',err)
        self.reset();self.codes.jobs=[code_job(0)]
        self.db.execute("INSERT INTO codes(id,state) VALUES('code-job-0','accepted')");self.db.commit()
        code,out,err=self.main_run(['--once'])
        self.assertEqual(code,1);self.assertIn('Code not sent',err);self.assertNotIn('482915',err+out)
    def test_status_only_shares_the_error_tuple(self):
        for failure in (sqlite3.OperationalError(),KeyError('x'),HttpFailure(500),OSError()):
            err=io.StringIO();out=io.StringIO()
            with patch.object(Relay,'connection',side_effect=failure),patch('relay.read_config',return_value={**CODE_CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40}),\
                 patch('relay.waha'),patch('relay.Client'),patch('sys.argv',['relay.py','--state',str(self.dir),'--status-only']),\
                 contextlib.redirect_stderr(err),contextlib.redirect_stdout(out):
                with self.assertRaises(SystemExit) as caught:relay_module.main()
            self.assertEqual(caught.exception.code,1,failure)
            self.assertEqual(err.getvalue().strip(),'Connection check unavailable')


if __name__=='__main__':unittest.main()
