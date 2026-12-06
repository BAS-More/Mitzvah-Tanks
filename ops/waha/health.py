"""Daily health check for the WhatsApp relay host.

Checks the relay service, the linked WhatsApp session and its link to the site, and the local queues.
Alerts the operator by WhatsApp only when something is wrong, falling back to email when WhatsApp itself
is the problem. Sends a short all-clear on Sundays so a silent week still proves the check ran.
It never reads chat contents and never prints secrets.

Private settings live beside the relay's own, in ~/.local/state/mitzvah-waha/alert.json (mode 0600):
  {"phone": "<operator WhatsApp number, digits only>", "email": "<operator email>",
   "resendKey": "<Resend API key>", "from": "Mitzvah Tank relay <onboarding@resend.dev>"}
"""
import argparse
import json
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

RECHECK_SECONDS=120
STALE_SECONDS=3600
SERVICE='mitzvah-wa-relay'


def problems(service,link,pending_before,pending_after,stale):
    found=[]
    if service!='active':found.append('The relay service is '+service+'.')
    if link=='unpaired':
        found.append('WhatsApp is logged out on the relay. Link the sending phone again (scan the QR with host.py pair).')
    elif link!='paired':found.append('The relay cannot complete its check: '+link+'.')
    stuck=pending_before&pending_after
    if stuck:found.append(str(len(stuck))+' incoming WhatsApp events have not reached the site.')
    if stale:found.append(str(stale)+' reminder sends are stuck for over an hour.')
    return found


def notify(text,whatsapp,email):
    try:
        whatsapp(text);return 'whatsapp'
    except Exception:
        pass
    if email is None:return 'none'
    try:
        email('Mitzvah Tank relay needs attention',text);return 'email'
    except Exception:
        return 'none'


def all_clear_due(today,force):
    return force or today.tm_wday==6


def run(checks,whatsapp,email,today,force_all_clear):
    try:
        service=checks['service']()
        link=checks['link']()
        before=checks['pending']()
        after=set()
        if before:
            checks['wait']()
            after=checks['pending']()
        found=problems(service,link,before,after,checks['stale']())
    except Exception as error:
        found=['The health check itself failed: '+type(error).__name__+'.']
    host=socket.gethostname()
    if found:
        text='Mitzvah Tank relay ('+host+') needs attention:\n- '+'\n- '.join(found)
        channel=notify(text,whatsapp,email)
        print('PROBLEMS',len(found),'alert via',channel)
        for line in found:print(' ',line)
        return 1
    print('OK service, WhatsApp link, site link and queues')
    if all_clear_due(today,force_all_clear):
        channel=notify('Mitzvah Tank relay ('+host+') weekly check: all clear. WhatsApp linked, site reachable, nothing stuck.',whatsapp,None)
        print('all-clear sent via',channel)
    return 0


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('--state',type=Path)
    p.add_argument('--all-clear',action='store_true',help='send the all-clear message even if today is not Sunday')
    p.add_argument('--test-alert',action='store_true',help='send a test alert by WhatsApp and by email, then exit')
    a=p.parse_args(argv)
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import relay
    state=a.state or relay.DEFAULT_STATE
    cfg=relay.read_config(state)
    alert=json.loads((state/'alert.json').read_text())
    local=relay.waha(cfg)

    def whatsapp(text):
        result=local.request('/api/sendText',{'session':'default','chatId':alert['phone']+'@c.us','text':text})
        if not isinstance(result,dict):raise ValueError('No send result')

    def email(subject,text):
        body=json.dumps({'from':alert['from'],'to':[alert['email']],'subject':subject,'text':text}).encode()
        req=urllib.request.Request('https://api.resend.com/emails',data=body,method='POST',headers={
            'Authorization':'Bearer '+alert['resendKey'],'Content-Type':'application/json','User-Agent':'mitzvah-waha-health/1'})
        with urllib.request.urlopen(req,timeout=30) as r:
            if r.status>=300:raise ValueError('Email not accepted')

    if a.test_alert:
        text='Mitzvah Tank relay: test alert from the daily health check. No action needed.'
        for name,send in (('whatsapp',lambda:whatsapp(text)),('email',lambda:email('Mitzvah Tank relay test alert',text))):
            try:send();print(name,'sent')
            except Exception as error:print(name,'FAILED',type(error).__name__)
        return 0

    db_path=state/'relay.sqlite'
    def query(sql,*args):
        db=sqlite3.connect('file:'+str(db_path)+'?mode=ro',uri=True,timeout=10)
        try:return db.execute(sql,args).fetchall()
        finally:db.close()

    def service():
        out=subprocess.run(['systemctl','--user','is-active',SERVICE],capture_output=True,text=True)
        return out.stdout.strip() or 'unknown'

    def link():
        try:
            remote=relay.Client(cfg['workerOrigin'],relay.worker_headers(cfg))
            return relay.Relay(cfg,None,local,remote).connection()
        except Exception as error:
            return 'error: '+type(error).__name__

    checks={'service':service,'link':link,
            'pending':lambda:{r[0] for r in query('SELECT id FROM events WHERE payload IS NOT NULL')},
            'stale':lambda:query("SELECT COUNT(*) FROM jobs WHERE state IN ('sending','retry','unknown') AND created<unixepoch()-?",STALE_SECONDS)[0][0],
            'wait':lambda:time.sleep(RECHECK_SECONDS)}
    return run(checks,whatsapp,email,time.localtime(),a.all_clear)


if __name__=='__main__':
    sys.exit(main())
