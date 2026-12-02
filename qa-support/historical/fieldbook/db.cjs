const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const root=process.env.MT_APP_ROOT || process.cwd();
const api=import(pathToFileURL(root+'/worker/api.mjs'));
const db=new DatabaseSync(':memory:');
db.exec(fs.readFileSync(root+'/drizzle/0000_private_demo.sql','utf8'));
const env={DB:{prepare(sql){const stmt=db.prepare(sql);return {async first(){return stmt.get()||null},bind(...args){return {async first(){return stmt.get(...args)||null}}}}}}};
async function request(url,init={}){const {handleApi}=await api;return handleApi(new Request(new URL(url,'https://demo.fieldbook.invalid/'),init),env)}
function state(){const row=db.prepare('SELECT payload,version FROM demo_workspace WHERE id=1').get();return row?{state:JSON.parse(row.payload),version:row.version}:{state:null,version:0}}
module.exports={request,state};
