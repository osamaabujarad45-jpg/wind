// Wave 4 Step 2 (Phase 37): Real-World Dispatch & Chaos Engine —
// custody-safe pre-pickup stall detector, unpaid-COD flood cap (<=2), and mutual pair_block API + erasure.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  blockedCounterpartIds,
  countActiveUnpaidCodOrders,
  exceedsUnpaidCodCap,
  findStalePrePickupAssignments,
  isPairBlocked,
  STALE_ASSIGNMENT_MS,
  UNPAID_COD_MAX_OPEN,
} from '../server/domain/dispatch-chaos.ts';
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

try {
  // Anonymous refused (401).
  assert.equal((await raw('GET', '/me/pair-blocks')).status, 401);
  assert.equal((await raw('POST', '/me/pair-blocks', { body: { orderId: 1 } })).status, 401);

  const cust = await call('/auth/register', { body: { phone: '0599881101', name: 'Cust A', email: 'ch1@example.test', password: 'Password_123', consent: true } });
  const stranger = await call('/auth/register', { body: { phone: '0599881102', name: 'Stranger', email: 'ch2@example.test', password: 'Password_123', consent: true } });
  const cap = await call('/auth/register', { body: { phone: '0599881103', name: 'Captain C', email: 'ch3@example.test', password: 'Password_123', consent: true, role: 'driver', vehicle: 'van' } });

  const now = Date.now();
  const insertOrder = db.prepare(`INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,
    detail,option,loading_help,price,commission,status,handover_code,created_at,updated_at,assigned_at)
    VALUES(?,?,'parcel',0,'ramallah','nablus','Shop','Gate','0599881101','Box','small',0,20,3,?,'1234',?,?,?)`);

  // 1. Custody-safe pre-pickup stall detector:
  // Order 1: stalled 'assigned' > 6 min ago, no fresh captain GPS -> MUST be flagged.
  const stalledId = Number(insertOrder.run(cust.user.id, cap.user.id, 'assigned', now - 400_000, now - 400_000, now - 400_000).lastInsertRowid);
  // Order 2: 'in_transit' > 10 min ago -> MUST NEVER be flagged (parcel already in human custody!).
  const custodyId = Number(insertOrder.run(cust.user.id, cap.user.id, 'in_transit', now - 700_000, now - 700_000, now - 700_000).lastInsertRowid);
  // Order 3: 'assigned' only 1 min ago -> not stale yet.
  const freshId = Number(insertOrder.run(cust.user.id, cap.user.id, 'assigned', now - 60_000, now - 60_000, now - 60_000).lastInsertRowid);

  const stale = await findStalePrePickupAssignments(persistence, now, STALE_ASSIGNMENT_MS);
  assert.deepEqual(stale.map(s => s.orderId), [stalledId], 'only pre-pickup stalled assigned orders are flagged; in_transit custody is never touched');
  assert.equal(stale[0].safeToReassign, true);
  assert.ok(!stale.some(s => s.orderId === custodyId || s.orderId === freshId));

  // 2. Unpaid-COD flood cap (<=2 active unpaid COD orders per customer).
  const activeCod = await countActiveUnpaidCodOrders(persistence, cust.user.id);
  assert.equal(activeCod, 3);
  assert.equal(exceedsUnpaidCodCap(activeCod, UNPAID_COD_MAX_OPEN), true);
  assert.equal(exceedsUnpaidCodCap(1, UNPAID_COD_MAX_OPEN), false);
  assert.equal(exceedsUnpaidCodCap(2, UNPAID_COD_MAX_OPEN), true);

  // 3. Mutual pair_block API: stranger denied (404), customer blocks captain symmetrically, captain cannot remove customer's block.
  assert.equal((await raw('POST', '/me/pair-blocks', { token: stranger.token, body: { orderId: stalledId } })).status, 404);
  const blocked = await call('/me/pair-blocks', { token: cust.token, body: { orderId: stalledId } });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.orderId, stalledId);

  assert.equal(await isPairBlocked(persistence, cust.user.id, cap.user.id), true);
  assert.equal(await isPairBlocked(persistence, cap.user.id, cust.user.id), true, 'pair_block is symmetric');
  assert.equal((await blockedCounterpartIds(persistence, cap.user.id)).has(cust.user.id), true);

  const listed = await call('/me/pair-blocks', { token: cust.token });
  assert.equal(listed.blocks.length, 1);
  assert.equal(listed.blocks[0].orderId, stalledId);

  // Blocking the same counterpart again via a second shared order returns the canonical stored orderId,
  // and removing via that second shared order cleanly removes the pair block.
  const secondBlock = await call('/me/pair-blocks', { token: cust.token, body: { orderId: custodyId } });
  assert.equal(secondBlock.blocked, true);
  assert.equal(secondBlock.orderId, stalledId, 'duplicate pair block returns canonical stored orderId');

  // Counterpart cannot remove a block placed by the customer (via either shared order).
  assert.equal((await raw('POST', '/me/pair-blocks/remove', { token: cap.token, body: { orderId: stalledId } })).status, 404);
  assert.equal((await raw('POST', '/me/pair-blocks/remove', { token: cap.token, body: { orderId: custodyId } })).status, 404);
  assert.equal(await isPairBlocked(persistence, cust.user.id, cap.user.id), true);

  // Customer removes their own block cleanly even when supplying the second shared orderId.
  const removed = await call('/me/pair-blocks/remove', { token: cust.token, body: { orderId: custodyId } });
  assert.equal(removed.removed, true);
  assert.equal(await isPairBlocked(persistence, cust.user.id, cap.user.id), false);

  // 4. Account deletion wipes remaining pair_block rows for that user.
  await call('/me/pair-blocks', { token: cust.token, body: { orderId: stalledId } });
  db.prepare("UPDATE orders SET status = 'completed' WHERE customer_id = ?").run(cust.user.id);
  await call('/me/delete', { token: cust.token, body: { password: 'Password_123' } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_pair_blocks WHERE blocker_id = ? OR blocked_id = ?').get(cust.user.id, cust.user.id).n, 0);

  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('dispatch-chaos-w4: ok');
