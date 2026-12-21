// "Don't match us again" (server/domain/pair-blocks.ts), enforced wherever work is shown or taken.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-chaos-'));
process.env.DB_PATH = join(dir, 'chaos.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { server, db, persistence, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async (method, path, { token, body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

const { orderPairBlocked } = await import('../server/domain/pair-blocks.ts');
try {
  const register = (n, extra = {}) => call('/auth/register', { body: { phone: `05998811${n}`, name: `User ${n}`, email: `pb${n}@example.test`, password: 'Password_123', consent: true, ...extra } });
  const cust = await register('01'), other = await register('02');
  const cap = await register('03', { role: 'driver', vehicle: 'van' }), cap2 = await register('04', { role: 'driver', vehicle: 'van' });
  db.prepare("UPDATE users SET status = 'active', approved_at = ? WHERE id IN (?, ?)").run(Date.now(), cap.user.id, cap2.user.id);
  const now = Date.now();
  const insert = db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,recommended_price,commission,status,handover_code,created_at,updated_at,completed_at)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Shop','Gate','0599881101','Box','small',0,20,20,3,?,'1234',?,?,?)`);
  const done = Number(insert.run(cust.user.id, cap.user.id, 'completed', now, now, now).lastInsertRowid);
  const open = Number(insert.run(cust.user.id, null, 'searching', now, now, null).lastInsertRowid);
  const theirs = Number(insert.run(other.user.id, null, 'searching', now, now, null).lastInsertRowid);
  const jobs = async who => (await call('/jobs', { token: who.token })).map(o => o.id).sort((a, b) => a - b);
  const block = (who, id, blocked) => raw('POST', `/orders/${id}/pair-block`, { ...(who && { token: who.token }), body: { blocked } });

  assert.deepEqual(await jobs(cap), [open, theirs], 'before the block both orders are on the board');
  assert.equal((await block(null, done, true)).status, 401);
  assert.equal((await block(other, done, true)).status, 404, 'only the two people on the order');
  assert.equal((await block(cust, open, true)).status, 404, 'no captain on this order yet');
  assert.equal((await raw('POST', `/orders/${done}/pair-block`, { token: cust.token, body: { blocked: 'yes' } })).status, 400);

  // An offer made before the block goes with it.
  db.prepare('INSERT INTO order_offers(order_id,driver_id,price,created_at,revision) VALUES(?,?,?,?,?)').run(open, cap.user.id, 22, now, 'r1');
  assert.equal((await block(cust, done, true)).data.pairBlocked, true);
  assert.equal((await block(cust, done, true)).data.pairBlocked, true, 'a second tap changes nothing');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_offers WHERE order_id = ?').get(open).n, 0);

  // One that reaches the table anyway stays invisible to the customer and cannot be accepted.
  db.prepare('INSERT INTO order_offers(order_id,driver_id,price,created_at,revision) VALUES(?,?,?,?,?)').run(open, cap.user.id, 22, Date.now(), 'r2');
  assert.deepEqual((await call(`/orders/${open}`, { token: cust.token })).offers ?? [], []);
  assert.equal((await raw('POST', `/orders/${open}/offers/${cap.user.id}/accept`, { token: cust.token, body: {} })).status, 409);
  db.prepare('DELETE FROM order_offers').run();

  // The captain no longer sees, opens, prices or takes this customer's work, and is not told why.
  assert.deepEqual(await jobs(cap), [theirs]);
  assert.deepEqual(await jobs(cap2), [open, theirs], 'other captains are unaffected');
  assert.equal((await raw('GET', `/orders/${open}`, { token: cap.token })).status, 404);
  assert.equal((await raw('POST', `/jobs/${open}/accept`, { token: cap.token, body: {} })).status, 404);
  assert.equal((await raw('POST', `/jobs/${open}/offer`, { token: cap.token, body: { price: 25 } })).status, 404);
  assert.equal((await call(`/orders/${done}`, { token: cap.token })).pairBlocked, false, "the other person's choice is not revealed");
  assert.equal(await orderPairBlocked(persistence, open, cap.user.id), true);
  assert.equal(await orderPairBlocked(persistence, theirs, cap.user.id), false);

  // Only the person who asked can undo it; the captain's own block stands by itself.
  await block(cap, done, false);
  assert.deepEqual(await jobs(cap), [theirs]);
  await block(cap, done, true);
  await block(cust, done, false);
  assert.deepEqual(await jobs(cap), [theirs], 'still apart while the captain asks for it');
  await block(cap, done, false);
  assert.deepEqual(await jobs(cap), [open, theirs]);
  assert.equal((await raw('POST', `/jobs/${open}/accept`, { token: cap.token, body: {} })).status, 200);
  assert.equal((await block(cust, open, true)).status, 409, 'an order under way is not a reason to walk away');
  await block(cust, done, true);
  assert.equal((await raw('GET', `/orders/${open}`, { token: cap.token })).status, 200, 'the order under way stays workable');
  assert.equal((await raw('GET', `/orders/${open}`, { token: cust.token })).status, 200);

  // Deleting the account erases its blocks.
  await block(cust, done, true);
  db.prepare("UPDATE orders SET status = 'completed' WHERE customer_id = ?").run(cust.user.id);
  await call('/me/delete', { token: cust.token, body: { password: 'Password_123' } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_pair_blocks').get().n, 0);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
console.log('pair blocks: hidden from the board, accept and offers, both ways, undone only by the asker');
