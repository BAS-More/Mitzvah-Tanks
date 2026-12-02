#!/usr/bin/env python3
"""Operator entry points for a private WAHA instance and linked-device relay."""
import argparse
import getpass
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import platform
import re
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path
from relay import DEFAULT_STATE, HttpFailure, ledger, phone_of, read_config, waha

NAME='mitzvah-waha-pilot'
NETWORK=NAME+'-private'
VOLUME=NAME+'-sessions'
DIGESTS={'x86_64':'sha256:21fe3a3be3f500764ab7705609ad045e147845726423e896a90f7ba4ca179b76',
         'aarch64':'sha256:748ea1b7d5d58fda52f1041a6e69c9d84fd8d491fdef055086b25b683e4df720'}
SESSION_CONFIG={'webhooks':[],'gows':{'storage':{'messages':True,'chats':True,'groups':False,'labels':False,'contacts':False}}}


def image():
    machine=platform.machine().lower()
    if machine not in DIGESTS:raise ValueError('No reviewed image for this Linux architecture')
    return 'docker.io/devlikeapro/waha@'+DIGESTS[machine]


def engine():
    if platform.system()!='Linux':raise ValueError('Run on the designated Linux host')
    binary=shutil.which('podman') or shutil.which('docker')
    if not binary:raise ValueError('An existing Linux Podman or Docker Engine is required')
    if Path(binary).name=='docker':
        version=subprocess.check_output([binary,'version','--format','{{.Server.Version}}'],text=True).strip()
        if not version.split('.')[0].isdigit() or int(version.split('.')[0])<28:
            raise ValueError('Use rootless Podman or Docker Engine 28+ for loopback-only publishing')
    return binary


def init(state):
    state.mkdir(mode=0o700,parents=True,exist_ok=True)
    if (state/'relay.json').exists():raise ValueError('Config already exists')
    ledger(state).close()
    worker=input('Exact HTTPS origin of the deployed relay endpoint: ').strip()
    sender=input('Dedicated WhatsApp number (country code and digits only): ').strip()
    permitted=input('Approved test numbers (comma-separated country code and digits only): ').strip()
    token=getpass.getpass('Worker relay token (hidden): ')
    config={'workerOrigin':worker,'businessNumber':sender,
            'approvedNumbers':[n.strip() for n in permitted.split(',') if n.strip()],
            'relayToken':token,'wahaKey':secrets.token_urlsafe(48),'enableSends':False}
    with (state/'relay.json').open('x') as f:json.dump(config,f,indent=2)
    try:read_config(state)
    except (ValueError,TypeError): (state/'relay.json').unlink();raise
    print('Private config created. Outbound sends are disabled.')


def capture(runtime,*argv):
    return subprocess.run([runtime,*argv],text=True,capture_output=True)


def up(cfg):
    runtime=engine();img=image()
    existing=capture(runtime,'container','inspect',NAME)
    if existing.returncode==0:
        detail=json.loads(existing.stdout)[0]
        conf=detail.get('Config',{})
        ports=detail.get('HostConfig',{}).get('PortBindings',{})
        bindings=ports.get('3000/tcp',[])
        expect_hash='WAHA_API_KEY=sha512:'+hashlib.sha512(cfg['wahaKey'].encode()).hexdigest()
        if (conf.get('Labels',{}).get('au.mitzvah.waha.review')!='2026.11.1'
            or conf.get('Image') not in (img,img.removeprefix('docker.io/')) or expect_hash not in conf.get('Env',[])
            or any(x.startswith(('WHATSAPP_HOOK_URL=','WHATSAPP_HOOK_EVENTS=')) for x in conf.get('Env',[]))
            or not bindings or any(v.get('HostIp')!='127.0.0.1' or v.get('HostPort')!='3815' for v in bindings)
            or set(ports)!={'3000/tcp'}):
            raise ValueError('Existing container differs from the reviewed private configuration')
        if not detail['State']['Running']:subprocess.run([runtime,'start',NAME],check=True,stdout=subprocess.DEVNULL)
        return
    if capture(runtime,'network','inspect',NETWORK).returncode:
        subprocess.run([runtime,'network','create',NETWORK],check=True,stdout=subprocess.DEVNULL)
    env={'WAHA_API_KEY':'sha512:'+hashlib.sha512(cfg['wahaKey'].encode()).hexdigest(),
         'WHATSAPP_DEFAULT_ENGINE':'GOWS','WAHA_PRINT_QR':'False','WAHA_DASHBOARD_ENABLED':'false',
         'WHATSAPP_SWAGGER_ENABLED':'false','WAHA_EVENTS_DOWNLOAD_MEDIA':'false','WAHA_API_DOWNLOAD_MEDIA':'false',
         'WHATSAPP_DOWNLOAD_MEDIA':'false','WAHA_LOG_LEVEL':'error'}
    args=[runtime,'run','--detach','--name',NAME,'--label','au.mitzvah.waha.review=2026.11.1','--restart','unless-stopped',
          '--log-driver','none','--network',NETWORK,'--publish','127.0.0.1:3815:3000','--volume',VOLUME+':/app/.sessions',
          '--security-opt','no-new-privileges','--cap-drop','ALL']
    for k,v in env.items():args.extend(['--env',k+'='+v])
    subprocess.run(args+[img],check=True,stdout=subprocess.DEVNULL)
    print('Pinned WAHA container started on 127.0.0.1:3815.')


def pair(cfg):
    api=waha(cfg)
    try:info=api.request('/api/sessions/default')
    except HttpFailure as e:
        if e.status!=404:raise
        info=api.request('/api/sessions',{'name':'default','start':False,'config':SESSION_CONFIG})
    if (info.get('config') or {}).get('webhooks'):raise ValueError('Refusing a session with external callbacks')
    if info.get('status')=='WORKING':
        if phone_of(api.request('/api/sessions/default/me').get('id'),api)!=cfg['businessNumber']:
            raise ValueError('A different sender is already linked')
        print('The intended sender is already linked.');return
    if info.get('status')=='STOPPED':api.request('/api/sessions/default/start',{})
    deadline=time.monotonic()+180;token='/'+secrets.token_urlsafe(32)
    class QR(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            if self.headers.get('Host') not in ('127.0.0.1:3816','localhost:3816') or self.path.split('?')[0] not in (token,token+'/qr'):
                self.send_error(404);return
            if self.path.split('?')[0]==token:
                body=b'<!doctype html><meta name="referrer" content="no-referrer"><title>Pair dedicated WhatsApp phone</title><h1>Link the dedicated WhatsApp phone</h1><p>In WhatsApp choose Linked devices, then Link a device.</p><img alt="Linked-device QR" width="300" height="300"><script>function refresh(){document.querySelector("img").src=location.pathname+"/qr?t="+Date.now()}refresh();setInterval(refresh,12000)</script>'
                kind='text/html; charset=utf-8'
            else:
                try:body=api.request('/api/default/auth/qr?format=image',accept='image/png')
                except HttpFailure:self.send_error(503);return
                if not body.startswith(b'\x89PNG\r\n\x1a\n'):self.send_error(503);return
                kind='image/png'
            self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Cache-Control','no-store')
            self.send_header('Referrer-Policy','no-referrer');self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Security-Policy',"default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers();self.wfile.write(body)
    with HTTPServer(('127.0.0.1',3816),QR) as http:
        http.timeout=1
        print('Via your private SSH tunnel, open http://127.0.0.1:3816'+token,flush=True)
        while time.monotonic()<deadline:
            http.handle_request()
            if api.request('/api/sessions/default').get('status')=='WORKING':
                if phone_of(api.request('/api/sessions/default/me').get('id'),api)!=cfg['businessNumber']:
                    raise ValueError('Paired number differs. Relay will not send.')
                print('Dedicated sender linked. Pairing page closed.');return
    raise ValueError('Pairing window expired; run pair again when ready')


def unit(state):
    def quote(path):return '"'+str(path).replace('\\','\\\\').replace('"','\\"').replace('%','%%')+'"'
    program=Path(__file__).resolve().with_name('relay.py')
    print('[Unit]\nDescription=Private Mitzvah Tank WhatsApp relay\nAfter=network-online.target\n'
          '[Service]\nType=simple\nExecStart='+quote(sys.executable)+' '+quote(program)+' --state '+quote(state.resolve())+
          '\nRestart=on-failure\nRestartSec=10s\nUMask=0077\nNoNewPrivileges=yes\n[Install]\nWantedBy=default.target')


def main():
    p=argparse.ArgumentParser();p.add_argument('action',choices=['init','up','pair','status','unit']);p.add_argument('--state',default=DEFAULT_STATE,type=Path)
    args=p.parse_args();os.umask(0o077)
    if args.action=='init':init(args.state);return
    if args.action=='unit':unit(args.state);return
    cfg=read_config(args.state)
    if args.action=='up':up(cfg);return
    if args.action=='pair':pair(cfg);return
    info=waha(cfg).request('/api/sessions/default');db=ledger(args.state)
    print('Session:',info.get('status','unknown'),' | Local sends:',cfg['enableSends'])
    print('Outbound jobs by state:',dict(db.execute('SELECT state,COUNT(*) FROM jobs GROUP BY state').fetchall()))


if __name__=='__main__':
    try:main()
    except (OSError,ValueError,HttpFailure,subprocess.SubprocessError) as e:
        # Configuration diagnostics and HTTP statuses only. Never dump request data or arguments.
        print('Setup stopped: '+(str(e) if isinstance(e,(ValueError,HttpFailure)) else type(e).__name__),file=sys.stderr);sys.exit(1)
