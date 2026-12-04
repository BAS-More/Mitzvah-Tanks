"""Loopback integration of the two built Workers, SQLite and the production Python relay.

Run with Python 3.10+, Node 24 and OpenSSL. The only simulated service is the WAHA device API.
"""
from contextlib import ExitStack
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
from urllib.parse import unquote, urlsplit, parse_qs
from zoneinfo import ZoneInfo
import json
import os
import secrets
import subprocess
import sys
import time

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'ops/waha'))
import relay

SENDER='12025550100'
MENDEL='12025550101'
ARI='12025550102'
NUMBERS=(MENDEL,ARI)
LIDS={MENDEL:'40001@lid',ARI:'40002@lid'}
SHIFT_DATE='2026-12-03'
def stamp(h,m,s=0):
    return int(datetime.fromisoformat(SHIFT_DATE).replace(hour=h,minute=m,second=s,tzinfo=ZoneInfo('Australia/Melbourne')).timestamp())

class Device:
    def __init__(self,key):
        self.key=key
        self.history={p:[] for p in NUMBERS}
        self.sent={}
        self.attempts=[]
        self.reject_next=False
        self.session_state='WORKING'
    def incoming(self,phone,body,when,quote=None):
        rows=self.history[phone]
        msg={'id':'false_'+LIDS[phone]+'_'+str(len(rows)+1),'from':LIDS[phone],'fromMe':False,
             'hasMedia':False,'timestamp':when,'body':body}
        if quote:msg['replyTo']={'id':quote.split('_',2)[2]}
        rows.append(msg)
    def dispatch(self,path,body):
        url=urlsplit(path);parts=unquote(url.path).split('/')
        if path==relay.SESSION_INFO:
            return 200,{'name':'default','config':relay.SESSION_CONFIG,'engine':{'engine':'GOWS'},'status':self.session_state,'apps':[]}
        if path=='/api/sessions/default/me':return 200,{'id':SENDER+'@c.us'}
        if parts[1:4]==['api','default','lids']:
            for pn,lid in LIDS.items():
                if parts[4:]==['pn',pn] or parts[4:]==[lid]:return 200,{'lid':lid,'pn':pn+'@c.us'}
            return 404,{}
        if parts[1:4]==['api','default','chats'] and parts[5:6]==['messages']:
            query=parse_qs(url.query)
            assert query.get('downloadMedia')==['false']
            if len(parts)==6:
                pn=next((p for p,lid in LIDS.items() if parts[4]==lid),None)
                if pn is None:return 200,[]  # Simulate a GOWS history stored under the LID.
                assert query['filter.fromMe']==['false']
                low=int(query['filter.timestamp.gte'][0]);high=int(query['filter.timestamp.lte'][0])
                rows=[r for r in self.history[pn] if low<=r['timestamp']<=high]
                start=int(query['offset'][0]);limit=int(query['limit'][0])
                return 200,rows[start:start+limit]
            row=self.sent.get(parts[6])
            if not row:return 404,{}
            to=LIDS[row['phone']]
            return 200,{'id':'true_'+to+'_'+parts[6].split('_',2)[2],'from':to,'to':None,'fromMe':True,'ack':row['ack']}
        if path=='/api/sendText' and body:
            assert self.session_state=='WORKING'
            pn=body['chatId'].split('@')[0]
            assert body['session']=='default' and pn in NUMBERS and body['chatId']==pn+'@c.us'
            assert body['linkPreview'] is False
            self.attempts.append(pn)
            if self.reject_next:
                self.reject_next=False
                return 429,{}
            mid='true_'+body['chatId']+'_'+str(len(self.sent)+1)
            self.sent[mid]={'phone':pn,'text':body['text'],'ack':0}
            return 200,{'id':mid,'_data':{}}
        raise AssertionError('Unexpected simulated WAHA route: '+url.path)

def device_server(stack,device):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def respond(self):
            if self.headers.get('X-Api-Key')!=device.key:
                self.send_error(403);return
            raw=self.rfile.read(int(self.headers.get('Content-Length',0)))
            status,payload=device.dispatch(self.path,json.loads(raw) if raw else None)
            encoded=json.dumps(payload).encode()
            self.send_response(status);self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(encoded)));self.end_headers();self.wfile.write(encoded)
        do_GET=respond
        do_POST=respond
    srv=stack.enter_context(ThreadingHTTPServer(('127.0.0.1',0),Handler))
    thread=Thread(target=srv.serve_forever,daemon=True);thread.start()
    stack.callback(thread.join);stack.callback(srv.shutdown)
    return 'http://127.0.0.1:'+str(srv.server_port)

def certificates(d):
    def run(*args):
        subprocess.run(['openssl',*args],cwd=d,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    run('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Fieldbook loopback test CA',
        '-keyout','ca.key','-out','ca.pem','-addext','basicConstraints=critical,CA:TRUE',
        '-addext','keyUsage=critical,keyCertSign,cRLSign')  # Python 3.13+ refuses a CA without key usage
    run('req','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1','-keyout','leaf.key','-out','leaf.csr')
    (d/'tls.ext').write_text('subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n')
    run('x509','-req','-in','leaf.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial','-days','1',
        '-extfile','tls.ext','-out','leaf.pem')

def run_suite():
    for build in ['scripts/build.mjs','scripts/build-wa-relay.mjs']:
        subprocess.run(['node',build],cwd=ROOT,check=True)
    with TemporaryDirectory() as temp, ExitStack() as stack:
        d=Path(temp)
        clock_file=d/'clock'
        def set_clock(ts):clock_file.write_text(str(ts))
        set_clock(stamp(7,55))
        certificates(d)
        device=Device(secrets.token_urlsafe(36))
        waha=device_server(stack,device)
        sessions={p:'Fixture '+secrets.token_urlsafe(24) for p in ['mendel','ari','admin']}
        token=secrets.token_urlsafe(44);jobs=secrets.token_urlsafe(44)
        fixture={'sessions':{v:k for k,v in sessions.items()},'shiftDate':SHIFT_DATE,'relayToken':token,
                 'jobsToken':jobs,'numbers':NUMBERS,'sender':SENDER}
        (d/'fixture.json').write_text(json.dumps(fixture))
        host=subprocess.Popen(['node','qa-support/component/field-relay-e2e-host.mjs',str(d)],cwd=ROOT,
                              stdout=subprocess.PIPE,text=True)
        def stop():
            host.terminate();host.wait(timeout=10);host.stdout.close()
        stack.callback(stop)
        origins=json.loads(host.stdout.readline())
        assert all(urlsplit(url).hostname=='127.0.0.1' for url in origins.values())
        state=d/'state';state.mkdir(mode=0o700)
        cfg={'relayToken':token,'workerOrigin':origins['relay'],'approvedNumbers':NUMBERS,'businessNumber':SENDER,
             'wahaKey':device.key,'enableSends':True}
        (state/'relay.json').write_text(json.dumps(cfg));(state/'relay.json').chmod(0o600)
        # Only this process family trusts the temporary CA. Client still uses normal TLS and hostname verification.
        old_ca=os.environ.get('SSL_CERT_FILE');os.environ['SSL_CERT_FILE']=str(d/'ca.pem')
        def restore_ca():
            if old_ca is None:os.environ.pop('SSL_CERT_FILE',None)
            else:os.environ['SSL_CERT_FILE']=old_ca
        stack.callback(restore_ca)
        def tick(should_fail=False,expected='ready'):
            # Every invocation is a new OS process reopening the production journal.
            cmd=[sys.executable,__file__,'--fixture-tick',str(state),waha,str(clock_file)]
            r=subprocess.run(cmd,capture_output=True,text=True,timeout=15)
            assert r.returncode==(1 if should_fail else 0),(r.returncode,r.stdout,r.stderr)
            if not should_fail:assert r.stdout.strip()==expected
        def staff(who,path,body=None):
            return relay.Client(origins['staff'],{'Authorization':sessions[who],'Origin':origins['staff']}).request(path,body)
        def scheduler():
            assert relay.Client(origins['staff'],{'Authorization':'Bearer '+jobs}).request(
                '/api/v1/jobs/tick',{})['jobs']['messaging']=='ok'
        wa='/api/field/whatsapp';status='/api/field/status/shift'
        set_clock(stamp(8,0))
        assert staff('admin',wa)['operation']['relay'] is None
        for member,num in [('mendel',MENDEL),('ari',ARI)]:
            opt=staff(member,wa,{'action':'pair','phone':num,'consent':True,'organiserAlerts':member=='ari'})
            assert staff(member,wa)['subscription']['state']=='pending'
            device.incoming(num,opt['verificationText'],stamp(8,0))
        set_clock(stamp(8,0,5));tick()
        for member in ['mendel','ari']:
            settings=staff(member,wa)
            assert settings['subscription']['state']=='active' and settings['operation'] is None
        def heartbeat(expected,seen,online):
            reported=staff('admin',wa)['operation']['relay']
            assert set(reported)=={'state','engine','lastSeen','online','freshForSeconds'}
            assert reported['state']==expected and reported['online'] is online and reported['lastSeen']==seen
            assert reported['engine']=='GOWS'
        heartbeat('paired',stamp(8,0,5),True)
        print('PASS signed-in consent and number proof across both approved direct chats')
        staff('mendel',status,{'action':'travel-plan','driveMinutes':20,'leadMinutes':10})
        plan=staff('mendel',status)['travelPlan']
        assert plan['leaveAt']==stamp(8,40)*1000 and plan['notifyAt']==stamp(8,30)*1000
        set_clock(stamp(8,29,59));scheduler();tick();assert not device.attempts
        set_clock(stamp(8,30));scheduler();device.reject_next=True;tick()
        assert device.attempts==[MENDEL] and not device.sent
        assert staff('mendel',wa)['deliveries'][0]['state']=='retry'
        set_clock(stamp(8,31,59));tick();assert device.attempts==[MENDEL]
        set_clock(stamp(8,32));(d/'drop-accepted-response').touch();tick(should_fail=True)
        assert not (d/'drop-accepted-response').exists()
        assert len(device.sent)==1 and staff('mendel',wa)['deliveries'][0]['state']=='accepted'
        tick();assert device.attempts==[MENDEL,MENDEL]
        mid,row=next(iter(device.sent.items()))
        assert all(s in row['text'] for s in ['Tank 01 Caulfield','9:00','8:40','20 minutes','Caulfield Park','destination=Caulfield%20Park'])
        print('PASS Melbourne pickup and leave-by, rejection backoff, committed acceptance recovered after process restart with one send')
        row['ack']=2;device.incoming(MENDEL,'ACK',stamp(8,32),mid)
        set_clock(stamp(8,32,5));tick();tick()
        member=staff('mendel',wa)
        assert member['deliveries'][0]['state']=='delivered' and [r['body'] for r in member['replies']]==['ACK']
        own=staff('mendel','/api/field/reminders')['personal']
        assert any(r['kind']=='pickup' and r['acknowledgedAt'] for r in own)
        print('PASS PN/LID device receipt and quoted pickup acknowledgement survive replay')
        last_report=staff('admin',wa)['operation']['relay']['lastSeen']
        assert stamp(8,31,59)<=last_report<=stamp(8,32,5)
        set_clock(stamp(9,0))
        heartbeat('paired',last_report,False)
        device.session_state='SCAN_QR_CODE'
        staff('mendel',status,{'action':'checkin','status':'help','eventId':'pilot-help-0001','place':'Park gate'})
        scheduler();tick(expected='waiting-for-pairing')
        assert device.attempts==[MENDEL,MENDEL]
        heartbeat('unpaired',stamp(9,0),True)
        assert staff('ari',wa)['deliveries'][0]['state']=='pending'
        device.session_state='WORKING';set_clock(stamp(9,3))
        tick();tick();assert device.attempts==[MENDEL,MENDEL,ARI]
        heartbeat('paired',stamp(9,3),True)
        sos,alert=list(device.sent.items())[-1]
        assert alert['phone']==ARI and 'Mendel needs help' in alert['text'] and 'Park gate' in alert['text']
        alert['ack']=3;device.incoming(ARI,'ACK',stamp(9,3),sos)
        set_clock(stamp(9,3,5));tick()
        assert staff('ari',wa)['deliveries'][0]['state']=='read'
        assert staff('mendel',status)['help']['acknowledgedAt']
        device.incoming(MENDEL,'STOP',stamp(9,3,5));set_clock(stamp(9,3,10));tick()
        assert staff('mendel',wa)['subscription']['state']=='off'
        print('PASS crew Need help to organiser, read receipt, quoted acknowledgement visible to crew, phone opt-out')
        print('PASS Admin sees stale, unpaired and reconnected relay; pending alert is submitted once after reconnection')
        print('PASS all sockets loopback; real provider connections, handset pairings and external sends: 0')

if __name__=='__main__':
    def loopback_only(event,args):
        if event=='socket.connect' and (not isinstance(args[1],tuple) or args[1][0]!='127.0.0.1'):
            raise RuntimeError('Integration test permits only direct loopback connections')
    sys.addaudithook(loopback_only)
    if len(sys.argv)>1 and sys.argv[1]=='--fixture-tick':
        state,url,clock=Path(sys.argv[2]),sys.argv[3],Path(sys.argv[4])
        assert urlsplit(url).hostname=='127.0.0.1'
        assert urlsplit(relay.read_config(state)['workerOrigin']).hostname=='127.0.0.1'
        relay.WAHA_ORIGIN=url
        relay.time=SimpleNamespace(time=lambda:int(clock.read_text()),monotonic=time.monotonic,sleep=time.sleep)
        sys.argv=[sys.argv[0],'--state',str(state),'--once']
        relay.main()
    else:run_suite()
