import os
import asyncio,subprocess,urllib.request,json
from pathlib import Path
from playwright.async_api import async_playwright,expect
base=Path(__file__).resolve().parent
async def run(url):
 async with async_playwright() as api:
  b=await api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
  errors=[]
  async def start(id):
   c=await b.new_context();p=await c.new_page()
   await c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url+'/') else r.abort())
   p.on('pageerror',lambda e:errors.append(str(e)))
   await p.goto(url);await p.wait_for_function('loaded && remote')
   await p.evaluate("id=>{choosePerson(id);go('Messages')}",id)
   return p
  async def prepare(p,recipient,text):
   f=p.locator('.cm-compose')
   if not await f.is_visible():await p.get_by_role('button',name='New message',exact=True).click()
   await f.get_by_text('Choose individual people',exact=True).click()
   await f.locator('input[value="person:'+recipient+'"]').check()
   await f.locator('textarea').fill(text)
   return f.get_by_role('button',name='Send in app')
  a=await start('d1');c=await start('b1');recipient=await start('a2')
  send1,send2=await asyncio.gather(prepare(a,'a2','concurrent one'),prepare(c,'a2','concurrent two'))
  await asyncio.gather(send1.click(),send2.click())
  for p in (a,c):await p.wait_for_function('pending===0 && savedLabel==="Saved to shared demo"')
  read=lambda path:json.load(urllib.request.urlopen(url+path))
  data=read('/api/demo');bodies=[m['text'] for m in data['state']['messages']]
  assert bodies.count('concurrent one')==1 and bodies.count('concurrent two')==1,bodies
  assert read('/fixture-stats')['conflicts']>=1
  await recipient.bring_to_front()
  await expect(recipient.locator('.cm-thread-link')).to_have_count(2,timeout=12000)
  # Keep a new draft while another client sends; re-open fetch on reload only after verifying the text survives.
  await recipient.locator('.cm-reply textarea').fill('unsent draft text')
  send=await prepare(a,'a2','lost response fixture');await send.click()
  await a.wait_for_function('pending===0 && savedLabel==="Saved to shared demo"')
  assert read('/fixture-stats')['lost']==1
  assert [m['text'] for m in read('/api/demo')['state']['messages']].count('lost response fixture')==1
  await recipient.evaluate('refreshWorkspace()')
  assert await recipient.locator('.cm-reply textarea').input_value()=='unsent draft text'
  await recipient.reload();await recipient.wait_for_function('loaded && remote');await recipient.evaluate("go('Messages')")
  assert await recipient.locator('main').get_by_text('lost response fixture').count()>=1
  assert not errors,errors
  print('PASS compiled Worker + real SQLite + 3 independent Chromium users. Simultaneous sends preserved both despite forced version conflict; recipient inbox refreshed; lost success response produced one message; incoming change preserved unsent draft; received message survived full reload.',read('/fixture-stats'))
  await b.close()
server=subprocess.Popen(['node',str(base/'server.mjs')],stdout=subprocess.PIPE,text=True)
try:asyncio.run(run(server.stdout.readline().strip()))
finally:server.terminate();server.wait(2)
