from activebase import session
from playwright.sync_api import expect
with session() as (p,client,state,errors):
 p.locator('#persona').select_option('a1');p.evaluate("go('Settings')")
 before=state()
 sections=p.locator('main section h2').all_text_contents()
 assert sections[:2]==['Role controls','Default positions'] and sections[-1]=='Organiser responsibilities',sections
 rows=p.locator('[data-position-feature]')
 snap=rows.evaluate_all("rr=>Object.fromEntries(rr.map(r=>[r.dataset.positionFeature, [...r.querySelectorAll('td')].map(td=>td.textContent)]))")
 assert len(snap)>=36 and all(len(cells)==4 and cells[0]=='Write · Fleet' for cells in snap.values())
 for key,expected in {'approveDriver':['None','None','None'],'custody':['Read · Assigned','Write · Assigned','None'],'sos':['None','Write · Own','Write · Own'],'finance':['Read · Assigned','Read · Own','Read · Own'],'markPaid':['Write · Assigned','None','None'],'roleAdmin':['None','None','None'],'activities':['None','None','Write · Assigned']}.items():assert snap[key][1:]==expected,(key,snap[key],expected)
 choices=p.locator('select[name=position]')
 for position,j in [('assistant',1),('driver',2),('bochur',3),('custom',None)]:
  choices.select_option(position)
  current=p.locator('[data-feature][data-control=level]').evaluate_all("""opts=>Object.fromEntries(opts.map(el=>[el.dataset.feature,el.selectedOptions[0].textContent+(el.value==='none'?'':' · '+el.closest('tr').querySelector('[data-control=scope]').selectedOptions[0].textContent)]))""")
  assert set(current)==set(snap)
  assert all(value==(snap[k][j] if j else 'None') for k,value in current.items()),(position,current)
  assert state()==before
 # Open the Finance feature group and use the actual granularity controls.
 fr=p.locator('form').filter(has=choices);fr.locator('[name=positionName]').fill('Practice finance coordinator')
 fr.locator('[name=tank]').select_option('t2')
 target=fr.locator('[data-feature=approveExpense][data-control=level]')
 target.evaluate("el=>el.closest('details').open=true")
 target.select_option('write')
 fr.locator('[data-feature=approveExpense][data-control=scope]').select_option('fleet')
 assert 'Practice finance coordinator' in fr.locator('[data-position-summary]').inner_text()
 assert state()==before
 fr.get_by_role('button',name='Save draft').click();draftId=choices.input_value();assert draftId.startswith('draft-')
 assert state()==before
 p.reload();p.wait_for_function('loaded');choices.select_option(draftId)
 assert fr.locator('[data-feature=approveExpense][data-control=level]').input_value()=='write'
 assert fr.locator('[data-feature=approveExpense][data-control=scope]').input_value()=='fleet'
 assert fr.locator('[name=tank]').input_value()=='t2'
 fresh=client('a1');fresh.evaluate("go('Settings')");assert fresh.locator('option[value="'+draftId+'"]').count()==0
 p.locator('#persona').select_option('b1');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible();assert state()==before
 # Persist an actual delegated change, then validate UI on the organiser's account.
 p.locator('#persona').select_option('a1');p.evaluate("go('Settings')")
 p.get_by_role('button',name='Edit responsibilities',exact=True).first.click()
 sf=p.locator('#dlg form');expect(sf.get_by_label('Finance')).to_be_checked();sf.get_by_label('Finance').uncheck();sf.get_by_role('button',name='Save responsibilities').click();p.wait_for_function('pending===0')
 p.locator('#persona').select_option('a2');p.evaluate("go('Expenses')");expect(p.get_by_role('heading',name='My expenses')).to_be_visible()
 assert 'Finance' not in next(row for row in state()['people'] if row['id']=='a2')['scope']
 assert not errors,errors
 print('PASS',len(snap),'distinct permission rows and editor defaults across 4 baseline roles/custom. Per-feature and per-tank saved draft reopened locally, absent from another browser and shared data. Only explicit organiser scope edit changed live finance access.')
