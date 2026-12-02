const visitorTemplates=Object.freeze({
  classic:{label:'Classic',title:'Let’s connect',intro:'',button:'Send request'},
  welcome:{label:'Warm welcome',title:'It was lovely meeting you',intro:'Tell us how you’d prefer to stay in touch.',button:'Keep in touch'},
  direct:{label:'Quick follow-up',title:'Request a follow-up',intro:'Leave your contact details and we’ll be in touch.',button:'Request a follow-up'}
});
let visitorTemplateTank='';
const vpLayouts=[['stacked','Stacked'],['split','Side by side'],['centered','Centred']];
const vpFonts=[['system','System'],['serif','Serif'],['rounded','Rounded']];
const vpStyleDefaults={layout:'stacked',font:'system',background:'#ffffff',accent:'#214fbb',logo:''};
function vpStyle(d={}) {
  const color=(value,fallback)=>/^#[a-f\d]{6}$/i.test(value||'')?value:fallback;
  const choice=(value,options,fallback)=>options.some(([id])=>id===value)?value:fallback;
  const logo=typeof d.logo==='string'&&d.logo.length<=120000&&/^data:image\/jpeg;base64,[a-z\d+/]+=*$/i.test(d.logo)?d.logo:'';
  return {layout:choice(d.layout,vpLayouts,vpStyleDefaults.layout),font:choice(d.font,vpFonts,vpStyleDefaults.font),
    background:color(d.background,vpStyleDefaults.background),accent:color(d.accent,vpStyleDefaults.accent),logo};
}
function vpOptions() {
  return [...Object.entries(visitorTemplates).map(([id,preset])=>[id,preset.label]),['custom','Custom design'],
    ...(S.visitorTemplates||[]).map(page=>[page.id,page.name])];
}
function vpTemplate(key) {
  return key==='custom'||Object.hasOwn(visitorTemplates,key)?key:'classic';
}
function vpSettings(tank) {
  const saved=(S.visitorPages||[]).find(page=>page.tank===tank);
  const template=vpTemplate(saved?.template);
  const preset=visitorTemplates[template]||visitorTemplates.classic;
  const choice=template==='custom'&&vpOptions().some(([id])=>id===saved?.choice)?saved.choice:template;
  return {choice,template,title:saved?.title||preset.title,intro:saved?.intro??preset.intro,button:saved?.button||preset.button,
    style:vpStyle(saved?.style)};
}
function vpContrast(hex) {
  const channels=hex.slice(1).match(/../g).map(part=>parseInt(part,16)/255);
  const rgb=channels.map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722>0.179?'#000000':'#ffffff';
}
function vpLayout(page,heading,body) {
  const style=page.style||vpStyleDefaults;
  const custom=page.template==='custom';
  const data=custom?' data-visitor-layout="'+style.layout+'" data-visitor-font="'+style.font+'" style="--visitor-bg:'+style.background+
    ';--visitor-ink:'+vpContrast(style.background)+';--visitor-accent:'+style.accent+';--visitor-accent-ink:'+vpContrast(style.accent)+'"':'';
  return '<div class="visitor-layout visitor-theme-'+page.template+'"'+data+'>'+heading+'<div class="visitor-body">'+body+'</div></div>';
}
function vpContent(page,inv,preview=false) {
  const logo=page.template==='custom'?page.style?.logo:'';
  return '<div class="visitor-intro">'+(logo?'<img class="visitor-logo" alt="Tank logo" src="'+e(logo)+'">':'')+
    '<'+(preview?'h3':'h1')+'>'+e(page.title)+'</'+(preview?'h3':'h1')+'>'+
    (page.intro?'<p>'+e(page.intro)+'</p>':'')+
    '<p>You met <strong>'+e(inv.bochurName)+'</strong> at <strong>'+e(inv.stop)+'</strong>.</p>'+tag(inv.how)+'</div>';
}
function vpDraft(form) {
  const d=cbData(form);
  const choice=d.template;
  return {tank:d.tank,choice,template:Object.hasOwn(visitorTemplates,choice)?choice:'custom',
    title:d.title.trim(),intro:d.intro.trim(),button:d.button.trim(),style:vpStyle({...d,logo:form.dataset.logo})};
}
function vpPreview(page) {
  const preset=visitorTemplates[page.template]||visitorTemplates.classic;
  const shown={...page,title:page.title||preset.title,button:page.button||preset.button};
  return '<div class="visitor-form">'+vpLayout(shown,
    vpContent(shown,{bochurName:'Mendel Levy',stop:'Caulfield Park',how:'Conversation'},true),
    '<label>Your name <input disabled placeholder="Name"></label><label>Email address <input disabled placeholder="Email"></label>'+
    '<p class="muted">Follow-up consent</p><button type="button" class="primary" disabled>'+e(shown.button)+'</button>')+'</div>';
}
function vpUpdate(form) {
  form.querySelector('[data-visitor-preview]').innerHTML=vpPreview(vpDraft(form));
}
function vpUsePreset(select) {
  const form=select.form;
  if(select.value!=='custom'){
    const preset=visitorTemplates[select.value]||(S.visitorTemplates||[]).find(page=>page.id===select.value)||visitorTemplates.classic;
    for(const key of ['title','intro','button'])form.elements[key].value=preset[key];
    const style=vpStyle(preset.style);
    for(const key of ['layout','font','background','accent'])form.elements[key].value=style[key];
    form.dataset.logo=style.logo;
    form.elements.logoFile.value='';
  }
  form.querySelector('[data-custom-design]').hidden=Object.hasOwn(visitorTemplates,select.value);
  vpUpdate(form);
}
async function vpLoadLogo(input) {
  const file=input.files[0];
  if(!file)return;
  const form=input.form, selected=form.elements.template.value;
  try {
    const logo=await cbPhotoPreview(file);
    if(!form.isConnected||form.elements.template.value!==selected)return;
    form.dataset.logo=vpStyle({logo}).logo;
    if(!form.dataset.logo)return toast('Choose a smaller logo image.');
    vpUpdate(form);
  }catch(error){toast(error.message||'Could not read that logo.');}
}
function vpRemoveLogo(form) {
  form.dataset.logo='';form.elements.logoFile.value='';vpUpdate(form);
}
function vpOpen(tankId=visitorTemplateTank) {
  if(role!=='admin')return;
  const tank=S.tanks.find(t=>t.id===tankId)||S.tanks[0];
  if(!tank)return toast('Add a tank before choosing its visitor page.');
  visitorTemplateTank=tank.id;
  const page=vpSettings(tank.id);
  dialog('Visitor page templates','<form class="stack" data-logo="'+e(page.style.logo)+'" oninput="vpUpdate(this)" onsubmit="event.preventDefault();vpSave(this)">'+
    field('Tank',cbSel('tank',S.tanks.map(t=>[t.id,t.name]),tank.id,'onchange="vpOpen(this.value)"'))+
    field('Template',cbSel('template',vpOptions(),page.choice,'onchange="vpUsePreset(this)"'))+
    field('Page heading',cbInput('title','text',page.title,true,'maxlength="80"'))+
    field('Welcome message (optional)','<textarea name="intro" rows="2" maxlength="240">'+e(page.intro)+'</textarea>')+
    field('Button text',cbInput('button','text',page.button,true,'maxlength="45"'))+
    '<fieldset class="handover-stock" data-custom-design '+(page.template==='custom'?'':'hidden')+'><legend>Custom design</legend>'+
    '<div class="gridform">'+field('Layout',cbSel('layout',vpLayouts,page.style.layout))+
    field('Typography',cbSel('font',vpFonts,page.style.font))+
    field('Background colour',cbInput('background','color',page.style.background))+
    field('Accent colour',cbInput('accent','color',page.style.accent))+'</div>'+
    field('Logo (optional)','<input type="file" name="logoFile" accept="image/*" onchange="vpLoadLogo(this)">')+
    '<button type="button" class="secondary" onclick="vpRemoveLogo(this.form)">Remove logo</button>'+
    field('Template name',cbInput('templateName','text','',false,'maxlength="60"'))+
    '<button type="button" class="secondary" onclick="vpSaveReusable(this.form)">Save as template</button></fieldset>'+
    '<section class="card"><h3>Visitor preview</h3><div data-visitor-preview>'+vpPreview(page)+'</div></section>'+
    '<div class="actions"><button type="submit" class="primary">Save visitor page</button></div></form>');
}
function vpValid(page) {
  return page.title&&page.button&&page.title.length<=80&&page.intro.length<=240&&page.button.length<=45;
}
function vpSaveReusable(form) {
  if(role!=='admin')return;
  const page=vpDraft(form), name=form.elements.templateName.value.trim();
  if(!vpValid(page)||!name||name.length>60)return toast('Enter a template name, page heading and button text.');
  if(vpOptions().some(([,label])=>label.toLowerCase()===name.toLowerCase()))return toast('Choose a different template name.');
  const id='visitor-'+uid();
  (S.visitorTemplates ||= []).push({id,name,template:'custom',title:page.title,intro:page.intro,button:page.button,style:page.style});
  const option=new Option(name,id,true,true);
  form.elements.template.add(option);
  form.elements.templateName.value='';
  persist('Visitor template saved · '+name);
}
function vpSave(form) {
  if(role!=='admin')return;
  const page=vpDraft(form);
  if(!S.tanks.some(t=>t.id===page.tank)||!vpValid(page))return toast('Enter a heading and button text within the character limits.');
  S.visitorPages=(S.visitorPages||[]).filter(x=>x.tank!==page.tank);
  S.visitorPages.push(page);
  cbSave('Visitor page saved for '+tankName(page.tank));
}
