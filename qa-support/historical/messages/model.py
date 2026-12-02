import os
from base import Session
from pathlib import Path
with Session() as s:
 p=s.page
 if not p.evaluate("typeof cmSend==='function'"):
  p.add_script_tag(path=str(Path(os.environ.get('MT_APP_ROOT', '.')).resolve() / 'app/crew-messages.js'))
 def ev(js,arg=None):return p.evaluate(js,arg)
 s.role('d1')
 a=ev("cmAudience(['everyone'])")
 assert len(a)==9 and len(set(a))==9 and 'd1' not in a and 'd4' in a
 assert set(ev("cmAudience(['role:bochur','tank:t1','person:b2','person:d1','person:missing'])"))=={'d2','b1','b2','b3'}
 assert ev("cmAudience(['tank:t3'])")==[]
 before=ev('S.messages.length')
 for stmt in ["cmSend(['person:missing'],'separate','no')","cmSend(['everyone'],'unknown','no')","cmSend(['everyone'],'separate','  ')","cmSend(['everyone'],'separate','Z'.repeat(1001))","cmReply('group:missing','no')"]:
  assert not ev(stmt)
 assert ev('S.messages.length')==before
 group=ev("cmSend(['tank:t1'],'group','fixed audience')");key=group['key']
 assert set(ev("key=>cmThreads().find(t=>t.key===key).members",key))=={'d1','d2','b1','b2'}
 ev("S.shifts[0].crew=['b3'];S.shifts[1].crew=[]")
 s.role('b3');assert not ev("key=>cmThreads().some(t=>t.key===key)",key)
 assert not ev("key=>cmReply(key,'I should not post')",key)
 s.role('b2');assert ev("key=>cmReply(key,'original group reply')",key)
 s.role('b1');assert ev("key=>cmThreads().find(t=>t.key===key).messages.length",key)==2
 ev("S.messages.push({id:'x-fixture',groupId:"+repr(key.split(':',1)[1])+",from:'a1',text:'out of group fixture',date:new Date().toISOString()})")
 assert ev("key=>cmThreads().find(t=>t.key===key).messages.length",key)==2
 ev("S.shifts[0].status='Cancelled';S.shifts[1].status='Completed'")
 assert ev("cmAudience(['tank:t1'])")==[]
 assert not s.errors,s.errors
 print('PASS audience/deduplication, invalid selections/empty/oversize, fixed membership across changed roster and inactive shifts, out-of-audience group reply exclusion')
