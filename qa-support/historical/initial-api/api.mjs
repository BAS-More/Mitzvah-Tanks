const MAX_REQUEST_BYTES = 1400000;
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

// Shared fictional data in an owner-private Site. Role switching is a UI demonstration.
export async function handleApi(request, env) {
  const url = new URL(request.url);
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
    const origin = request.headers.get("Origin");
    // Some private previews have a proxy origin; explicit cross-site fetches remain inadmissible.
    if (request.headers.get("Sec-Fetch-Site") === "cross-site" || (origin && origin !== url.origin)) {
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
