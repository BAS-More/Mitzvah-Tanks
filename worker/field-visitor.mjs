const outreachOwnerName = "COALESCE(NULLIF(m.profile_name,''), m.name)";
const outreachText = (value, max, optional = false) => typeof value === 'string' && (optional || !!value.trim()) && value.trim().length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const outreachActiveInvite = `i.revoked_at IS NULL AND i.expires_at>? AND EXISTS (SELECT 1 FROM field_crew c
  JOIN account_members a ON a.id=c.member_id WHERE c.shift_id=i.shift_id AND c.member_id=i.issuer_id
  AND c.status IN ('assigned','accepted') AND a.status='active' AND a.role='bochur')
  AND NOT EXISTS (SELECT 1 FROM field_followups f WHERE f.invite_id=i.id)`;

async function visitorTokenHash(token) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

function outreachEscape(text) {
  return String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function outreachPage(title, body, status=200, head=false, community='Melbourne') {
  const html='<!doctype html><html lang="en-AU"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>'+outreachEscape(title)+' · Mitzvah Tank '+outreachEscape(community)+'</title><style>body{font:17px/1.5 system-ui,sans-serif;background:#f4f7fa;color:#182d41;margin:0}main{max-width:32rem;margin:3vh auto;background:white;padding:clamp(1.1rem,5vw,2.4rem);border-radius:12px}h1{line-height:1.15}label{display:block;margin:.85rem 0}input:not([type=checkbox]),textarea,select{box-sizing:border-box;width:100%;min-height:2.8rem;padding:.5rem;font:inherit;border:1px solid #8699aa;border-radius:.35rem}input[type=checkbox]{width:1.1rem;height:1.1rem}button{font:inherit;background:#164c70;color:white;border:0;border-radius:.4rem;padding:.65rem 1rem}small{color:#496072}</style><main><small>Mitzvah Tank '+outreachEscape(community)+'</small><h1>'+outreachEscape(title)+'</h1>'+body+'</main></html>';
  return new Response(head?null:html,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
}
function outreachVisitorForm(row,community,error='',head=false) {
  const name=row.staff && !row.staff.includes('@')?row.staff:'our team';
  const intro='<p>You met '+outreachEscape(name)+' at '+outreachEscape(row.stop)+' for '+outreachEscape(row.meeting)+'.</p>';
  return outreachPage('Let’s connect',intro+(error?'<p role="alert">'+outreachEscape(error)+'</p>':'')+'<form method="post"><label>Your name<input name="name" maxlength="100" autocomplete="name" required></label><label>How should we contact you?<select name="channel"><option>Phone</option><option>WhatsApp</option><option>Email</option></select></label><label>Phone number or email address<input name="contact" maxlength="254" required></label><label>What would you like to follow up on? (optional)<textarea name="request" maxlength="350"></textarea></label><label>Personal note (optional)<textarea name="note" maxlength="500"></textarea></label><label><input type="checkbox" name="consent" value="yes" required> I agree that the Mitzvah Tank team may contact me about this meeting using my chosen method.</label><button type="submit">Send follow-up request</button></form>',error?400:200,head,community);
}
async function outreachFormBody(req) {
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded' || !req.body) return null;
  const limit=8192, reader=req.body.getReader(), decoder=new TextDecoder(); let body='',length=0;
  for (;;) {
    const {done,value}=await reader.read();if (done) break;
    length+=value.byteLength;
    if (length>limit) {await reader.cancel();return null;}
    body+=decoder.decode(value,{stream:true});
  }
  const form=new URLSearchParams(body+decoder.decode());
  const fields=['name','channel','contact','request','note','consent'];
  if ([...form.keys()].some(key=>!fields.includes(key)) || fields.some(key=>form.getAll(key).length>1)) return null;
  return Object.fromEntries(form);
}
export async function fieldVisitorRequest(req,env) {
  const community=fieldCommunity(env).name;
  const used=()=>outreachPage('Invitation unavailable','<p>This invitation has expired, was withdrawn or has already been used. Ask the person you met for a new QR code.</p>',410,req.method==='HEAD',community);
  const token=/^\/visit\/([a-f0-9]{64})$/.exec(new URL(req.url).pathname)?.[1];
  if (!token) return used();
  if (!['GET','HEAD','POST'].includes(req.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD, POST'}});
  if (req.method==='POST') {
    const origin=req.headers.get('Origin'), site=req.headers.get('Sec-Fetch-Site');
    // A no-referrer document can submit Origin: null even to its own URL.
    // Accept that browser case only with same-origin Fetch Metadata.
    const ownForm=origin===new URL(req.url).origin || (origin==='null' && site==='same-origin');
    if (site==='cross-site' || (origin!==null && !ownForm)) return outreachPage('Unable to submit','<p>Open the original invitation to continue.</p>',403,false,community);
  }
  const hash=await visitorTokenHash(token), now=new Date().toISOString();
  const row=await env.DB.prepare(`SELECT i.stop,i.meeting,${outreachOwnerName} AS staff FROM field_visitor_invites i JOIN account_members m ON m.id=i.issuer_id WHERE i.token_hash=? AND ${outreachActiveInvite}`).bind(hash,now).first();
  if (!row) return used();
  if (req.method!=='POST') return outreachVisitorForm(row,community,'',req.method==='HEAD');
  const b=await outreachFormBody(req);
  if (!b || !outreachText(b.name,100) || !['Phone','WhatsApp','Email'].includes(b.channel) || !outreachText(b.contact,254) || !outreachText(b.request??'',350,true) || !outreachText(b.note??'',500,true) || b.consent!=='yes') return outreachVisitorForm(row,community,'Enter your name and contact details and confirm your consent.');
  const contact=b.contact.trim();
  if (!(b.channel==='Email'?/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(contact):/^[+\d\s().-]{6,35}$/.test(contact) && contact.replace(/\D/g,'').length>=6)) return outreachVisitorForm(row,community,'Check the contact detail for the method you chose.');
  const submittedAt=new Date().toISOString();
  // The insert rechecks expiration, revocation and current crew in the same write
  // that consumes the one-use invitation. Concurrent visitors cannot replace it.
  const inserted=await env.DB.prepare(`INSERT INTO field_followups(invite_id,owner_id,name,channel,contact,request,note,consent_at) SELECT i.id,i.issuer_id,?,?,?,?,?,? FROM field_visitor_invites i WHERE i.token_hash=? AND ${outreachActiveInvite} ON CONFLICT(invite_id) DO NOTHING RETURNING invite_id`).bind(b.name.trim(),b.channel,contact,(b.request||'').trim(),(b.note||'').trim(),submittedAt,hash,submittedAt).first();
  return inserted ? outreachPage('Thank you','<p>The Mitzvah Tank team has received your follow-up request.</p>',200,false,community) : used();
}
