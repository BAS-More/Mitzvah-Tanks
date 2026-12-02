import os
from contextlib import contextmanager
from pathlib import Path
import subprocess,json,urllib.request
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parent
@contextmanager
def session():
 server=subprocess.Popen(['node',str(root/'server.mjs')],stdout=subprocess.PIPE,text=True)
 try:
  url=server.stdout.readline().strip()
  def state(): return json.load(urllib.request.urlopen(url+'/api/demo'))['state']
  with sync_playwright() as api:
   errors=[];b=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
   def client(role,small=False):
    c=b.new_context(viewport={'width':390 if small else 1230,'height':844},is_mobile=small,has_touch=small,device_scale_factor=2 if small else 1)
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url+'/') else r.abort())
    page=c.new_page();page.set_default_timeout(2500);page.on('pageerror',lambda x:errors.append(str(x)));page.goto(url);page.wait_for_function('loaded && remote')
    page.evaluate("id=>{choosePerson(id);go('Messages')}",role)
    return page
   p=client('d1')
   p.evaluate("""S.people.push({id:'inactive-fixture',name:'Inactive Fixture',role:'driver',active:false,approved:true},{id:'archived-fixture',name:'Archived Fixture',role:'bochur',archived:true,approved:true},{id:'active-fixture',name:'New Volunteer',role:'bochur',active:true,approved:true});S.shifts[0].crew.push('inactive-fixture','archived-fixture','active-fixture');persist()""")
   p.wait_for_function('pending===0')
   yield p,client,state,errors
   b.close()
 finally:server.terminate();server.wait(2)
