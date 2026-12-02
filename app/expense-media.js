const expensePracticePhotos = new Map();

const expenseSelectedPhotos=new WeakMap();
const expensePhotoAttempts=new WeakMap();
const expenseMaxPhotos=8;

function expensePhotoFields(){
  const formats='image/jpeg,image/png,image/webp,image/heic,image/heif';
  return '<fieldset class="op-assignment-fields"><legend>Receipt photos</legend>'+
    field('Take a photo','<input type="file" name="receiptCamera" accept="image/*" capture="environment" onchange="expenseChoosePhoto(this)">')+
    field('Choose photos','<input type="file" multiple name="receiptLibrary" accept="'+formats+'" onchange="expenseChoosePhoto(this)">')+
    '<p class="muted">Add up to eight photos per claim.</p><ul data-selected-receipts aria-live="polite"></ul></fieldset>';
}

function expenseChoosePhoto(input){
  const form=input.form, current=expenseSelectedPhotos.get(form)||[], chosen=Array.from(input.files);
  input.value='';
  if(current.length+chosen.length>expenseMaxPhotos)return toast('A claim can hold up to eight photos.');
  if(chosen.some(file=>file.size>32*1024*1024))return toast('Choose photos of 32 MB or less each.');
  expenseSelectedPhotos.set(form,[...current,...chosen]);
  expenseRenderSelectedPhotos(form);
}

function expenseRenderSelectedPhotos(form){
  form.querySelector('[data-selected-receipts]').innerHTML=expensePhotoFile(form).map((file,index)=>
    '<li>'+e(file.name||'Camera photo')+' <button type="button" class="linkbtn" aria-label="Remove photo '+(index+1)+'" onclick="expenseRemovePhoto(this.form,'+index+')">Remove</button></li>').join('');
}

function expenseRemovePhoto(form,index){
  const files=expensePhotoFile(form);
  files.splice(index,1);
  expenseSelectedPhotos.set(form,files);
  expenseRenderSelectedPhotos(form);
}

function expensePhotoFile(form){return [...(expenseSelectedPhotos.get(form)||[])];}

function expensePhotoItems(receipt){
  if(Array.isArray(receipt?.photos))return receipt.photos;
  return receipt?.photo?[receipt.photo]:[];
}

// Normalise the uploaded image to a readable JPEG and discard camera metadata.
async function expensePreparePhoto(file){
  if(!file?.size||file.size>32*1024*1024)throw Error('Choose a receipt photo up to 32 MB.');
  if(!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)&&
    !(file.type===''&&/\.(jpe?g|png|webp|hei[cf])$/i.test(file.name)))throw Error('Choose a receipt photo in a supported image format.');
  const image=new Image(), url=URL.createObjectURL(file);
  try{
    image.src=url;
    try{await image.decode();}catch{throw Error('This photo could not be opened. Try a JPEG or PNG.');}
    const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d',{alpha:false});
    if(!context)throw Error('The photo could not be prepared. Try a smaller image.');
    context.fillStyle='#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const photo=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.87));
    if(!photo||photo.size>6*1024*1024)throw Error('The photo could not be prepared. Try a smaller image.');
    return photo;
  }finally{URL.revokeObjectURL(url);}
}

function expensePhotoPreview(claim){
  const photos=expensePhotoItems(claim.receipt);
  return photos.map((photo,index)=>{
    const src=expensePracticePhotos.get(photo.id)||(remote?'/api/expense-receipt?claim='+encodeURIComponent(claim.id)+'&id='+encodeURIComponent(photo.id):'');
    const description='Receipt photo '+(index+1)+' of '+photos.length;
    return src?'<figure><img loading="lazy" alt="'+description+'" src="'+e(src)+'" style="display:block;max-width:100%;height:auto"><figcaption>'+description+'</figcaption></figure>':
      '<p class="muted">The practice photo was available in its original session.</p>';
  }).join('');
}

function expenseApplyClaim(claim){
  const index=S.expenses.findIndex(item=>item.id===claim.id);
  if(index<0)S.expenses.push(claim);
  else S.expenses[index]=claim;
}

async function expenseSaveWithPhoto(claim,selection){
  const files=Array.isArray(selection)?selection:[selection];
  const original=S.expenses.find(item=>item.id===claim.id);
  const originalValue=JSON.stringify(original);
  const actor=personId;
  if(!files.length)throw Error('Choose at least one receipt photo.');
  const previous=expensePhotoItems(original?.receipt);
  if(previous.length+files.length>expenseMaxPhotos)throw Error('A claim can hold up to eight photos including its existing receipts.');
  const photos=[];
  let total=previous.reduce((sum,p)=>sum+(p.bytes||0),0);
  for(const file of files){
    const photo=await expensePreparePhoto(file);
    total+=photo.size;
    if(total>24*1024*1024)throw Error('Choose smaller photos. A claim can hold 24 MB after compression.');
    photos.push(photo);
  }
  if(actor!==personId||JSON.stringify(S.expenses.find(item=>item.id===claim.id))!==originalValue){
    throw Error('This claim changed. Reopen it before saving.');
  }
  if(!remote){
    if(typeof tourPort!=='function')throw Error('Reconnect to the hosted workspace to save a receipt photo.');
    const added=photos.map(photo=>{const id=uid();expensePracticePhotos.set(id,URL.createObjectURL(photo));return {id,bytes:photo.size};});
    const combined=[...previous,...added];
    expenseApplyClaim({...claim,receipt:{...claim.receipt,photos:combined,photo:combined[0]}});
    persist('Receipt submitted');
    return;
  }
  const priorAttempt=expensePhotoAttempts.get(files[0]);
  const repeat=priorAttempt?.claimId===claim.id&&priorAttempt.files.length===files.length&&files.every((f,i)=>priorAttempt.files[i]===f);
  const attempt=repeat?priorAttempt.id:crypto.randomUUID();
  expensePhotoAttempts.set(files[0],{id:attempt,claimId:claim.id,files});
  const save=async()=>{
    if(conflicted||actor!==personId||JSON.stringify(S.expenses.find(item=>item.id===claim.id))!==originalValue){
      throw Error('This claim changed. Reopen it before saving.');
    }
    const data=new FormData();
    data.set('claim',JSON.stringify(claim));
    data.set('version',String(rev));
    data.set('attempt',attempt);
    data.set('existing',original?'yes':'no');
    for(const photo of photos)data.append('photo',photo,'receipt.jpg');
    let response;
    try{response=await fetch('/api/expense-receipt',{method:'POST',body:data});}
    catch{response=await fetch('/api/expense-receipt',{method:'POST',body:data});}
    const result=await response.json();
    if(response.status===409&&validState(result.state)){
      S=result.state;rev=result.version;cacheState(S);render();
      throw Error('The workspace changed. Review the claim before retrying.');
    }
    if(!response.ok||!validState(result.state))throw Error('The receipt could not be saved. Reopen the claim and try again.');
    // A queued whole-workspace save captured its snapshot before these photos
    // existed. Its stale version must trigger the normal conflict refresh.
    if(pending===1)rev=result.version;
    const saved=result.state.expenses.find(row=>row.id===claim.id);
    expenseApplyClaim(saved);
    cacheState(S);render();labelSave('Saved to shared demo');
  };
  pending++;
  const upload=saving.then(save);
  saving=upload.catch(()=>{});
  try{await upload;}finally{pending--;}
}
