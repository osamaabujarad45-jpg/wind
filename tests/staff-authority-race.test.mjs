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

const path = join(await mkdtemp(join(tmpdir(), 'wind-staff-race-')), 'synthetic.sqlite');
const api = await startApiProcess({ DB_PATH: path });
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
  const customer = await call('/auth/login', { body: { phone: '0599700191', password } });
  const book = () => call('/orders', { token: customer.token, body: { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus',
    option: 'small', shared: false, contact: '0599700191', detail: 'Synthetic box', pickupNote: 'Synthetic pickup', dropoffNote: 'Synthetic dropoff' } });
  const order = await book(), open = await book();
  const other = seed('0599700193', 'customer');
  const row = (table, id) => ({ ...db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) });
  const setAdmin = status => db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, adminId);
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
  console.log('Staff authority is checked again under the write lock');
} finally { db.close(); await api.stop(); }
