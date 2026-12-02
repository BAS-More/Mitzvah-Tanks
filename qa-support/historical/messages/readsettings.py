from activebase import session
with session() as (p,client,state,errors):
 p.locator('#persona').select_option('a1');p.get_by_role('button',name='Settings',exact=True).click()
 print(p.locator('main').inner_text()[:16000])
 print('controls',p.locator('main').locator('select,input,textarea,button').evaluate_all("x=>x.map(e=>[e.tagName,e.name||e.id||'',e.innerText.slice(0,120),e.getAttribute('onclick')])")[:33])
 print(errors)
