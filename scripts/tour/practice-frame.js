let tourVisitorToken='',tourSourceURL='';
const tourOriginalRender=render;
const tourOriginalInvite=cbShowInvite;
cacheState=()=>{};
function tourExitVisitor(){tourVisitorToken='';closeDialog();render();scrollTo(0,0)}
render=function(){
 if(!tourVisitorToken){tourOriginalRender();const dl=document.querySelector('.footerline a[download]');if(dl)dl.remove();return;}
 document.querySelector('#root').innerHTML='<main class="visitor">'+brand()+viewVisitor(tourVisitorToken)+'<div class="footerline"><span>Fictional visitor · practice only</span>'+uiBtn('Return to workspace','tourExitVisitor()')+'</div></main>';
};
cbOpenVisitor=function(token){closeDialog();tourVisitorToken=token;render();scrollTo(0,0)};
cbShowInvite=function(token){
 tourOriginalInvite(token);const d=document.querySelector('#dlg .modalBody');if(!d||!d.querySelector('.actions'))return;
 const caption=d.querySelector(':scope > p.muted');const block=d.querySelector(':scope > div');
 let secure=false;try{const u=new URL(tourSourceURL);if(['http:','https:'].includes(u.protocol)){u.hash='tour-visitor';block.querySelector('svg')?.remove();block.insertAdjacentHTML('afterbegin',qrImage(u.href));secure=true;}}catch{}
 if(caption)caption.textContent=secure?'Scan for a separate fictional visitor example, or choose Open visitor form to submit to this practice session.':'Choose Open visitor form to try the visitor experience in this file. A hosted tour also provides a scannable practice code.';
};
function tourSampleInvite(preferOpen=false){
 const existing=[...S.invites].reverse().find(i=>i.bochur==='b1'&&(!preferOpen||!S.contacts.some(c=>c.inviteId===i.id)));
 if(existing)return existing;
 const inv={id:uid(),shift:'s1',tank:'t1',bochur:'b1',bochurName:personName('b1'),stop:'Caulfield Park, Caulfield North VIC',how:'Conversation',createdAt:new Date().toISOString()};S.invites.push(inv);return inv;
}
function tourPrepare(roleId,page){
 if(roleId==='b3'&&page==='Roster'){
  const sampleSkills={
   b1:['Event setup','Tefillin assistance','Photography','Managing supplies','Welcoming visitors','Packing equipment'],
   b2:['Event setup','Tefillin assistance','Public speaking','Menorah kit distribution','Sound equipment','Photography','Translation']
  };
  for(const p of S.people)if(sampleSkills[p.id]&&!p.skills)p.skills=sampleSkills[p.id];
 }
 if(page==='Roster'&&['d3','b3'].includes(roleId)&&!S.shifts.some(s=>s.id==='tour-open-shift')){
  const place='St Kilda, Victoria';
  S.shifts.push({id:'tour-open-shift',tank:'t1',date:'2026-12-06',start:'10:00',end:'12:00',driver:'',crew:[],standby:[],pickup:place,destination:place,returnTo:place,status:'Scheduled'});
 }
 if(roleId==='d2'&&page==='Handovers'){
  const key=S.handovers.find(h=>h.id==='demo-keys');if(key?.phase==='pending'){key.phase='released';key.releasedAt=new Date().toISOString();return 'Daniel’s sample release is in place for this step.';}
 }
 if(roleId==='b1'&&page==='Connections'&&!S.invites.some(i=>i.bochur==='b1')){tourSampleInvite();return 'A sample invitation is available under Recent invitations.';}
 if(roleId==='a1'&&page==='Connections'&&!S.contacts.length){const i=tourSampleInvite();S.contacts.unshift({id:uid(),inviteId:i.id,bochur:i.bochur,owner:i.bochur,tank:i.tank,shift:i.shift,stop:i.stop,how:i.how,name:'Alex Example',channel:'Email',contact:'alex@example.invalid',request:'Please follow up about a future visit.',about:'Fictional tour visitor.',status:'New',consent:true,createdAt:new Date().toISOString()});return 'A fictional follow-up request is ready to review.';}
 return '';
}
function tourPort(type,details={}){parent.postMessage({type,...details},'*')}
addEventListener('message',event=>{
 if(event.source!==parent||!event.data||event.data.type!=='tour-step')return;
 const {person,page,seq,hostURL,visitor}=event.data;const p=S.people.find(x=>x.id===person);
 if(!p||!navMap[p.role].includes(page))return tourPort('tour-fault',{seq});
 tourSourceURL=typeof hostURL==='string'?hostURL:'';tourVisitorToken='';closeDialog();
 const note=tourPrepare(person,page);choosePerson(person);go(page);
 if(visitor)cbOpenVisitor(tourSampleInvite(true).id);
 tourPort('tour-view',{seq,note,identity:personName(person),page:visitor?'Visitor form':short[page],role:roleNames[p.role]});
});
S=sampleState();remote=false;loaded=true;savedLabel='Practice session · changes last until this guide closes';render();tourPort('tour-ready');
