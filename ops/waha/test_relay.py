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
        self.private(base);self.assertFalse(read_config(self.dir).get('enableCodes',False))
        for change in ({'codeToken':'short','enableCodes':True},{'codeToken':'r'*40},{'codeToken':'w'*40,'sitesToken':'w'*40},
                       {'codeToken':CONFIG['wahaKey']},{'codeToken':'c'*31},{'codeToken':'c'*40+chr(10)+'X: 1'},{'codeToken':'c'*20+' '+'c'*20},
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
                self.setUp();self.local.lid_only=True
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
                self.tearDown()
        self.setUp()
    def test_code_send_failures_do_not_stop_reminders_or_resend(self):
        for failure in (HttpFailure(500),TimeoutError(),HttpFailure(429),ValueError()):
            self.setUp();self.codes.jobs=[code_job(0),code_job(1,'111111')]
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
            self.tearDown()
        self.setUp()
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
    def __init__(self):self.now=1000.0
    def __call__(self):return self.now


class SlowLocal(FakeLocal):
    def __init__(self,clock,cost,on_tick=None):
        super().__init__();self.clock,self.cost,self.on_tick=clock,cost,on_tick
        self.fail=False
    def request(self,path,data=None,accept='application/json'):
        if self.fail:raise OSError()
        self.clock.now+=self.cost
        if self.on_tick:self.on_tick()
        return super().request(path,data,accept)


class PacingTests(unittest.TestCase):
    """Timing, logging and exit codes, on a fake clock."""
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.dir=Path(self.temp.name);self.db=ledger(self.dir)
        self.local=FakeLocal();self.remote=FakeWorker();self.codes=FakeCodes()
        self.relay=Relay(CODE_CONFIG,self.db,self.local,self.remote,None,self.codes)
    def tearDown(self):self.db.close();self.temp.cleanup()
    def run_loop(self,seconds,cost,job_at=None,fail_at=()):
        # Mirrors main(): a full pass every FULL_INTERVAL, a code-only wake in between, sleep WAKE_INTERVAL.
        clock=Clock();start=clock.now
        arrival={'sent':None,'sent_at':None,'added':False}
        beats=[]
        def on_tick():
            if job_at is not None and not arrival['added'] and clock.now-start>=job_at:
                arrival['added']=True;arrival['at']=clock.now;self.codes.jobs.append(code_job(7,'555123'))
        local=SlowLocal(clock,cost,on_tick)
        original_send=local.request
        def watch(path,data=None,accept='application/json'):
            if path=='/api/sendText' and data['text']==CODE_TEXT.format('555123') and arrival['sent_at'] is None:arrival['sent_at']=clock.now
            return original_send(path,data,accept)
        local.request=watch
        remote=self.remote
        remote_request=remote.request
        def record(path,data):
            if data['action']=='heartbeat':beats.append(clock.now)
            return remote_request(path,data)
        remote.request=record
        remote.job=None
        heartbeat={};last_full=float('-inf')
        with patch('relay.time.monotonic',clock):
            while clock.now-start<seconds:
                r=Relay(CODE_CONFIG,self.db,local,remote,heartbeat,self.codes)
                if relay_module.full_due(last_full,clock.now):
                    last_full=clock.now;r.tick(1700000000)
                else:r.tick_codes()
                clock.now+=WAKE_INTERVAL
        return beats,arrival
    def test_slow_pass_does_not_make_a_healthy_relay_look_down(self):
        # The Worker treats a heartbeat older than 60 s as down. Each WAHA call takes 12 s (the most the 12 s timeout allows).
        beats,_=self.run_loop(600,12)
        self.assertGreater(len(beats),5)
        gaps=[b-a for a,b in zip(beats,beats[1:])]
        self.assertLessEqual(max(gaps),45,gaps)
    def test_fast_relay_beats_about_every_20_seconds(self):
        beats,_=self.run_loop(300,0.1)
        gaps=[b-a for a,b in zip(beats,beats[1:])]
        self.assertGreaterEqual(min(gaps),20);self.assertLessEqual(max(gaps),25,gaps)
    def test_slow_pass_does_not_delay_a_code(self):
        # A code becomes claimable while a slow reminder pass is running. It must not wait for the pass to end.
        _,arrival=self.run_loop(300,12,job_at=25)
        self.assertTrue(arrival['added'])
        self.assertIsNotNone(arrival['sent_at'],'never sent')
        self.assertLessEqual(arrival['sent_at']-arrival['at'],25)
    def test_a_code_pass_between_steps_never_resends_or_exceeds_the_cap(self):
        self.run_loop(300,12,job_at=25)
        self.assertEqual(self.db.execute("SELECT state FROM codes WHERE id='code-job-7'").fetchone()[0],'accepted')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM codes').fetchone()[0],1)
    def test_failing_code_step_logs_once_until_it_changes(self):
        err=io.StringIO()
        with patch.object(self.codes,'request',side_effect=HttpFailure(500)),contextlib.redirect_stderr(err):
            for n in range(6):self.relay.tick(1700000000+n)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 500)'),1,err.getvalue())
        with patch.object(self.codes,'request',side_effect=HttpFailure(401)),contextlib.redirect_stderr(err):
            for n in range(3):self.relay.tick(1700000100+n)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 401)'),1)
        # Once it works again, the same failure is news again.
        self.codes.jobs=[]
        self.relay.tick(1700000200)
        with patch.object(self.codes,'request',side_effect=HttpFailure(500)),contextlib.redirect_stderr(err):
            self.relay.tick(1700000300)
        self.assertEqual(err.getvalue().count('Code step failed (HTTP 500)'),2)
    def test_rejected_job_logs_once(self):
        err=io.StringIO()
        with contextlib.redirect_stderr(err):
            for n in range(5):
                self.codes.jobs=[code_job(n,'12345')];self.relay.tick_codes()
        self.assertEqual(err.getvalue().count('Code job rejected'),1)
    def main_run(self,argv,sleeps=0,schedule=None):
        """Run relay.main() against fakes. schedule(n) is called before iteration n so a test can change the world."""
        clock=Clock();local=SlowLocal(clock,0)
        state={'n':0}
        if schedule:schedule(0,local)
        def client(origin,headers):
            return self.codes if headers['Authorization'].endswith(CODE_TOKEN) else self.remote
        def sleep(seconds):
            clock.now+=seconds;state['n']+=1
            if state['n']>=sleeps:raise StopLoop()
            if schedule:schedule(state['n'],local)
        cfg={**CODE_CONFIG,'workerOrigin':'https://fixture.invalid','relayToken':'r'*40,'codeToken':CODE_TOKEN}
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
    def test_outage_is_logged_once_and_again_after_recovery(self):
        # Fails from the start (iterations 0-4), recovers (5-7), fails again (8-9).
        def sched(n,local):local.fail=(n<5 or n>=8)
        code,out,err=self.main_run([],sleeps=11,schedule=sched)
        self.assertEqual(code,'looped')
        self.assertEqual(err.count('Relay unavailable (OSError)'),2,err)
    def test_once_exits_non_zero_when_the_code_step_fails_but_reminders_still_run(self):
        for failure in (HttpFailure(500),TimeoutError(),sqlite3.OperationalError()):
            self.setUp()
            with patch.object(self.codes,'request',side_effect=failure):
                code,out,err=self.main_run(['--once'])
            self.assertEqual(code,1,failure)
            self.assertIn('Code step failed',err)
            self.assertEqual([m['text'] for m in self.main_local.sent],['Synthetic pickup: 09:00'])
            self.tearDown()
        self.setUp()
    def test_once_exits_non_zero_for_a_rejected_code_job(self):
        self.codes.jobs=[code_job(0,'12345')]
        code,out,err=self.main_run(['--once'])
        self.assertEqual(code,1);self.assertIn('Code job rejected',err);self.assertNotIn('12345',err+out)
    def test_once_exits_zero_when_everything_works(self):
        self.codes.jobs=[code_job(0)]
        code,out,err=self.main_run(['--once'])
        self.assertIsNone(code);self.assertEqual(out.strip(),'ready');self.assertEqual(err,'')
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
