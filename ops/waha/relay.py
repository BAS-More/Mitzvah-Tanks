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
PHONE=re.compile(r'[1-9][0-9]{7,14}\Z')
MAX_RESPONSE=2*1024*1024


class HttpFailure(Exception):
    def __init__(self,status):
        self.status=status
        super().__init__('HTTP '+str(status))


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
        headers={**self.headers,'Accept':accept}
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


def read_config(state):
    f=state/'relay.json'
    if f.is_symlink() or stat.S_IMODE(f.stat().st_mode)&0o077 or f.stat().st_uid!=os.getuid():
        raise ValueError('relay.json must be a private file owned by this service user')
    cfg=json.loads(f.read_text())
    u=urllib.parse.urlsplit(cfg['workerOrigin'])
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:
        raise ValueError('workerOrigin must be an exact HTTPS origin')
    cfg['workerOrigin']=u.scheme+'://'+u.netloc
    if not isinstance(cfg['approvedNumbers'],list) or not all(PHONE.fullmatch(n) for n in cfg['approvedNumbers']):
        raise ValueError('Use an array of E.164 numbers with digits only')
    if not PHONE.fullmatch(cfg['businessNumber']) or cfg['businessNumber'] in cfg['approvedNumbers']:
        raise ValueError('Choose a dedicated sender and different recipients')
    if len(cfg['relayToken'])<32 or len(cfg['wahaKey'])<32 or not isinstance(cfg['enableSends'],bool):
        raise ValueError('Invalid secrets or send flag')
    return cfg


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
    def __init__(self,cfg,db,local,remote):
        self.cfg,self.db,self.local,self.remote=cfg,db,local,remote
        self.allowed=set(cfg['approvedNumbers'])
    def worker(self,**payload):
        return self.remote.request(MACHINE_PATH,payload)
    def report(self):
        for j in self.db.execute("SELECT * FROM jobs WHERE reported=0 AND state!='sending' ORDER BY created,id").fetchall():
            result={'action':'result','id':j['id'],'state':j['state']}
            if j['provider']:result['providerId']=j['provider']
            if j['state']=='retry':result['retryAfterSeconds']=120
            if self.remote.request(MACHINE_PATH,result).get('recorded') is not True:
                raise ValueError('Worker did not record result')
            with self.db:self.db.execute('UPDATE jobs SET reported=1 WHERE id=?',(j['id'],))
    def capture(self,message,phone):
        mid=message.get('id');stamp=message.get('timestamp')
        if message.get('fromMe') is not False or not safe_id(mid) or not isinstance(stamp,int):return
        if phone_of(message.get('from'),self.local)!=phone:return
        body=message.get('body')
        if not isinstance(body,str) or not body.strip() or message.get('hasMedia') :return
        body=body.strip()
        if len(body)>1000:body=body[:999]+'…'
        event={'type':'message','id':mid,'from':phone,'body':body,'timestamp':stamp}
        quoted=(message.get('replyTo') or {}).get('id')
        if safe_id(quoted):
            # WAHA versions sometimes return a bare stanza ID. Bind it to exactly
            # one outgoing local record for this verified chat or leave it unlinked.
            match=self.db.execute('SELECT provider FROM jobs WHERE phone=? AND provider=?',(phone,quoted)).fetchone()
            if not match:
                stanza=quoted.rsplit('_',1)[-1]
                matches=[r for r in self.db.execute('SELECT provider FROM jobs WHERE phone=? AND provider IS NOT NULL',(phone,))
                         if r['provider'].rsplit('_',1)[-1]==stanza]
                match=matches[0] if len(matches)==1 else None
            if match:event['replyTo']=match['provider']
        priority=0 if body.strip().upper()=='STOP' else 1
        add_event(self.db,'msg:'+phone+':'+mid,phone,event,priority)
    def collect(self,now):
        for phone in sorted(self.allowed):
            row=self.db.execute('SELECT stamp FROM cursors WHERE phone=?',(phone,)).fetchone()
            # First use imports recent pilot commands only. Later restarts resume
            # from the saved timestamp and re-read an overlap for delayed messages.
            low=max(0,(row['stamp'] if row else now-600)-90)
            high=now-2
            chat=urllib.parse.quote(phone+'@c.us',safe='')
            offset=0
            while True:
                q=urllib.parse.urlencode({'limit':50,'offset':offset,'filter.timestamp.gte':low,
                    'filter.timestamp.lte':high,'filter.fromMe':'false','downloadMedia':'false'})
                rows=self.local.request('/api/default/chats/'+chat+'/messages?'+q)
                if not isinstance(rows,list):raise ValueError('Invalid history response')
                with self.db:
                    for m in rows:self.capture(m,phone)
                if len(rows)<50:break
                offset+=50
            with self.db:self.db.execute('INSERT INTO cursors VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET stamp=excluded.stamp',(phone,high))
    def receipts(self):
        # Message history lists can carry stale ACK values. Refresh each outstanding
        # provider ID directly, and only for messages accepted by this relay.
        jobs=self.db.execute("SELECT * FROM jobs WHERE provider IS NOT NULL AND state='accepted' AND COALESCE(last_ack,0) BETWEEN 0 AND 2 AND created>=unixepoch()-604800").fetchall()
        for j in jobs:
            phone=j['phone']
            if phone not in self.allowed:continue
            chat=urllib.parse.quote(phone+'@c.us',safe='');mid=urllib.parse.quote(j['provider'],safe='')
            try:m=self.local.request('/api/default/chats/'+chat+'/messages/'+mid+'?downloadMedia=false')
            except HttpFailure as e:
                if e.status==404:continue
                raise
            ack=m.get('ack')
            if m.get('fromMe') is not True or m.get('id')!=j['provider'] or type(ack) is not int or ack not in (-1,0,1,2,3,4):continue
            if ack==(j['last_ack'] if j['last_ack'] is not None else 0) or (ack>=0 and j['last_ack'] and ack<j['last_ack']):continue
            with self.db:
                add_event(self.db,'ack:'+j['provider']+':'+str(ack),phone,{'type':'ack','id':j['provider'],'to':phone,'ack':ack},2)
                self.db.execute('UPDATE jobs SET last_ack=? WHERE id=?',(ack,j['id']))
    def flush(self):
        for e in self.db.execute('SELECT * FROM events WHERE payload IS NOT NULL ORDER BY priority,rowid').fetchall():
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
                self.report()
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
        self.report()
    def tick(self,now=None):
        # Any previous interrupted call has an unknown external result.
        with self.db:self.db.execute("UPDATE jobs SET state='unknown' WHERE state='sending'")
        self.report()
        info=self.local.request('/api/sessions/default')
        if info.get('status')!='WORKING':return 'waiting-for-pairing'
        if (info.get('config') or {}).get('webhooks'):raise ValueError('Unexpected WAHA callback configuration')
        me=self.local.request('/api/sessions/default/me')
        if phone_of(me.get('id'),self.local)!=self.cfg['businessNumber']:raise ValueError('Wrong linked sender')
        self.collect(int(time.time()) if now is None else now)
        self.flush()
        self.receipts()
        self.flush()
        if self.cfg['enableSends']:
            job=self.worker(action='claim').get('job')
            if job:self.send(job)
        return 'ready'


def main():
    arg=argparse.ArgumentParser();arg.add_argument('--state',type=Path,default=DEFAULT_STATE);arg.add_argument('--once',action='store_true')
    a=arg.parse_args();os.umask(0o077);db=ledger(a.state)
    with (a.state/'relay.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        while True:
            try:
                cfg=read_config(a.state)
                r=Relay(cfg,db,waha(cfg),Client(cfg['workerOrigin'],{'Authorization':'Bearer '+cfg['relayToken']}))
                result=r.tick()
                if a.once:print(result,flush=True)
            except (OSError,ValueError,HttpFailure,KeyError,TypeError,http.client.HTTPException,sqlite3.Error) as err:
                # No raw receipt, URL, credential, message, recipient or QR enters logs.
                cls='HTTP '+str(err.status) if isinstance(err,HttpFailure) else type(err).__name__
                print('Relay unavailable ('+cls+')',file=sys.stderr,flush=True)
                if a.once:raise SystemExit(1)
            if a.once:break
            time.sleep(15)


if __name__=='__main__':
    main()
