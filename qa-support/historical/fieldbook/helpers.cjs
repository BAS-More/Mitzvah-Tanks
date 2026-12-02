const assert=require('node:assert/strict');
function submit(p, data={},selector='#dlg[open] form'){const f=p.$(selector);assert.ok(f,selector);for(const [name,value] of Object.entries(data)){const el=f.elements.namedItem(name);assert.ok(el,`field ${name} in ${f.innerHTML.slice(0,350)}`);if(el.type==='checkbox')el.checked=Boolean(value);else if(el.type==='radio'){for(const i of f.querySelectorAll('input[type=radio]'))if(i.name===name)i.checked=i.value===value;}else el.value=value;}
if(!f.checkValidity()){const missing=[...f.elements].filter(el=>el.matches(':invalid')).map(x=>`${x.name||x.outerHTML} ${x.validationMessage}`);throw Error('invalid form: '+missing.join('|'));}p.ev(f,'submit');}
function nav(p,person,tab){p.person(person);p.nav(tab);}
function findBtn(p,rx,scope){return [...(scope||p.w.document).querySelectorAll('button')].find(b=>rx.test(b.textContent.trim()))}
function clickRx(p,rx,scope){const b=findBtn(p,rx,scope);assert.ok(b,'Button '+rx+'; offered '+[...(scope||p.w.document).querySelectorAll('button')].map(b=>b.textContent.trim()).join('|'));b.click();return b;}
module.exports={submit,nav,findBtn,clickRx};
