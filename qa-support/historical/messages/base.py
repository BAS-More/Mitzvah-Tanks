import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
build=Path(os.environ.get('MT_APP_ROOT', '.')).resolve()
class Session:
 def __init__(self):
  self.api=None
 def __enter__(self):
  self.api=sync_playwright().start()
  self.browser=self.api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--single-process','--disable-dev-shm-usage','--disable-gpu'])
  self.ctx=self.browser.new_context()
  self.page=self.ctx.new_page()
  self.page.set_default_timeout(2200)
  self.errors=[]
  self.page.on('pageerror',lambda error:self.errors.append(str(error)))
  self.ctx.route('http://**',lambda r:r.abort())
  self.ctx.route('https://**',lambda r:r.abort())
  self.page.goto((build/'public/fieldbook.html').as_uri())
  self.page.wait_for_function('loaded')
  return self
 def role(self,id):
  self.page.evaluate("id=>{choosePerson(id);go('Messages')}",id)
 def clean(self):
  self.page.evaluate('S=sampleState(); render()')
 def __exit__(self,*args):
  self.browser.close();self.api.stop()
if __name__=='__main__':
 with Session() as s:
  s.role('d1')
  print(s.page.locator('main').inner_text()[:400])
  print(s.errors)
