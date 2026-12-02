const MAX_REQUEST_BYTES = 1400000;
const MAX_WALKAROUND_BYTES = 40 * 1024 * 1024;
const ROOT_LISTS = ["tanks", "people", "shifts"];

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}

async function readJSON(request) {
  if (!request.body) return {error: "empty_body"};
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) return {error: "too_large"};
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_REQUEST_BYTES) {
      await reader.cancel();
      return {error: "too_large"};
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    const value = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    return {value};
  } catch {
    return {error: "invalid_json"};
  }
}

function isDemoState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  return ROOT_LISTS.every(key => Array.isArray(state[key]) && state[key].every(
    item => item && typeof item === "object" && typeof item.id === "string" && item.id.length > 0
  ));
}

function crossOrigin(request) {
  const origin = request.headers.get("Origin");
  return request.headers.get("Sec-Fetch-Site") === "cross-site" ||
    (origin && origin !== new URL(request.url).origin);
}

async function saveSos(request,env) {
  if(request.method!=="POST")return json({error:"method_not_allowed"},405,{Allow:"POST"});
  if(crossOrigin(request))return json({error:"origin_mismatch"},403);
  if(!request.headers.get("Content-Type")?.startsWith("application/json"))return json({error:"expected_json"},415);
  if(!env.DB)return json({error:"store_unavailable"},503);
  const {value:form}=await readJSON(request);
  if(!form||typeof form.id!=="string"||!/^[-a-z\d]{1,64}$/i.test(form.id)||
     typeof form.reporter!=="string"||typeof form.description!=="string"||form.description.length>500||
     typeof form.place!=="string"||form.place.length>160||typeof form.shift!=="string"){
    return json({error:"invalid_sos"},400);
  }
  for(let attempt=0;attempt<5;attempt++){
    const row=await env.DB.prepare("SELECT version, payload FROM demo_workspace WHERE id = 1").first();
    if(!row)return json({error:"workspace_not_ready"},409);
    const state=JSON.parse(row.payload);
    const person=state.people.find(p=>p.id===form.reporter);
    if(!person||!["driver","bochur"].includes(person.role))return json({error:"invalid_reporter"},403);
    const shift=form.shift&&state.shifts.find(s=>s.id===form.shift&&(s.driver===person.id||s.crew?.includes(person.id)));
    if(form.shift&&!shift)return json({error:"invalid_shift"},403);
    state.issues ||= [];
    const prior=state.issues.find(issue=>issue.id===form.id);
    if(prior)return prior.severity==="sos"&&prior.reporter===person.id?
      json({version:row.version,state}):json({error:"duplicate_issue_id"},409);
    state.issues.unshift({id:form.id,reporter:person.id,title:"SOS · "+person.name,description:form.description.trim(),
      place:form.place.trim(),shift:shift?.id||"",tank:shift?.tank||"",owner:"",severity:"sos",status:"Open",at:new Date().toISOString()});
    const saved=await env.DB.prepare("UPDATE demo_workspace SET payload=?, version=version+1 WHERE id=1 AND version=? RETURNING version")
      .bind(JSON.stringify(state),row.version).first();
    if(saved)return json({version:saved.version,state});
  }
  return json({error:"workspace_busy"},503);
}

async function putWalkaround(env, id, handoverId, file) {
  if (!(file instanceof File) || file.size < 12) return {error:"video_required",status:400};
  if (file.size > MAX_WALKAROUND_BYTES) return {error:"video_too_large",status:413};
  const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const isWebm = bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163;
  const isMp4 = String.fromCharCode(...bytes.slice(4,8)) === "ftyp";
  if (!isWebm && !isMp4) return {error:"unsupported_video",status:415};
  const contentType = isWebm ? "video/webm" :
    (file.type === "video/quicktime" || /\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4");
  const key = "handover-video/" + id;
  const stored = await env.BUCKET.put(key,await file.arrayBuffer(),{
    httpMetadata:{contentType},
    customMetadata:{handoverId},
    onlyIf:{etagDoesNotMatch:"*"}
  }) || await env.BUCKET.head(key);
  if (!stored || stored.customMetadata?.handoverId !== handoverId || stored.size !== file.size) {
    return {error:"video_conflict",status:409};
  }
  return {video:{id,bytes:stored.size,uploadedAt:stored.uploaded.toISOString()}};
}

async function handoverVideo(request, env) {
  if (!env.BUCKET || !env.DB) return json({error:"video_storage_unavailable"},503);
  const row = await env.DB.prepare("SELECT version, payload FROM demo_workspace WHERE id = 1").first();
  if (!row) return json({error:"handover_not_found"},404);
  const state = JSON.parse(row.payload);
  if (request.method === "GET" || request.method === "HEAD") {
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/.test(id) || !state.handovers?.some(h => h.walkaround?.id === id)) {
      return json({error:"video_not_found"},404);
    }
    const key = "handover-video/" + id;
    const item = await env.BUCKET.head(key);
    if (!item) return json({error:"video_not_found"},404);
    const headers = new Headers({
      "Content-Type": item.httpMetadata.contentType,
      "X-Content-Type-Options":"nosniff",
      "Cache-Control":"private, no-store",
      "Accept-Ranges":"bytes",
      "Content-Length":String(item.size)
    });
    if (request.method === "HEAD") return new Response(null,{headers});
    const range = request.headers.get("Range");
    if (!range) {
      const body = await env.BUCKET.get(key);
      return body ? new Response(body.body,{headers}) : json({error:"video_not_found"},404);
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] !== "" ? Number(match?.[1]) : Math.max(0,item.size-Number(match[2]));
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]),item.size-1) : item.size-1;
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) || start > end) {
      return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+item.size}});
    }
    headers.set("Content-Range",`bytes ${start}-${end}/${item.size}`);
    headers.set("Content-Length",String(end-start+1));
    const body = await env.BUCKET.get(key,{range:{offset:start,length:end-start+1}});
    return body ? new Response(body.body,{status:206,headers}) : json({error:"video_not_found"},404);
  }
  if (request.method !== "POST") return json({error:"method_not_allowed"},405,{Allow:"GET, HEAD, POST"});
  if (crossOrigin(request)) return json({error:"origin_mismatch"},403);
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > MAX_WALKAROUND_BYTES + MAX_REQUEST_BYTES + 16384) return json({error:"video_too_large"},413);
  if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data;")) return json({error:"expected_video_form"},415);
  const bounded = new TransformStream({
    transform(chunk, controller) {
      this.bytes = (this.bytes || 0) + chunk.length;
      if (this.bytes > MAX_WALKAROUND_BYTES + MAX_REQUEST_BYTES + 16384) {
        controller.error(new RangeError("upload_too_large"));
      } else controller.enqueue(chunk);
    }
  });
  let form;
  try {
    form = await new Response(request.body.pipeThrough(bounded),{
      headers:{"Content-Type":request.headers.get("Content-Type")}
    }).formData();
  } catch (error) {
    return error instanceof RangeError ? json({error:"video_too_large"},413) : json({error:"invalid_video_form"},400);
  }
  const raw = form.get("state"), handoverId = form.get("handover"), attempt = form.get("attempt");
  const existing = state.handovers?.find(h => h.id === handoverId);
  if (typeof attempt !== "string" || !/^[0-9a-f-]{36}$/.test(attempt)) return json({error:"invalid_attempt"},400);
  if (form.get("action") === "upload") {
    if (existing?.phase !== "released") return json({error:"handover_not_open"},409);
    const result = await putWalkaround(env,attempt,handoverId,form.get("video"));
    return result.video ? json(result.video) : json({error:result.error},result.status);
  }
  if (existing?.walkaround?.attempt === attempt) return json({version:row.version,state});
  if (row.version !== Number(form.get("version")) || existing?.phase !== "released") {
    return json({error:"conflict",version:row.version,state},409);
  }
  let proposed;
  try {
    if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_REQUEST_BYTES) throw Error();
    proposed = JSON.parse(raw);
  } catch { return json({error:"invalid_demo_state"},400); }
  const receipt = proposed?.handovers?.find?.(h => h?.id === handoverId);
  if (!isDemoState(proposed) || receipt?.phase !== "received" ||
      receipt.to !== existing.to || receipt.tank !== existing.tank) return json({error:"invalid_receipt"},400);
  const id = form.get("uploadedId");
  if (id !== attempt) return json({error:"video_required"},400);
  const stored = await env.BUCKET.head("handover-video/" + id);
  if (stored?.customMetadata?.handoverId !== handoverId) return json({error:"video_required"},400);
  receipt.walkaround = {id,attempt,bytes:stored.size,uploadedAt:stored.uploaded.toISOString()};
  const saved = await env.DB.prepare("UPDATE demo_workspace SET payload=?, version=version+1 WHERE id=1 AND version=? RETURNING version")
    .bind(JSON.stringify(proposed),row.version).first();
  if (saved) return json({version:saved.version,state:proposed});
  const current = await env.DB.prepare("SELECT version, payload FROM demo_workspace WHERE id = 1").first();
  return json({error:"conflict",version:current.version,state:JSON.parse(current.payload)},409);
}

// Shared fictional data in an owner-private Site. Role switching is a UI demonstration.
export async function handleApi(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/sos") {
    try { return await saveSos(request,env); }
    catch { return json({error:"store_unavailable"},503); }
  }
  if (url.pathname === "/api/handover-video") {
    try { return await handoverVideo(request,env); }
    catch { return json({error:"video_storage_unavailable"},503); }
  }
  if (url.pathname !== "/api/demo") return json({error:"not_found"}, 404);
  if (!["GET", "PUT"].includes(request.method)) {
    return json({error:"method_not_allowed"}, 405, {Allow:"GET, PUT"});
  }
  if (!env.DB) return json({error:"store_unavailable"}, 503);
  try {
    if (request.method === "GET") {
      const row = await env.DB.prepare("SELECT version, payload FROM demo_workspace WHERE id = 1").first();
      return row ? json({version:row.version, state:JSON.parse(row.payload)}) : json({version:0, state:null});
    }
    // Some private previews have a proxy origin; explicit cross-site fetches remain inadmissible.
    if (crossOrigin(request)) {
      return json({error:"origin_mismatch"}, 403);
    }
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return json({error:"expected_json"}, 415);
    }
    const {value, error} = await readJSON(request);
    if (error) return json({error}, error === "too_large" ? 413 : 400);
    if (!value || !Number.isSafeInteger(value.version) || value.version < 0 || !isDemoState(value.state)) {
      return json({error:"invalid_demo_state"}, 400);
    }
    const payload = JSON.stringify(value.state);
    const changed = value.version === 0
      ? await env.DB.prepare("INSERT INTO demo_workspace(id,version,payload) VALUES(1,1,?) ON CONFLICT(id) DO NOTHING RETURNING version").bind(payload).first()
      : await env.DB.prepare("UPDATE demo_workspace SET payload=?, version=version+1 WHERE id=1 AND version=? RETURNING version").bind(payload,value.version).first();
    if (changed) return json({version:changed.version});
    const current = await env.DB.prepare("SELECT version FROM demo_workspace WHERE id=1").first();
    return json({error:"conflict",version:current?.version || 0},409);
  } catch {
    return json({error:"store_unavailable"},503);
  }
}
