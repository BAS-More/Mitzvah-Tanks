// Run against the verified synthetic licence in the private media integration fixture.
import assert from 'node:assert/strict';

export async function verifyAgencyEligibility(json,licenceId) {
  const fleet='/api/v1/field/fleet',roster='/api/v1/field/roster',requestId=()=>crypto.randomUUID();
  const change=(action,body,status=201)=>json('admin','POST',fleet,{requestId:requestId(),shiftId:'shift',action,...body},status);
  const partner=await change('partner',{type:'hire_agency',name:'Synthetic hire desk',contact:''});
  const approval={partnerId:partner.id,driverId:'driver',from:'2089-12-30',until:'2090-01-01',evidence:'Agency authorisation H-15'};
  const exceeds=await change('agencyReview',{...approval,until:'2090-02-01'},409);
  assert.equal(exceeds.error,'approved_licence_required');
  await change('agencyReview',approval);
  await change('booking',{partnerId:partner.id,from:'2089-12-30',until:'2090-01-03'});
  const shift={action:'createShift',tankId:'tank',driverId:'driver',start:'09:00',end:'14:00',pickup:'Caulfield',destination:'Carnegie',returnTo:'Caulfield'};
  assert.ok((await json('admin','POST',roster,{requestId:requestId(),...shift,date:'2090-01-01'},201)).id);
  assert.equal((await json('admin','POST',roster,{requestId:requestId(),...shift,date:'2090-01-02'},409)).error,'agency_approval_required');
  const data=await json('driver','GET',fleet+'?shiftId=shift');
  assert.deepEqual(data.reviews,[]);
  assert.ok(!JSON.stringify(data).includes(licenceId));
  console.log('PASS approved private licence, dated agency attestation, valid hire shift, expiry denial, no document leak to crew');
}
