import assert from 'node:assert/strict';
import { Ledger } from '../server/domain/ledger.ts';
import { randomUUID } from 'node:crypto';
import { fixture } from './eligibility-support.mjs';
import { Payments, FakePaymentsProvider } from '../server/domain/payments.ts';
import { DurableWorker } from '../server/worker.ts';
import { NON_LEGACY_TABLES } from '../server/migrate.ts';
const f = await fixture('payments');
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const provider = new FakePaymentsProvider('timeout', 'captured');
const refundTransactions = [];
provider.refund = async function(id, amount) { refundTransactions.push(f.db.inTransaction); return { outcome: this.outcome, providerRef: `fake:${id}` }; };
const pay = new Payments(f.db, fail, provider, (_event, signature) => signature === 'test-signature');
try {
  assert.equal((await f.db.one('SELECT version FROM schema_migrations WHERE version=17')).version, 17);
  for (const table of ['payment_intents','payment_attempts','payment_events','refunds','merchant_cod','merchant_cod_events']) assert.ok(NON_LEGACY_TABLES.has(table));
  const order = await f.book(); const customer = {...f.customer.user, status:'active'}, admin = {...f.admin.user, status:'active'}, driver = {...f.d1.user,status:'active'};
  await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=created_at WHERE id=?", driver.id, order.id);
  const original = await f.db.one('SELECT price_minor,commission_minor FROM orders WHERE id=?', order.id);
  assert.ok(original.price_minor > 1, 'fixture price must exercise partial refunds');
  const ledger = await f.db.one('SELECT count(*) AS n FROM ledger_journals');
  const intent = await pay.createIntent(customer, order.id, {amountMinor:original.price_minor});
  assert.equal(intent.status, 'pending'); assert.equal((await pay.createIntent(customer, order.id, {amountMinor:original.price_minor})).id, intent.id); assert.equal(provider.calls, 1);
  const event = {provider:'fake',providerEventId:randomUUID(),intentId:intent.id,eventType:'captured'};
  await assert.rejects(pay.applyProviderEvent(event, 'forged'), e => e.status === 401);
  assert.equal((await pay.query(customer, order.id)).status, 'captured'); assert.equal(provider.calls, 1);
  assert.equal((await pay.applyProviderEvent(event, 'test-signature')).applied, false);
  const dup = await pay.applyProviderEvent(event, 'test-signature'); assert.equal(dup.applied, false);
  assert.equal((await f.db.one('SELECT count(*) AS n FROM payment_events')).n, 1);
  assert.equal((await pay.applyProviderEvent({...event,providerEventId:randomUUID(),eventType:'pending'}, 'test-signature')).applied, false);
  const hook = async (sig, evt) => { const res = await fetch(`${f.a.base}/payments/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-payment-signature': sig }, body: JSON.stringify(evt) }); return { status: res.status, data: await res.json() }; };
  assert.equal((await hook('forged', { ...event, providerEventId: randomUUID() })).status, 401);
  const hookOk = await hook('test-signature', { ...event, providerEventId: randomUUID(), eventType: 'failed' });
  assert.equal(hookOk.status, 401, 'API process registers no test verifier: every webhook signature is rejected there');
  assert.equal((await pay.getIntent(customer, order.id)).status, 'captured');
  await assert.rejects(pay.refund(admin, intent.id, original.price_minor + 1, 'test reason'), e => e.status === 400 && e.message === 'refund_exceeds_capture');
  provider.outcome = 'captured'; const partial = Math.max(1, Math.floor(original.price_minor / 2));
  assert.equal((await pay.refund(admin, intent.id, partial, 'test reason')).status, 'completed');
  assert.deepEqual(refundTransactions, [false], 'provider refund must run outside a transaction');
  assert.equal((await pay.getIntent(customer, order.id)).status, partial === original.price_minor ? 'refunded' : 'partially_refunded');
  if (partial < original.price_minor) await assert.rejects(pay.refund(admin, intent.id, original.price_minor - partial + 1, 'test reason'), e => e.status === 400 && e.message === 'refund_exceeds_capture');
  // Review regressions: stale replay conflicts, refund requestId replays without a second provider refund, pending reconciles on read.
  await f.db.run('UPDATE orders SET price=?,price_minor=? WHERE id=?', (original.price_minor + 100) / 100, original.price_minor + 100, order.id);
  await assert.rejects(pay.createIntent(customer, order.id, {amountMinor:original.price_minor + 100}), e => e.status === 409 && e.message === 'idempotency_conflict');
  await f.db.run('UPDATE orders SET price=?,price_minor=? WHERE id=?', original.price_minor / 100, original.price_minor, order.id);
  if (partial < original.price_minor) { const rid = randomUUID(); const r1 = await pay.refund(admin, intent.id, 1, 'test reason', rid); const rows = await f.db.one('SELECT count(*) AS n FROM refunds'); const r2 = await pay.refund(admin, intent.id, 1, 'test reason', rid); assert.equal(r2.id, r1.id); assert.deepEqual(await f.db.one('SELECT count(*) AS n FROM refunds'), rows); }
  const order2 = await f.book(); await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=created_at WHERE id=?", driver.id, order2.id);
  const price2 = (await f.db.one('SELECT price_minor FROM orders WHERE id=?', order2.id)).price_minor; provider.outcome = 'timeout';
  assert.equal((await pay.createIntent(customer, order2.id, {amountMinor:price2})).status, 'pending');
  assert.equal((await pay.getIntent(customer, order2.id)).status, 'captured');
  const intent2 = await pay.getIntent(customer, order2.id);
  provider.refund = async () => { throw new Error('provider unavailable'); };
  const unresolved = await pay.refund(admin, intent2.id, price2, 'test reason');
  assert.equal(unresolved.status, 'requested', 'a thrown provider call leaves the refund reserved, never terminal');
  await assert.rejects(pay.refund(admin, intent2.id, price2, 'test reason'), e => e.status === 400 && e.message === 'refund_exceeds_capture');
  provider.refund = async () => ({ outcome: 'failed', providerRef: 'fake' });
  assert.equal(await pay.reconcileRefunds(10, 0), 1, 'a definitive provider failure releases the reservation');
  assert.equal((await f.db.one('SELECT status FROM refunds WHERE id=?::uuid', unresolved.id)).status, 'rejected');
  let release; const waiting = new Promise(resolve => { release = resolve; });
  let called; const started = new Promise(resolve => { called = resolve; });
  let refundCalls = 0;
  provider.refund = async () => { refundCalls++; assert.equal(f.db.inTransaction, false); called(); await waiting; return {outcome:'captured', providerRef:'fake'}; };
  const rid2 = randomUUID(); const pending = pay.refund(admin, intent2.id, price2, 'test reason', rid2);
  await started;
  assert.equal((await pay.refund(admin, intent2.id, price2, 'test reason', rid2)).status, 'requested');
  await assert.rejects(pay.refund(admin, intent2.id, 1, 'test reason'), e => e.status === 400 && e.message === 'refund_exceeds_capture');
  release(); assert.equal((await pending).status, 'completed'); assert.equal(refundCalls, 1);
  await assert.rejects(f.db.scope(async () => { await f.db.exec('BEGIN'); return pay.refund(admin, intent2.id, 1, 'test reason'); }), e => e.status === 409 && e.message === 'refund_in_transaction');
  assert.equal(refundCalls, 1, 'in-transaction refund must not reach the provider');
  // Concurrent same-requestId refunds racing inside reservation: one provider call, one row.
  const order3 = await f.book(); await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=created_at WHERE id=?", driver.id, order3.id);
  const price3 = (await f.db.one('SELECT price_minor FROM orders WHERE id=?', order3.id)).price_minor; provider.outcome = 'timeout';
  assert.equal((await pay.createIntent(customer, order3.id, {amountMinor:price3})).status, 'pending');
  const intent3 = await pay.getIntent(customer, order3.id); assert.equal(intent3.status, 'captured');
  let release3; const waiting3 = new Promise(resolve => { release3 = resolve; });
  let calls3 = 0; provider.refund = async () => { calls3++; assert.equal(f.db.inTransaction, false); await waiting3; return { outcome: 'captured', providerRef: 'fake' }; };
  const rid3 = randomUUID(); const both = Promise.all([pay.refund(admin, intent3.id, price3, 'test reason', rid3), pay.refund(admin, intent3.id, price3, 'test reason', rid3)]);
  release3(); const [ra, rb] = await both; assert.equal(ra.id, rb.id); assert.equal(calls3, 1);
  assert.equal((await f.db.one('SELECT status FROM refunds WHERE id=?::uuid', ra.id)).status, 'completed');
  // T28 unknown refund: a pending/timeout outcome keeps the amount reserved and blocked, and every
  // provider attempt carries the stored business ref so a retry cannot double-spend.
  const order4 = await f.book(); await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=created_at WHERE id=?", driver.id, order4.id);
  const price4 = (await f.db.one('SELECT price_minor FROM orders WHERE id=?', order4.id)).price_minor; provider.outcome = 'pending';
  assert.equal((await pay.createIntent(customer, order4.id, { amountMinor: price4 })).status, 'pending');
  const intent4 = await pay.getIntent(customer, order4.id); assert.equal(intent4.status, 'captured');
  const keys = []; provider.refund = async (id, _amount, key) => { keys.push(key); return { outcome: 'pending', providerRef: `fake:${id}` }; };
  const unknown = await pay.refund(admin, intent4.id, price4, 'synthetic unknown refund');
  assert.equal(unknown.status, 'requested', 'an uncertain provider outcome stays reserved, never rejected');
  const stored = await f.db.one('SELECT business_ref FROM refunds WHERE id=?::uuid', unknown.id);
  assert.equal(keys[0], stored.business_ref, 'provider refund carries the stored business ref as its idempotency key');
  await assert.rejects(pay.refund(admin, intent4.id, price4, 'synthetic retry refund'), e => e.status === 400 && e.message === 'refund_exceeds_capture');
  assert.equal(keys.length, 1, 'the blocked retry never reaches the provider');
  // Bounded sweep: CAS-claims only stale reserved rows, retries with the same key, never regresses a terminal state.
  const worker = new DurableWorker(f.db, { payments: pay, refundStaleMs: 0 });
  assert.equal(await worker.processRefundReconciliation(), 0, 'an unresolved sweep keeps the row reserved');
  assert.equal((await f.db.one('SELECT status FROM refunds WHERE id=?::uuid', unknown.id)).status, 'requested');
  assert.equal(keys[1], keys[0], 'the sweep retry reuses the same idempotency key');
  provider.refund = async (id, _amount, key) => { keys.push(key); return { outcome: 'captured', providerRef: `fake:${id}` }; };
  assert.equal(await worker.processRefundReconciliation(), 1);
  assert.equal(keys[2], keys[0], 'the definitive retry reuses the same idempotency key');
  assert.equal((await f.db.one('SELECT status FROM refunds WHERE id=?::uuid', unknown.id)).status, 'completed');
  assert.equal((await pay.getIntent(customer, order4.id)).status, 'refunded');
  provider.refund = async () => { throw new Error('a terminal refund must never be re-sent'); };
  assert.equal(await worker.processRefundReconciliation(), 0);
  const late = await pay.applyProviderEvent({ provider: 'fake', providerEventId: randomUUID(), intentId: intent4.id, eventType: 'failed' }, 'test-signature');
  assert.equal(late.applied, false, 'a late provider event cannot regress a refunded intent');
  assert.equal((await pay.getIntent(customer, order4.id)).status, 'refunded');
  for (const n of [1, 2, 3]) await f.db.run("INSERT INTO refunds(id,intent_id,business_ref,amount_minor,reason,status,actor_id,created_at) VALUES(?::uuid,?::uuid,?,1,'synthetic sweep bound','requested',?,?)", randomUUID(), intent4.id, `refund:sweep-${n}`, admin.id, Date.now() - 1);
  let boundedCalls = 0; provider.refund = async () => { boundedCalls++; return { outcome: 'failed', providerRef: 'fake' }; };
  const limited = new DurableWorker(f.db, { payments: pay, refundStaleMs: 0, refundSweepLimit: 2 });
  assert.equal(await limited.processRefundReconciliation(), 2); assert.equal(boundedCalls, 2, 'one sweep settles at most refundSweepLimit rows');
  assert.equal(await limited.processRefundReconciliation(), 1); assert.equal(boundedCalls, 3);
  assert.equal(await limited.processRefundReconciliation(), 0);
  // Real HTTP envelope: provider routes own short transactions, so the route reaches the provider
  // instead of failing refund_in_transaction inside the request-long atomic wrapper.
  const h = await fixture('paymentshttp', { WIND_PAYMENTS_TEST_ONLY: '1' });
  try {
    const hOrder = await h.book();
    await h.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=created_at WHERE id=?", h.d1.user.id, hOrder.id);
    const hPrice = (await h.db.one('SELECT price_minor FROM orders WHERE id=?', hOrder.id)).price_minor;
    assert.equal((await h.call(`/orders/${hOrder.id}/payments`, { token: h.customer.token, body: { amountMinor: hPrice } })).status, 'pending');
    assert.equal((await h.call(`/orders/${hOrder.id}/payments`, { token: h.customer.token })).status, 'captured');
    assert.equal((await h.call(`/orders/${hOrder.id}/payments/refund`, { token: h.admin.token, body: { amountMinor: hPrice, reason: 'test reason', requestId: randomUUID() } })).status, 'requested');
  } finally { await h.close(); }
  delete process.env.WIND_GOODS_COD; // G-COD: off by default whatever the schema allows (Sol R3-H6)
  await assert.rejects(pay.createCod(customer, order.id, {beneficiary:'merchant',goodsMinor:1000,remittanceDueAt:Date.now()+10000}), /cod_unavailable/);
  process.env.WIND_GOODS_COD = 'on';
  const goods = { beneficiary: 'merchant', goodsMinor: 1000, remittanceDueAt: Date.now() + 10000 };
  await assert.rejects(pay.createCod(customer, order.id, goods), /cod_unavailable/);
  await f.db.run("UPDATE orders SET status='in_transit',completed_at=NULL WHERE id=?", order.id);
  await assert.rejects(pay.createCod(customer, order.id, goods), /settlement_conflict/, 'a partial card refund cannot open COD');
  await f.db.run("UPDATE orders SET status='completed',completed_at=created_at WHERE id=?", order.id);
  const cashOrderId = order2.id; // the full refund above released this order to cash
  await f.db.run("UPDATE orders SET status='in_transit',completed_at=NULL WHERE id=?", cashOrderId);
  await pay.createCod(customer, cashOrderId, goods);
  assert.equal((await pay.collectCod(driver,cashOrderId,{amountMinor:400})).status,'partial');
  for (const status of ['completed', 'returned']) {
    await f.db.run('UPDATE orders SET status=?,completed_at=created_at WHERE id=?', status, cashOrderId);
    await assert.rejects(pay.createCod(customer, cashOrderId, goods), /cod_unavailable/);
    await assert.rejects(pay.collectCod(driver, cashOrderId, { amountMinor: 100 }), /cod_unavailable/);
  }
  await f.db.run("UPDATE orders SET status='in_transit',completed_at=NULL WHERE id=?", cashOrderId);
  delete process.env.WIND_GOODS_COD;
  await assert.rejects(pay.collectCod(driver,cashOrderId,{amountMinor:601}), e => e.status === 400);
  const finalCollect = randomUUID(), finalRemit = randomUUID();
  assert.equal((await pay.collectCod(driver,cashOrderId,{amountMinor:600,requestId:finalCollect})).status,'collected','existing COD can finish with the flag off');
  await f.db.run("UPDATE orders SET status='completed',completed_at=created_at WHERE id=?", cashOrderId);
  assert.equal(Number((await pay.collectCod(driver,cashOrderId,{amountMinor:600,requestId:finalCollect})).collected_minor), 1000, 'retrying a lost final response does not collect twice');
  await assert.rejects(pay.collectCod(driver,cashOrderId,{amountMinor:500,requestId:finalCollect}), e => e.status === 409 && e.message === 'idempotency_conflict');
  assert.equal((await pay.remitCod(admin,cashOrderId,{payoutRef:'synthetic',requestId:finalRemit})).status,'remitted');
  assert.equal(Number((await pay.remitCod(admin,cashOrderId,{payoutRef:'synthetic',requestId:finalRemit})).remitted_minor), 1000, 'retrying a lost final response does not remit twice');
  assert.deepEqual(await f.db.one('SELECT price_minor,commission_minor FROM orders WHERE id=?', order.id), original);
  assert.deepEqual(await f.db.one('SELECT count(*) AS n FROM ledger_journals'), ledger);
  await assert.rejects(f.db.run('DELETE FROM payment_events WHERE id=?::uuid', dup.event.id));
  process.env.WIND_GOODS_COD = 'on';
  // T31: one settlement authority per order — a standing card capture and a cash collection exclude each
  // other, a full refund releases the order back to cash, and the loser of a race is refused.
  const cashLedger = new Ledger(f.db, fail);
  const asDriver = { id: f.d1.user.id, role: 'driver', status: 'active' };
  const settleByCard = async () => {
    const o = await f.book();
    await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), o.id);
    const priceMinor = Number((await f.db.one('SELECT price_minor FROM orders WHERE id=?', o.id)).price_minor);
    const intent = await pay.createIntent(customer, o.id, { amountMinor: priceMinor });
    await pay.applyProviderEvent({ provider: 'fake', providerEventId: randomUUID(), intentId: intent.id, eventType: 'captured' }, 'test-signature');
    return { id: o.id, priceMinor };
  };
  const cardOnly = await settleByCard();
  const r1 = await cashLedger.createReceipt(asDriver, cardOnly.id);
  await assert.rejects(cashLedger.collect(asDriver, cardOnly.id, { amountMinor: r1.dueMinor }), e => e.status === 409 && e.message === 'settlement_conflict');
  const cashFirst = await f.book();
  await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), cashFirst.id);
  const cashPrice = Number((await f.db.one('SELECT price_minor FROM orders WHERE id=?', cashFirst.id)).price_minor);
  const receipt = await cashLedger.createReceipt(asDriver, cashFirst.id);
  await cashLedger.collect(asDriver, cashFirst.id, { amountMinor: receipt.dueMinor });
  const beforeCashIntent = provider.calls;
  await assert.rejects(pay.createIntent(customer, cashFirst.id, { amountMinor: cashPrice }), e => e.status === 409 && e.message === 'settlement_conflict');
  assert.equal(provider.calls, beforeCashIntent);
  assert.equal(await f.db.one('SELECT id FROM payment_intents WHERE order_id=?', cashFirst.id), undefined);
  // A full card refund releases the order back to cash.
  const refunded = await settleByCard();
  const refundIntent = (await f.db.one('SELECT id FROM payment_intents WHERE order_id=?', refunded.id));
  provider.refund = async (id, _amount, key) => ({ outcome: 'captured', providerRef: `fake:${id}` }); // the release succeeds
  await pay.refund(admin, String(refundIntent.id), refunded.priceMinor, 'Full refund releases the order');
  const refundStatus = (await f.db.one('SELECT status FROM payment_intents WHERE order_id=?', refunded.id)).status;
  assert.equal(refundStatus, 'refunded', `the card release must complete before cash: ${refundStatus}`);
  const r2 = await cashLedger.createReceipt(asDriver, refunded.id);
  assert.equal((await cashLedger.collect(asDriver, refunded.id, { amountMinor: r2.dueMinor })).status, 'collected');
  assert.equal((await pay.query(customer, refunded.id)).status, 'refunded', 'a stale provider capture cannot conflict with valid cash after refund');

  // Authority lost while the provider moves the money refuses nothing: the outcome is still recorded.
  const moved = await settleByCard(), movedIntent = String((await f.db.one('SELECT id FROM payment_intents WHERE order_id=?', moved.id)).id);
  let live = true;
  provider.refund = async id => { live = false; return { outcome: 'captured', providerRef: `fake:${id}` }; };
  await f.db.scope(async () => {
    f.db.guardTransactions(async () => { if (!live) fail(403, 'forbidden'); });
    await pay.refund(admin, movedIntent, moved.priceMinor, 'Authority lost at the provider');
  });
  assert.equal((await f.db.one('SELECT status FROM payment_intents WHERE order_id=?', moved.id)).status, 'refunded');
  // Goods worth nothing leave no cash to record, so they never hold a delivery open.
  const free = await f.book();
  await f.db.run("UPDATE orders SET driver_id=?,status='in_transit',assigned_at=? WHERE id=?", f.d1.user.id, Date.now(), free.id);
  await pay.createCod(admin, free.id, { ...goods, goodsMinor: 0 });
  await pay.needCodRecorded(free.id);
  await f.db.run("UPDATE orders SET status='completed',completed_at=? WHERE id=?", Date.now(), free.id);

  const secondPoll = await f.book();
  await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), secondPoll.id);
  const secondPollPrice = Number((await f.db.one('SELECT price_minor FROM orders WHERE id=?', secondPoll.id)).price_minor);
  const secondPollReceipt = await cashLedger.createReceipt(asDriver, secondPoll.id);
  const cashIntent = await pay.createIntent(customer, secondPoll.id, { amountMinor: secondPollPrice });
  assert.equal((await f.call(`/orders/${secondPoll.id}/cash-receipt/collect`, { token: f.d1.token,
    body: { amountMinor: secondPollReceipt.dueMinor }, expect: 409 })).error, 'settlement_conflict');
  // Reproduce a legacy collector that predates the pending-intent HTTP gate, then deliver a late capture.
  await cashLedger.collect(asDriver, secondPoll.id, { amountMinor: secondPollReceipt.dueMinor });
  await assert.rejects(pay.applyProviderEvent({ provider: 'fake', providerEventId: randomUUID(), intentId: cashIntent.id, eventType: 'captured' }, 'test-signature'), e => e.status === 409 && e.message === 'settlement_conflict');
  let polls = 0;
  provider.query = async id => ({ outcome: ++polls === 1 ? 'pending' : 'captured', providerRef: `fake:${id}` });
  try {
    assert.equal((await pay.query(customer, secondPoll.id)).status, 'pending');
    assert.equal(polls, 1, 'one provider request per poll');
    await assert.rejects(pay.query(customer, secondPoll.id), e => e.status === 409 && e.message === 'settlement_conflict');
    assert.equal(polls, 2, 'the second provider poll must use the same capture gate');
  } finally { delete provider.query; }

  const inFlight = await f.book();
  await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status='completed',completed_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), inFlight.id);
  const inFlightPrice = Number((await f.db.one('SELECT price_minor FROM orders WHERE id=?', inFlight.id)).price_minor);
  const inFlightIntent = await pay.createIntent(customer, inFlight.id, { amountMinor: inFlightPrice });
  const queryStarted = Promise.withResolvers(), resumeQuery = Promise.withResolvers();
  provider.query = async id => {
    queryStarted.resolve();
    await resumeQuery.promise;
    return { outcome: 'captured', providerRef: `fake:${id}` };
  };
  const staleQuery = pay.getIntent(customer, inFlight.id);
  try {
    await Promise.race([queryStarted.promise, staleQuery.then(() => { throw new Error('Query missed the provider barrier'); })]);
    await pay.applyProviderEvent({ provider: 'fake', providerEventId: randomUUID(), intentId: inFlightIntent.id, eventType: 'captured' }, 'test-signature');
    await pay.refund(admin, inFlightIntent.id, inFlightPrice, 'Full refund while querying');
    const afterRefund = await cashLedger.createReceipt(asDriver, inFlight.id);
    await cashLedger.collect(asDriver, inFlight.id, { amountMinor: afterRefund.dueMinor });
  } finally {
    resumeQuery.resolve();
    delete provider.query;
  }
  assert.equal((await staleQuery).status, 'refunded', 'an in-flight capture response rechecks status under the same lock as the gate');

  // A card reservation can land between COD creation and cash collection. Neither the COD
  // endpoint nor the legacy advance endpoint may take money while that charge stands.
  for (const payer of ['sender', 'recipient']) {
    const parcel = await f.book({ cashPayer: payer });
    const status = payer === 'sender' ? 'at_pickup' : 'in_transit';
    await f.db.run("UPDATE orders SET payment_method='card',driver_id=?,status=?,assigned_at=? WHERE id=?", driver.id, status, Date.now(), parcel.id);
    const amountMinor = Number((await f.db.one('SELECT price_minor FROM orders WHERE id=?', parcel.id)).price_minor);
    await pay.createCod(customer, parcel.id, goods);
    const reserved = await pay.createIntent(customer, parcel.id, { amountMinor });
    await assert.rejects(pay.collectCod(driver, parcel.id, { amountMinor: 100 }), /settlement_conflict/);
    await pay.applyProviderEvent({ provider: 'fake', providerEventId: randomUUID(), intentId: reserved.id, eventType: 'captured' }, 'test-signature');
    await assert.rejects(pay.collectCod(driver, parcel.id, { amountMinor: 100 }), /settlement_conflict/);
    const body = { expectedStatus: status, requestId: randomUUID(), collectedCents: amountMinor,
      code: payer === 'sender' ? parcel.pickupCode : parcel.handoverCode };
    assert.equal((await f.call(`/orders/${parcel.id}/advance`, { token: f.d1.token, body, expect: 409 })).error, 'settlement_conflict');
    assert.equal((await f.db.one('SELECT collected_cents FROM orders WHERE id=?', parcel.id)).collected_cents, null);
    assert.equal(Number((await pay.getCod(driver, parcel.id)).collected_minor), 0);
    await f.db.run("UPDATE orders SET status='completed',completed_at=? WHERE id=?", Date.now(), parcel.id);
  }

  // T32: partial goods collection remits what was collected, the outstanding stays explicit, repeated
  // commands never double-move, and finance's exception authority closes a disputed COD terminally.
  const codOrder = await f.book();
  await f.db.run("UPDATE orders SET driver_id=?,status='in_transit',assigned_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), codOrder.id);
  const goodsMinor = 900;
  const cod = await pay.createCod(admin, codOrder.id, { beneficiary: 'Synthetic merchant', goodsMinor, remittanceDueAt: Date.now() + 86_400_000 });
  const collect = (amountMinor, requestId) => pay.collectCod(driver, codOrder.id, { amountMinor, ...(requestId && { requestId }) });
  await collect(300);
  assert.equal((await collect(200, randomUUID())).status, 'partial'); // 500 of 900 collected
  const remit = (requestId) => pay.remitCod(admin, codOrder.id, { payoutRef: 'PO-32', ...(requestId && { requestId }) });
  const remitCommand = '0f0f0f0f-0000-4000-8000-000000000001';
  const partialRemit = await remit(remitCommand);
  assert.ok(await f.db.one("SELECT id FROM merchant_cod_events WHERE cod_id=?::uuid AND action='remitted' AND request_id=?", cod.id, remitCommand),
    'older API builds can still recognize a retry by its unchanged request identity');
  assert.equal(partialRemit.status, 'partial', 'a partial collection remits as partial');
  assert.equal(Number(partialRemit.remitted_minor), 500, 'everything collected moved once');
  await assert.rejects(remit(randomUUID()), e => e.status === 409 && e.message === 'cod_unavailable', 'nothing is left to remit');
  const replayedRemit = await remit(remitCommand);
  assert.equal(Number(replayedRemit.remitted_minor), 500, 'a replayed remit command returns the same row without moving again');
  await assert.rejects(pay.remitCod(admin, codOrder.id, { requestId: remitCommand, payoutRef: 'Changed reference' }),
    e => e.status === 409 && e.message === 'idempotency_conflict', 'a retry cannot change its payout reference');
  for (const payoutRef of ['x'.repeat(201), '\ud800']) {
    await assert.rejects(pay.remitCod(admin, codOrder.id, { payoutRef }), e => e.status === 400 && e.message === 'invalid_input');
  }
  await collect(400, randomUUID()); // the remaining 400 are collected in the field
  await f.db.run("UPDATE orders SET status='completed',completed_at=created_at WHERE id=?", codOrder.id);
  const final = await pay.remitCod(admin, codOrder.id, { payoutRef: 'PO-final', requestId: randomUUID() });
  assert.equal(final.status, 'remitted');
  assert.equal(Number(final.remitted_minor), goodsMinor, 'collected and remitted totals reconcile with the goods');
  assert.equal((await remit(remitCommand)).payout_ref, 'PO-32', 'an old retry keeps its own reference after a later remittance');
  await assert.rejects(pay.resolveCod(admin, codOrder.id, { decision: 'returned', reason: 'Already remitted in full' }), e => e.status === 409 && e.message === 'cod_unavailable');
  // The exception authority closes an unremittable COD with a recorded reason.
  const disputeOrder = await f.book();
  await f.db.run("UPDATE orders SET driver_id=?,status='in_transit',assigned_at=?,commission=1 WHERE id=?", f.d1.user.id, Date.now(), disputeOrder.id);
  await pay.createCod(admin, disputeOrder.id, { beneficiary: 'Synthetic merchant', goodsMinor: 500, remittanceDueAt: Date.now() + 86_400_000 });
  assert.equal((await f.call(`/orders/${disputeOrder.id}/advance`, { token: f.d1.token, expect: 409,
    body: { expectedStatus: 'in_transit', requestId: randomUUID(), code: disputeOrder.handoverCode } })).error, 'cod_uncollected', 'a delivery cannot finish over goods cash nobody recorded');
  await pay.collectCod(driver, disputeOrder.id, { amountMinor: 200 }); // collected, then disputed by the merchant
  await f.db.run("UPDATE orders SET status='completed',completed_at=created_at WHERE id=?", disputeOrder.id);
  await assert.rejects(pay.resolveCod(admin, disputeOrder.id, { decision: 'returned', reason: 'nope' }), e => e.status === 400);
  await assert.rejects(pay.resolveCod(admin, disputeOrder.id, { decision: 'returned', reason: 'Cash remains outstanding' }), e => e.status === 409 && e.message === 'cod_outstanding');
  assert.equal(Number((await pay.remitCod(admin, disputeOrder.id, { payoutRef: 'PO-dispute' })).remitted_minor), 200);
  const closed = await pay.resolveCod(admin, disputeOrder.id, { decision: 'returned', reason: 'Merchant took the goods back at the office' });
  assert.equal(closed.status, 'returned');
  const audit = await f.db.one("SELECT detail FROM security_events WHERE order_id=? AND action='COD_RETURNED'", disputeOrder.id);
  assert.equal(JSON.parse(audit.detail).reason, 'Merchant took the goods back at the office');
  await assert.rejects(pay.collectCod(driver, disputeOrder.id, { amountMinor: 100 }), e => e.status === 409 && e.message === 'cod_unavailable');

  // ADM-12 review regressions: a fare going back to the pool counts the goods COD, and a shop order never takes a second (COD) collection.
  const relOrder = await f.book();
  await f.db.run("UPDATE orders SET driver_id=?,status='assigned',assigned_at=?,price=100,recommended_price=400 WHERE id=?", f.d1.user.id, Date.now(), relOrder.id);
  await assert.rejects(pay.createCod(admin, relOrder.id, { beneficiary: 'Synthetic merchant', goodsMinor: 40_100, remittanceDueAt: Date.now() + 86_400_000 }), e => e.status === 409 && e.message === 'over_cash_ceiling');
  await pay.createCod(admin, relOrder.id, { beneficiary: 'Synthetic merchant', goodsMinor: 40_000, remittanceDueAt: Date.now() + 86_400_000 });
  await f.call(`/orders/${relOrder.id}/release`, { token: f.d1.token, body: {} });
  assert.equal(Number((await f.db.one('SELECT price FROM orders WHERE id=?', relOrder.id)).price), 100, 'release restores min(recommended, ceiling - COD goods), not the recommendation');
  const d2Jobs = (await f.call('/jobs?page=1', { token: f.d2.token })).jobs;
  assert.equal(d2Jobs.find(j => j.id === relOrder.id)?.codGoodsMinor, 40_000, 'paged jobs exposes open goods COD so the counter form matches the server cash ceiling');
  assert.equal((await f.call(`/orders/${relOrder.id}`, { token: f.customer.token })).codGoodsMinor, undefined, 'customer order view omits codGoodsMinor');
  // A driver offer, and the customer's accept of one, count the goods COD too (₪320 + ₪400 > ₪500).
  assert.equal((await f.call(`/jobs/${relOrder.id}/offer`, { token: f.d2.token, body: { price: 320 }, expect: 409 })).error, 'over_cash_ceiling');
  await f.db.run('INSERT INTO order_offers (order_id, driver_id, price, created_at) VALUES (?, ?, ?, ?)', relOrder.id, f.d2.user.id, 320, Date.now());
  assert.equal((await f.call(`/orders/${relOrder.id}/offers/${f.d2.user.id}/accept`, { token: f.customer.token, body: {}, expect: 409 })).error, 'over_cash_ceiling');
  // A ceiling lowered below the open goods COD leaves no room: the release still goes through and keeps the booked fare (never ₪0).
  await f.db.run("DELETE FROM order_offers WHERE order_id=?", relOrder.id);
  await f.db.run("UPDATE orders SET driver_id=?,status='assigned',assigned_at=?,price=90 WHERE id=?", f.d2.user.id, Date.now(), relOrder.id);
  await f.db.run("INSERT INTO settings (key, value) VALUES ('orderCashCeiling', 400) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  await f.call(`/orders/${relOrder.id}/release`, { token: f.d2.token, body: {} });
  assert.equal(Number((await f.db.one('SELECT price FROM orders WHERE id=?', relOrder.id)).price), 90, 'no room: the booked fare stays');
  await f.db.run("DELETE FROM settings WHERE key = 'orderCashCeiling'");
  await pay.resolveCod(admin, relOrder.id, { decision: 'returned', reason: 'Merchant took the goods back before re-dispatch' });
  const d3 = await f.account('driver');
  const d3JobsAfterReturn = (await f.call('/jobs?page=1', { token: d3.token })).jobs;
  const returnedJob = d3JobsAfterReturn.find(j => j.id === relOrder.id);
  assert.ok(returnedJob, 'an eligible captain who did not release the order still sees it in paged jobs');
  assert.equal(returnedJob.codGoodsMinor, undefined, 'returned goods COD is omitted from paged jobs');
  const shopOrder = await f.book();
  await f.db.run("UPDATE orders SET service='shop',piece_count=NULL,driver_id=?,status='assigned' WHERE id=?", f.d1.user.id, shopOrder.id);
  await assert.rejects(pay.createCod(admin, shopOrder.id, { beneficiary: 'Synthetic merchant', goodsMinor: 100, remittanceDueAt: Date.now() + 86_400_000 }), e => e.status === 409 && e.message === 'cod_unavailable');
  await assert.rejects(pay.collectCod(driver, shopOrder.id, { amountMinor: 100 }), e => e.status === 409 && e.message === 'cod_unavailable');
  await f.db.run("UPDATE orders SET payment_method='card' WHERE id=?", shopOrder.id);
  await assert.rejects(pay.createIntent(customer, shopOrder.id, { amountMinor: 1000 }), /order_not_payable/);
  await assert.rejects(cashLedger.createReceipt(driver, shopOrder.id), /receipt_unavailable/);
  const promo = await f.book();
  await assert.rejects(pay.createIntent(customer, promo.id, { amountMinor: 5000 }), /order_not_payable/);
  await f.db.run("UPDATE orders SET payment_method='card',price=50,discount=10 WHERE id=?", promo.id);
  await assert.rejects(pay.createIntent(customer, promo.id, { amountMinor: 5000 }), /amount_mismatch/);
  assert.equal(Number((await pay.createIntent(customer, promo.id, { amountMinor: 4000 })).amount_minor), 4000);

  console.log('WP14 payments: migration, replay, signatures, inbox ordering, timeout reconciliation, refunds and COD passed');
} finally { await f.close(); }

