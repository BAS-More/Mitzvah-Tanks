const {mainPage,assert,opened}=require('./harness.cjs');
(async()=>{
 const p=await mainPage(); const {w,$,$$,person,nav,settle}=p;await settle();
 assert.match($('#main').textContent,/Portable speaker running low/);console.log('PASS dashboard alerts on stock exactly at threshold');const data=p.stateRead(); const seen=new Set(); let count=0;
 for (const id of ['a1','a2','a3','d1','d2','d3','d4','b1','b2','b3']) {
  person(id);const n=data.people.find(x=>x.id===id);assert.equal($('#persona').value,id);
  const pages=$$('.mobileNav option').map(el=>el.value);assert.ok(pages.includes('Roster'));assert.ok(pages.includes('Overview'));
  for (const t of pages){nav(t);assert.ok($('#main h1')?.textContent,t);assert.equal($('.mobileNav select').value,t);assert.ok($('.page').textContent.trim().length>120,`${id} ${t} content`);assert.equal($('button[aria-current=page]').textContent,$('.mobileNav option:checked').textContent);await settle();count++;seen.add(n.role+'/'+t);}
 }
 console.log(`PASS ${count} persona/route interactions (${seen.size} distinct role/screen combinations)`);
 const q=await mainPage({offline:true});await q.settle();assert.match(q.$('#saveLabel').textContent,/device|local/i);q.person('b1');q.nav('Roster');assert.ok(q.$('#main h1'));console.log('PASS simulated shared API outage boot and local navigation');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>opened.forEach(w=>w.close()));
