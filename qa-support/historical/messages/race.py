from activebase import session
with session() as (sender,client,state,errors):
 admin=client('a1')
 form=sender.locator('.cm-compose')
 form.locator('[name=recipientSearch]').fill('New Volunteer')
 form.locator('[data-cm-token="person:active-fixture"]').click()
 form.locator('textarea').fill('inactive-during-compose fixture')
 # Simulate a legitimate roster change in the separately connected organiser's workspace.
 admin.evaluate("S.people.find(p=>p.id==='active-fixture').active=false;persist()");admin.wait_for_function('pending===0')
 assert not next(p for p in state()['people'] if p['id']=='active-fixture')['active']
 form.get_by_role('button',name='Send in app').click();sender.wait_for_function('pending===0')
 attempted=[m for m in state()['messages'] if m['text']=='inactive-during-compose fixture']
 assert not attempted,attempted
 assert form.is_visible() and form.locator('textarea').input_value()=='inactive-during-compose fixture'
 assert not form.locator('[data-cm-remove]').count()
 assert form.get_by_role('button',name='Send in app').is_disabled()
 form.locator('[name=recipientSearch]').fill('Eli')
 form.locator('[data-cm-token="person:d2"]').click()
 form.get_by_role('button',name='Send in app').click();sender.wait_for_function('pending===0')
 retry=[m for m in state()['messages'] if m['text']=='inactive-during-compose fixture']
 assert len(retry)==1 and retry[0]['to']=='d2',retry
 print('PASS no delivery when the sole selected participant was deactivated in another session immediately before sending.')
