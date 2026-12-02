from activebase import session
from playwright.sync_api import expect
with session() as (p,client,state,errors):
 p.locator('#persona').select_option('a1')
 old=state();oldr=next(r for r in old['people'] if r['id']=='a2');assert 'Finance' in oldr['scope']
 p.evaluate("go('Operations')")
 def open_scope():
  card=p.locator('article.card').filter(has=p.get_by_role('heading',name='Rachel Adler',exact=True))
  card.get_by_role('button',name='Assign responsibilities',exact=True).click()
 open_scope();fr=p.locator('#dlg form');expect(fr.get_by_label('Finance')).to_be_checked()
 fr.get_by_label('Finance').uncheck();p.locator('#dlg').get_by_role('button',name='Close dialog',exact=True).click()
 assert state()==old
 open_scope();expect(fr.get_by_label('Finance')).to_be_checked()
 fr.get_by_label('Finance').uncheck();fr.get_by_role('button',name='Save responsibilities').click();p.wait_for_function('pending===0')
 changed=state();items=[i for i in changed['people'] if i['id']=='a2'][0]
 assert set(items['scope'])==set(x.strip() for x in oldr['scope'].split(','))-{'Finance'};assert changed['people'][:1]==old['people'][:1]
 p.locator('#persona').select_option('a2');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible()
 p.reload();p.wait_for_function('loaded');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible()
 p.evaluate("opScopeEditor('a2')");assert not p.locator('#dlg').is_visible()
 p.locator('#persona').select_option('a1');p.evaluate("go('Operations')");open_scope()
 fr.get_by_label('Finance').check();fr.get_by_role('button',name='Save responsibilities').click();p.wait_for_function('pending===0')
 p.locator('#persona').select_option('a2');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='Fleet expenses')).to_be_visible()
 print('PASS existing organiser-only assistant scope editor: cancellation unchanged, explicit save changed just one responsibility, persisted across reload and applied to Rachel finance permissions; adding Finance restored access')
 assert not errors,errors
