import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import Worker from '../dist/server/index.js';

const sqlite = new DatabaseSync(':memory:');
const migrations = new URL('../drizzle/', import.meta.url);
const { entries } = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));

function transaction(fn) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

sqlite.exec('PRAGMA foreign_keys = ON');
transaction(() => {
  for (const { tag } of entries) {
    sqlite.exec(readFileSync(new URL(tag + '.sql', migrations), 'utf8'));
  }
});

const counters = sqlite.prepare('SELECT total_changes() AS changes, last_insert_rowid() AS lastId');

class PreviewStatement {
  constructor(sql, params = []) {
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new PreviewStatement(this.sql, params);
  }

  execute() {
    const started = performance.now();
    const before = counters.get();
    const results = sqlite.prepare(this.sql).all(...this.params);
    const after = counters.get();
    return { success: true, results, meta: {
      changes: after.changes - before.changes,
      last_row_id: after.lastId,
      duration: performance.now() - started
    } };
  }

  async first(column) {
    const row = sqlite.prepare(this.sql).get(...this.params);
    if (!row) return null;
    if (column === undefined) return row;
    if (!Object.hasOwn(row, column)) throw new Error('Unknown column: ' + column);
    return row[column];
  }

  async all() { return this.execute(); }
  async run() { return this.execute(); }

  async raw({ columnNames = false } = {}) {
    const stmt = sqlite.prepare(this.sql);
    stmt.setReturnArrays(true);
    const rows = stmt.all(...this.params);
    if (columnNames) rows.unshift(stmt.columns().map(column => column.name));
    return rows;
  }
}

const DB = {
  prepare: sql => new PreviewStatement(sql),
  async batch(statements) {
    return transaction(() => statements.map(stmt => stmt.execute()));
  },
  async exec(sql) {
    const started = performance.now();
    let count = 0;
    while (sql.trim()) {
      let stmt;
      try {
        stmt = sqlite.prepare(sql);
      } catch (error) {
        if (error.code === 'ERR_INVALID_ARG_VALUE' && error.message === 'The SQL query contains no statements.') break;
        throw error;
      }
      // Node builds differ on SQL with no statements: prepare() throws, or returns an already finalized statement.
      let source;
      try {
        source = stmt.sourceSQL;
      } catch (error) {
        if (error.code === 'ERR_INVALID_STATE' && error.message === 'statement has been finalized') break;
        throw error;
      }
      stmt.run();
      sql = sql.slice(source.length);
      count++;
    }
    return { count, duration: performance.now() - started };
  }
};

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const localAdmin = process.argv.includes('--local-admin-fixture');
const loopback = new Set(['127.0.0.1', '::1', 'localhost']);
const host = option('--host', localAdmin ? '127.0.0.1' : '0.0.0.0');
const port = Number(option('--port', process.env.PORT || 5173));
if (localAdmin && !loopback.has(host)) throw new Error('--local-admin-fixture requires a loopback host');
const env = localAdmin ? { DB, FIELD_INITIAL_ADMIN_ID: 'local-preview-admin' } : { DB };

// Public configuration only. Provider credentials never flow into a local fixture.
for (const key of ['FIELD_COMMUNITY_NAME','FIELD_TIME_ZONE','FIELD_CURRENCY','FIELD_LOCALE','FIELD_RETURN_CUTOFF','FIELD_VISITOR_ORIGIN']){
  if(process.env[key])env[key]=process.env[key];
}
const server = http.createServer(async (req, res) => {
  try {
    const headers = new Headers(req.headers);
    const origin = localAdmin
      ? 'http://' + req.headers.host
      : (headers.get('x-forwarded-proto') || 'http') + '://' + (headers.get('x-forwarded-host') || req.headers.host);

    if (localAdmin) {
      const hostname = new URL(origin).hostname.replace(/^\[|\]$/g, '');
      if (!loopback.has(hostname) || ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(name => headers.has(name))) {
        res.writeHead(403).end('The local Admin fixture requires a direct loopback connection.');
        return;
      }
      if (!headers.has('oai-authenticated-user-id')) {
        headers.set('oai-authenticated-user-id', env.FIELD_INITIAL_ADMIN_ID);
        headers.set('oai-authenticated-user-full-name', 'Local preview admin');
        headers.set('oai-authenticated-user-email', 'admin@example.invalid');
      }
    }

    const options = { method: req.method, headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      options.body = Buffer.concat(chunks);
    }
    const response = await Worker.fetch(new Request(new URL(req.url, origin), options), env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(500).end('Preview error');
    console.error(error);
  }
});

server.listen(port, host, () => {
  console.log('Local preview listening on ' + host + ':' + server.address().port + (localAdmin ? ' (synthetic Admin enabled)' : ''));
});
