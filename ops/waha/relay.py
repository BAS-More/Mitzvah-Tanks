#!/usr/bin/env python3
"""Linux-only linked-device relay. Uses Python's standard library and a private SQLite ledger."""
import argparse
import fcntl
import hashlib
import http.client
import json
import os
import re
import sqlite3
import ssl
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_STATE=Path.home()/'.local'/'state'/'mitzvah-waha'
WAHA_ORIGIN='http://127.0.0.1:3815'
MACHINE_PATH='/api/linked-device/relay'
SESSION_INFO='/api/sessions/default?expand=apps'
PHONE=re.compile(r'[1-9][0-9]{7,14}\Z')
SITES_TOKEN=re.compile(r'[\x21-\x7e]{16,4096}\Z')
CODE_TOKEN=re.compile(r'[\x21-\x7e]{32,512}\Z')
CODE=re.compile(r'[0-9]{6}\Z')
CODE_TEXT='Your Mitzvah Tank sign-in code is {}. It expires in 10 minutes. Do not share it.'
CODE_HOURLY_CAP=30
CODE_BATCH=5
MAX_RESPONSE=2*1024*1024
# The Worker records a check-in only if the stored one is 30 s old (5 s if the state changed), counted in whole seconds,
# and calls the relay down after 60 s. Send at 30 s plus one second of guard, and repeat between the steps of a slow pass.
HEARTBEAT_INTERVAL=30
HEARTBEAT_GUARD=1
WAKE_INTERVAL=5
FULL_INTERVAL=15
SESSION_CONFIG={'webhooks':[], 'gows':{'storage':{'messages':True,'chats':True,'contacts':True,
                                                  'groups':False,'labels':False,'messageSecrets':False}}}


def full_due(last,now):
    return now-last>=FULL_INTERVAL


def reviewed_session(info,working=False):
    config=info.get('config')
    if info.get('name')!='default' or not isinstance(config,dict) or config.get('webhooks')!=[]:
        raise ValueError('Unexpected session or callback configuration')
    storage=(config.get('gows') or {}).get('storage') or {}
    if (config.get('proxy') or config.get('debug') or info.get('apps') or config.get('apps') or
        any(storage.get(k) is not v for k,v in SESSION_CONFIG['gows']['storage'].items())):
        raise ValueError('Unexpected GOWS session settings')
    if working and (info.get('engine') or {}).get('engine')!='GOWS':
        raise ValueError('Unexpected active WAHA engine')



class CodeRejected(Exception):
    pass


class LinkLost(Exception):
    # The sender stopped being the verified, paired one while a pass was running.
    pass


class HttpFailure(Exception):
    def __init__(self,status):
        self.status=status
        super().__init__('HTTP '+str(status))


RELAY_ERRORS=(OSError,ValueError,HttpFailure,LinkLost,KeyError,TypeError,AttributeError,http.client.HTTPException,sqlite3.Error)


def failure_name(err):
    name='HTTP '+str(err.status) if isinstance(err,HttpFailure) else type(err).__name__
    # A link that could not be verified keeps its real cause in the log.
    return name+' after '+failure_name(err.__cause__) if isinstance(err,LinkLost) and err.__cause__ is not None else name


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None


class Client:
    def __init__(self,origin,headers):
        self.origin=origin
        self.headers=headers
        self.opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),
                                             urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    def request(self,path,data=None,accept='application/json'):
        if not path.startswith('/') or path.startswith('//'):
            raise ValueError('Invalid path')
        # Cloudflare in front of the hosted site refuses Python's default User-Agent (error 1010).
        headers={**self.headers,'Accept':accept,'User-Agent':'mitzvah-tank-relay'}
        body=None
        if data is not None:
            body=json.dumps(data,separators=(',',':')).encode()
            headers['Content-Type']='application/json'
        req=urllib.request.Request(self.origin+path,data=body,headers=headers)
        try:
            with self.opener.open(req,timeout=12) as response:
                raw=response.read(MAX_RESPONSE+1)
                if len(raw)>MAX_RESPONSE:
                    raise ValueError('Oversize response')
                return json.loads(raw) if accept=='application/json' else raw
        except urllib.error.HTTPError as e:
            raise HttpFailure(e.code) from None


def private_json(f):
    if f.is_symlink() or stat.S_IMODE(f.stat().st_mode)&0o077 or f.stat().st_uid!=os.getuid():
        raise ValueError(f.name+' must be a private file owned by this service user')
    return json.loads(f.read_text())


def worker_settings(cfg,token):
    u=urllib.parse.urlsplit(cfg['workerOrigin'])
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:
        raise ValueError('workerOrigin must be an exact HTTPS origin')
    cfg['workerOrigin']=u.scheme+'://'+u.netloc
    # A private ChatGPT Site needs its own token before a request reaches the Worker. Never reuse the Worker's secret for it.
    if 'sitesToken' in cfg and (not isinstance(cfg['sitesToken'],str) or not SITES_TOKEN.fullmatch(cfg['sitesToken']) or
                                cfg['sitesToken']==token):
        raise ValueError('Invalid sitesToken')


def worker_headers(cfg,key='relayToken'):
    headers={'Authorization':'Bearer '+cfg[key]}
    if 'sitesToken' in cfg:headers['OAI-Sites-Authorization']='Bearer '+cfg['sitesToken']
    return headers


def read_config(state):
    cfg=private_json(state/'relay.json')
    worker_settings(cfg,cfg['relayToken'])
    if not isinstance(cfg['approvedNumbers'],list) or not all(PHONE.fullmatch(n) for n in cfg['approvedNumbers']):
        raise ValueError('Use an array of E.164 numbers with digits only')
    if not PHONE.fullmatch(cfg['businessNumber']) or cfg['businessNumber'] in cfg['approvedNumbers']:
        raise ValueError('Choose a dedicated sender and different recipients')
    if len(cfg['relayToken'])<32 or len(cfg['wahaKey'])<32 or not isinstance(cfg['enableSends'],bool):
        raise ValueError('Invalid secrets or send flag')
    code_settings(cfg)
    return cfg


def code_settings(cfg):
    # Sign-in codes are off unless switched on, and use their own token so the reminder token cannot claim them.
    if not isinstance(cfg.get('enableCodes',False),bool):raise ValueError('Invalid enableCodes')
    if 'codeToken' not in cfg:
        if cfg.get('enableCodes'):raise ValueError('enableCodes needs a codeToken')
        return
    token=cfg['codeToken']
    if (not isinstance(token,str) or not CODE_TOKEN.fullmatch(token) or
        token in (cfg['relayToken'],cfg['wahaKey'],cfg.get('sitesToken'))):
        raise ValueError('Invalid codeToken')


def waha(cfg):
    return Client(WAHA_ORIGIN,{'X-Api-Key':cfg['wahaKey']})


def ledger(state):
    if state.is_symlink() or stat.S_IMODE(state.stat().st_mode)&0o077 or state.stat().st_uid!=os.getuid():
        raise ValueError('State directory must be private to this service account')
    db=sqlite3.connect(state/'relay.sqlite',timeout=12)
    db.row_factory=sqlite3.Row
    db.executescript('''
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,phone TEXT NOT NULL,state TEXT NOT NULL,
        provider TEXT,reported INTEGER NOT NULL DEFAULT 0,last_ack INTEGER,
        created INTEGER NOT NULL DEFAULT(unixepoch()));
      CREATE UNIQUE INDEX IF NOT EXISTS job_provider ON jobs(provider) WHERE provider IS NOT NULL;
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,phone TEXT NOT NULL,payload TEXT,priority INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cursors(phone TEXT PRIMARY KEY,stamp INTEGER NOT NULL);
      -- Sign-in codes: job id and outcome only. Never the code, a fingerprint of it, or the phone.
      CREATE TABLE IF NOT EXISTS codes(id TEXT PRIMARY KEY,state TEXT NOT NULL,created INTEGER NOT NULL DEFAULT(unixepoch()));
    ''')
    return db


def phone_of(jid,client):
    if not isinstance(jid,str):return None
    if re.fullmatch(r'\d+@lid',jid):
        data=client.request('/api/default/lids/'+urllib.parse.quote(jid,safe=''))
        if data.get('lid')!=jid:return None
        jid=data.get('pn')
    if not isinstance(jid,str):return None
    match=re.fullmatch(r'([1-9][0-9]{7,14})@(?:c\.us|s\.whatsapp\.net)',jid)
    return match.group(1) if match else None


def safe_id(value):
    return isinstance(value,str) and 0<len(value)<=300 and not any(ord(c)<33 for c in value)


def add_event(db,key,phone,evt,priority):
    db.execute('INSERT OR IGNORE INTO events(id,phone,payload,priority) VALUES(?,?,?,?)',
               (key,phone,json.dumps(evt,separators=(',',':')),priority))


class Relay:
    def __init__(self,cfg,db,local,remote,heartbeat=None,code_remote=None):
        self.cfg,self.db,self.local,self.remote=cfg,db,local,remote
        self.code_remote=code_remote
        self.allowed=set(cfg['approvedNumbers'])
        self.heartbeat=heartbeat if heartbeat is not None else {}
        # Per Relay object, and main() builds a new one every wake: set when this wake's code step failed or rejected a job,
        # so a --once run can exit non-zero. It is not carried between wakes.
        self.code_error=None;self.pass_problem=False;self.claim_ok=False
        # A check-in that failed while the link itself is paired. It is raised at the end of the wake, so that it stops nothing.
        self.beat_error=None
    def worker(self,**payload):
        return self.remote.request(MACHINE_PATH,payload)
    def check_in(self,state,engine):
        now=time.monotonic()
        # Only a relay that has codes switched on says anything about codes; older Workers never see the field.
        report={'codes':state=='paired'} if self.cfg.get('enableCodes') is True else {}
        key=(state,engine,report.get('codes'))
        delay=HEARTBEAT_INTERVAL+HEARTBEAT_GUARD if self.heartbeat.get('last')==key else 5
        if now-self.heartbeat.get('attempt',float('-inf'))<delay:return False
        self.heartbeat['attempt']=now
        self.heartbeat.pop('last',None)  # until it is acknowledged: a lost check-in is retried soon, not after a whole interval
        result=self.worker(action='heartbeat',state=state,engine=engine,**report)
        if result.get('recorded') is True:self.heartbeat['last']=key
        elif result.get('recorded') is not False:raise ValueError('Worker did not acknowledge heartbeat')
        return True  # sent and answered: only this clears an earlier failed check-in, never a skip
    def beat_due(self,now):
        return 'attempt' in self.heartbeat and now-self.heartbeat['attempt']>=HEARTBEAT_INTERVAL+HEARTBEAT_GUARD
    def checkpoint(self):
        # Heartbeat only, for inside a code batch: never starts another code step, and never reports results.
        if not self.beat_due(time.monotonic()):return
        # Anything that stops the link being verified ends the batch, so the caller never reads or sends on an unverified link.
        # A failed Worker check-in alone is held by connection(defer=True) and does not.
        try:state=self.connection(defer=True)
        except RELAY_ERRORS as err:raise LinkLost() from err
        if state!='paired':raise LinkLost()
    def between(self):
        # A slow WAHA must not make a healthy relay look down or hold up a sign-in code. Slow steps call this between
        # their requests. When a check-in or a code look is due, verify
        # the link again: the check-in then reports the true state, and no code is claimed unless it is still paired.
        now=time.monotonic()
        beat_due=self.beat_due(now)
        code_due=self.cfg.get('enableCodes') is True and now-self.heartbeat.get('code_at',float('-inf'))>=WAKE_INTERVAL
        if not (beat_due or code_due):return
        if self.connection(defer=True)!='paired':raise LinkLost()
        if code_due:self.code_step()
    def connection(self,defer=False):
        # This path reads only the private session and its own identity. It never claims jobs or reads chats.
        state,engine='unavailable',None
        try:
            info=self.local.request(SESSION_INFO)
            working=info.get('status')=='WORKING'
            reviewed_session(info,working=working)
            name=(info.get('engine') or {}).get('engine')
            if name not in (None,'GOWS'):raise ValueError('Unexpected WAHA engine')
            if working:
                me=self.local.request('/api/sessions/default/me')
                if phone_of(me.get('id'),self.local)!=self.cfg['businessNumber']:
                    raise ValueError('Wrong linked sender')
                state,engine='paired','GOWS'
            elif info.get('status')=='SCAN_QR_CODE':
                state,engine='unpaired',name
        except (OSError,ValueError,HttpFailure,TypeError,KeyError,AttributeError,http.client.HTTPException):
            self.check_in('unavailable',None)
            raise
        try:sent=self.check_in(state,engine)
        except RELAY_ERRORS as err:
            if not defer or state!='paired':raise
            self.beat_error=err
        else:
            if sent:self.beat_error=None
        return state
    def raise_beat(self):
        if self.beat_error is not None:raise self.beat_error
    def report(self,live=False):
        # live: the link is verified paired, so a slow report may stop between results for a check-in or a code.
        for j in self.db.execute("SELECT * FROM jobs WHERE reported=0 AND state!='sending' ORDER BY created,id").fetchall():
            if live:self.between()
            result={'action':'result','id':j['id'],'state':j['state']}
            if j['provider']:result['providerId']=j['provider']
            if j['state']=='retry':result['retryAfterSeconds']=120
            if self.remote.request(MACHINE_PATH,result).get('recorded') is not True:
                raise ValueError('Worker did not record result')
            with self.db:self.db.execute('UPDATE jobs SET reported=1 WHERE id=?',(j['id'],))
    def capture(self,message,phone):
        mid=message.get('id');stamp=message.get('timestamp')
        if message.get('fromMe') is not False or message.get('participant') or not safe_id(mid) or not isinstance(stamp,int):return
        if phone_of(message.get('from'),self.local)!=phone:return
        body=message.get('body')
        if not isinstance(body,str) or not body.strip() or message.get('hasMedia'):return
        body=body.strip()
        if len(body)>1000:body=body[:999]+'…'
        event={'type':'message','id':mid,'from':phone,'body':body,'timestamp':stamp}
        quoted=(message.get('replyTo') or {}).get('id')
        if safe_id(quoted):
            # WAHA versions sometimes return a bare stanza ID. Bind it to exactly
            # one outgoing local record for this verified chat or leave it unlinked.
            match=self.db.execute('SELECT provider FROM jobs WHERE phone=? AND provider=?',(phone,quoted)).fetchone()
            if not match:
                parts=quoted.split('_',2)
                stanza=quoted if len(parts)==1 else None
                if len(parts)==3 and parts[0]=='true' and phone_of(parts[1],self.local)==phone:
                    stanza=parts[2]
                matches=[r for r in self.db.execute('SELECT provider FROM jobs WHERE phone=? AND provider IS NOT NULL',(phone,))
                         if r['provider'].split('_',2)[-1]==stanza]
                match=matches[0] if len(matches)==1 else None
            if match:event['replyTo']=match['provider']
        priority=0 if body.strip().upper()=='STOP' else 1
        prefix='msg:'+phone+':'
        key=prefix+mid
        # A merged PN/LID history can surface the same incoming direct stanza
        # under either verified representation. Keep its first native ID for the Worker.
        parts=mid.split('_',2)
        if len(parts)==3 and parts[0] in ('true','false'):
            if parts[0]!='false' or not parts[2] or phone_of(parts[1],self.local)!=phone:return
            key=prefix+'false_'+phone+'@c.us_'+parts[2]
            if key!=prefix+mid and self.db.execute('SELECT 1 FROM events WHERE id=?',(prefix+mid,)).fetchone():
                return
        add_event(self.db,key,phone,event,priority)
    def collect(self,now):
        for phone in sorted(self.allowed):
            self.between()
            row=self.db.execute('SELECT stamp FROM cursors WHERE phone=?',(phone,)).fetchone()
            # First use imports recent pilot commands only. Later restarts resume
            # from the saved timestamp and re-read an overlap for delayed messages.
            low=max(0,(row['stamp'] if row else now-600)-90)
            high=now-2
            # GOWS can store a direct chat under the phone JID or the user's LID.
            # Ask only for mappings of approved numbers; validate both directions
            # again on each incoming message before forwarding its contents.
            chats=[phone+'@c.us']
            try:mapping=self.local.request('/api/default/lids/pn/'+phone)
            except HttpFailure as error:
                if error.status!=404:raise
                mapping={}
            lid=mapping.get('lid')
            if isinstance(lid,str) and re.fullmatch(r'\d+@lid',lid) and mapping.get('pn') in (phone+'@c.us',phone+'@s.whatsapp.net'):
                chats.append(lid)
            for jid in chats:
                chat=urllib.parse.quote(jid,safe='');offset=0
                while True:
                    self.between()
                    q=urllib.parse.urlencode({'limit':50,'offset':offset,'filter.timestamp.gte':low,
                        'filter.timestamp.lte':high,'filter.fromMe':'false','downloadMedia':'false'})
                    try:rows=self.local.request('/api/default/chats/'+chat+'/messages?'+q)
                    except HttpFailure as error:
                        if error.status==404:break
                        raise
                    if not isinstance(rows,list):raise ValueError('Invalid history response')
                    with self.db:
                        for m in rows:self.capture(m,phone)
                    # GOWS filters null conversions after paginating the provider rows.
                    # A short converted page does not imply the end of the history.
                    if not rows:break
                    offset+=50
            with self.db:self.db.execute('INSERT INTO cursors VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET stamp=excluded.stamp',(phone,high))
    def receipts(self):
        # Message history lists can carry stale ACK values. Refresh each outstanding
        # provider ID directly, and only for messages accepted by this relay.
        jobs=self.db.execute("SELECT * FROM jobs WHERE provider IS NOT NULL AND state='accepted' AND COALESCE(last_ack,0) BETWEEN 0 AND 2 AND created>=unixepoch()-604800").fetchall()
        for j in jobs:
            self.between()
            phone=j['phone']
            if phone not in self.allowed:continue
            chat=urllib.parse.quote(phone+'@c.us',safe='');mid=urllib.parse.quote(j['provider'],safe='')
            try:m=self.local.request('/api/default/chats/'+chat+'/messages/'+mid+'?downloadMedia=false')
            except HttpFailure as e:
                if e.status==404:continue
                raise
            if not isinstance(m,dict) or m.get('fromMe') is not True or m.get('participant'):continue
            ack=m.get('ack')
            if not safe_id(m.get('id')) or type(ack) is not int or ack not in (-1,0,1,2,3,4):continue
            a=j['provider'].split('_',2);b=m['id'].split('_',2)
            if len(a)!=3 or len(b)!=3 or a[0]!='true' or b[0]!='true' or a[2]!=b[2]:continue
            # GOWS 2026.11.1 getFromToParticipant uses from=Info.Chat and
            # to=null for direct outgoing history. Both message IDs and every
            # reported direct chat address must resolve to the approved phone.
            observed=[jid for jid in (m.get('from'),m.get('to')) if jid]
            if not observed or any(phone_of(jid,self.local)!=phone for jid in set([a[1],b[1],*observed])):continue
            if ack==(j['last_ack'] if j['last_ack'] is not None else 0) or (ack>=0 and j['last_ack'] and ack<j['last_ack']):continue
            with self.db:
                add_event(self.db,'ack:'+j['provider']+':'+str(ack),phone,{'type':'ack','id':j['provider'],'to':phone,'ack':ack},2)
                self.db.execute('UPDATE jobs SET last_ack=? WHERE id=?',(ack,j['id']))
    def flush(self):
        for e in self.db.execute('SELECT * FROM events WHERE payload IS NOT NULL ORDER BY priority,rowid').fetchall():
            self.between()
            if e['phone'] not in self.allowed:
                with self.db:self.db.execute('UPDATE events SET payload=NULL WHERE id=?',(e['id'],))
                continue
            try:
                recorded=self.worker(action='events',events=[json.loads(e['payload'])]).get('recorded') is True
            except HttpFailure as err:
                # The accepted result may still be reconciling at the server.
                if err.status==409 and e['priority']>0:continue
                raise
            if not recorded:raise ValueError('Worker did not record event')
            with self.db:self.db.execute('UPDATE events SET payload=NULL WHERE id=?',(e['id'],))
    def send(self,job):
        jid,phone,text=job['id'],job['phone'],job['text']
        if not safe_id(jid) or not isinstance(text,str) or not text or len(text)>4096:raise ValueError('Invalid job')
        fingerprint=hashlib.sha256(json.dumps([phone,text],separators=(',',':')).encode()).hexdigest()
        row=self.db.execute('SELECT * FROM jobs WHERE id=?',(jid,)).fetchone()
        if row:
            if row['fingerprint']!=fingerprint:raise ValueError('Different payload for the same job')
            if row['state']!='retry' or not row['reported']:
                with self.db:self.db.execute('UPDATE jobs SET reported=0 WHERE id=?',(jid,))
                self.report(True)
                return
        # A crash, lost HTTP response or timeout after reserving never causes a blind resend.
        with self.db:self.db.execute("INSERT INTO jobs(id,phone,fingerprint,state) VALUES(?,?,?,'sending') ON CONFLICT(id) DO UPDATE SET state='sending',reported=0",(jid,phone,fingerprint))
        state,provider='failed',None
        if phone in self.allowed and self.worker(action='validate',id=jid).get('valid') is True:
            try:
                response=self.local.request('/api/sendText',{'session':'default','chatId':phone+'@c.us','text':text,
                                                            'linkPreview':False,'linkPreviewHighQuality':False})
                mid=response.get('id')
                state,provider=('accepted',mid) if safe_id(mid) else ('unknown',None)
            except HttpFailure as e:
                state='retry' if e.status==429 else 'failed' if e.status in (400,401,403,404,422) else 'unknown'
            except (OSError,ValueError,http.client.HTTPException):state='unknown'
        with self.db:self.db.execute('UPDATE jobs SET state=?,provider=? WHERE id=?',(state,provider,jid))
        self.report(True)
    def settle_codes(self):
        # A code interrupted mid-send has an unknown result. It is never sent again.
        with self.db:
            settled=self.db.execute("UPDATE codes SET state='unknown' WHERE state='sending'").rowcount
            self.db.execute('DELETE FROM codes WHERE created<unixepoch()-172800')
        if settled:self.note_code_problem('Code send outcome unknown (interrupted)','send')
    def claim_code(self):
        # The Worker's reply is untrusted: exact keys and types, then full-match values. Returns None for no job.
        reply=self.code_remote.request(MACHINE_PATH,{'action':'claim-code'})
        if type(reply) is not dict or set(reply)!={'job'}:raise CodeRejected()
        job=reply['job']
        if job is None:return None
        if (type(job) is not dict or set(job)!={'id','phone','code'} or not all(type(v) is str for v in job.values()) or
            not safe_id(job['id']) or not PHONE.fullmatch(job['phone']) or job['phone']==self.cfg['businessNumber'] or
            not CODE.fullmatch(job['code'])):raise CodeRejected()
        return job
    def send_code(self,job):
        jid=job['id']
        if self.db.execute('SELECT 1 FROM codes WHERE id=?',(jid,)).fetchone():
            self.note_code_problem('Code not sent (job repeated)','send');return
        # created is whole seconds, so keep the cutoff second: a send is never dropped from the cap early.
        # Record before sending, inside the hourly cap, in one statement. A timeout or crash then cannot resend.
        with self.db:
            reserved=self.db.execute("INSERT OR IGNORE INTO codes(id,state) SELECT ?,'sending' WHERE (SELECT COUNT(*) FROM codes WHERE created>=unixepoch()-3600)<?",
                                     (jid,CODE_HOURLY_CAP)).rowcount==1
        if not reserved:
            self.note_code_problem('Code not sent (hourly cap)','send');return
        state,reason='failed','not sent'
        try:
            response=self.local.request('/api/sendText',{'session':'default','chatId':job['phone']+'@c.us','text':CODE_TEXT.format(job['code']),
                                                        'linkPreview':False,'linkPreviewHighQuality':False})
            state='accepted' if safe_id(response.get('id')) else 'unknown'
            reason='no message id'
        except HttpFailure as e:
            state='failed' if e.status in (400,401,403,404,422,429) else 'unknown';reason=failure_name(e)
        except (OSError,ValueError,TypeError,AttributeError,http.client.HTTPException) as e:state,reason='unknown',failure_name(e)
        with self.db:self.db.execute('UPDATE codes SET state=? WHERE id=?',(state,jid))
        # The ledger keeps the final state and it is never retried. The pass must still say it failed (a --once run exits 1).
        if state=='failed':self.note_code_problem('Code send refused ('+reason+')','send')
        elif state=='unknown':self.note_code_problem('Code send outcome unknown ('+reason+')','send')
        else:self.problem_cleared('send')
    def note_code_problem(self,line,kind='step'):
        # Logged when it first appears or changes, not on every 5 s wake. Names only: no code, phone or token.
        self.code_error=line;self.pass_problem=True
        # Send problems and step problems are remembered apart: each clears only by its own kind of success.
        if self.heartbeat.get(kind+'_log')!=line:
            self.heartbeat[kind+'_log']=line;print(line,file=sys.stderr,flush=True)
    def problem_cleared(self,kind):
        if self.heartbeat.pop(kind+'_log',None) and not (self.heartbeat.get('send_log') or self.heartbeat.get('step_log')):
            print('Code step recovered',file=sys.stderr,flush=True)
    def claim_codes(self):
        # Caller has confirmed the verified sender is paired. Check the cap first: a claimed code is erased at the Worker.
        for _ in range(CODE_BATCH):
            self.checkpoint()  # a slow batch must not make a healthy relay look down; this is not a new code step
            if self.db.execute('SELECT COUNT(*) FROM codes WHERE created>=unixepoch()-3600').fetchone()[0]>=CODE_HOURLY_CAP:return True
            try:job=self.claim_code()
            except CodeRejected:
                self.note_code_problem('Code job rejected');return False
            self.claim_ok=True
            if job is None:return True
            self.send_code(job)
        return True
    def code_pass(self):
        self.heartbeat['code_at']=time.monotonic();self.pass_problem=False;self.claim_ok=False
        # A step problem is over after a good claim. A send problem only after an accepted send (see send_code).
        if self.claim_codes() and self.claim_ok and not self.pass_problem:self.problem_cleared('step')
    def code_step(self,settle=False):
        # A failing code step must never stop reminders, events or receipts.
        try:
            if settle:self.settle_codes()
            self.code_pass()
        except LinkLost:raise
        except RELAY_ERRORS as err:self.note_code_problem('Code step failed ('+failure_name(err)+')')
    def tick_codes(self):
        if self.cfg.get('enableCodes') is not True:return 'off'
        self.settle_codes()
        if self.connection(defer=True)!='paired':return 'unavailable'
        self.code_pass()
        self.raise_beat()
        return 'ready'
    def tick(self,now=None):
        # Any previous interrupted call has an unknown external result.
        with self.db:self.db.execute("UPDATE jobs SET state='unknown' WHERE state='sending'")
        try:state=self.connection(defer=True)
        except RELAY_ERRORS:
            # Results do not need the link. If reporting fails too, the link error is the one that is kept and logged.
            try:self.report()
            except RELAY_ERRORS:pass
            raise
        if state=='paired' and self.cfg.get('enableCodes') is True:
            # Codes go first so they never wait behind results, reminders, history reads or receipts.
            try:self.code_step(settle=True)
            except LinkLost:
                try:self.report()
                except RELAY_ERRORS:pass
                raise
        self.report(state=='paired')
        if state!='paired':return 'waiting-for-pairing' if state=='unpaired' else 'unavailable'
        self.collect(int(time.time()) if now is None else now)
        self.flush()
        self.receipts()
        self.flush()
        if self.cfg['enableSends']:
            job=self.worker(action='claim').get('job')
            if job:self.send(job)
        self.raise_beat()
        return 'ready'


def main():
    arg=argparse.ArgumentParser();arg.add_argument('--state',type=Path,default=DEFAULT_STATE);arg.add_argument('--once',action='store_true')
    arg.add_argument('--status-only',action='store_true',help='Check and report session health once without processing any messages')
    a=arg.parse_args();os.umask(0o077)
    if a.status_only:
        try:
            cfg=read_config(a.state)
            relay=Relay(cfg,None,waha(cfg),Client(cfg['workerOrigin'],worker_headers(cfg)))
            print(relay.connection(),flush=True)
        except RELAY_ERRORS:
            print('Connection check unavailable',file=sys.stderr);raise SystemExit(1)
        return
    db=ledger(a.state);heartbeat={};last_full=float('-inf')
    # What was last logged for each kind of wake, so a repeat is not logged again and a recovery is logged once.
    logged={'full':None,'wake':None}
    names={'full':('Relay unavailable','Relay recovered'),'wake':('Code check unavailable','Code check recovered')}
    with (a.state/'relay.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        while True:
            # Wake every 5 s for sign-in codes; the full reminder pass runs every 15 s.
            now=time.monotonic()
            full=a.once or full_due(last_full,now)
            kind='full' if full else 'wake'
            try:
                cfg=read_config(a.state)
                codes=Client(cfg['workerOrigin'],worker_headers(cfg,'codeToken')) if cfg.get('enableCodes') else None
                r=Relay(cfg,db,waha(cfg),Client(cfg['workerOrigin'],worker_headers(cfg)),heartbeat,codes)
                if full:last_full=now
                if full or cfg.get('enableCodes'):
                    result=r.tick() if full else r.tick_codes()
                    if a.once:print(result,flush=True)
                    # The code step never stops reminders, but a one-shot run must still say it failed.
                    if a.once and r.code_error:raise SystemExit(1)
                    # Only a wake that reached 'ready' clears the memory and says recovered: an idle wake, an unpaired
                    # link and an unavailable one prove nothing about the last failure.
                    if result=='ready':
                        if logged[kind]:print(names[kind][1],file=sys.stderr,flush=True)
                        logged[kind]=None
            except RELAY_ERRORS as err:
                # No raw receipt, URL, credential, message, recipient or QR enters logs. Repeats of the same line are not logged.
                line=names[kind][0]+' ('+failure_name(err)+')'
                if line!=logged[kind]:print(line,file=sys.stderr,flush=True)
                logged[kind]=line
                if a.once:raise SystemExit(1)
            if a.once:break
            time.sleep(WAKE_INTERVAL)


if __name__=='__main__':
    main()
