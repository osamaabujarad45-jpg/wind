// One parcel's life as seven writes, from booking to the captain confirming his cash handover. Shared by the storage tests:
// every write records its immutable original request and acknowledged response (order, customer, captain, action, amounts and
// record ids), so after a refusal or sudden stop the saved rows are compared against immutable witness values—never against
// another mutable database column. Synthetic people only.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Persistence } from '../../server/db/persistence.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const payloadHash = value => sha(JSON.stringify(canonical(value)));
function requestHash({ step, body }, order) {
  const payload = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'requestId'));
  if (step === 'book') return payloadHash(payload);
  if (['arrive', 'pickup', 'deliver'].includes(step)) return payloadHash({ ...payload, id: Number(order.id) });
}
export const expectedParcelPrice = 20;
export const expectedParcelCommission = 3;
export const expectedParcelCollectedCents = expectedParcelPrice * 100;
export const expectedParcelOwedCents = expectedParcelCommission * 100; // Wind's share of the ₪20 parcel: handed over in full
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
export function journey({ base, admin, customer, captain, from, fetchImpl = fetch, beforeSend }) {
  let { acknowledged, step, order, entry, pending } = structuredClone(from ?? { acknowledged: [], step: 0 });
  const advance = (expectedStatus, extra = {}) => ({ path: `/orders/${order.id}/advance`, token: captain.token, body: { requestId: randomUUID(), expectedStatus, ...extra } });
  const build = {
    book: () => ({ path: '/orders', token: customer.token, body: { requestId: randomUUID(), service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus',
      pickupNote: 'Synthetic start', dropoffNote: 'Synthetic end', contact: customer.phone, detail: 'Synthetic box', option: 'small', loadingHelp: false, shared: false, quotedPrice: expectedParcelPrice } }),
    accept: () => ({ path: `/jobs/${order.id}/accept`, token: captain.token, body: {} }),
    arrive: () => advance('assigned'),
    pickup: () => advance('at_pickup', { code: order.pickupCode }),
    deliver: () => advance('in_transit', { code: order.handoverCode, collectedCents: expectedParcelCollectedCents }),
    remit: () => ({ path: '/admin/cash/remittance', token: admin.token, body: { requestId: randomUUID(), driverId: captain.id, amountCents: expectedParcelOwedCents, note: 'Synthetic handover' } }),
    confirm: () => ({ path: `/driver/cash/${entry.id}/confirm`, token: captain.token, body: { decision: 'confirm' } }),
  };
  /** Sends the pending write, the very same one after a failure, and answers { status, value } or { status: 0 } without a reply. */
  async function send() {
    beforeSend?.();
    pending ??= { step: steps[step], ...build[steps[step]]() };
    let status = 0, value;
    try {
      const response = await fetchImpl(base() + pending.path, { method: 'POST', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pending.token}` }, body: JSON.stringify(pending.body) });
      const body = await response.text(); // the status alone is no acknowledgement: the reply can still be cut
      status = response.status; value = JSON.parse(body);
    } catch { return { step: pending.step, status: 0 }; }
    const sent = pending.step;
    if (status === 200) {
      if (sent === 'book') {
        assert.equal(Number(value.price), expectedParcelPrice, `unexpected booked price: ${value.price}`);
        order = value;
      }
      if (sent === 'accept') {
        assert.equal(Number(value.price), expectedParcelPrice, `unexpected accepted price: ${value.price}`);
        assert.equal(Number(value.commission), expectedParcelCommission, `unexpected accepted commission: ${value.commission}`);
        order = { ...order, price: value.price, commission: value.commission };
      }
      if (sent === 'remit') {
        assert.equal(Number(value.amountCents ?? value.amount_cents), expectedParcelOwedCents, `unexpected remittance amount: ${JSON.stringify(value)}`);
        entry = value;
      }
      // Immutable witness of original request and acknowledged response.
      acknowledged.push({
        step: sent,
        orderId: Number(order.id),
        entryId: entry?.id == null ? undefined : Number(entry.id),
        requestId: pending.body.requestId,
        customerId: customer.id,
        captainId: captain.id,
        adminId: admin.id,
        expectedPrice: expectedParcelPrice,
        expectedCommission: sent === 'book' ? undefined : expectedParcelCommission,
        expectedCollectedCents: sent === 'deliver' ? Number(pending.body.collectedCents) : undefined,
        expectedAmountCents: sent === 'remit' || sent === 'confirm' ? expectedParcelOwedCents : undefined,
        expectedNote: sent === 'remit' ? pending.body.note : undefined,
        expectedFromStatus: pending.body.expectedStatus,
        responseStatus: value?.status,
        requestPayloadHash: requestHash(pending, order),
        responsePayloadHash: payloadHash(value ?? null),
        responseError: null,
      });
      pending = undefined;
      step = (step + 1) % steps.length;
    }
    return { step: sent, status, value };
  }
  return {
    send,
    acknowledged,
    copy: () => structuredClone({ acknowledged, step, order, entry, pending }),
    get next() { return steps[step]; },
    get pending() {
      return pending && {
        ...pending,
        requestPayloadHash: requestHash(pending, order),
        orderId: order?.id == null ? undefined : Number(order.id),
        entryId: entry?.id == null ? undefined : Number(entry.id),
        customerId: customer.id,
        captainId: captain.id,
        adminId: admin.id,
        expectedPrice: order?.price == null ? expectedParcelPrice : Number(order.price),
        expectedCommission: order?.commission == null ? expectedParcelCommission : Number(order.commission),
        expectedCollectedCents: pending.step === 'deliver' ? Number(pending.body.collectedCents) : undefined,
        expectedAmountCents: pending.step === 'remit' || pending.step === 'confirm' ? expectedParcelOwedCents : undefined,
        expectedNote: pending.step === 'remit' ? pending.body.note : undefined,
      };
    },
  };
}

const reached = { accept: ['assigned', 'at_pickup', 'in_transit', 'completed'], arrive: ['at_pickup', 'in_transit', 'completed'], pickup: ['in_transit', 'completed'], deliver: ['completed'] };
/** Whether the write is in the database matching its immutable original request and acknowledged values. */
export async function saved(database, write) {
  const requestId = write.requestId ?? write.body?.requestId;
  const isPending = write.body !== undefined;
  if (write.step === 'book') {
    const command = await database.one(
      'SELECT c.order_id, c.payload_hash, o.customer_id, o.price, o.commission FROM order_commands c JOIN orders o ON o.id = c.order_id AND o.customer_id = c.user_id WHERE c.user_id = ? AND c.request_id = ?',
      write.customerId, requestId,
    );
    if (!command) return false;
    if (!isPending && Number(command.order_id) !== write.orderId) return false;
    return Number(command.customer_id) === write.customerId
      && Boolean(write.requestPayloadHash) && command.payload_hash === write.requestPayloadHash
      && Number(command.price) === (write.expectedPrice ?? expectedParcelPrice);
  }
  if (write.step === 'remit') {
    const row = await database.one(
      "SELECT id, driver_id, recorded_by, kind, amount_cents, note FROM cash_entries WHERE request_id = ? AND driver_id = ? AND kind = 'remittance'",
      requestId, write.captainId,
    );
    if (!row) return false;
    if (!isPending && Number(row.id) !== write.entryId) return false;
    return Number(row.driver_id) === write.captainId
      && (write.adminId == null || Number(row.recorded_by) === write.adminId)
      && Number(row.amount_cents) === (write.expectedAmountCents ?? expectedParcelOwedCents)
      && (write.expectedNote == null || row.note === write.expectedNote);
  }
  if (write.step === 'confirm') {
    const row = await database.one(
      "SELECT id, driver_id, kind, amount_cents, status, decided_at FROM cash_entries WHERE id = ?",
      write.entryId,
    );
    return !!row
      && Number(row.driver_id) === write.captainId
      && row.kind === 'remittance'
      && Number(row.amount_cents) === (write.expectedAmountCents ?? expectedParcelOwedCents)
      && row.status === 'confirmed'
      && row.decided_at != null;
  }
  const order = await database.one(
    'SELECT customer_id, status, driver_id, collected_cents, price, commission, completed_at FROM orders WHERE id = ?',
    write.orderId,
  );
  if (!order) return false;
  if (Number(order.customer_id) !== write.customerId || Number(order.driver_id) !== write.captainId) return false;
  if (Number(order.price) !== (write.expectedPrice ?? expectedParcelPrice)
    || Number(order.commission) !== (write.expectedCommission ?? expectedParcelCommission)) return false;
  if (!reached[write.step].includes(order.status)) return false;
  if (write.step === 'accept') return true;
  const action = await database.one(
    'SELECT payload_hash, error FROM order_actions WHERE order_id = ? AND user_id = ? AND request_id = ? AND http_status = 200',
    write.orderId, write.captainId, requestId,
  );
  if (!action || action.error !== null || !write.requestPayloadHash || action.payload_hash !== write.requestPayloadHash) return false;
  if (write.step !== 'deliver') return true;
  const expectedCollected = write.expectedCollectedCents ?? expectedParcelCollectedCents;
  return Number(order.collected_cents) === expectedCollected && order.completed_at != null;
}

/** Nothing torn, and every acknowledged write and money total matches its immutable witness: no loss, no duplicate, no mutation. */
export async function assertOneOutcomeEach(database, journeys) {
  if (database.backend === 'sqlite') {
    assert.equal((await database.one('PRAGMA integrity_check')).integrity_check, 'ok');
    assert.deepEqual(await database.all('PRAGMA foreign_key_check'), []);
  }
  const all = journeys.flatMap(item => item.acknowledged);
  for (const write of all) assert.ok(await saved(database, write), `acknowledged ${write.step} of order ${write.orderId} is missing or altered`);
  const count = async (table, where = '1 = 1') => Number((await database.one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)).n);
  const sum = async (sql) => Number((await database.one(sql)).n ?? 0);
  const ofStep = step => all.filter(write => write.step === step);
  const booked = ofStep('book'), accepted = ofStep('accept'), arrived = ofStep('arrive'), picked = ofStep('pickup');
  const delivered = ofStep('deliver'), remitted = ofStep('remit'), confirmed = ofStep('confirm');
  assert.equal(await count('orders'), booked.length, 'orders');
  assert.equal(await count('order_commands'), booked.length, 'booking commands');
  assert.equal(await count('orders', 'driver_id IS NOT NULL'), accepted.length, 'accepted orders');
  assert.equal(await count('order_actions'), arrived.length + picked.length + delivered.length, 'captain steps');
  assert.equal(await count('orders', "status = 'completed'"), delivered.length, 'delivered orders');
  assert.equal(await count('cash_entries', "kind = 'remittance'"), remitted.length, 'cash handovers');
  assert.equal(await count('cash_entries', "kind = 'remittance' AND status = 'confirmed'"), confirmed.length, 'confirmed handovers');
  // Immutable aggregate money totals compared directly against acknowledged witness values.
  assert.equal(await sum('SELECT COALESCE(SUM(price), 0) AS n FROM orders'), booked.reduce((n, w) => n + w.expectedPrice, 0), 'total order price');
  assert.equal(await sum('SELECT COALESCE(SUM(commission), 0) AS n FROM orders WHERE driver_id IS NOT NULL'), accepted.reduce((n, w) => n + w.expectedCommission, 0), 'total order commission');
  assert.equal(await sum("SELECT COALESCE(SUM(collected_cents), 0) AS n FROM orders WHERE status = 'completed'"), delivered.reduce((n, w) => n + w.expectedCollectedCents, 0), 'total collected cents');
  assert.equal(await sum("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries WHERE kind = 'remittance'"), remitted.reduce((n, w) => n + w.expectedAmountCents, 0), 'total remitted cents');
  assert.equal(await sum("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries WHERE kind = 'remittance' AND status = 'confirmed'"), confirmed.reduce((n, w) => n + w.expectedAmountCents, 0), 'total confirmed remittance cents');
}
