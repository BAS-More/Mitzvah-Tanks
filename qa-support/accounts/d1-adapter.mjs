import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.env.MT_APP_ROOT || process.cwd();
const preview=await readFile(resolve(root,'scripts/preview.mjs'),'utf8');
const boundary=preview.indexOf('function option(');
if (boundary === -1) throw new Error('Expected the local adapter definitions before the CLI options');
const worker=pathToFileURL(resolve(root,'dist/server/index.js')).href;
const migrations=pathToFileURL(resolve(root,'drizzle')).href+'/';
const adapter=preview.slice(0,boundary)
  .replace("'../dist/server/index.js'",JSON.stringify(worker))
  .replace("new URL('../drizzle/', import.meta.url)",'new URL('+JSON.stringify(migrations)+')');
const check = String.raw`import assert from 'node:assert/strict';
assert.equal((await DB.exec("CREATE TABLE fixture (n TEXT UNIQUE);INSERT INTO fixture VALUES('a;b'); -- trailing")).count,2);
assert.equal((await DB.prepare("SELECT n FROM fixture").first('n')), 'a;b');
assert.equal(await DB.prepare("SELECT n FROM fixture WHERE 0").first(),null);
await assert.rejects(DB.prepare('SELECT n FROM fixture').first('absent'));
const insert=DB.prepare("INSERT INTO fixture VALUES(?) RETURNING n");
const rolled=insert.bind('rollback');
await assert.rejects(DB.batch([rolled,insert.bind('a;b')]),/UNIQUE/);
assert.equal(await DB.prepare('SELECT count(*) as total FROM fixture').first('total'),1);
const batch=await DB.batch([insert.bind('a'),insert.bind('b'),DB.prepare("SELECT n FROM fixture ORDER BY n")]);
assert.equal(batch[0].meta.changes,1);assert.equal(batch[1].results[0].n,'b');assert.equal(batch[2].meta.changes,0);
assert.deepEqual(await DB.prepare("SELECT n FROM fixture ORDER BY n").raw({columnNames:true}),[['n'],['a'],['a;b'],['b']]);
assert.equal((await DB.prepare("UPDATE fixture SET n='c' WHERE n='a'").run()).meta.changes,1);
assert.equal((await DB.prepare('SELECT n FROM fixture').all()).results.length,3);
assert.equal((await DB.exec("CREATE TRIGGER check_input AFTER INSERT ON fixture BEGIN SELECT 1; SELECT 2; END;")).count,1);
console.log('PASS SQLite integration, multi-statement exec, named/first/raw/metadata/RETURNING and unique-constraint rollback in actual D1 adapter');
`;
await import('data:text/javascript;base64,'+Buffer.from(adapter+'\n'+check).toString('base64'));
