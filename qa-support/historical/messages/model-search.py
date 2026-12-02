from base import Session
with Session() as s:
 p=s.page
 if not p.evaluate("typeof cmDirectory==='function'"):
  print('Run latest build first');raise SystemExit(1)
 s.role('d1')
 p.evaluate("""S.people.push({id:'hidden1',role:'driver',name:'Disabled Example',active:false},{id:'hidden2',role:'bochur',name:'Removed Example',status:'Suspended'},{id:'hidden3',role:'driver',name:'Archived Example',archivedAt:'2026-12-02'});S.shifts[0].crew.push('hidden1','hidden2','hidden3');""")
 def tokens(q):return p.evaluate('q=>cmDirectory(q).map(x=>x.token)',q)
 for q in ['Caulfield','Melbourne CBD','Carnegie']:
  assert any(x.startswith('tank:') for x in tokens(q)),q
 assert 'role:bochur' in tokens('all bochurim') and 'role:admin' in tokens('organizer') and 'role:bochur' in tokens('bochrum')
 assert {'person:b1','tank:t1'}<=set(tokens('Caulfield'))
 assert 'person:d2' in tokens('Eli') and 'person:d1' not in tokens('Daniel') and not tokens('xxxxxxxxx')
 assert not any(x in tokens('') for x in ('person:hidden1','person:hidden2','person:hidden3'))
 assert p.evaluate("cmAudience(['role:bochur','tank:t1','person:hidden1','person:hidden2','everyone']).length")==9
 assert p.evaluate("cmSend(['everyone'],'separate','test',['d2','d2','hidden2','invalid','d1']).count")==1
 assert [x['to'] for x in p.evaluate('S.messages')]==['d2']
 p.evaluate("cmSend(['everyone'],'group','test group',['d2','b1'])")
 assert p.evaluate('S.messages.at(-1).groupLabel')!='Everyone'
 assert not s.errors,s.errors
 print('PASS directory indexed names, role aliases, tank and shift location; inactive/archived/suspended absent; fixed explicit recipients limited to eligible intersection; adjusted group label honest.')
