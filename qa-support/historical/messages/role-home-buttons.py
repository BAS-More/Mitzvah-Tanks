import os
from pathlib import Path
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-gpu','--single-process'])
 p=b.new_page()
 errors=[]
 p.on('pageerror',lambda err:errors.append(str(err)))
 p.goto((Path(os.environ.get('MT_APP_ROOT', '.')).resolve() / 'public/fieldbook.html').as_uri())
 p.wait_for_function('loaded')
 for pid in ['a1','a2','a3','d1','d4','b1','b3']:
  p.evaluate('id=>choosePerson(id)',pid)
  controls=p.locator('main .panel button, main .role-home-actions button')
  assert p.locator('main .role-home-actions button').all_text_contents()==['Crew messages','Expenses']
  assert p.get_by_role('button',name='SOS',exact=True).count()==int(pid[0] in ['d','b'])
  labels=controls.all_text_contents()
  if pid!='a1':
   for pos,label in enumerate(labels):
    p.evaluate('id=>choosePerson(id)',pid)
    p.locator('main .panel button, main .role-home-actions button').nth(pos).click()
    assert p.evaluate("tab!=='Overview' || document.querySelector('#dlg').open"),(pid,label)
  print(pid,labels if pid!='a1' else 'Admin dashboard')
 assert not errors,errors
 b.close()
