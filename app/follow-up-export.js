const fxFormats=[
  ['xlsx','Excel (.xlsx)','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pdf','PDF (.pdf)','application/pdf'],
  ['docx','Word (.docx)','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
];
const fxOffice='http://schemas.openxmlformats.org/officeDocument/2006';
const fxPackage='http://schemas.openxmlformats.org/package/2006';
const fxDocumentTitle='Mitzvah Tank · Visitor follow-up';

function fxContact(id) {
  return (S.contacts||[]).find(c=>c.id===id&&(role==='admin'||c.owner===personId));
}
function fxFields(contact) {
  return [
    ['Name',contact.name],['Preferred contact',contact.channel],['Contact details',contact.contact],
    ['Status',contact.status],['Assigned to',personName(contact.owner)],['Tank',tankName(contact.tank)],
    ['Met with',personName(contact.bochur)],['Meeting place',contact.stop],['Activity',contact.how],
    ['Follow-up request',contact.request],['Visitor’s note',contact.about],
    ['Follow-up consent',contact.consent?'Given':'Not recorded'],
    ['Received',contact.createdAt?cbWhen(contact.createdAt)+' Melbourne time':''],
    ['Updated',contact.updatedAt?cbWhen(contact.updatedAt)+' Melbourne time':'']
  ].filter(([,value])=>value);
}
function fxXml(value) {
  return Array.from(String(value??'')).filter(char=>{
    const n=char.codePointAt(0);
    return n===9||n===10||n===13||(n>=32&&n<=0xD7FF)||(n>=0xE000&&n<=0xFFFD)||n>=0x10000;
  }).join('').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[s]));
}
function fxZip(files,rootPath,mainType) {
  const overrides=Object.entries(mainType).map(([path,type])=>'<Override PartName="/'+path+'" ContentType="'+type+'"/>').join('');
  const relationships='<Relationships xmlns="'+fxPackage+'/relationships"><Relationship Id="rId1" Type="'+fxOffice+'/relationships/officeDocument" Target="'+rootPath+'"/></Relationships>';
  const contents='<Types xmlns="'+fxPackage+'/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+overrides+'</Types>';
  return fflate.zipSync(Object.fromEntries(Object.entries({
    ...files,'[Content_Types].xml':contents,'_rels/.rels':relationships
  }).map(([path,body])=>[path,fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?>'+body)])));
}
function fxExcel(fields) {
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rows=[['Field','Value'],...fields].map((row,index)=>{
    const n=index+1;
    const cells=row.map((value,col)=>'<c r="'+String.fromCharCode(65+col)+n+'" t="inlineStr" s="'+(index===0?'1':'2')+'"><is><t xml:space="preserve">'+fxXml(value)+'</t></is></c>');
    return '<row r="'+n+'">'+cells.join('')+'</row>';
  }).join('');
  return fxZip({
    'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+fxOffice+'/relationships"><sheets><sheet name="Follow-up" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+fxPackage+'/relationships"><Relationship Id="rId1" Type="'+fxOffice+'/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+fxOffice+'/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+ns+'"><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="78" customWidth="1"/></cols><sheetData>'+rows+'</sheetData></worksheet>',
    'xl/styles.xml':'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  },'xl/workbook.xml',{
    'xl/workbook.xml':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
    'xl/worksheets/sheet1.xml':'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
    'xl/styles.xml':'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'
  });
}
function fxWord(fields) {
  const run=value=>String(value).split(/\r?\n/).map(s=>'<w:t xml:space="preserve">'+fxXml(s)+'</w:t>').join('<w:br/>');
  const rows=fields.map(([label,value])=>'<w:p><w:r><w:rPr><w:b/></w:rPr>'+run(label+'  ')+'</w:r><w:r>'+run(value)+'</w:r></w:p>').join('');
  const heading='<w:p><w:r><w:rPr><w:b/><w:sz w:val="34"/></w:rPr>'+run(fxDocumentTitle)+'</w:r></w:p>';
  return fxZip({'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+heading+rows+
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>'
  },'word/document.xml',{'word/document.xml':'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'});
}
function fxLines(text,ctx,width) {
  return String(text).split(/\r?\n/).flatMap(paragraph=>{
    let line='';
    const lines=[];
    for(const word of paragraph.split(/\s+/)){
      const next=line?line+' '+word:word;
      if(ctx.measureText(next).width<=width){line=next;continue;}
      if(line)lines.push(line);
      line='';
      for(const char of word){
        if(line&&ctx.measureText(line+char).width>width){lines.push(line);line='';}
        line+=char;
      }
    }
    lines.push(line);
    return lines;
  });
}
function fxPdfPages(fields) {
  const canvas=document.createElement('canvas');
  canvas.width=1190;canvas.height=1684;
  const ctx=canvas.getContext('2d'), pages=[];
  let y;
  function start() {
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1190,1684);
    ctx.fillStyle='#142741';ctx.font='bold 44px system-ui';
    ctx.fillText(fxDocumentTitle,76,104);
    ctx.fillStyle='#214fbb';ctx.fillRect(76,126,1038,3);
    y=181;
  }
  function finish() {
    const jpeg=canvas.toDataURL('image/jpeg',0.9).split(',')[1];
    pages.push(Uint8Array.from(atob(jpeg),char=>char.charCodeAt(0)));
  }
  start();
  for(const [label,value] of fields){
    if(y>1480){finish();start();}
    ctx.fillStyle='#142741';ctx.font='bold 26px system-ui';
    ctx.fillText(label,76,y);y+=43;
    ctx.font='27px system-ui';
    for(const line of fxLines(value,ctx,1038)){
      if(y>1570){finish();start();ctx.fillStyle='#142741';ctx.font='27px system-ui';}
      ctx.fillText(line,76,y);y+=38;
    }
    y+=24;
  }
  finish();
  return pages;
}
function fxPdf(fields) {
  const pages=fxPdfPages(fields),encoder=new TextEncoder(),parts=[],offsets=[0];
  let size=0;
  const write=value=>{const part=typeof value==='string'?encoder.encode(value):value;parts.push(part);size+=part.byteLength;};
  const object=(id,value,stream)=>{
    offsets[id]=size;write(id+' 0 obj\n'+value+'\n');
    if(stream){write('stream\n');write(stream);write('\nendstream\n');}
    write('endobj\n');
  };
  write('%PDF-1.4\n%ÿÿÿÿ\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
  pages.forEach((page,index)=>{
    const id=3+index*3,content=encoder.encode('q 595 0 0 842 0 0 cm /PageImage Do Q');
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /PageImage '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
    object(id+1,'<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+page.byteLength+' >>',page);
    object(id+2,'<< /Length '+content.byteLength+' >>',content);
  });
  const xref=size;
  write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join(''));
  write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return parts;
}
function fxOpen(id) {
  if(!fxContact(id))return;
  dialog('Export or share follow-up','<form class="stack" onsubmit="event.preventDefault();fxAction(this,\'download\')">'+
    cbHidden('contactId',id)+field('File format',cbSel('format',fxFormats,'pdf'))+
    '<p class="muted">The file includes the visitor’s contact details. Choose a recipient who is handling this follow-up.</p>'+
    '<div class="actions"><button type="button" class="primary" onclick="fxAction(this.form,\'share\')">Share file</button>'+
    '<button type="submit" class="secondary">Download file</button></div></form>');
}
function fxDownload(file) {
  const url=URL.createObjectURL(file),anchor=document.createElement('a');
  anchor.href=url;anchor.download=file.name;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
async function fxAction(form,mode) {
  const contact=fxContact(form.elements.contactId.value);
  const format=fxFormats.find(([id])=>id===form.elements.format.value);
  if(!contact||!format||form.dataset.sharing)return;
  const [ext,,type]=format;
  let file;
  try {
    const data=fxFields(contact);
    const parts=ext==='pdf'?fxPdf(data):[ext==='xlsx'?fxExcel(data):fxWord(data)];
    file=new File(parts,'mitzvah-tank-follow-up.'+ext,{type});
  }catch{return toast('Could not prepare the export. Please try again.');}
  if(mode==='download'){fxDownload(file);return toast('Download ready.');}
  const share={title:'Mitzvah Tank follow-up',files:[file]};
  if(typeof navigator.share!=='function'||typeof navigator.canShare!=='function'||!navigator.canShare(share)){
    fxDownload(file);return toast('File sharing isn’t available in this browser. Attach the downloaded file in your chosen app.');
  }
  form.dataset.sharing='true';
  try { await navigator.share(share); }
  catch(error){if(error.name!=='AbortError')toast('Sharing is unavailable. Choose Download file and attach it in your chosen app.');}
  finally { delete form.dataset.sharing; }
}
