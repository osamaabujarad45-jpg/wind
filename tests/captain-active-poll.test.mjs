// Ticket #24 / SRS DRV-01: keep ended history out of active captain polls while preserving
// full history, pagination, earnings, and installed-client compatibility on SQLite & PostgreSQL.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ordersListQuery } from '../server/domain/orders-query.ts';
import { postgresSql } from '../server/db/persistence.ts';
import { activeStatuses, finishedStatuses, HISTORY_PAGE } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const activeSql = activeStatuses.map(status => `'${status}'`).join(',');
const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const countMarks = sql => (sql.match(/\?/g) ?? []).length;
const pgParams = sql => [...new Set(sql.match(/\$\d+/g) ?? [])].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

function assertSqlParity(query, expectedArgs) {
  assert.deepEqual(query.args, expectedArgs);
  assert.equal(countMarks(query.sql), expectedArgs.length, 'SQLite placeholder count matches args');
  const pg = postgresSql(query.sql);
  assert.equal(countMarks(pg), 0, 'PostgreSQL translation leaves no raw ? placeholders');
  const expectedPg = expectedArgs.map((_, index) => `$${index + 1}`);
  assert.deepEqual(pgParams(pg), expectedPg, 'PostgreSQL $1..$N placeholders match args');
  return pg;
}

test('ordersListQuery builds history-free SQL with SQLite and PostgreSQL parity when activeOnly=true', () => {
  const base = {
    orderSelect: 'SELECT o.* FROM orders o',
    activeSql,
    historyPage: HISTORY_PAGE,
    userId: 42,
    status: null,
    before: null,
    activeOnly: true,
    journey: true,
  };

  const driverQuery = ordersListQuery({ ...base, role: 'driver' }, fail);
  const driverPg = assertSqlParity(driverQuery, [42]);
  assert.ok(driverQuery.sql.includes(`o.driver_id = ? AND o.status IN (${activeSql})`));
  assert.ok(!driverQuery.sql.includes('COALESCE('), 'activeOnly skips the ended-history subquery');
  assert.ok(!driverQuery.sql.includes('OFFSET'), 'activeOnly skips history pagination OFFSET');
  assert.ok(driverPg.includes(`o.driver_id = $1 AND o.status IN (${activeSql})`));

  const driverFiltered = ordersListQuery({ ...base, role: 'driver', status: 'in_transit' }, fail);
  assertSqlParity(driverFiltered, [42, 'in_transit']);

  const customerQuery = ordersListQuery({ ...base, role: 'customer' }, fail);
  assertSqlParity(customerQuery, [42]);
  assert.ok(customerQuery.sql.includes(`o.status IN ('requested','searching',${activeSql})`));

  const adminQuery = ordersListQuery({ ...base, role: 'admin' }, fail);
  assertSqlParity(adminQuery, []);
  assert.ok(adminQuery.sql.includes(`WHERE 1 = 1 AND o.status IN ('requested','searching',${activeSql})`));

  // Negative controls: default mode without activeOnly preserves first-page and before-cursor SQL.
  const firstPage = ordersListQuery({ ...base, role: 'driver', activeOnly: false }, fail);
  assertSqlParity(firstPage, [42, 42]);
  assert.ok(firstPage.sql.includes(`COALESCE((SELECT o.id FROM orders o WHERE`));
  assert.ok(firstPage.sql.includes(`OFFSET ${HISTORY_PAGE - 1}`));

  const paged = ordersListQuery({ ...base, role: 'driver', activeOnly: false, before: '150' }, fail);
  assertSqlParity(paged, [42, 150]);
  assert.ok(paged.sql.includes(`AND NOT (o.status IN ('requested','searching',${activeSql})) AND o.id < ?`));

  // Contradictory and invalid cursors are rejected cleanly.
  assert.throws(() => ordersListQuery({ ...base, role: 'driver', activeOnly: true, before: '150' }, fail), /invalid_input/);
  for (const bad of ['0', '-1', 'abc', '1.5']) {
    assert.throws(() => ordersListQuery({ ...base, role: 'driver', activeOnly: false, before: bad }, fail), /invalid_input/);
  }
});

async function setupServerFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wind-captain-active-poll-'));
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.WIND_ENABLED_SERVICES = 'parcel';
  delete process.env.OSRM_URL;
  const { server, db, promote, shutdown, persistence } = await import('../server/main.ts');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);

  const admin = await call('/auth/register', { body: { phone: '0599810001', name: 'Admin', password: 'secret1' } });
  await promote('0599810001');
  admin.token = (await call('/auth/login', { body: { phone: '0599810001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599810002', name: 'Customer', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599810003', name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const rival = await call('/auth/register', { body: { phone: '0599810004', name: 'Rival', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });
  await call(`/admin/users/${rival.user.id}/approve`, { token: admin.token, body: {} });

  const insertOrder = db.prepare(`INSERT INTO orders
    (customer_id, driver_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, detail, option, loading_help, price, commission, status, created_at, updated_at, completed_at)
    VALUES (?, ?, 'parcel', 0, 'ramallah', 'nablus', 'Shop', 'Door', '0599810002', 'Box', 'small', 0, 20, 3, ?, ?, ?, ?)`);
  const seedOrder = (driverId, status, at) => Number(
    insertOrder.run(customer.user.id, driverId, status, at, at, finishedStatuses.includes(status) ? at : null).lastInsertRowid,
  );

  return { dir, db, shutdown, persistence, call, admin, customer, captain, rival, seedOrder };
}

test('idle captain ?active=1 poll omits ended history while full /orders, pagination, and earnings keep working', async () => {
  const fx = await setupServerFixture();
  try {
    const now = Date.now();
    const endedIds = [];
    for (const status of ['completed', 'cancelled', 'returned']) {
      for (let i = 0; i < 8; i++) endedIds.push(fx.seedOrder(fx.captain.user.id, status, now - (i + 1) * 1000));
    }
    const rivalActiveId = fx.seedOrder(fx.rival.user.id, 'assigned', now);
    const searchingId = fx.seedOrder(null, 'searching', now);

    // Inspect SQL statements on an idle captain ?active=1 poll: exactly 1 orders query, no history subquery.
    const originalAll = fx.persistence.all;
    const statements = [];
    fx.persistence.all = function (sql, ...bindings) {
      statements.push(String(sql));
      return originalAll.call(this, sql, ...bindings);
    };
    let idleActive;
    try {
      idleActive = await fx.call('/orders?active=1&journeyProtocol=1', { token: fx.captain.token });
    } finally {
      fx.persistence.all = originalAll;
    }
    const orderQueries = statements.filter(sql => /\bFROM orders\b/i.test(sql));
    assert.deepEqual(idleActive, [], 'idle captain ?active=1 poll returns 0 ended jobs');
    assert.equal(orderQueries.length, 1, `idle captain ?active=1 poll runs 1 orders query; got ${orderQueries.length}`);
    assert.ok(!/\bOFFSET\b|NOT\s*\(\s*o\.status\s+IN/i.test(orderQueries[0]), 'active poll omits ended-history subquery');
    assert.ok(orderQueries[0].includes(`AND o.status IN (${activeSql})`), 'active poll filters directly to active captain statuses');
    assert.deepEqual(await fx.call('/orders?active=1', { token: fx.captain.token }), []);

    // Negative controls: full GET /orders, pagination, and earnings stay identical for the captain.
    const fullCaptain = await fx.call('/orders', { token: fx.captain.token });
    assert.equal(fullCaptain.length, endedIds.length, 'GET /orders without active=1 still returns ended history');
    const pagedCaptain = await fx.call(`/orders?before=${fullCaptain[0].id}`, { token: fx.captain.token });
    assert.equal(pagedCaptain.length, endedIds.length - 1, 'GET /orders?before=... still pages ended history');
    const earnings = await fx.call('/driver/earnings', { token: fx.captain.token });
    assert.equal(earnings.all.jobs, 16, 'driver earnings still count completed and returned history');

    // Every active status is returned on ?active=1, and ended history / rival work stay excluded.
    const activeId = fx.seedOrder(fx.captain.user.id, 'assigned', now + 1000);
    for (const status of activeStatuses) {
      fx.db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, activeId);
      const polled = await fx.call('/orders?active=1&journeyProtocol=1', { token: fx.captain.token });
      assert.deepEqual(polled.map(o => [o.id, o.status]), [[activeId, status]], `active status ${status} is returned`);
      assert.ok(!polled.some(o => o.id === rivalActiveId), 'other captain work never leaks');
    }
    assert.deepEqual(await fx.call('/orders?active=1&status=completed', { token: fx.captain.token }), []);
    await fx.call('/orders?active=1&before=999', { token: fx.captain.token, expect: 400 });

    // Transition active -> ended drops immediately from ?active=1 while appearing in full /orders.
    fx.db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(now + 2000, activeId);
    assert.deepEqual(await fx.call('/orders?active=1', { token: fx.captain.token }), []);
    const afterEnd = await fx.call('/orders', { token: fx.captain.token });
    assert.equal(afterEnd[0].id, activeId);
    assert.equal(afterEnd[0].status, 'completed');

    // Customer & admin callers keep full history without active=1 and open-only work with active=1.
    const customerFull = await fx.call('/orders', { token: fx.customer.token });
    assert.ok(customerFull.some(o => o.status === 'completed') && customerFull.some(o => o.id === searchingId));
    const customerActive = await fx.call('/orders?active=1', { token: fx.customer.token });
    assert.deepEqual(customerActive.map(o => o.id).sort((a, b) => a - b), [rivalActiveId, searchingId].sort((a, b) => a - b));
    const adminFull = await fx.call('/orders', { token: fx.admin.token });
    assert.ok(adminFull.some(o => o.status === 'completed') && adminFull.some(o => o.id === searchingId));
    const adminActive = await fx.call('/orders?active=1', { token: fx.admin.token });
    assert.deepEqual(adminActive.map(o => o.id).sort((a, b) => a - b), [rivalActiveId, searchingId].sort((a, b) => a - b));

    // Trips history screen keeps calling full /orders (never ?active=1).
    const tripsSrc = readFileSync(new URL('../src/app/driver/trips.tsx', import.meta.url), 'utf8');
    assert.match(tripsSrc, /useOrders\('\/orders',\s*10_000\)/, 'driver trips screen still loads full history');
  } finally {
    await fx.shutdown();
    rmSync(fx.dir, { recursive: true, force: true });
  }
});
