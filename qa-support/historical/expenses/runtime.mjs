import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {webcrypto,randomUUID} from 'node:crypto';
import {resolveObjectURL} from 'node:buffer';
import {DatabaseSync} from 'node:sqlite';
export const root=process.env.MT_APP_ROOT || process.cwd();
const require=createRequire(import.meta.url);
const {createCanvas,loadImage}=require('@napi-rs/canvas');
export async function receiptFixture(label='Practice receipt') {
  const paper=createCanvas(560,300), g=paper.getContext('2d');
  g.fillStyle='#fff';g.fillRect(0,0,paper.width,paper.height);g.font='24px sans-serif';g.fillStyle='#111';
  g.fillText(label,20,55);g.fillText('TEST ONLY      AUD 15.65',20,110);
  return new File([await paper.encode('png')],'fictional-receipt.png',{type:'image/png'});
}
class DecodedImage {
  async decode(){const img=await loadImage(Buffer.from(await resolveObjectURL(this.src).arrayBuffer()));this.source=img;this.naturalWidth=img.width;this.naturalHeight=img.height;}
}
function canvasShim(){
  const canvas=createCanvas(1,1),g=canvas.getContext('2d');
  const wrapper={getContext:()=>({set fillStyle(v){g.fillStyle=v},fillRect:(...a)=>g.fillRect(...a),drawImage:(image,...a)=>g.drawImage(image.source,...a)}),async toBlob(callback,format,quality){callback(new Blob([await canvas.encode('jpeg',Math.round(quality*100))],{type:format}));}};
  for(const k of ['width','height'])Object.defineProperty(wrapper,k,{get:()=>canvas[k],set:x=>canvas[k]=x});return wrapper;
}
export const ui={title:'',html:'',message:'',open:false};
class BrowserFormData extends FormData{constructor(form){super();if(form)for(const [key,value]of Object.entries(form.fields))this.set(key,value);}}
export function form(fields={},file=null){
  const elements=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,{name:k,value:v}]));
  for(const name of ['receiptCamera','receiptLibrary'])elements[name]={name,files:name==='receiptLibrary'&&file?[file]:[]};
  const button={disabled:false,textContent:'Submit'};
  return {dataset:{},name:'',fields,elements,button,isConnected:true,checkValidity:()=>true,reportValidity:()=>true,
    querySelector(q){if(q.includes('submit'))return button;if(q.includes('data-selected-receipts'))return this.selectedList||(this.selectedList={innerHTML:''});if(q.includes('data-demo-bank'))return {};return null;},
    querySelectorAll:()=>[],reset(){},closest(){return this;}};
}
function storage(){const values=new Map();return{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}}
function dom(){
  const dialogue={get open(){return ui.open},close(){ui.open=false},querySelector:()=>({focus(){}}),innerHTML:''};
  return {createElement:tag=>tag==='canvas'?canvasShim():{},querySelector:q=>q==='#dlg'?dialogue:q==='#dlg form'?ui.form:null,
    querySelectorAll:()=>[],getElementById:()=>null,addEventListener(){},documentElement:{dataset:{}}};
}
export function startRuntime({practice=true,transport=undefined}={}){
  const q={URL,URLSearchParams,MessageChannel,FormData:BrowserFormData,Blob,File,Image:DecodedImage,TextDecoder,TextEncoder,JSON,Date,Number,Uint8Array,ArrayBuffer,Buffer,
    Uint16Array,Uint32Array,DataView,structuredClone,Map,Set,crypto:webcrypto,setTimeout,clearTimeout,setInterval:()=>0,clearInterval:()=>{},console,fetch:transport||(()=>{throw Error('unexpected real network')}),globalThis:undefined,
    navigator:{},location:{protocol:'https:',origin:'https://fixture.invalid',pathname:practice?'/tour':'/',href:'https://fixture.invalid/'},document:dom(),addEventListener(){},
    makeForm:form,localStorage:storage(),sessionStorage:storage(),scrollTo(){},ui};
  if(practice)q.tourPort=()=>{};
  q.globalThis=q;q.window=q;q.window.top=practice?{}:q;q.window.self=q;q.window.parent=q.window.top;
  const v=vm.createContext(q);
  const html=fs.readFileSync(root+'/public/fieldbook.html','utf8');
  const match=html.match(/<script>([\s\S]+)\nboot\(\);<\/script>/);
  if(!match)throw Error('Fieldbook bundle extraction failed.');
  vm.runInContext(match[1],v);
  vm.runInContext(`dialog=(title,html)=>{ui.title=title;ui.html=html;ui.open=true;ui.form=makeForm();ui.form.dataset.opId=(html.match(/data-op-id="([^"]*)"/)||[])[1]||'';};closeDialog=()=>{ui.open=false;if(ui.form)ui.form.isConnected=false};toast=t=>{ui.message=String(t)};
render=()=>{};labelSave=()=>{};remote=${!practice};loaded=true;ui.message='';`,v);
  return {ui,ctx:q,run:code=>vm.runInContext(code,v),call:(n,...args)=>q[n](...args),setPerson:id=>{q._id=id;vm.runInContext('personId=_id;role=S.people.find(p=>p.id===_id).role;',v);},state:()=>vm.runInContext('S',v),form};
}
