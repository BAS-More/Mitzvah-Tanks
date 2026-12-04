import {execFileSync} from 'node:child_process';
import {reviewChecklist} from './checklist.mjs';
import {phoneReview} from './phone-review.mjs';
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const read=(path)=>readFile(path,'utf8');
const zipLicense=await read('node_modules/fflate/LICENSE');
const zipRuntime=await read('node_modules/fflate/umd/index.js');
const modules=['assets/qr','assets/melbourne-map','seed','core','dispatch','roster','driver','crew','equipment','sos','visitor-templates','follow-up-export','reimbursement-profile','expense-media','crew-messages','ops','position-settings','role-home','mobile-install'];
const js=['/* fflate\n'+zipLicense+'\n*/',zipRuntime,...await Promise.all(modules.map(n=>read('app/'+n+'.js')))].join('\n;\n').replace(/<\/script/gi,'<\\/script');
const arch=await read('app/architecture.html');
const logo=(await readFile('app/assets/mitzva-tanks-office.webp')).toString('base64');
const css=(await Promise.all(['app/layout.css','app/dispatch.css','app/appearance.css'].map(read))).join('\n');
const body='<div id="root"></div><dialog id="dlg" aria-labelledby="dialog-title"><div class="modalHd"><h2 id="dialog-title" tabindex="-1"></h2><button aria-label="Close dialog" onclick="closeDialog()">Close</button></div><p class="dialogStatus" role="alert" hidden></p><div class="modalBody"></div></dialog><div id="toast" role="status" aria-live="polite" class="toast" hidden></div>';
const head='<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#122541"><meta name="robots" content="noindex,nofollow"><title>Mitzvah Tank Melbourne</title>';
const meta='<link rel="manifest" href="/manifest.json" crossorigin="use-credentials"><link rel="apple-touch-icon" href="/icon-192.png"><link rel="icon" href="/icon-192.png">';
const reviewLinks='<template id="hosted-review"><section class="panel"><h2>Review the prototype</h2><div class="actions"><a class="secondary" href="/tour">Guided walkthrough</a><a class="secondary" href="/checklist">Build checklist</a></div></section></template>';
function workspaceHTML(hosted) {
  return head+(hosted?meta:'')+'<style>'+css+'</style></head><body>'+body+(hosted?reviewLinks:'')+'<template id="fieldbook-logo"><img alt="" width="56" height="56" src="data:image/webp;base64,'+logo+'"></template><template id="architecture">'+arch+'</template><script>'+js+'\nboot();</script></body></html>';
}
const html=workspaceHTML(true);
const portable=workspaceHTML(false);
await mkdir('public',{recursive:true});await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('public/fieldbook.html',portable);
const icons={};for(const name of ['icon-192.png','icon-512.png'])icons['/'+name]=(await readFile('app/assets/'+name)).toString('base64');
execFileSync(process.execPath,['scripts/tour/build.mjs','public/fieldbook.html','scripts/tour/steps.json','public/tour.html']);
const checklist=reviewChecklist(await read('app/checklist.md'));
await writeFile('public/checklist.html',checklist);
const guides='\nconst TOUR='+JSON.stringify(await read('public/tour.html'))+';\nconst CHECKLIST='+JSON.stringify(checklist)+';\n';
let accountPage = await read('app/account.html');
for (const [marker, file] of [['/*__MOBILE_INSTALL__*/','mobile-install'],['/*__ACCOUNT_POSITIONS__*/','account-positions'],['/*__ACCOUNT_SIGN_IN__*/','account-sign-in'],['/*__ACCOUNT_INVITES__*/','account-invites'],['/*__ACCOUNT_RECOVERY__*/','account-recovery']]) {
  if (!accountPage.includes(marker)) throw new Error('Account page is missing '+marker);
  const source = (await read('app/'+file+'.js')).replace(/<\/script/gi,'<\\/script');
  accountPage = accountPage.replace(marker, () => source);
}
const fieldModules=['assets/qr','field-community','field-offline','field-custody','field-status','field-whatsapp','field-fleet','field-media','field-outreach','field-home'];
const fieldSource=('/* fflate\n'+zipLicense+'\n*/\n'+zipRuntime+'\n;\n'+(await Promise.all(fieldModules.map(n=>read('app/'+n+'.js')))).join('\n;\n')).replace(/<\/script/gi,'<\\/script');
accountPage=accountPage.replace('/*__FIELD_MODULES__*/',()=>fieldSource);
const offlineSource=(await read('app/field-offline.js')).replace(/<\/script/gi,'<\\/script');
const offlineHTML=(await read('app/field-offline.html')).replace('/*__FIELD_OFFLINE__*/',()=>offlineSource);
const serviceWorker=(await read('worker/sw.js')).replace('/*__OFFLINE_SHELL__*/ null',()=>JSON.stringify(offlineHTML));
const accounts = '\nconst ACCOUNT_HTML='+JSON.stringify(accountPage)+';\nconst PHONES='+JSON.stringify(await phoneReview(portable))+';\n';
const memberModules = (await Promise.all(['auth','members','positions','member-invites','community','field-roster','field-custody','field-status','field-whatsapp-relay','field-whatsapp','field-visitor','field-outreach','field-archive','field-media','field-fleet','field-jobs','backup'].map(name => read('worker/'+name+'.mjs')))).join('\n');
const worker=guides+accounts+memberModules+'\n'+await read('worker/reimbursement-profile.mjs')+'\n'+await read('worker/api.mjs')+'\nconst HTML='+JSON.stringify(html)+';\nconst PORTABLE='+JSON.stringify(portable)+';\nconst ICONS='+JSON.stringify(icons)+';\nconst MANIFEST='+JSON.stringify(await read('app/assets/manifest.json'))+';\nconst LICENSE='+JSON.stringify(await read('app/assets/QR-LICENSE.txt'))+';\n'+'const SW='+JSON.stringify(serviceWorker)+';\nconst FIELD_OFFLINE_HTML='+JSON.stringify(offlineHTML)+';\n'+await read('worker/entry.js');
await writeFile('dist/server/index.js',worker);await cp('.openai/hosting.json','dist/.openai/hosting.json');await cp('drizzle','dist/.openai/drizzle',{recursive:true});
