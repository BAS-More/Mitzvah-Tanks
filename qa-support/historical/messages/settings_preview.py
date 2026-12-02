from activebase import session
from playwright.sync_api import expect
with session() as (p,client,state,errors):
 p.locator('#persona').select_option('a1');p.get_by_role('button',name='Settings',exact=True).click()
 original=state();expect(p.get_by_role('heading',name='Role controls',exact=True)).to_be_visible()
 expect(p.get_by_role('heading',name='Position preview',exact=True)).to_be_visible()
 choices=p.locator('select[name=position]')
 opts=choices.locator('option').evaluate_all('opts=>opts.map(o=>[o.value,o.textContent])')
 assert {label for key,label in opts}>={'Admin','Organiser','Driver','Bochur','Custom position'},opts
 for label in ['Driver','Bochur','Organiser','Admin','Custom position']:
  choices.select_option(label=label)
  assert state()==original
 # Full draft editing followed by checking an actual crew member remains confined to claims.
 name=p.locator('[name=positionName]');name.fill('Practice finance helper');name.press('Tab')
 scope=p.locator('select[name=tank]');opts=scope.locator('option').all_text_contents()
 scope.select_option(index=max(0,len(opts)-1))
 control=p.get_by_label('Review expenses',exact=True)
 if not control.is_checked():control.check()
 else:control.uncheck();control.check()
 assert control.is_checked()
 assert state()==original,'Draft edited persisted workspace'
 assert p.locator('[data-position-summary]').inner_text()=='Practice finance helper · '+opts[-1]+' · Review expenses'
 p.locator('#persona').select_option('d1');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible();assert state()==original
 assert 'Role controls' not in p.evaluate('renderSettings()')
 p.locator('#persona').select_option('a1');p.get_by_role('button',name='Settings',exact=True).click()
 buttons=p.get_by_role('button',name='Edit responsibilities',exact=True);assert buttons.count()==2
 buttons.first.click();fr=p.locator('#dlg form');expect(fr.get_by_label('Finance')).to_be_checked()
 fr.get_by_label('Finance').uncheck();p.locator('#dlg').get_by_role('button',name='Close dialog',exact=True).click();assert state()==original
 buttons.first.click();expect(fr.get_by_label('Finance')).to_be_checked();fr.get_by_label('Finance').uncheck();fr.get_by_role('button',name='Save responsibilities').click();p.wait_for_function('pending===0')
 assert not 'Finance' in next(row for row in state()['people'] if row['id']=='a2')['scope']
 p.reload();p.wait_for_function('loaded');expect(p.get_by_role('heading',name='Role controls')).to_be_visible()
 p.locator('#persona').select_option('a2');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible();assert not errors,errors
 print('PASS role controls, per-position preview and custom draft edits are isolated; explicit existing organiser delegation applies across reload; finance checks honored')
