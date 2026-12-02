import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parent;out=Path(os.environ.get('MT_SCREENSHOTS', 'qa-screenshots'))
out.mkdir(parents=True,exist_ok=True)
server=subprocess.Popen(['node',str(root/'server.mjs')],stdout=subprocess.PIPE,text=True)
try:
 url=server.stdout.readline().strip()
 with sync_playwright() as a:
  b=a.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
  c=b.new_context(viewport={'width':390,'height':780},device_scale_factor=1,is_mobile=True,has_touch=True)
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith((url+'/', Path(os.environ.get('MT_APP_ROOT', '.')).resolve().as_uri()+'/')) else r.abort())
  p=c.new_page();p.goto(url);p.wait_for_function('loaded && remote')
  for identifier,name in [('a1','admin'),('a2','organiser'),('d1','driver'),('b1','bochur')]:
   p.locator('#persona').select_option(identifier)
   p.evaluate('window.scrollTo(0,0)')
   dims=p.evaluate('''[window.innerWidth,document.documentElement.scrollWidth, document.body.scrollWidth, document.documentElement.scrollHeight]''')
   assert dims[0]==390 and max(dims[1:3])<=391,(name,dims)
   install=p.get_by_role('button',name='Install app',exact=True);assert install.count()==1 and install.is_visible(),name
   loc=out/(name+'-home.png');p.screenshot(path=str(loc),animations='disabled');print(name,loc,dims,flush=True)
  tour=c.new_page();tour.goto(url+'/tour');tour.wait_for_function("typeof ready!=='undefined' && ready")
  f=tour.frames[-1];assert not f.get_by_role('button',name='Install app',exact=True).count()
  portable=c.new_page();portable.goto((Path(os.environ.get('MT_APP_ROOT', '.')).resolve() / 'public/fieldbook.html').as_uri());portable.wait_for_function('loaded')
  assert not portable.get_by_role('button',name='Install app',exact=True).count()
  b.close()
finally:server.terminate();server.wait(2)
