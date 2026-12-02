import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';

const root = process.env.MT_APP_ROOT || process.cwd();
const { handleApi } = await import(pathToFileURL(resolve(root,'worker/api.mjs')));
const sql = new DatabaseSync(':memory:');
sql.exec(await readFile(resolve(root,'drizzle/0000_private_demo.sql'),'utf8'));
function statement(query, values = []) {
  return {
    bind: (...args) => statement(query, args),
    first: () => sql.prepare(query).get(...values)
  };
}
const env = { DB: { prepare: statement } };
const prior = { note: 'Scuff on the left rear bumper', km: 18240, fuel: '¾' };
const stored = {
  tanks: [{id:'tank'}], shifts: [], people: [{id:'incoming',role:'driver',approved:true}],
  handovers: [{id:'keys',tank:'tank',from:'outgoing',to:'incoming',phase:'released',condition:prior}]
};
function reset(state) {
  sql.prepare('INSERT OR REPLACE INTO demo_workspace VALUES(1,1,?)').run(JSON.stringify(state));
}
async function receipt(mode, confirmed, attempt) {
  const proposal = structuredClone(stored);
  Object.assign(proposal.handovers[0], {
    mode, phase:'received', receivedAt:'2026-12-03T03:00:00Z',
    acceptedPriorBy: confirmed ? 'incoming' : null,
    inspected: {note:'This client copy must not replace the recorded condition'}
  });
  const form = new FormData();
  for(const [key,value] of Object.entries({state:JSON.stringify(proposal),handover:'keys',version:'1',attempt})) form.set(key,value);
  return handleApi(new Request('https://example.invalid/api/handover-video',{method:'POST',body:form}),env);
}
reset(stored);
const attempt = crypto.randomUUID();
assert.equal((await receipt('accept',false,attempt)).status,400);
assert.equal((await receipt('inspect',true,attempt)).status,400);
const first = await receipt('accept',true,attempt);
assert.equal(first.status,200);
const saved = await first.json();
assert.deepEqual(saved.state.handovers[0].inspected,prior);
assert.equal(saved.state.handovers[0].walkaround,undefined);
const retry = await receipt('accept',true,attempt);
assert.equal(retry.status,200);
assert.deepEqual(await retry.json(),saved);
const firstInspection = structuredClone(stored);
firstInspection.handovers[0].condition = null;
reset(firstInspection);
assert.equal((await receipt('accept',true,crypto.randomUUID())).status,400);
assert.equal(sql.prepare('SELECT version FROM demo_workspace').get().version,1);

const dispatch = await readFile(resolve(root,'app/dispatch.js'),'utf8');
const context = {
  S:{handovers:[{id:'h1',tank:'t1'}]}, dashboardOpenHandover:()=>true,
  dashboardLowStock:()=>[{name:'Kits',unit:'kits',qty:0,tank:'t1'}],
  tankName:id=>id, dvPlaceLabel:()=>'', dvTime:()=>'', rosterDay:()=>'',
  rosterArg:JSON.stringify, ico:()=>'', e:String
};
const alerts = runInNewContext(dispatch + '\ndispatchAlerts({shifts:[{id:"open-shift",tank:"t1",driver:""}]})',context);
assert.ok(alerts.indexOf('Driver needed') > -1);
assert.ok(alerts.indexOf('Driver needed') < alerts.indexOf('Tank handover'));
assert.ok(alerts.indexOf('Tank handover') < alerts.indexOf('Kits running low'));
assert.match(alerts,/rosterDetails\("open-shift"\)/);
console.log('PASS practice prior acceptance, first inspection, acknowledgement, media-free receipt retries and dispatch priority');
