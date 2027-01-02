import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { ordersListQuery } from '../server/domain/orders-query.ts';

// Execute the real history route; a bounded database double rejects an overfilled acquisition queue.
const source = readFileSync(new URL('../server/main.ts', import.meta.url), 'utf8');
const start = source.indexOf("route('GET', '/api/orders',"), end = source.indexOf('\nasync function withMeasuredScopes', start);
assert.ok(start >= 0 && end > start);
const helperStart = source.indexOf('async function toOrders(');
const helperEnd = source.indexOf('\n// Driver offers', helperStart);
assert.ok(helperStart < 0 || helperEnd > helperStart);
const helper = helperStart < 0 ? '' : source.slice(helperStart, helperEnd);
let handler, active = 0, maximum = 0, failId;
let rows = Array.from({ length: 251 }, (_, index) => ({ id: 251 - index }));
const context = {
  route: (_method, _path, callback) => { handler = callback; }, HISTORY_PAGE: 200, activeSql: "'assigned'", orderSelect: 'SELECT orders',
  ordersListQuery,
  need: (user, ...roles) => assert.ok(roles.includes(user.role)),
  all: async () => rows,
  persistence: { backend: 'postgres', memo: async (_key, fn) => fn() },
  destinationAvailable: async () => false,
  toOrder: async row => {
    active++; maximum = Math.max(maximum, active);
    try {
      assert.ok(active <= 4, 'Order history serialises four orders at a time, leaving half the eight-connection pool for other readers');
      for (let turn = 0; turn <= row.id % 3; turn++) await new Promise(resolve => setImmediate(resolve));
      if (row.id === failId) throw new Error('serialization_failed');
      return { id: row.id };
    } finally { active--; }
  },
  fail: () => { throw new Error('invalid_input'); },
};
runInNewContext(ts.transpileModule(helper + '\n' + source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const user = { id: 3, role: 'driver' };
for (const query of [new URLSearchParams(), new URLSearchParams('before=252'), new URLSearchParams('active=1')]) {
  assert.deepEqual(Array.from(await handler({ user, query }), order => order.id), rows.map(row => row.id), 'Every order stays in its original order');
}
assert.ok(maximum <= 4 && maximum > 1, "batches of four, still in parallel");
for (const query of [new URLSearchParams(), new URLSearchParams('before=252'), new URLSearchParams('active=1')]) {
  rows = [];
  assert.equal((await handler({ user, query })).length, 0);
  rows = [{ id: 1 }]; failId = 1;
  await assert.rejects(handler({ user, query }), /serialization_failed/);
}
for (const before of ['abc', '0', '-1', '1.5', '1e3']) {
  await assert.rejects(handler({ user, query: new URLSearchParams({ before }) }), /invalid_input/);
}
await assert.rejects(handler({ user, query: new URLSearchParams('active=1&before=252') }), /invalid_input/);

// The job board adds area and distance fields after the same bounded serialization.
const boardStart = source.indexOf("route('GET', '/api/jobs'");
const jobsStart = source.indexOf('  const jobs =', boardStart), jobsEnd = source.indexOf('  const result =', jobsStart);
assert.ok(boardStart >= 0 && jobsStart > boardStart && jobsEnd > jobsStart);
const jobRows = Array.from({ length: 9 }, (_, index) => ({ id: index + 1, pickup_lat: null, pickup_lng: null, dropoff_lat: null, dropoff_lng: null }));
active = 0; maximum = 0;
const jobContext = {
  visible: jobRows, user: {}, cards: undefined, here: null, lang: 'en',
  toOrder: async row => {
    active++; maximum = Math.max(maximum, active);
    try {
      assert.ok(active <= 4, 'The job board serialises at most four orders at a time');
      for (let turn = 0; turn <= row.id % 3; turn++) await new Promise(resolve => setImmediate(resolve));
      return { id: row.id };
    } finally { active--; }
  },
  areaName: () => '', crowKm: () => 0,
};
const serializedJobs = await runInNewContext(ts.transpileModule(`(async () => {\n${source.slice(jobsStart, jobsEnd)}\nreturn jobs;\n})()`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, jobContext);
assert.deepEqual(Array.from(serializedJobs, job => job.id), jobRows.map(row => row.id), 'Job order is unchanged');
assert.ok(maximum <= 4 && maximum > 1, 'Job batches contain four, still in parallel');
console.log('order-history and job-board serialization: ok');
