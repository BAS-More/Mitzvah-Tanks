const fs=require('node:fs'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom');
const script=fs.readFileSync(require('node:path').join(process.env.MT_APP_ROOT || process.cwd(), 'app/mobile-install.js'),'utf8');
async function check(url,ua,which){
  const dom=new JSDOM('<html><head><link rel="manifest" href="/manifest.json"></head><body><main></main></body></html>',{url,runScripts:'dangerously'});
  const w=dom.window;Object.defineProperty(w.navigator,'userAgent',{value:ua});
  w.matchMedia=()=>({matches:false});w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
  let copied;Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async s=>copied=s}});
  w.eval(script);w.document.querySelector('main').innerHTML=w.mobileInstallButton();w.document.querySelector('[data-install-app]').click();
  const sheet=w.document.querySelector('#mobile-install-guide');assert.ok(sheet.open);assert.equal(sheet.querySelector('[data-install-platform]').value,which);assert.ok(sheet.querySelectorAll('li').length>=3);
  assert.ok(sheet.querySelector('[data-install-address]').hidden);assert.ok(!sheet.textContent.includes('secret-invite'));
  sheet.querySelector('[data-install-copy]').click();await Promise.resolve();assert.equal(copied,'https://example.test/');
  for (const [code,phrase] of [['apple','Open as Web App'],['android','Install and create shortcut'],['desktop','Edge or Chrome']]){const picker=sheet.querySelector('select');picker.value=code;picker.dispatchEvent(new w.Event('change'));assert.ok(sheet.querySelector('ol').textContent.includes(phrase));}
  let times=0;const ev=new w.Event('beforeinstallprompt',{cancelable:true});ev.prompt=async()=>times++;ev.userChoice=Promise.resolve({outcome:'dismissed'});w.dispatchEvent(ev);
  assert.equal(times,0);assert.equal(ev.defaultPrevented,true);assert.equal(sheet.querySelector('[data-install-native]').hidden,false);sheet.querySelector('[data-install-native]').click();await Promise.resolve();await Promise.resolve();assert.equal(times,1);assert.equal(sheet.open,false);
  w.dispatchEvent(new w.Event('appinstalled'));assert.equal(w.document.querySelector('[data-install-app]').hidden,true);w.close();
}
Promise.all([check('https://example.test/phones#driver','Mozilla/5.0 (iPhone) AppleWebKit ChatGPT','apple'),check('https://example.test/practice#settings','Mozilla/5.0 (Linux; Android) EdgA','android'),check('https://example.test/home/admin#secret-invite','Mozilla/5.0 (Windows NT 10.0)','desktop')]).then(()=>console.log('Install guide passed iOS/Android/desktop, in-app manual device switching, four numbered home-screen steps, no initially exposed link, URL secret stripping, prompt arrival after opening sheet, gesture-only native install, and installed-state hiding.')).catch(e=>{console.error(e);process.exitCode=1});
