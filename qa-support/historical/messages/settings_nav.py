from activebase import session
from playwright.sync_api import expect
with session() as (p,client,state,errors):
 p.locator('#persona').select_option('a1')
 nav=p.locator('nav[aria-label=Sections] button')
 labels=nav.all_text_contents()
 assert p.locator('#persona optgroup').evaluate_all('x=>x.map(v=>v.label)')==['Admin','Organiser','Driver','Bochur']
 assert p.locator('.pageheader .kicker').inner_text().lower()=='admin workspace'
 mobile=p.locator('select[aria-label="Choose section"] option').all_text_contents()
 assert labels[labels.index('Build notes')+1]=='Settings' and mobile[mobile.index('Build notes')+1]=='Settings',(labels,mobile)
 p.get_by_role('button',name='Settings',exact=True).click()
 assert p.url.endswith('#settings')
 expect(p.get_by_role('heading',name='Settings',exact=True)).to_be_visible()
 p.reload();p.wait_for_function('loaded');expect(p.get_by_role('heading',name='Settings',exact=True)).to_be_visible()
 for id in ['a2','a3','d1','b1']:
  p.locator('#persona').select_option(id)
  assert not p.url.endswith('#settings') and not p.locator('nav[aria-label=Sections]').get_by_role('button',name='Settings').count()
  assert 'Settings' not in p.locator('select[aria-label="Choose section"] option').all_text_contents()
  p.evaluate("location.hash='settings'")
  p.wait_for_function("tab!=='Settings' && location.hash!=='#settings'")
  p.evaluate("go('Settings')")
  assert p.evaluate("tab!=='Settings'")
  p.locator('#persona').select_option('a1')
  p.get_by_role('button',name='Settings',exact=True).click()
 print('PASS desktop/mobile nav placement, admin-only deep link & reload, all other roles denied via navigation + hash + direct entry, switch exits settings')
 assert not errors,errors
