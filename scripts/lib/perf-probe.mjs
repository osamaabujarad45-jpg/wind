// Loaded into the benchmarked server (node --import) by scripts/perf-bench.mjs. It changes no answer: it watches the event
// loop, counts disk commits, times SQL when asked to, and keeps every outgoing request on this machine.
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { DatabaseSync, StatementSync } from 'node:sqlite';

if (process.env.WIND_PERF_BENCH !== '1' || !process.send) throw new Error('The probe runs only under scripts/perf-bench.mjs');

// Push providers answer after a typical mobile-cloud delay; nothing leaves this computer.
const http = globalThis.fetch;
let pushes = 0;
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(String(input?.url ?? input));
  if (hostname === '127.0.0.1' || hostname === 'localhost') return http(input, init);
  pushes++;
  await new Promise(done => setTimeout(done, 80));
  return new Response(null, { status: 201 });
};

// A commit that changed something waits for the disk. Statements outside a transaction commit by themselves.
let diskCommits = 0, slowestCommit = 0;
const connections = new WeakMap(), changed = new WeakMap(), statements = new Map();
const { prepare, exec } = DatabaseSync.prototype, { get, all, run } = StatementSync.prototype;
DatabaseSync.prototype.prepare = function (...args) { const statement = prepare.apply(this, args); connections.set(statement, this); return statement; };
DatabaseSync.prototype.exec = function (sql) {
  if (sql !== 'COMMIT') return exec.call(this, sql);
  const at = performance.now();
  try { return exec.call(this, sql); }
  finally { if (changed.get(this)) onDisk(at); changed.set(this, false); }
};
// A cloud disk answers a commit in milliseconds, this computer in a tenth of one: --disk-ms adds the difference where it is paid.
const disk = Number(process.env.WIND_PERF_DISK_MS ?? 0), sleeper = new Int32Array(new SharedArrayBuffer(4));
const onDisk = at => { if (disk) Atomics.wait(sleeper, 0, 0, disk); diskCommits++; slowestCommit = Math.max(slowestCommit, performance.now() - at); };
const watched = original => function (...args) {
  const at = performance.now(), db = connections.get(this);
  const result = original.apply(this, args), ms = performance.now() - at;
  if (original === run && result.changes) { if (db.isTransaction) changed.set(db, true); else onDisk(at); }
  if (process.env.WIND_PERF_SQL === '1') {
    const sql = this.sourceSQL.replace(/\s+/g, ' '), seen = statements.get(sql) ?? { n: 0, ms: 0, max: 0 };
    seen.n++; seen.ms += ms; seen.max = Math.max(seen.max, ms);
    statements.set(sql, seen);
  }
  return result;
};
StatementSync.prototype.run = watched(run);
if (process.env.WIND_PERF_SQL === '1') { StatementSync.prototype.get = watched(get); StatementSync.prototype.all = watched(all); }

const loop = monitorEventLoopDelay({ resolution: 5 });
loop.enable();
// The histogram includes its own 5 ms timer. Report only the time the loop was late.
const late = ns => Math.max(0, Math.round((ns / 1e6 - 5) * 100) / 100);
let cpu = process.cpuUsage(), since = performance.now();
process.on('message', async message => {
  const at = performance.now();
  if (message.type === 'reset') {
    loop.reset(); statements.clear(); diskCommits = 0; slowestCommit = 0; pushes = 0; cpu = process.cpuUsage(); since = performance.now();
  }
  if (message.type === 'prune') await (await import('../../server/main.ts')).pruneExpired();
  const used = process.cpuUsage(cpu);
  process.send({ type: message.type, ms: Math.round((performance.now() - at) * 100) / 100, diskCommits, pushes, slowestCommit: Math.round(slowestCommit * 100) / 100,
    cpuPercent: Math.round((used.user + used.system) / 10 / Math.max(1, performance.now() - since)), rssMb: Math.round(process.memoryUsage.rss() / 1048576),
    loop: { p50: late(loop.percentile(50)), p95: late(loop.percentile(95)), p99: late(loop.percentile(99)), max: late(loop.max) },
    ...(message.type === 'report' && { sql: [...statements].map(([sql, s]) => ({ sql, ...s })).sort((a, b) => b.ms - a.ms).slice(0, 40) }) });
});
