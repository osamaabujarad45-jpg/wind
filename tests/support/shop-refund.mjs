import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Persistence } from '../../server/db/persistence.ts';
import { registerShop } from '../../server/domain/shop.ts';
import { captainTripPaySql, refundBooksSql, verifiedRefund } from '../../server/domain/shop-refund-books.ts';
import { assertDamageCaught } from './api.mjs';

const path = id => `/admin/orders/${id}/shop/refund`;
const command = (reason, amountAgorot = 1000) => ({ requestId: randomUUID(), reason, amountAgorot });
const sell = (ctx, fault) => ctx.soldFor((goods, fee) => goods + fee, null, fault);
const cleared = (ctx, id) => ctx.one("SELECT id FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'", id);

async function bookTotals({ one }, id) {
  const row = await one(`SELECT
      SUM(CASE WHEN kind = 'goods' THEN amount_agorot ELSE 0 END) AS gross,
      SUM(CASE WHEN book = 'merchant' THEN amount_agorot ELSE 0 END) AS merchant,
      SUM(CASE WHEN book = 'wind' THEN amount_agorot ELSE 0 END) AS wind,
      SUM(CASE WHEN book = 'captain' THEN amount_agorot ELSE 0 END) AS relief,
      SUM(CASE WHEN kind = 'refund' THEN amount_agorot ELSE 0 END) AS refunds
    FROM shop_ledger WHERE order_id = ?`, id);
  return [row.gross, row.merchant, row.wind, row.relief, row.refunds];
}

async function checkPair({ one, captain }, id, request, payer) {
  const ref = `shop-refund-${id}-${request.requestId}`;
  const debit = await one('SELECT * FROM shop_ledger WHERE business_ref = ?', ref);
  const relief = await one('SELECT * FROM shop_ledger WHERE business_ref = ?', ref + '-relief');
  assert.deepEqual([debit.order_id, debit.driver_id, debit.book, debit.kind, debit.amount_agorot],
    [id, captain.user.id, payer, 'refund', -1000]);
  assert.deepEqual([relief.order_id, relief.driver_id, relief.book, relief.kind, relief.amount_agorot, relief.reference],
    [id, captain.user.id, 'captain', 'refund_relief', 1000, ref]);
}

async function remittance({ call, captain, admin }, amountCents) {
  const handover = await call('/admin/cash/remittance', { token: admin.token,
    body: { driverId: captain.user.id, amountCents, requestId: randomUUID() } });
  return () => call(`/driver/cash/${handover.id}/confirm`, { token: captain.token, body: { decision: 'confirm' } });
}

const damagedCredits = [
  ['duplicate audit', `INSERT INTO security_events(actor_id, order_id, action, detail, created_at)
    SELECT actor_id, order_id, action, detail, created_at FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND'`],
  ['missing debit', "DELETE FROM shop_ledger WHERE order_id = ? AND kind = 'refund'"],
  ['wrong relief key', "UPDATE shop_ledger SET business_ref = 'unrelated' WHERE order_id = ? AND kind = 'refund_relief'"],
  ['wrong actor', "UPDATE shop_ledger SET actor_id = driver_id WHERE order_id = ? AND kind = 'refund_relief'"],
  ['relief relabeled as pay', "UPDATE shop_ledger SET kind = 'trip_pay' WHERE order_id = ? AND kind = 'refund_relief'"],
  ['unknown captain entry', `UPDATE shop_ledger SET kind = 'unknown', business_ref = 'unrelated', reference = NULL
    WHERE order_id = ? AND kind = 'refund_relief'`],
];

// Use the live clearance handler against an isolated copy of an uncleared
// HTTP sale. The confirmed cash is exactly 1000 short without valid relief.
async function exerciseClearance(copy, id, driverId, owedCents) {
  const db = new Persistence({ sqlite: copy });
  const snapshot = copy.prepare("SELECT detail FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_OWED'").get(id);
  const then = JSON.parse(snapshot.detail);
  const tripPay = copy.prepare(`SELECT COALESCE(SUM(amount_agorot), 0) AS paid FROM shop_ledger
    WHERE order_id = ? AND ${captainTripPaySql}`);
  const shop = registerShop(() => {}, {
    db, lockCashDriver: async driver => assert.equal(driver, driverId),
    cashSnapshot: async () => ({ ...then, owedCents, settledCents: then.settledCents + then.owedCents - 1000 + tripPay.get(id).paid }),
  });
  for (const [label, sql] of [['valid credit', null], ...damagedCredits]) {
    copy.exec('BEGIN');
    try {
      if (sql) assert.equal(copy.prepare(sql).run(id).changes, 1);
      assert.equal(tripPay.get(id).paid, 0, `${label} must never earn trip pay`);
      await shop.releaseSettledGoods({ status: 'confirmed', kind: 'remittance', driver_id: driverId, id: then.cashSeq + 1 });
      const count = copy.prepare("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_CLEARED'").get(id).n;
      assert.equal(count, sql ? 0 : 1, `${label}, balance ${owedCents}`);
    } finally { copy.exec('ROLLBACK'); }
  }
  await db.close();
}

async function checkDamagedCredits(ctx, id) {
  assertDamageCaught(process.env.DB_PATH, damagedCredits.map(([, sql]) => ['shop_refund_transfer', id, sql]));
  const file = process.env.DB_PATH + '.refund-copy';
  await ctx.db.run('VACUUM INTO ?', file);
  const copy = new DatabaseSync(file);
  try {
    copy.exec('DROP TRIGGER shop_ledger_append_only_u; DROP TRIGGER shop_ledger_append_only_d');
    for (const owed of [2000, 0]) await exerciseClearance(copy, id, ctx.captain.user.id, owed);
  } finally {
    copy.close();
    rmSync(file);
  }
}

async function checkLiability(ctx, payer) {
  const { call, admin, captain, captainCash, zeroCaptainBalance, owe } = ctx;
  const statement = () => call('/merchant/statement', { token: ctx.owner.token });
  const opening = await statement();
  const { id, value } = await sell(ctx, payer);
  assert.equal(value, 5700);
  const earnings = () => call('/driver/earnings', { token: captain.token });
  const before = await earnings(), cash = await captainCash();
  const first = command('Missing sealed goods');
  const post = body => call(path(id), { token: admin.token, body });
  await Promise.all([post(first), post(first)]);
  await checkPair(ctx, id, first, payer);
  assert.equal((await captainCash()).owedCents, cash.owedCents - 1000);
  assert.deepEqual(await earnings(), before, 'refunded goods earn no trip pay');
  // 5700 gross, 200 service, 570 commission. Merchant fault returns 100 of commission per 1000.
  const merchant = payer === 'merchant';
  if (merchant && ctx.db.backend === 'sqlite') await checkDamagedCredits(ctx, id);
  assert.deepEqual(await bookTotals(ctx, id), merchant ? [5700, 4230, 670, 1000, -1000] : [5700, 5130, -230, 1000, -1000]);
  const held = await statement();
  assert.equal(held.balanceAgorot - opening.balanceAgorot, merchant ? 4230 : 5130);
  assert.equal(held.payableAgorot, opening.payableAgorot);
  // The remaining door cash plus this refund settles the original snapshot
  // even when new debt keeps the captain's aggregate balance positive.
  await owe(2000);
  await (await remittance(ctx, cash.owedCents - 1001))();
  assert.equal(await cleared(ctx, id), undefined, 'one agora short after relief');
  await (await remittance(ctx, 1))();
  assert.ok(await cleared(ctx, id));
  await post(first);
  await post(command('Second damaged item'));
  assert.equal((await captainCash()).owedCents, 2000, 'new debt cannot reopen cleared goods');
  assert.deepEqual(await bookTotals(ctx, id), merchant ? [5700, 3330, 570, 1000, -2000] : [5700, 5130, -1230, 1000, -2000]);
  assert.equal((await statement()).payableAgorot - opening.payableAgorot, merchant ? 3330 : 5130);
  assert.deepEqual(await earnings(), before);
  await zeroCaptainBalance();
  return id;
}

async function checkNoFault(ctx) {
  const { id } = await sell(ctx, 'none');
  for (const side of ['captain', 'office']) {
    const before = await ctx.captainCash();
    await ctx.err(path(id), { token: ctx.admin.token, body: command(`No fault ${side}`) }, 409, 'fault_required');
    assert.equal((await ctx.captainCash()).owedCents, before.owedCents);
    assert.deepEqual(await bookTotals(ctx, id), [5700, 5130, 770, 0, 0]);
    await ctx.zeroCaptainBalance();
    assert.ok(await cleared(ctx, id));
  }
  return id;
}

async function checkSeparateOrders(ctx) {
  const older = await sell(ctx, 'wind');
  const due = (await ctx.captainCash()).owedCents;
  const later = await sell(ctx, 'wind');
  const confirm = await remittance(ctx, due - 1);
  await confirm();
  const refund = (id, amount) => ctx.call(path(id), {
    token: ctx.admin.token, body: command('Damaged item on this order', amount),
  });
  await refund(later.id, 500);
  assert.equal(await cleared(ctx, older.id), undefined, 'a later refund cannot release older goods');
  await refund(older.id, 1);
  assert.ok(await cleared(ctx, older.id), 'the matching relief closes the one-agora shortfall');
  assert.equal(await cleared(ctx, later.id), undefined);
  await ctx.zeroCaptainBalance();
  assert.ok(await cleared(ctx, later.id));
}

async function checkHistoricalReceipt(ctx) {
  const { db, admin, call, err, one } = ctx;
  const { id } = await sell(ctx, 'wind');
  const legacy = command('Historical debit', 100), fresh = command('New debit');
  const ref = `shop-refund-${id}-${legacy.requestId}`;
  await db.atomic({ purpose: 'test' }, async () => {
    // Simulate an installed database predating both the custody snapshot and funding fields.
    await db.run("DELETE FROM security_events WHERE order_id = ? AND action = 'SHOP_GOODS_CASH_OWED'", id);
    await db.run(`INSERT INTO shop_ledger (order_id, merchant_id, book, kind, amount_agorot, note, actor_id, business_ref, created_at)
      SELECT order_id, merchant_id, 'wind', 'refund', -100, ?, ?, ?, ? FROM shop_orders WHERE order_id = ?`,
    legacy.reason, admin.user.id, ref, Date.now(), id);
    await db.run(`INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, 'SHOP_REFUND', ?, ?)`,
      admin.user.id, id, JSON.stringify({ amount: 100, payer: 'wind', reason: legacy.reason }), Date.now());
  });
  const replay = await call(path(id), { token: admin.token, body: legacy });
  assert.equal(replay.shop.refundAgorot, 100);
  await err(path(id), { token: admin.token, body: { ...legacy, settlementMethod: 'cash' } }, 409, 'idempotency_conflict');
  const reject = () => err(path(id), { token: admin.token, body: fresh }, 409, 'shop_state');
  await reject();
  await ctx.zeroCaptainBalance();
  assert.ok(await cleared(ctx, id));
  await reject();
  assert.deepEqual(await bookTotals(ctx, id), [5700, 5130, 670, 0, -100]);
  assert.equal((await one("SELECT COUNT(*) n FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND'", id)).n, 1);
  return id;
}

// Hold the real PG confirmation after it locks users. Start the refund and let
// confirmation commit only once the refund requests that lock, before pinning its order.
async function handoverRace(db, confirm, refund) {
  if (db.backend === 'sqlite') return Promise.all([confirm(), refund()]);
  const held = Promise.withResolvers(), waiting = Promise.withResolvers();
  const read = db.one;
  let locks = 0, timedOut = false;
  const sequence = [];
  db.one = async function (sql, ...args) {
    if (/FROM orders WHERE id\s*=\s*\?.*FOR (NO KEY )?UPDATE/.test(sql)) sequence.push('order');
    if (!sql.includes("role = 'driver' FOR UPDATE")) return read.call(this, sql, ...args);
    sequence.push('captain');
    if (++locks === 1) {
      const row = await read.call(this, sql, ...args);
      held.resolve();
      await waiting.promise;
      return row;
    }
    waiting.resolve();
    return read.call(this, sql, ...args);
  };
  const timeout = setTimeout(() => { timedOut = true; held.resolve(); waiting.resolve(); }, 5000);
  try {
    const confirmation = confirm();
    await held.promise;
    const result = await Promise.all([confirmation, refund()]);
    assert.equal(timedOut, false, 'both commands reached the captain lock before confirmation resumed');
    assert.ok(sequence.indexOf('order') >= 2, 'neither command could lock the order ahead of the captain');
    assert.ok(locks >= 3, 'confirmation, refund and clearance all took the captain lock');
    return result;
  } finally {
    clearTimeout(timeout);
    db.one = read;
  }
}

async function checkRace(ctx) {
  const { admin, call, one, db } = ctx;
  const { id } = await sell(ctx, 'wind');
  const amountCents = (await ctx.captainCash()).owedCents;
  const confirm = await remittance(ctx, amountCents);
  const body = command('Partial refund racing handover', 333);
  if (db.backend === 'postgres') {
    body.commandId = randomUUID();
    body.expectedVersion = (await one('SELECT version FROM orders WHERE id = ?', id)).version;
  }
  const refund = () => call(path(id), { token: admin.token, body });
  await handoverRace(db, confirm, refund);
  await refund();
  const event = await one("SELECT id, detail FROM security_events WHERE order_id = ? AND action = 'SHOP_REFUND'", id);
  const office = (await cleared(ctx, id)).id < event.id;
  if (db.backend === 'postgres') assert.ok(office, 'the holder of the captain lock cleared first');
  assert.equal(JSON.parse(event.detail).source, office ? 'office' : 'captain');
  assert.deepEqual(await bookTotals(ctx, id), [5700, 5130, 437, office ? 0 : 333, -333]);
  assert.equal((await ctx.captainCash()).owedCents, office ? 0 : -333);
  await ctx.zeroCaptainBalance();
  return id;
}

export const settlementMismatchCases = [
  ['debit account_credit vs audit cash', 'account_credit', 'cash'],
  ['both account_credit', 'account_credit', 'account_credit'],
  ['null debit vs cash audit', null, 'cash'],
  ['cash debit vs null audit', 'cash', null],
];

async function insertUnclearedOrder(db, { merchantId, customerId, driverId, actorId }) {
  const now = Date.now();
  const orderId = Number((await db.run(
    `INSERT INTO orders(customer_id,driver_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,created_at,updated_at,completed_at)
     VALUES(?,?,'shop',0,'ramallah','ramallah','Shop','Home','0599510003','Fixture','shop',0,10,0,'completed',?,?,?)`,
    customerId, driverId, now, now, now,
  )).lastInsertRowid);
  await db.run(
    `INSERT INTO shop_orders(order_id,merchant_id,merchant_state,accept_deadline,goods_estimate_agorot,goods_cap_agorot,goods_agorot,delivery_fee_agorot,service_fee_agorot,agree_limit,pickup_code)
     VALUES(?,?,'handed_over',?,1000,1000,1000,1000,0,0.1,'1234')`,
    orderId, merchantId, now,
  );
  await db.run("INSERT INTO shop_faults(order_id,result,actor_id,note,created_at) VALUES(?,'wind',?,'Fixture fault',?)", orderId, actorId, now);
  await db.run("INSERT INTO security_events(order_id,actor_id,action,detail,created_at) VALUES(?,?,'SHOP_GOODS_CASH_OWED',?,?)",
    orderId, actorId, JSON.stringify({ owedCents: 1000, settledCents: 0, cashSeq: 0 }), now);
  return orderId;
}

async function insertSyntheticRefund(db, { orderId, driverId, actorId, debitMethod, auditMethod, source = 'captain', amount = 17 }) {
  const businessRef = `shop-refund-${orderId}-${randomUUID()}`;
  const reason = 'Settlement verification fixture';
  const detail = { orderId, actorId, driverId, reason, businessRef, amount, source, payer: 'wind',
    ...(auditMethod !== null ? { settlementMethod: auditMethod } : {}) };
  await db.run(`INSERT INTO shop_ledger (order_id, merchant_id, driver_id, book, kind, amount_agorot, note, settlement_method, actor_id, business_ref, created_at)
    SELECT order_id, merchant_id, ?, 'wind', 'refund', ?, ?, ?, ?, ?, ? FROM shop_orders WHERE order_id = ?`,
  driverId, -amount, reason, debitMethod, actorId, businessRef, Date.now(), orderId);
  if (source === 'captain') {
    await db.run(`INSERT INTO shop_ledger (order_id, driver_id, book, kind, amount_agorot, note, actor_id, business_ref, reference, created_at)
      VALUES (?, ?, 'captain', 'refund_relief', ?, 'Goods cash replenished', ?, ?, ?, ?)`,
    orderId, driverId, amount, actorId, `${businessRef}-relief`, businessRef, Date.now());
  }
  await db.run("INSERT INTO security_events (order_id, actor_id, action, detail, created_at) VALUES (?, ?, 'SHOP_REFUND', ?, ?)",
    orderId, actorId, JSON.stringify(detail), Date.now());
  return businessRef;
}

async function checkSettlementReconciliation(db, cases) {
  const { wind: sourceOrderId, driverId, actorId } = cases;
  for (const [label, debitMethod, auditMethod, allowed] of [
    ...settlementMismatchCases.map(item => [...item, false]),
    ['genuine historical null pair', null, null, true],
    ['matching cash pair', 'cash', 'cash', true],
  ]) {
    await assert.rejects(db.atomic({ purpose: 'test' }, async () => {
      const base = await db.one('SELECT o.customer_id, s.merchant_id FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.id = ?', sourceOrderId);
      const orderId = await insertUnclearedOrder(db, { merchantId: Number(base.merchant_id), customerId: Number(base.customer_id), driverId, actorId });
      const ref = await insertSyntheticRefund(db, { orderId, driverId, actorId, debitMethod, auditMethod, source: 'captain' });
      for (const [scope, args] of [['captain', [driverId]], ['all', []]]) {
        const rows = await db.all(refundBooksSql(db.backend, scope, true), ...args);
        const match = rows.find(row => row.reference === ref);
        assert.ok(match, `${label} appears in ${scope} refundBooksSql`);
        assert.equal(verifiedRefund(match) !== null, allowed, `${label} (${scope})`);
      }
      throw new Error('rollback_synthetic_refund');
    }), /rollback_synthetic_refund/);
  }
}

export async function checkImportSettlementMismatches(db, cases, ledger, actor) {
  const { wind: orderId, driverId, actorId } = cases;
  for (const [label, debitMethod, auditMethod] of settlementMismatchCases) {
    await assert.rejects(db.atomic({ purpose: 'test' }, async () => {
      await insertSyntheticRefund(db, { orderId, driverId, actorId, debitMethod, auditMethod, source: 'office' });
      await assert.rejects(ledger.importLegacy(actor), /idempotency_conflict/, `${label} must reject importLegacy`);
      throw new Error('rollback_mismatch');
    }), /rollback_mismatch/);
  }
}

export async function checkRefundCustody(ctx) {
  await ctx.zeroCaptainBalance();
  const merchant = await checkLiability(ctx, 'merchant');
  const wind = await checkLiability(ctx, 'wind');
  const none = await checkNoFault(ctx);
  await checkSeparateOrders(ctx);
  const race = await checkRace(ctx);
  const historical = await checkHistoricalReceipt(ctx);
  const cases = { merchant, wind, none, race, historical, driverId: ctx.captain.user.id, actorId: ctx.admin.user.id };
  await checkSettlementReconciliation(ctx.db, cases);
  return cases;
}
