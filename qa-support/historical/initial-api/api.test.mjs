import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import {handleApi} from "./api.mjs";

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./drizzle/0000_private_demo.sql",import.meta.url),"utf8"));
  return {DB:{prepare(query){
    const s = db.prepare(query);
    return {first:()=>s.get() || null, bind(...args){return {first:()=>s.get(...args)||null};}};
  }}};
}
const base = "https://private.example.test/api/demo";
async function fetchApi(env, method="GET", body) {
  const response = await handleApi(new Request(base,{method,headers:{"Content-Type":"application/json"},...(body? {body:JSON.stringify(body)}:{})}),env);
  return {status:response.status, result:await response.json()};
}
const sample = {tanks:[{id:"tank-a"}],people:[],shifts:[],notes:["fictional"]};

test("empty, first write, subsequent reload and stale update",async()=>{
 const env=makeEnv();
 assert.deepEqual(await fetchApi(env),{status:200,result:{version:0,state:null}});
 assert.deepEqual(await fetchApi(env,"PUT",{version:0,state:sample}),{status:200,result:{version:1}});
 assert.deepEqual(await fetchApi(env),{status:200,result:{version:1,state:sample}});
 assert.deepEqual(await fetchApi(env,"PUT",{version:0,state:sample}),{status:409,result:{error:"conflict",version:1}});
 const updated={...sample,notes:["different"]};
 assert.deepEqual(await fetchApi(env,"PUT",{version:1,state:updated}),{status:200,result:{version:2}});
 assert.deepEqual(await fetchApi(env,"PUT",{version:1,state:sample}),{status:409,result:{error:"conflict",version:2}});
 assert.deepEqual((await fetchApi(env)).result.state,updated);
});
test("two concurrent writers produce exactly one winner",async()=>{
 const env=makeEnv();
 const attempts=await Promise.all(["a","b"].map(n=>fetchApi(env,"PUT",{version:0,state:{...sample,notes:[n]}})));
 assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);
});
test("invalid state, oversized request, and unsupported method do not persist",async()=>{
 const env=makeEnv();
 assert.equal((await fetchApi(env,"PUT",{version:-1,state:{}})).status,400);
 assert.equal((await fetchApi(env,"PUT",{version:0,state:{...sample,tanks:[{foo:"missing id"}]}})).status,400);
 assert.equal((await fetchApi(env,"PUT",{version:0,state:{...sample,blob:"a".repeat(1450000)}})).status,413);
 assert.equal((await fetchApi(env,"DELETE")).status,405);
 assert.equal((await fetchApi(env)).result.version,0);
});
test("binding loss and cross-origin write return clear status",async()=>{
 assert.equal((await fetchApi({})).status,503);
 const response = await handleApi(new Request(base,{method:"PUT",headers:{"Origin":"https://elsewhere.example", "Content-Type":"application/json"},body:"{}"}),makeEnv());
 assert.equal(response.status,403);
});
