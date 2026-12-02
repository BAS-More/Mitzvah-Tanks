import os
from harness import server,fixture
from playwright.sync_api import sync_playwright
with server({'FIELD_INITIAL_ADMIN_ID':'fixture-owner'}) as (url,req),sync_playwright() as api:
 browser=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'])
 ctx=browser.new_context()
 page=ctx.new_page()
 # Enter the real origin on a document that does not register a service worker, so we can seed the previous release’s cache before installing the new worker.
 page.goto(url+'/fixture-empty')
 page.evaluate("""async()=>{const c=await caches.open('fieldbook-sample-shell-v1');await c.put('/',new Response('stale fictitious demo shell marker'))}""")
 page.goto(url+'/');page.evaluate("async()=>{const r=await navigator.serviceWorker.ready;await r.update()}")
 page.wait_for_function("navigator.serviceWorker.controller!==null")
 present=page.evaluate("()=>caches.keys()")
 assert 'fieldbook-sample-shell-v1' not in present,present
 ctx.set_offline(True)
 try:page.goto(url+'/')
 except Exception:pass
 assert 'stale fictitious demo shell marker' not in page.locator('body').inner_text()
 print('PASS previously cached practice root cleared on service worker activation and absent on offline navigation.')
 browser.close()
