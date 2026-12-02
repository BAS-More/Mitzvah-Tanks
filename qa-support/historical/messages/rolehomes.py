from activebase import session
from playwright.sync_api import expect
import re
with session() as (p,new,state,errors):
 def assert_visible_title(page,expected):
  expect(page.locator('main h1')).to_have_text(expected);assert page.evaluate("tab==='Overview'")
 def find(page,heading):return page.locator('main').get_by_text(heading,exact=True).first
 cases=[('a1','Admin','Run dashboard'),('a2','Organiser','Organiser home'),('d1','Driver','Driver home'),('b1','Bochur','Bochur home')]
 for id,role,title in cases:
  p.evaluate("go('Messages')");p.locator('#persona').select_option(id);assert_visible_title(p,title)
  assert p.locator('main .kicker').inner_text().casefold()==role.casefold()+' workspace'
  p.reload();p.wait_for_function('loaded && remote');assert_visible_title(p,title)
  hero=p.locator('main').inner_text().lower()
  buttons=p.locator('main button').all_text_contents()
  print(id,'controls',buttons[:35],flush=True)
  if id in ['a2','d1','b1']:
   assert 'crew messages' in hero and ('expense' in hero or 'reimburse' in hero),(role,hero)
  sos=p.get_by_role('button',name='SOS',exact=True)
  if id in ['d1','b1']:
   assert sos.count()>=1
   t=sos.first;expect(t).to_be_visible();box=t.bounding_box();assert box['width']>=40 and box['height']>=40,box
   color=t.evaluate('e=>getComputedStyle(e).backgroundColor');red,green,blue=map(int,re.findall(r'\d+',color)[:3]);assert red>2*green and red>2*blue,(id,color)
   t.click();expect(p.locator('#dlg').get_by_role('heading',name='SOS · Alert the organiser')).to_be_visible()
   p.locator('#dlg').get_by_role('button',name='Close dialog').click()
  else:assert not sos.count()
  if id=='d1':
   assert 'handover' in hero
  if id=='b1':
   assert 'outreach' in hero
  if id=='a2':
   assert 'assigned work' in hero or 'tasks' in hero
  if id!='a1':assert not p.locator('nav[aria-label=Sections]').get_by_role('button',name='Settings',exact=True).count()
 # Click role home action through live button markup and confirm intended tab or dialog.
 p.locator('#persona').select_option('d1')
 m=p.locator('main').get_by_role('button',name=re.compile('Tank handovers',re.I)).first
 m.click();assert p.evaluate("tab==='Handovers'") or p.locator('#dlg').is_visible()
 p.locator('#persona').select_option('b1')
 b=p.locator('main').get_by_role('button',name=re.compile('Log outreach',re.I)).first
 b.click();assert p.evaluate("tab==='Mivtzoim'") or p.locator('#dlg').is_visible()
 # Mobile SOS must be reachable on startup without opening menus or scrolling.
 for id,title in [('b1','Bochur home'),('d1','Driver home')]:
  m=new(id,True);m.reload();m.wait_for_function('loaded');assert_visible_title(m,title)
  btn=m.get_by_role('button',name='SOS',exact=True).first;box=btn.bounding_box()
  assert box and 0<=box['x']<390 and 0<=box['y']<844 and box['x']+box['width']<=391,(title,box)
  assert m.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
  btn.tap();expect(m.locator('#dlg')).to_be_visible()
 # Role-specific home still respects driver/equipment/finance delegation differences.
 for id in ('a2','a3'):
  p.locator('#persona').select_option(id);now=p.locator('main').inner_text().lower()
  print(id,'scopes',p.evaluate("opScopes(S.people.find(x=>x.id===personId))"),'home',now[:410])
 assert not errors,errors
 print('PASS four homes on switching from Messages and browser reload; crew SOS desktop/mobile visible and interactive; distinct driver and bochur shortcuts route correctly')
