from activebase import session
from playwright.sync_api import expect
passed=[]
def done(msg):passed.append(msg);print('PASS '+msg,flush=True)
with session() as (p,client,state,errors):
 def form(page):return page.locator('.cm-compose')
 def search(page):return form(page).locator('[name=recipientSearch]')
 def token(page,key):return form(page).locator('[data-cm-results] button[data-cm-token="'+key+'"]')
 def pick(page,query,key):
  search(page).fill(query);token(page,key).click()
 def ids(page):
  return form(page).locator('[data-cm-chips] [data-cm-remove]').evaluate_all("buttons=>buttons.map(b=>b.dataset.cmRemove)")
 def opennew(page):
  if not form(page).is_visible():page.get_by_role('button',name='New message',exact=True).click()
 def send(page,text):
  f=form(page);f.locator('textarea[name=text]').fill(text);f.get_by_role('button',name='Send in app').click();page.wait_for_function('pending===0')
 def records(text):return [m for m in state()['messages'] if m['text']==text]
 def inbox(person,text,expected):
  q=client(person);count=q.locator('main').get_by_text(text,exact=True).count()
  assert bool(count)==expected,(person,count,text)
 def active():return {row['id'] for row in state()['people'] if row['id'] not in ['d1','inactive-fixture','archived-fixture']}
 allactive=active()
 # Expect real names and removable controls to be visible immediately on selection.
 pick(p,'Every','everyone')
 chosen=ids(p);assert len(chosen)==len(set(chosen)) and set(chosen)==allactive,(chosen,allactive)
 byid={row['id']:row['name'] for row in state()['people']}
 chips=form(p).locator('[data-cm-chips]')
 for k in allactive:assert byid[k] in chips.inner_text()
 assert all(form(p).locator('[data-cm-remove="'+k+'"]').is_visible() for k in allactive)
 assert 'd4' in chosen
 done('Everyone immediately displays each active name inline; excludes sender and inactive participants, includes a rostered driver awaiting driving approval')
 form(p).locator('[data-cm-remove="d2"]').click();assert set(ids(p))==allactive-{'d2'}
 if form(p).locator('input[name=delivery][value=separate]').is_visible():form(p).locator('input[name=delivery][value=separate]').check()
 one='Actual everyone minus Eli'
 send(p,one);rows=records(one);assert len(rows)==len(allactive)-1 and {m['to'] for m in rows}==allactive-{'d2'},rows
 inbox('d2',one,False);inbox('b1',one,True)
 done('removing Eli from Everyone excluded him from persisted delivery and his inbox')
 opennew(p)
 search(p).fill('Inactive Fixture');assert not token(p,'person:inactive-fixture').count() or not token(p,'person:inactive-fixture').is_visible()
 search(p).fill('Archived Fixture');assert not token(p,'person:archived-fixture').count() or not token(p,'person:archived-fixture').is_visible()
 search(p).fill('No match qzx731');assert not form(p).locator('[data-cm-results] [data-cm-token]:visible').count()
 search(p).fill('drivers');assert token(p,'role:driver').is_visible()
 pick(p,'Caulfield','tank:t1');tank={'d2','b1','b2','active-fixture'};assert set(ids(p))==tank
 pick(p,'Drivers','role:driver');drivers={'d2','d3','d4'};before=ids(p);assert len(before)==len(set(before)) and set(before)==tank|drivers,before
 pick(p,'Yossi','person:b3');assert set(ids(p))==tank|drivers|{'b3'}
 done('role, tank and name search combines matching active people once, with descriptive and empty searches covered')
 form(p).locator('[data-cm-clear]').click();assert ids(p)==[]
 pick(p,'Yossi','person:b3');pick(p,'Yossi','person:b3');assert ids(p)==[],ids(p)
 search(p).fill('Eli Rosen');search(p).press('ArrowDown');expect(token(p,'person:d2')).to_be_focused();p.keyboard.press('Enter');assert ids(p)==['d2']
 search(p).fill('Mendel');search(p).press('Escape');assert not form(p).locator('[data-cm-results] [data-cm-token]:visible').count()
 search(p).fill('Mendel Levy');search(p).press('Enter');assert set(ids(p))=={'d2','b1'}
 done('Clear and toggling a person update recipient set, keyboard supports ArrowDown, Enter and Escape')
 f=form(p);f.locator('input[name=delivery][value=group]').check()
 text='Chosen two as one group';send(p,text);rows=records(text);assert len(rows)==1 and set(rows[0]['members'])=={'d1','d2','b1'}
 inbox('d2',text,True);inbox('b3',text,False)
 done('two searched names in group mode produced one persisted group open only to the chosen people and sender')
 m=client('b2',True);opennew(m)
 pick(m,'Every','everyone')
 mobile_ex={row['id'] for row in state()['people'] if row['id'] not in ['b2','inactive-fixture','archived-fixture']}
 assert set(ids(m))==mobile_ex
 no_horizontal=m.evaluate("Math.max(document.body.scrollWidth,document.documentElement.scrollWidth)<=innerWidth+1")
 assert no_horizontal,(m.evaluate('innerWidth'),m.evaluate('document.documentElement.scrollWidth'))
 target=form(m).locator('[data-cm-remove="a1"]');target.tap();assert 'a1' not in ids(m)
 done('390 px mobile viewport displays the named list without sideways page overflow; touch removal worked')
 assert not errors,errors
 print(f'{len(passed)} search test groups passed; real compiled Worker, disposable SQLite, Chromium desktop/mobile.')
