/* Crew messages are delivered to participant records in the Fieldbook workspace. */
const cmRoleNames={admin:'Organisers',assistant:'Assistants',driver:'Drivers',bochur:'Bochrim'};

function cmAudience(tokens,sender=personId){
  const selected=new Set(tokens);
  const crew=new Set();
  for(const shift of S.shifts||[]){
    if(!selected.has('tank:'+shift.tank))continue;
    if(shift.cancelled||shift.canceled||/^(cancelled|canceled|completed|closed|finished)$/i.test(shift.status||''))continue;
    if(shift.driver)crew.add(shift.driver);
    for(const id of shift.crew||[])crew.add(id);
  }
  return [...new Set(S.people.filter(person=>person.id!==sender&&(
    selected.has('everyone')||selected.has('person:'+person.id)||selected.has('role:'+person.role)||crew.has(person.id)
  )).map(person=>person.id))];
}

function cmGroupLabel(tokens,recipients){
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

function cmSend(tokens,mode,text){
  const body=cmText(text);
  if(!body||!['separate','group'].includes(mode)||!S.people.some(person=>person.id===personId))return null;
  const choices=Array.from(tokens||[]).filter(token=>typeof token==='string');
  const recipients=cmAudience(choices);
  if(!recipients.length)return null;
  const date=new Date().toISOString();
  const messages=S.messages||=[];
  if(mode==='group'&&recipients.length>1){
    const id=uid();
    messages.push({id,groupId:id,members:[personId,...recipients],groupLabel:cmGroupLabel(choices,recipients),from:personId,text:body,date});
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
  if(!body||!S.people.some(person=>person.id===personId))return false;
  const thread=cmThreads().find(row=>row.key===key);
  if(!thread)return false;
  const message={id:uid(),from:personId,text:body,date:new Date().toISOString()};
  if(key.startsWith('group:'))message.groupId=key.slice(6);
  else{
    message.to=key.slice(3);
    if(!S.people.some(person=>person.id===message.to))return false;
  }
  S.messages.push(message);
  return true;
}
