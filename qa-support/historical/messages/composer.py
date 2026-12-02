from base import Session,expect
import re
from pprint import pprint
from pathlib import Path
results=[]
def record(msg):results.append(msg);print('PASS '+msg,flush=True)
with Session() as s:
 p=s.page
 p.set_default_timeout(2500)
 def role(id):s.role(id)
 def compose(sender,targets,text,mode='separate'):
  role(sender);f=p.locator('.cm-compose')
  if not f.is_visible():p.get_by_role('button',name='New message',exact=True).click()
  expect(f).to_be_visible()
  for val in targets:
   if val.startswith('person:') and not f.locator('input[name=audience][value="'+val+'"]').is_visible():f.get_by_text('Choose individual people',exact=True).click()
   cb=f.locator('input[name=audience][value="'+val+'"]')
   cb.check()
  r=f.locator('input[name=delivery][value="'+mode+'"]')
  if r.is_visible() and r.is_enabled():r.check()
  f.locator('textarea[name=text]').fill(text)
  f.get_by_role('button',name='Send in app').click()
 def views(id):
  role(id);buttons=p.locator('.cm-thread-link')
  bodies=[p.locator('main').inner_text()]
  for i in range(buttons.count()):
   buttons.nth(i).click();bodies.append(p.locator('main').inner_text())
  return bodies
 def canRead(id,text):return any(text in body for body in views(id))
 def msgrow(text):return p.evaluate('text=>S.messages.filter(m=>m.text===text)',text)
 def getone(id,txt):
  if not canRead(id,txt):raise AssertionError(id+' could not see '+txt)
  role(id)
  for i in range(p.locator('.cm-thread-link').count()+1):
   # Select an open conversation by its body. Visibility, rather than a thread preview, is required.
   if p.locator('.cm-reply').count() and p.locator('.cm-reply').is_visible() and txt in p.locator('.cm-messages').inner_text():
    return
   buttons=p.locator('.cm-thread-link')
   if i<buttons.count():buttons.nth(i).click()
  raise AssertionError(id+' cannot open '+txt)
 def reply(id,txt,answer):
  getone(id,txt);f=p.locator('.cm-reply');f.locator('textarea').fill(answer);f.locator('button[type=submit],button:not([type])').last.click()
 def assertRecipients(text,expected):
  with_message={id for id in ['a1','a2','a3','d1','d2','d3','d4','b1','b2','b3'] if canRead(id,text)}
  assert with_message==set(expected),(text,with_message,expected,msgrow(text))
 def private_delivery(text,ids):
  rows=msgrow(text)
  assert len(rows)==len(ids),(text,rows,ids)
  if all('to' in row for row in rows):assert {row['to'] for row in rows}==set(ids)
 s.clean()
 role('a1')
 f=p.locator('.cm-compose');expect(f.locator('[type=submit]')).to_be_disabled()
 assert set(f.locator('legend').all_text_contents())=={'Send to','Tank crews','How should replies work?'}
 assert f.locator('input[name=delivery]:checked').input_value()=='separate'
 f.get_by_role('checkbox',name='Drivers',exact=True).check()
 assert f.get_by_role('status').inner_text()=='4 recipients selected'
 f.get_by_text('See recipients',exact=True).click()
 assert set(f.locator('[data-names]').inner_text().split(', '))=={'Daniel Stein','Eli Rosen','Noah Adler','Sam Feld'}
 expect(f.get_by_role('button',name='Send in app')).to_be_disabled()
 f.locator('textarea').fill('draft only');expect(f.get_by_role('button',name='Send in app')).to_be_enabled()
 role('a2');role('a1')
 record('keyboard-readable role controls, count and name preview; blank form and empty message cannot send')
 # Overlapping roles/tanks/handpicked people; one delivery to each.
 distinct='Independent selected-audience exercise'
 compose('a1',['role:driver','tank:t1','person:d2','person:b3'],distinct)
 # Determine pending-person semantics from application's picklist by its checked role, supplied separately.
 pending_included=True
 drivers={'d1','d2','d3'} | ({'d4'} if pending_included else set())
 selected=drivers|{'b1','b2','b3'}
 assertRecipients(distinct,selected|{'a1'})
 private_delivery(distinct,selected)
 record('combined role, tank and handpicked recipients received one discrete message each')
 # Restrict subsequent reply tests to a fresh inbox for deterministically opening the right thread.
 s.clean(); one='Private initial crew notice';answer='Private answer to organiser'
 compose('a1',['person:d1','person:d2'],one);private_delivery(one,{'d1','d2'})
 reply('d1',one,answer)
 assert canRead('a1',answer) and canRead('d1',answer) and not canRead('d2',answer) and not canRead('b3',answer)
 record('separate delivery: private reply reached sender and corresponding recipient only')
 s.clean();group='Shared radio check';replytxt='Group reply from Daniel'
 compose('a1',['person:d1','person:d2','person:b1'],group,'group')
 assertRecipients(group,{'a1','d1','d2','b1'})
 reply('d1',group,replytxt);assertRecipients(replytxt,{'a1','d1','d2','b1'})
 record('selected group: all four members saw the first message and reply; six other views saw neither')
 s.clean();note='Tank One logistics';compose('a2',['tank:t1'],note,'group');assertRecipients(note,{'a2','d1','d2','b1','b2'})
 record('tank recipient list included two assigned drivers and two unique crew, across two shifts')
 s.clean();crew='All bochurim check';compose('a1',['role:bochur'],crew);assertRecipients(crew,{'a1','b1','b2','b3'});private_delivery(crew,{'b1','b2','b3'})
 record('role audience reached all and only the three bochurim plus sender view')
 s.clean();alltxt='Everyone notice';compose('d1',['everyone'],alltxt);everyone={'a1','a2','a3','d2','d3','b1','b2','b3'}|({'d4'} if pending_included else set());assertRecipients(alltxt,everyone|{'d1'});private_delivery(alltxt,everyone)
 record('everyone sends once per recipient; sender excluded from delivery count')
 s.clean();solo='One direct message';compose('d1',['person:d2'],solo,'group');assertRecipients(solo,{'d1','d2'})
 row=msgrow(solo);assert len(row)==1 and row[0]['to']=='d2',(solo,row)
 record('single selection stays a direct message')
 s.clean();old='Legacy direct conversation';p.evaluate("""text=>{S.messages.push({id:'old-fixture',from:'d1',to:'d2',text,date:'2026-12-02T08:00:00Z'});persist()}""",old)
 assertRecipients(old,{'d1','d2'})
 reply('d2',old,'Legacy reply');assertRecipients('Legacy reply',{'d1','d2'});p.reload();p.wait_for_function('loaded');assert canRead('d1','Legacy reply')
 record('legacy direct conversation can be reopened, replied to and restored after page reload')
 assert not s.errors,s.errors
 print(f'{len(results)} test groups passed; synthetic local Chromium workspace, database adapter unused')
