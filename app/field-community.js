let fieldCommunityInfo={name:'Melbourne',timeZone:'Australia/Melbourne',currency:'AUD',locale:'en-AU',cutoff:'16:30'};
function fieldCommunityWhen(value) {
  return new Intl.DateTimeFormat(fieldCommunityInfo.locale,{timeZone:fieldCommunityInfo.timeZone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
}
const fieldCommunityReady=fetch('/api/v1/community',{credentials:'same-origin',cache:'no-store'}).then(async r=>{
  if (!r.ok) return;
  const community=await r.json();
  if (!community.name || !community.timeZone || !community.locale || !community.currency) return;
  fieldCommunityInfo=community;
  document.documentElement.lang=community.locale;
  const brand=document.querySelector('.brand small');if(brand)brand.textContent=community.name;
  document.title='Member workspace · Mitzvah Tank '+community.name;
}).catch(()=>{});

function fieldCommunityReturnPanel(shift) {
  // Roster dates are civil dates in this community. UTC is used only to obtain
  // the weekday, so the computer displaying the roster can be in another zone.
  if (!shift?.date || new Date(shift.date+'T12:00:00Z').getUTCDay()!==5) return '';
  const after=shift.end>fieldCommunityInfo.cutoff;
  return '<p><strong>Friday return target</strong> '+e(fieldCommunityInfo.cutoff)+' · '+e(fieldCommunityInfo.timeZone)+(after?' · Scheduled return is after the configured target.':'')+'</p>';
}
