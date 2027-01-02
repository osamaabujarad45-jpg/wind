// An administrator loses their authority after a request passed its first check and before it takes the write lock. The write must
// check again inside its transaction (SQLite: BEGIN IMMEDIATE), so nothing is created, edited, deleted or decided.
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';
import { verifyAdminEditConflicts } from './support/admin-edit-conflicts.mjs';

const path = join(await mkdtemp(join(tmpdir(), 'wind-staff-race-')), 'synthetic.sqlite');
const api = await startApiProcess({ DB_PATH: path, WIND_ENABLED_SERVICES: 'parcel,ride,freight,shop', WIND_SHOP_TOWN: '' });
const db = new DatabaseSync(path), call = apiCaller(() => api.base);
db.exec('PRAGMA busy_timeout = 5000');
const password = 'Synthetic-password';
const seed = (phone, role) => {
  const salt = randomBytes(16).toString('hex');
  return Number(db.prepare("INSERT INTO users(phone,name,password,role,status,created_at) VALUES(?,'Synthetic',?,?,'active',?)")
    .run(phone, `${salt}:${scryptSync(password, salt, 32).toString('hex')}`, role, Date.now()).lastInsertRowid);
};
try {
  const adminId = seed('0599700192', 'admin'), customerId = seed('0599700191', 'customer');
  const admin = await call('/auth/login', { body: { phone: '0599700192', password } });
  seed('0599700194', 'admin');
  const second = await call('/auth/login', { body: { phone: '0599700194', password } });
  const customer = await call('/auth/login', { body: { phone: '0599700191', password } });
  const book = () => call('/orders', { token: customer.token, body: { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus',
    option: 'small', shared: false, contact: '0599700191', detail: 'Synthetic box', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff' } });
  const order = await book(), open = await book();
  const other = seed('0599700193', 'customer');
  const row = (table, id) => ({ ...db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) });
  const setAdmin = status => db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, adminId);
  const driverId = seed('0599700195', 'driver');
  db.prepare("UPDATE users SET status='pending', vehicle='car' WHERE id=?").run(driverId);
  const subscriptionId = Number(db.prepare("INSERT INTO subscriptions(user_id,plan,status,price,created_at) VALUES(?,'plus','pending',29,?)")
    .run(customerId, Date.now()).lastInsertRowid);
  const { settings } = await call('/me?payroll=1', { token: admin.token });
  const town = (await call('/admin/shop/towns', { token: admin.token })).towns.find(item => item.city === 'ramallah');
  await call(`/admin/driver-docs/${driverId}`, { token: admin.token });
  await call(`/admin/driver-docs/${driverId}`, { token: customer.token, expect: 403 });
  const road = Number(db.prepare("INSERT INTO checkpoints(name,cities,created_by,created_at) VALUES('Synthetic','[\"nablus\"]',?,1)").run(adminId).lastInsertRowid);
  const cases = [
    ['a promo code', 'POST', '/admin/promos', { code: 'SYNTH1', amount: 5, maxUses: 5, days: 5 }, () => db.prepare('SELECT COUNT(*) n FROM promo_codes').get()],
    ['an edit', 'PATCH', `/admin/users/${other}`, { name: 'Changed' }, () => row('users', other)],
    ['a block', 'PATCH', `/admin/users/${other}`, { status: 'blocked' }, () => row('users', other)],
    ['a deletion', 'DELETE', `/admin/users/${other}`, undefined, () => row('users', other)],
    ['a reattempt', 'POST', `/admin/orders/${order.id}/resolve`, { action: 'reattempt', reason: 'Synthetic reason' }, () => row('orders', order.id)],
    ['a return', 'POST', `/admin/orders/${order.id}/resolve`, { action: 'return', reason: 'Synthetic reason' }, () => row('orders', order.id)],
    ['a road', 'POST', '/admin/roads', { name: 'Synthetic road', cities: ['nablus'] }, () => db.prepare('SELECT COUNT(*) n FROM checkpoints').get()],
    ['a road moved', 'POST', `/admin/roads/${road}/place`, { point: { latitude: 32.22, longitude: 35.26 } }, () => row('checkpoints', road)],
    ['a road removed', 'POST', `/admin/roads/${road}/remove`, {}, () => row('checkpoints', road)],
    ['a road report', 'POST', `/roads/${road}/report`, { status: 'slow' }, () => db.prepare('SELECT COUNT(*) n FROM checkpoint_reports').get()],
    ['a settings edit', 'POST', '/admin/settings', { parcelPrice: 25, expected: { parcelPrice: settings.parcelPrice } }, () => db.prepare("SELECT value FROM settings WHERE key='parcelPrice'").get()],
    ['a town switch', 'POST', '/admin/shop/towns', { city: town.city, enabled: !town.enabled, expectedEnabled: town.enabled, expectedUpdatedAt: town.updatedAt }, () => db.prepare('SELECT COUNT(*) n FROM shop_towns').get()],
    ['a subscription decision', 'POST', `/admin/subscriptions/${subscriptionId}`, { action: 'reject' }, () => row('subscriptions', subscriptionId)],
    ['a driver approval', 'POST', `/admin/users/${driverId}/approve`, { expectedStatus: 'pending' }, () => row('users', driverId)],
    ["a cancelled order of a customer's", 'POST', `/orders/${open.id}/cancel`, {}, () => row('orders', open.id)],
  ];
  db.prepare("UPDATE orders SET status = 'on_hold', exception_reason = 'recipient_unreachable' WHERE id = ?").run(order.id);
  for (const [what, method, url, body, state] of cases) {
    const before = state();
    let answer;
    // Another connection holds the write lock. Reads still pass, so the request clears its first check and waits.
    // 401: the change came before that first check. 503: the server stopped waiting for the lock. Neither tried the race, so try again.
    for (let attempt = 0; attempt < 10 && (!answer || [401, 503].includes(answer.status)); attempt++) {
      setAdmin('active');
      db.exec('BEGIN IMMEDIATE');
      const pending = fetch(`${api.base}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
        ...(body && { body: JSON.stringify(body) }) }).then(async r => ({ status: r.status, data: await r.json() }));
      await sleep(120);
      setAdmin('blocked');
      db.exec('COMMIT');
      answer = await pending;
    }
    assert.deepEqual([answer.status, answer.data.error], [403, 'forbidden'], `${what}: ${JSON.stringify(answer)}`);
    assert.deepEqual(state(), before, `${what} changes nothing once the authority is gone`);
    setAdmin('active');
  }
  // The same administrator, active again, may do all of it.
  assert.equal((await call('/admin/promos', { token: admin.token, body: cases[0][3] }))[0].code, 'SYNTH1');
  await call(`/admin/orders/${order.id}/resolve`, { token: admin.token, body: cases[4][3] });
  assert.equal(row('orders', order.id).status, 'in_transit');
  assert.equal(row('users', customerId).status, 'active');
  // SQLite has no scoped staff-role column. An active session loses its admin grant when the base role changes
  // or the account is blocked while a protected GET waits on BEGIN IMMEDIATE.
  const queue = '/admin/users?role=driver&review=captains';
  const shopReview = `/admin/users/${customerId}/shop-review`;
  const readPaths = [queue, '/admin/subscriptions', '/admin/merchants?status=pending', '/admin/shop/towns',
    '/admin/place-suggestions?status=pending', `/admin/driver-docs/${driverId}`, shopReview, '/admin/stats', '/me?payroll=1'];
  await call(queue, { token: admin.token });
  await call(shopReview, { token: admin.token });
  assert.equal((await call('/admin/staff-actions', { token: admin.token, expect: 409 })).error, 'ops_unavailable');
  assert.equal((await call('/admin/ledger', { token: admin.token, expect: 409 })).error, 'ledger_unavailable');
  const holdMs = 150;
  for (const path of readPaths) {
    for (const [label, revoke] of [
      ['role demoted', () => db.prepare("UPDATE users SET role='customer' WHERE id=?").run(adminId)],
      ['account blocked', () => setAdmin('blocked')],
    ]) {
      let answer, raced = false;
      for (let attempt = 0; attempt < 10 && !raced; attempt++) {
        db.prepare("UPDATE users SET role='admin', status='active' WHERE id=?").run(adminId);
        db.exec('BEGIN IMMEDIATE');
        let holding = true;
        try {
          const probe = await fetch(`${api.base}/auth/options`);
          await probe.text();
          assert.equal(probe.status, 200, 'server responds while SQLite write lock is held');
          let settled = false;
          const started = performance.now();
          const pending = fetch(`${api.base}${path}`, { headers: { Authorization: `Bearer ${admin.token}` } })
            .then(async r => ({ status: r.status, data: await r.json(), elapsed: performance.now() - started }))
            .finally(() => { settled = true; });
          await sleep(holdMs);
          const heldInFlight = !settled;
          revoke();
          db.exec('COMMIT');
          holding = false;
          answer = await pending;
          if ([401, 503].includes(answer.status) || !heldInFlight) continue;
          assert.ok(answer.elapsed >= holdMs - 30, `${path} (${label}) resolved before lock release (${Math.round(answer.elapsed)}ms)`);
          raced = true;
        } finally {
          if (holding) db.exec('ROLLBACK');
        }
      }
      assert.ok(raced, `${path} (${label}) never waited on BEGIN IMMEDIATE`);
      assert.deepEqual([answer.status, answer.data.error], [403, 'forbidden'], `${path} (${label}): ${JSON.stringify(answer)}`);
    }
  }
  db.prepare("UPDATE users SET role='customer', status='active' WHERE id=?").run(adminId);
  for (const path of readPaths)
    assert.equal((await call(path, { token: admin.token, expect: 403 })).error, 'forbidden', path);
  assert.equal((await call('/admin/staff-actions', { token: admin.token, expect: 409 })).error, 'ops_unavailable');
  assert.equal((await call('/admin/ledger', { token: admin.token, expect: 409 })).error, 'ledger_unavailable');
  db.prepare("UPDATE users SET role='admin' WHERE id=?").run(adminId);
  await verifyAdminEditConflicts({ call, admin, second, customer, driverId, subscriptionId,
    lastActor: action => db.prepare('SELECT actor_id FROM security_events WHERE action=? ORDER BY id DESC LIMIT 1').get(action).actor_id });
  console.log('Staff authority is checked again under the write lock');
} finally { db.close(); await api.stop(); }
