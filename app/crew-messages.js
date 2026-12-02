/* Crew messages are delivered to participant records in the Fieldbook workspace. */
const cmRoleNames={admin:'Organisers',assistant:'Assistants',driver:'Drivers',bochur:'Bochrim'};

const cmRoleTerms={
  admin:'organiser organisers organizer organizers admin administrator administrators',
  assistant:'assistant assistants',driver:'driver drivers',
  bochur:'bochur bochurim bochrum bocher bachur bochrim'
};
function cmEligible(person){
  if(!person?.id||person.active===false||person.isActive===false||person.inactive===true||person.enabled===false||
    person.archived||person.archivedAt||person.deactivatedAt||person.disabled||person.suspendedAt)return false;
  return ![person.status,person.memberStatus,person.accountStatus].some(value=>
    /^(inactive|deactivated|archived|suspended|disabled|removed)$/i.test(String(value||'').trim()));
}

function cmTankRosters(state){
  const rosters=new Map();
  for(const tank of state.tanks||[]){
    rosters.set(tank.id,{name:tank.name||'Tank',locations:new Set([tank.name,tank.org,tank.location]),crew:new Set()});
  }
  for(const shift of state.shifts||[]){
    const roster=rosters.get(shift.tank);
    if(!roster||shift.cancelled||shift.canceled||/^(cancelled|canceled|completed|closed|finished)$/i.test(shift.status||''))continue;
    for(const place of [shift.pickup,shift.destination,shift.returnTo])if(place)roster.locations.add(place);
    if(shift.driver)roster.crew.add(shift.driver);
    for(const id of shift.crew||[])roster.crew.add(id);
  }
  return rosters;
}
function cmAudience(tokens,sender=personId,state=S){
  const selected=new Set(tokens), crew=new Set();
  for(const [id,tank] of cmTankRosters(state)){
    if(selected.has('tank:'+id))for(const member of tank.crew)crew.add(member);
  }
  return [...new Set((state.people||[]).filter(person=>cmEligible(person)&&person.id!==sender&&(
    selected.has('everyone')||selected.has('person:'+person.id)||selected.has('role:'+person.role)||crew.has(person.id)
  )).map(person=>person.id))];
}

function cmDirectory(query='',sender=personId){
  const search=String(query||'').trim().toLowerCase().replace(/^all\s+/,'');
  const words=search.split(/\s+/).filter(Boolean);
  const people=S.people.filter(person=>cmEligible(person)&&person.id!==sender);
  const results=[];
  function add(token,label,kind,count,keywords){
    if(!count)return;
    const text=(label+' '+keywords).toLowerCase();
    if(words.every(word=>text.includes(word)))results.push({token,label,kind,count});
  }
  add('everyone','Everyone','everyone',people.length,'all participants entire team');
  for(const [role,label] of Object.entries(cmRoleNames)){
    add('role:'+role,label,'role',people.filter(person=>person.role===role).length,'all '+cmRoleTerms[role]);
  }
  const locationsByPerson=new Map();
  const eligibleIds=new Set(people.map(person=>person.id));
  for(const [id,tank] of cmTankRosters(S)){
    const members=[...tank.crew].filter(member=>eligibleIds.has(member));
    const locations=[...tank.locations].filter(Boolean).join(' ');
    add('tank:'+id,tank.name,'tank',members.length,'tank crew '+locations);
    for(const member of members){
      if(!locationsByPerson.has(member))locationsByPerson.set(member,[]);
      locationsByPerson.get(member).push('tank '+locations);
    }
  }
  for(const person of people){
    const keywords=[cmRoleTerms[person.role]||person.role,...(locationsByPerson.get(person.id)||[])].join(' ');
    add('person:'+person.id,person.name,'person',1,keywords);
  }
  return results;
}
function cmGroupLabel(tokens,recipients,adjusted){
  const groups=[...new Set(tokens)].filter(token=>!token.startsWith('person:'));
  if(adjusted){
    const base=groups.length===1?new Set(cmAudience(groups)):null;
    const withinGroup=base&&recipients.every(id=>base.has(id));
    if(withinGroup&&groups[0].startsWith('role:')){
      const label=cmRoleNames[groups[0].slice(5)];
      if(label)return 'Selected '+label.toLowerCase();
    }
    if(withinGroup&&groups[0].startsWith('tank:')){
      const tank=S.tanks.find(t=>t.id===groups[0].slice(5));
      if(tank)return 'Selected crew from '+tank.name;
    }
    return 'Selected participants';
  }
  if(tokens.includes('everyone'))return 'Everyone';
  const labels=[];
  for(const token of new Set(tokens)){
    const [type,id]=token.split(':');
    const label=type==='role'&&Object.hasOwn(cmRoleNames,id)?cmRoleNames[id]:
      type==='tank'?S.tanks.find(tank=>tank.id===id)?.name:
      type==='person'&&recipients.includes(id)?personName(id):'';
    if(label)labels.push(label);
  }
  return labels.join(', ')||'Crew group';
}

function cmText(text){
  if(typeof text!=='string')return '';
  const trimmed=text.trim();
  return trimmed.length<=1000?trimmed:'';
}

function cmSend(tokens,mode,text,selectedIds){
  const body=cmText(text);
  if(!body||!['separate','group'].includes(mode)||!cmEligible(S.people.find(person=>person.id===personId)))return null;
  const choices=Array.from(tokens||[]).filter(token=>typeof token==='string');
  const audience=cmAudience(choices);
  const selected=selectedIds===undefined?null:new Set(selectedIds);
  const recipients=selected?audience.filter(id=>selected.has(id)):audience;
  if(!recipients.length)return null;
  const date=new Date().toISOString();
  const messages=S.messages||=[];
  if(mode==='group'&&recipients.length>1){
    const id=uid();
    messages.push({id,groupId:id,members:[personId,...recipients],groupLabel:cmGroupLabel(choices,recipients,recipients.length<audience.length),from:personId,text:body,date});
    return {key:'group:'+id,count:recipients.length};
  }
  const outgoing=recipients.map(to=>({id:uid(),from:personId,to,text:body,date}));
  messages.push(...outgoing);
  return {key:'dm:'+recipients[0],count:recipients.length};
}

function cmThreads(viewer=personId){
  const threads=new Map();
  for(const message of S.messages||[]){
    let key,thread;
    if(message.groupId){
      key='group:'+message.groupId;
      thread=threads.get(key);
      if(!thread){
        // Only the opening message defines the participants, including after a roster change.
        if(message.id!==message.groupId||!Array.isArray(message.members)||!message.members.includes(viewer))continue;
        thread={key,label:message.groupLabel||'Crew group',members:[...new Set(message.members)],messages:[]};
      }
      if(!thread.members.includes(message.from))continue;
    }else{
      if(!message.to||!message.from||(message.to!==viewer&&message.from!==viewer))continue;
      const peer=message.from===viewer?message.to:message.from;
      key='dm:'+peer;
      thread=threads.get(key)||{key,label:S.people.find(person=>person.id===peer)?.name||'Former participant',members:[viewer,peer],messages:[]};
    }
    thread.messages.push(message);
    // The workspace appends messages in delivery order. A reply moves its thread to the front.
    threads.delete(key);
    threads.set(key,thread);
  }
  return Array.from(threads.values()).reverse();
}

function cmReply(key,text){
  const body=cmText(text);
  if(!body||!cmEligible(S.people.find(person=>person.id===personId)))return false;
  const thread=cmThreads().find(row=>row.key===key);
  if(!thread)return false;
  const message={id:uid(),from:personId,text:body,date:new Date().toISOString()};
  if(key.startsWith('group:'))message.groupId=key.slice(6);
  else{
    message.to=key.slice(3);
    if(!cmEligible(S.people.find(person=>person.id===message.to)))return false;
  }
  S.messages.push(message);
  return true;
}
