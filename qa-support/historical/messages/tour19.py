from activebase import session
from playwright.sync_api import expect
with session() as (p,new,state,errors):
 p.goto(p.url.split('#')[0].rstrip('/')+'/tour')
 p.wait_for_function("typeof ready!=='undefined' && ready")
 steps=p.locator('#lessons').text_content()
 import json
 steps=json.loads(steps)
 assert len(steps)==19
 f=p.frames[-1]
 for i,step in enumerate(steps):
  p.locator('#pick').select_option(str(i))
  f.wait_for_function("([r,t])=>personId===r && tab===t",arg=[step['role'],step['page']])
  assert not p.locator('#error').is_visible()
  role={'a1':'Admin','a2':'Organiser','a3':'Organiser'}.get(step['role'],'Driver' if step['role'].startswith('d') else 'Bochur')
  assert p.locator('#identity').inner_text().startswith(role),p.locator('#identity').inner_text()
  assert p.locator('#title').inner_text()==step['title']
  if i==0:
   tile=f.locator('main').get_by_role('button',name=__import__('re').compile('Tanks in fleet',__import__('re').I));assert tile.count(),f.locator('main').inner_text()[:400]
 assert not errors,errors
 print('PASS all 19 existing tour steps reached their original intended role and actual tab after landing page changes, and first fleet action remains reachable.')
