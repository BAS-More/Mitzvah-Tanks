// Each job rechecks the current assignment, storage or delivery consent in its own handler.
async function fieldRunJobs(env) {
  const tasks={reminders:()=>fieldStatusTick(env),messaging:()=>fieldWhatsAppTick(env),archive:()=>fieldArchiveTick(env),signin:()=>authCleanup(env),recovery:()=>authRecoveryTick(env)};
  const results=await Promise.allSettled(Object.values(tasks).map(start=>start()));
  return Object.fromEntries(Object.keys(tasks).map((key,index)=>[key,results[index].status==='fulfilled'?'ok':'failed']));
}

async function fieldJobRequest(request,env) {
  if(request.method!=='POST')return json({error:'method_not_allowed'},405,{Allow:'POST'});
  const secret=env.FIELD_JOBS_TOKEN,authorization=request.headers.get('Authorization')||'';
  if(typeof secret!=='string'||secret.length<32||authorization.length>1024||!authorization.startsWith('Bearer '))return json({error:'unavailable'},403);
  const encode=new TextEncoder();
  const hash=async value=>new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(value)));
  const [want,got]=await Promise.all([hash(secret),hash(authorization.slice(7))]);
  let different=0;
  for(let i=0;i<want.length;i++)different|=want[i]^got[i];
  if(different!==0)return json({error:'unavailable'},403);
  const jobs=await fieldRunJobs(env);
  return json({jobs},Object.values(jobs).includes('failed')?503:200);
}
