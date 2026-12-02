// The existing reusable inventory records remain readable in saved workspaces.
let equipmentTankId='';
function cbEquipmentFor(tank) {
  return (S.stock||[]).filter(item=>item.tank===tank&&item.reusable);
}
function eqManager() { return rosterScope('Equipment'); }
function eqShiftAccess(shift) {
  return eqManager() || (['driver','bochur'].includes(role)&&rosterMember(shift,personId));
}
function eqStocktakeAccess(shift) {
  return cbStockManager() || (['driver','bochur'].includes(role)&&rosterMember(shift,personId));
}
function eqPickTank(id) { equipmentTankId=id; render(); }
function viewEquipment() {
  if(!eqManager())return empty('Equipment is managed by the organiser and equipment assistants.');
  const tank = S.tanks.find(t=>t.id===equipmentTankId)||S.tanks[0];
  if(!tank)return empty('Add a tank before setting up its equipment inventory.');
  const items=cbEquipmentFor(tank.id);
  const shifts=S.shifts.filter(s=>s.tank===tank.id);
  return '<section class="panel stack"><div class="sectionhead"><div><h2>Equipment inventory</h2><p class="muted">Manage the reusable gear for each tank.</p></div>'+
    cbBtn('Add equipment','eqEdit',[tank.id],'primary')+'</div>'+
    cbField('Tank',cbSel('tank',S.tanks.map(t=>[t.id,t.name]),tank.id,'onchange="eqPickTank(this.value)"'))+
    (items.length?items.map(item=>'<div class="row"><div><strong>'+e(item.name)+'</strong><p class="muted">'+e(item.qty)+' '+e(item.unit)+'</p></div>'+
      cbBtn('Edit equipment','eqEdit',[tank.id,item.id])+'</div>').join(''):empty('No equipment assigned to this tank.'))+
    '</section><section class="panel stack"><h2>Shift equipment checklists</h2>'+
    (shifts.length?shifts.map(s=>'<div class="row"><span>'+e(rosterDay(s.date,true)+' · '+s.start+'–'+s.end)+'</span>'+
      cbBtn('Equipment checklist','eqChecklist',[s.id])+'</div>').join(''):empty('No shifts scheduled for this tank.'))+'</section>';
}
function eqEdit(tank,id) {
  if(!eqManager()||!S.tanks.some(t=>t.id===tank))return;
  const item=cbEquipmentFor(tank).find(row=>row.id===id);
  if(id&&!item)return;
  dialog(item?'Edit equipment':'Add equipment',cbForm('eqSave',
    cbHidden('tank',tank)+cbHidden('id',id||'')+
    cbField('Item name',cbInput('name','text',item?.name||'',true,'maxlength="55"'))+
    cbField('Unit, e.g. speakers or pairs',cbInput('unit','text',item?.unit||'',true,'maxlength="24"'))+
    cbField('Quantity per shift',cbInput('qty','number',item?.qty??1,true,'min="0" step="1"')),'Save equipment'));
}
function eqSave(form) {
  if(!eqManager())return;
  const d=cbData(form), name=d.name.trim(), unit=d.unit.trim(), qty=cbQty(d.qty);
  if(!S.tanks.some(t=>t.id===d.tank)||!name||!unit||qty===null)return toast('Enter an equipment name, unit and whole-number quantity.');
  const items=cbEquipmentFor(d.tank), item=items.find(row=>row.id===d.id);
  if(d.id&&!item)return;
  if(items.some(row=>row.id!==d.id&&row.name.toLowerCase()===name.toLowerCase()))return toast('This tank already has equipment with that name.');
  if(item)Object.assign(item,{name,unit,qty});
  else S.stock.push({id:cbId(),tank:d.tank,name,unit,qty,min:0,reusable:true});
  cbSave(name+' equipment saved for '+tankName(d.tank));
}
function eqRows(shift) {
  return shift.equipmentChecklist?.items||cbEquipmentFor(shift.tank)
    .filter(item=>item.qty>0)
    .map(({id,name,qty,unit})=>({id,name,qty,unit}));
}
function eqChecklist(id) {
  const shift=rosterShift(id);
  if(!shift||!eqShiftAccess(shift))return;
  const items=eqRows(shift);
  if(!items.length){dialog('Equipment checklist',empty('No equipment has been assigned to this tank.'));return;}
  const rows=items.map((item,index)=>'<fieldset class="handover-stock"><legend>'+e(item.name+' · '+item.qty+' '+item.unit)+'</legend>'+
    '<label><input type="checkbox" name="setup:'+index+'" '+(item.setup?'checked':'')+'> Set up</label>'+
    '<label><input type="checkbox" name="pack:'+index+'" '+(item.packed?'checked':'')+'> Packed down</label></fieldset>').join('');
  dvForm('Equipment checklist · '+tankName(shift.tank),'eqSaveChecklist',cbHidden('shift',id)+
    '<p class="muted">'+e(rosterDay(shift.date,true)+' · '+shift.start+'–'+shift.end)+'</p>'+rows,'Save checklist');
}
function eqSaveChecklist(form) {
  const data=new FormData(form), shift=rosterShift(data.get('shift'));
  if(!shift||!eqShiftAccess(shift))return;
  const items=eqRows(shift).map((item,index)=>({...item,setup:data.has('setup:'+index),packed:data.has('pack:'+index)}));
  if(items.some(item=>item.packed&&!item.setup))return toast('Confirm setup before marking an item packed down.');
  shift.equipmentChecklist={items,at:cbStamp(),by:personId};
  cbSave('Equipment checklist saved for '+tankName(shift.tank));
}
function eqStocktake(id) {
  const shift=rosterShift(id);
  if(!shift||!eqStocktakeAccess(shift))return;
  if(!cbStockFor(shift.tank).length){dialog('Shift stocktake',empty('No consumables have been added to this tank.'));return;}
  const previous=shift.stocktake;
  const last=previous?'<p class="muted">Last counted by '+e(personName(previous.by))+' · '+e(cbWhen(previous.at))+'</p>':'';
  dvForm('Shift stocktake · '+tankName(shift.tank),'eqSaveStocktake',
    cbHidden('shift',id)+last+dvStocktake({tank:shift.tank}),'Confirm shift stocktake');
}
function eqSaveStocktake(form) {
  const data=new FormData(form), shift=rosterShift(data.get('shift'));
  if(!shift||!eqStocktakeAccess(shift))return;
  const stock=cbStockFor(shift.tank);
  const counts=stock.map(item=>{
    const value=data.get('stock:'+item.id);
    return typeof value==='string'&&value.trim()!==''?cbQty(value):null;
  });
  if(!stock.length||!data.has('confirmedStock')||counts.includes(null))return toast('Count and confirm all consumables on board.');
  shift.stocktake={at:cbStamp(),by:personId,items:stock.map((item,index)=>({
    id:item.id,name:item.name,unit:item.unit,expected:Number(item.qty),actual:counts[index]
  }))};
  stock.forEach((item,index)=>cbRecordCount(item,counts[index],'Between shifts'));
  cbSave('Shift stocktake recorded for '+tankName(shift.tank));
}
