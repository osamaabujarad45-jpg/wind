// One parcel's life as seven writes, from booking to the captain confirming his cash handover. Shared by the storage tests:
// every write remembers whether the API acknowledged it, so after a refusal or a sudden stop the saved rows can be held
// against what each person was told. Synthetic people only.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Persistence } from '../../server/db/persistence.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const owed = 300; // Wind's share of the ₪20 parcel: each captain hands over all of it, so the cash cap never stops a long run
export const steps = ['book', 'accept', 'arrive', 'pickup', 'deliver', 'remit', 'confirm'];

/** The API's own database reader, on a database file; PostgreSQL callers pass a Persistence of their own. */
export async function onFile(path, work) {
  const sqlite = new DatabaseSync(path);
  try { sqlite.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON'); return await work(new Persistence({ sqlite })); } finally { sqlite.close(); }
}

/** `count` customer and captain pairs and one administrator, signed in, in a database the API has already created. */
export async function seedPeople(database, count) {
  const now = Date.now();
  const person = async (role, phone, vehicle = null) => {
    const id = Number((await database.run('INSERT INTO users(phone,name,password,role,status,vehicle,created_at,approved_at) VALUES(?,?,?,?,?,?,?,?)',
      phone, `Synthetic ${role}`, '', role, 'active', vehicle, now, role === 'customer' ? null : now)).lastInsertRowid);
    const token = randomBytes(32).toString('hex');
    await database.run('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)', sha(token), id, now);
    return { id, token, phone };
  };
  const admin = await person('admin', '0599800000'), pairs = [];
  for (let i = 1; i <= count; i++) pairs.push({ customer: await person('customer', `05998${10_000 + i}`), captain: await person('driver', `05997${10_000 + i}`, 'van') });
  return { admin, pairs };
}

/** `base()` is the API's current address, so a journey carries on after a restart; `from` is another journey's copy(). */
export function journey({ base, admin, customer, captain, from }) {
  let { acknowledged, step, order, entry, pending } = structuredClone(from ?? { acknowledged: [], step: 0 });
  const advance = (expectedStatus, extra = {}) => ({ path: `/orders/${order.id}/advance`, token: captain.token, body: { requestId: randomUUID(), expectedStatus, ...extra } });
  const build = {
    book: () => ({ path: '/orders', token: customer.token, body: { requestId: randomUUID(), service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus',
      pickupNote: 'Synthetic start', dropoffNote: 'Synthetic end', contact: customer.phone, detail: 'Synthetic box', option: 'small', loadingHelp: false, shared: false, quotedPrice: 20 } }),
    accept: () => ({ path: `/jobs/${order.id}/accept`, token: captain.token, body: {} }),
    arrive: () => advance('assigned'),
    pickup: () => advance('at_pickup', { code: order.pickupCode }),
    deliver: () => advance('in_transit', { code: order.handoverCode, collectedCents: order.price * 100 }),
    remit: () => ({ path: '/admin/cash/remittance', token: admin.token, body: { requestId: randomUUID(), driverId: captain.id, amountCents: owed, note: 'Synthetic handover' } }),
    confirm: () => ({ path: `/driver/cash/${entry.id}/confirm`, token: captain.token, body: { decision: 'confirm' } }),
  };
  /** Sends the pending write, the very same one after a failure, and answers { status, value } or { status: 0 } without a reply. */
  async function send() {
    pending ??= { step: steps[step], ...build[steps[step]]() };
    let status = 0, value;
    try {
      const response = await fetch(base() + pending.path, { method: 'POST', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pending.token}` }, body: JSON.stringify(pending.body) });
      const body = await response.text(); // the status alone is no acknowledgement: the reply can still be cut
      status = response.status; value = JSON.parse(body);
    } catch { return { step: pending.step, status: 0 }; }
    const sent = pending.step;
    if (status === 200) {
      if (sent === 'book') order = value;
      if (sent === 'remit') entry = value;
      acknowledged.push({ step: sent, orderId: order.id, entryId: entry?.id, requestId: pending.body.requestId, customerId: customer.id, captainId: captain.id });
      pending = undefined;
      step = (step + 1) % steps.length;
    }
    return { step: sent, status, value };
  }
  return { send, acknowledged, copy: () => structuredClone({ acknowledged, step, order, entry, pending }), get next() { return steps[step]; }, get pending() { return pending && { ...pending, orderId: order?.id, entryId: entry?.id, customerId: customer.id, captainId: captain.id }; } };
}

const reached = { accept: ['assigned', 'at_pickup', 'in_transit', 'completed'], arrive: ['at_pickup', 'in_transit', 'completed'], pickup: ['in_transit', 'completed'], deliver: ['completed'] };
/** Whether the write is in the database, whoever was told about it. */
export async function saved(database, write) {
  const requestId = write.requestId ?? write.body?.requestId;
  if (write.step === 'book') {
    const command = await database.one('SELECT c.order_id FROM order_commands c JOIN orders o ON o.id = c.order_id AND o.customer_id = c.user_id WHERE c.user_id = ? AND c.request_id = ?', write.customerId, requestId);
    return !!command && (write.body !== undefined || command.order_id === write.orderId); // a pending booking has no order id yet
  }
  if (write.step === 'remit') return !!await database.one("SELECT 1 AS yes FROM cash_entries WHERE request_id = ? AND driver_id = ? AND kind = 'remittance' AND amount_cents = ?", requestId, write.captainId, owed);
  if (write.step === 'confirm') return (await database.one('SELECT status FROM cash_entries WHERE id = ?', write.entryId))?.status === 'confirmed';
  const order = await database.one('SELECT status, driver_id, collected_cents, price FROM orders WHERE id = ?', write.orderId);
  if (!order || order.driver_id !== write.captainId || !reached[write.step].includes(order.status)) return false;
  if (write.step === 'accept') return true;
  if (!await database.one('SELECT 1 AS yes FROM order_actions WHERE user_id = ? AND request_id = ? AND http_status = 200', write.captainId, requestId)) return false;
  return write.step !== 'deliver' || order.collected_cents === order.price * 100;
}

/** Nothing torn, and exactly one row for every write that was acknowledged: no loss, no duplicate, no order nobody asked for. */
export async function assertOneOutcomeEach(database, journeys) {
  if (database.backend === 'sqlite') {
    assert.equal((await database.one('PRAGMA integrity_check')).integrity_check, 'ok');
    assert.deepEqual(await database.all('PRAGMA foreign_key_check'), []);
  }
  const all = journeys.flatMap(item => item.acknowledged);
  for (const write of all) assert.ok(await saved(database, write), `acknowledged ${write.step} of order ${write.orderId} is missing`);
  const count = async (table, where = '1 = 1') => Number((await database.one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)).n), told = step => all.filter(write => write.step === step).length;
  assert.equal(await count('orders'), told('book'), 'orders');
  assert.equal(await count('order_commands'), told('book'), 'booking commands');
  assert.equal(await count('orders', 'driver_id IS NOT NULL'), told('accept'), 'accepted orders');
  assert.equal(await count('order_actions'), told('arrive') + told('pickup') + told('deliver'), 'captain steps');
  assert.equal(await count('orders', "status = 'completed'"), told('deliver'), 'delivered orders');
  assert.equal(await count('cash_entries', "kind = 'remittance'"), told('remit'), 'cash handovers');
  assert.equal(await count('cash_entries', "kind = 'remittance' AND status = 'confirmed'"), told('confirm'), 'confirmed handovers');
}
