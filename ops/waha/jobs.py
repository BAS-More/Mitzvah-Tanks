#!/usr/bin/env python3
"""Calls the staff site's protected jobs endpoint every minute. Uses only Python's standard library."""
import argparse
import http.client
import os
import sys
import time
from pathlib import Path
from relay import Client, DEFAULT_STATE, HttpFailure, private_json, worker_headers, worker_settings

JOBS_PATH='/api/v1/jobs/tick'
JOBS={'reminders','messaging','archive','signin','recovery'}


def read_jobs_config(state):
    cfg=private_json(state/'jobs.json')
    if not isinstance(cfg['jobsToken'],str) or len(cfg['jobsToken'])<32:raise ValueError('Invalid jobsToken')
    worker_settings(cfg,cfg['jobsToken'])
    return cfg


def run_once(cfg):
    # A sign-in page can answer 200, so only the exact job report counts as success.
    try:reply=Client(cfg['workerOrigin'],worker_headers(cfg,'jobsToken')).request(JOBS_PATH,{})
    except HttpFailure as err:return 'HTTP '+str(err.status)
    except (OSError,ValueError,http.client.HTTPException) as err:return type(err).__name__
    jobs=reply.get('jobs') if isinstance(reply,dict) else None
    return 'ok' if isinstance(jobs,dict) and set(jobs)==JOBS and set(jobs.values())=={'ok'} else 'unexpected reply'


def main():
    arg=argparse.ArgumentParser();arg.add_argument('--state',type=Path,default=DEFAULT_STATE)
    arg.add_argument('--once',action='store_true');a=arg.parse_args();os.umask(0o077)
    while True:
        started=time.monotonic()
        try:result=run_once(read_jobs_config(a.state))
        except (OSError,ValueError,KeyError,TypeError) as err:result=type(err).__name__
        if a.once:
            print(result,flush=True);raise SystemExit(0 if result=='ok' else 1)
        if result!='ok':print('Jobs unavailable ('+result+')',file=sys.stderr,flush=True)
        time.sleep(max(1,60-(time.monotonic()-started)))


if __name__=='__main__':
    main()
