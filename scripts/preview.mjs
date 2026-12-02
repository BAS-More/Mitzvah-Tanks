import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import Worker from '../dist/server/index.js';
const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../drizzle/0000_private_demo.sql',import.meta.url),'utf8'));
function prepare(query){let args=[];return {bind(...params){args=params;return this},async first(){return sqlite.prepare(query).get(...args)||null}}}
http.createServer(async(req,res)=>{try{const chunks=[];for await(const c of req)chunks.push(c);const origin=(req.headers['x-forwarded-proto']||'http')+'://'+(req.headers['x-forwarded-host']||req.headers.host);const opts={method:req.method,headers:req.headers};if(!['GET','HEAD'].includes(req.method))opts.body=Buffer.concat(chunks);const response=await Worker.fetch(new Request(new URL(req.url,origin),opts),{DB:{prepare}});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}catch(e){res.writeHead(500);res.end('Preview error');console.error(e)}}).listen(Number(process.argv.includes('--port')?process.argv[process.argv.indexOf('--port')+1]:process.env.PORT||5173),process.argv.includes('--host')?process.argv[process.argv.indexOf('--host')+1]:'0.0.0.0');
