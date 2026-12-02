const {JSDOM, VirtualConsole}=require('jsdom');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=process.env.FIELD_HTML||require('node:path').join(process.env.MT_APP_ROOT || process.cwd(), 'public/fieldbook.html');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const db=require('./db.cjs');
const opened=[];
async function mainPage(options={}){
  const errors=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.stack));
  const dom=new JSDOM(fs.readFileSync(path,'utf8'),{
    url:'https://demo.fieldbook.invalid/fieldbook.html'+(options.hash||''),runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,
    beforeParse(w){w.scrollTo=()=>{};w.alert=()=>{};w.confirm=()=>true;w.fetch=async(url,init={})=>{
      if(!url.endsWith('/api/demo'))throw Error('Unexpected network URL: '+url);
      if(options.offline)throw Error('Simulated network outage');
      return db.request(url,init);
    };w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')}; if(!w.HTMLElement.prototype.scrollIntoView)w.HTMLElement.prototype.scrollIntoView=function(){};
    },
  });
  const {window:w}=dom;opened.push(w);
  const $=s=>w.document.querySelector(s), $$=s=>[...w.document.querySelectorAll(s)];
  for(let i=0;i<20;i++){if($('#persona')||$('#root form')||$('#root .footerline'))break;await sleep(25)}
  const ev=(el,k)=>el.dispatchEvent(new w.Event(k,{bubbles:true,cancelable:true}));
  const choose=(selector,value)=>{const el=$(selector);assert.ok(el,selector);el.value=value;ev(el,'change')};
  const person=id=>choose('#persona',id);
  const nav=t=>choose('.mobileNav select',t);
  const stateRead=()=>structuredClone(w.eval('S'));
  const btn=(label,scope=w.document)=>{const a=[...scope.querySelectorAll('button')].find(el=>el.textContent.trim()===label);assert.ok(a,'button '+label+' among '+[...scope.querySelectorAll('button')].map(x=>x.textContent).join('|'));a.click();return a};
  const settle=async()=>{await sleep(10);await w.eval('saving');await sleep(0);assert.deepEqual(errors,[])};
  return {w,$,$$,ev,choose,person,nav,stateRead,btn,errors,settle};
}
module.exports={mainPage,sleep,assert,path,opened,server:db.state};
