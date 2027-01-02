import { saveAdminSettings } from './support/admin-settings.mjs';
// Shop orders in production mode, taken through every ending in random order: whoever looks at the money must see the same money.
// The same random run is repeated for a given SHOP_ENDINGS_SEED; SHOP_ENDINGS sets how many orders.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productionServer } from './support/production.mjs';
import { commissionOn, defaultSettings } from '../src/model.ts';

const wind = await productionServer('shop-endings');
const { call, persistence, sqliteOutbox, shopSweep } = wind;
const { all, one } = { all: (...a) => persistence.all(...a), one: (...a) => persistence.one(...a) };
let state = Number(process.env.SHOP_ENDINGS_SEED ?? 20261223) >>> 0;
const seed = state;
const random = () => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
const chance = p => random() < p, between = (a, b) => a + Math.floor(random() * (b - a + 1)), pick = list => list[between(0, list.length - 1)];
const seen = new Map(), note = ending => seen.set(ending, (seen.get(ending) ?? 0) + 1);

try {
  sqliteOutbox.setPaused(true);
  const admin = await wind.owner();
  await saveAdminSettings((path, { token, body }) => call(path, token, body), admin, { driverCashCap: 5_000, orderCashCeiling: 1_000 });
  const shops = [];
  for (const [i, terms] of [{ minOrderAgorot: 3000, serviceFeeAgorot: 200, commissionBps: 1000 }, { minOrderAgorot: 0, serviceFeeAgorot: 0, commissionBps: 750 }].entries())
    shops.push(await wind.shop(admin, `05996901${i}0`, terms));
  const buyers = [await wind.register('0599690201', 'Buyer One'), await wind.register('0599690202', 'Buyer Two')];
  const drivers = [await wind.captain(admin, '0599690301'), await wind.captain(admin, '0599690302', 'motorcycle')];

  /** A write whose reply may be lost: now and then the same request goes out again, and it must read back the same order. */
  async function send(path, who, body) {
    const first = await call(path, who, body);
    if (!chance(0.35)) return first;
    note('sent twice');
    const again = await call(path, who, body);
    if (first.shop) assert.deepEqual([again.status, again.shop.state, again.shop.goodsAgorot, again.shop.lines, again.shop.change], [first.status, first.shop.state, first.shop.goodsAgorot, first.shop.lines, first.shop.change], path);
    return again;
  }
  const driverView = (driver, id) => call(`/orders/${id}`, driver);
  const step = (driver, order, extra = {}) => send(`/orders/${order.id}/advance`, driver, { expectedStatus: order.status, requestId: randomUUID(), ...extra });
  const live = order => order.shop.lines.filter(l => !l.removed);
  const over = order => ['completed', 'cancelled', 'returned'].includes(order.status);

  async function place(shop, buyer) {
    const lines = [], wanted = Math.max(shop.minOrderAgorot, 1);
    for (let goods = 0; goods < wanted || chance(0.4) && lines.length < 6;) {
      const item = pick(shop.items), qtyMilli = item.byWeight ? 50 * between(5, 40) : 1000 * between(1, 3);
      lines.push({ itemId: item.id, qtyMilli, policy: pick(['remove', 'ask_first', 'similar']) });
      goods += Math.round(item.priceAgorot * qtyMilli / 1000);
    }
    return send('/orders', buyer, { service: 'shop', merchantId: shop.id, lines, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor, dropoffNote: 'Second floor',
      contact: buyer.phone, agreeLimit: pick([0, 0.1, 0.2]), requestId: randomUUID() });
  }
  /** What the shop does while it prepares: weights, swaps and removals, one by one or together, and what the customer answers. */
  async function prepare(shop, buyer, order) {
    const own = line => `/merchant/orders/${order.id}/lines/${line.id}`;
    for (let rounds = between(0, 3); rounds > 0 && !over(order); rounds--) {
      const lines = live(order), change = line => {
        const kinds = ['remove', ...(line.byWeight ? ['weight', 'weight'] : []), ...(line.policy !== 'remove' ? ['swap', 'swap'] : [])];
        const kind = pick(kinds);
        return kind === 'remove' ? { remove: true } : kind === 'weight' ? { weightGrams: Math.max(1, Math.round(line.qtyMilli * (0.7 + random() * 0.8))) } : { substituteItemId: pick(shop.items.filter(i => i.id !== line.itemId)).id };
      };
      if (lines.length > 1 && chance(0.4)) {
        const some = lines.filter(() => chance(0.6));
        if (some.length) order = await send(`/merchant/orders/${order.id}/changes/batch`, shop.owner, { changes: some.map(line => ({ lineId: line.id, ...change(line) })) });
      } else { const line = pick(lines); order = await send(own(line), shop.owner, change(line)); }
      if (order.shop.state !== 'awaiting_approval' || over(order)) continue;
      const asked = (await call(`/orders/${order.id}`, buyer)).shop.change, answer = pick(['approve', 'approve', 'decline', 'timeout', ...(asked.batchItems ? ['partial', 'partial'] : [])]);
      note(`consent ${answer}`);
      if (answer === 'timeout') await shopSweep(asked.expiresAt);
      else await send(`/orders/${order.id}/shop/consent`, buyer, { changeId: asked.id, decision: answer,
        ...(answer === 'partial' && { lineDecisions: Object.fromEntries(asked.batchItems.map(item => [item.lineId, pick(['approve', 'decline'])])) }) });
      order = await call(`/orders/${order.id}`, shop.owner);
    }
    for (const line of over(order) ? [] : live(order).filter(l => l.byWeight && l.finalAgorot == null)) {
      if (over(order)) break;
      order = await send(own(line), shop.owner, { weightGrams: line.qtyMilli });
    }
    return order;
  }
  const pack = (shop, order) => { const split = live(order).slice(0, between(0, 2));
    return send(`/merchant/orders/${order.id}/ready`, shop.owner, { packages: chance(0.3) ? [{ sealed: false, lineIds: live(order).map(l => l.id) }] : [{ sealed: true }, ...(split.length ? [{ sealed: false, lineIds: split.map(l => l.id) }] : [])] }); };
  const cancelBySupport = (order, reason) => send(`/admin/orders/${order.id}/shop/cancel`, admin, { reason, note: 'Synthetic support decision' });

  async function journey() {
    const shop = pick(shops), buyer = pick(buyers), driver = pick(drivers);
    let order = await place(shop, buyer);
    if (chance(0.05)) { note('customer cancels'); return send(`/orders/${order.id}/cancel`, buyer, {}); }
    if (chance(0.05)) { note('shop refuses'); return send(`/merchant/orders/${order.id}/reject`, shop.owner, { reason: pick(['merchant_closed', 'out_of_stock', 'merchant_rejected']) }); }
    if (chance(0.05)) { note('no answer'); await shopSweep(order.shop.acceptDeadline); return call(`/orders/${order.id}`, buyer); }
    order = await send(`/merchant/orders/${order.id}/accept`, shop.owner, { prepMinutes: 5 });
    if (chance(0.05)) { note('support cancels accepted'); return cancelBySupport(order, 'customer_via_support_accepted'); }
    order = await send(`/merchant/orders/${order.id}/preparing`, shop.owner, {});
    const early = chance(0.4);
    const take = async () => {
      await shopSweep();
      const job = await driverView(driver, order.id), fee = job.shop.deliveryFeeAgorot / 100;
      order = await send(`/jobs/${order.id}/accept`, driver, chance(0.3) && fee > 7 ? { deliveryFee: between(7, fee) } : {});
      if (chance(0.7)) order = await step(driver, order);
    };
    if (early) await take();
    order = await prepare(shop, buyer, order);
    if (over(order)) { note(`changes end it${early ? ' with a captain' : ''}`); return order; }
    order = await pack(shop, order);
    if (chance(0.06)) { const reason = pick(['operational', 'merchant_request', ...(early ? [] : ['no_captain'])]); note(`support cancels ${reason}`); return cancelBySupport(order, reason); }
    if (!early) await take();
    order = await driverView(driver, order.id);
    if (order.status === 'assigned') order = await step(driver, order);
    const collect = (check, code) => send(`/orders/${order.id}/shop/handover`, driver, { expectedStatus: 'at_pickup', requestId: randomUUID(), expectedAssignedAt: order.assignedAt, expectedReadySnapshotId: order.shop.readySnapshotId, code, check });
    if (chance(0.2)) {
      note('handover problem');
      await collect({ result: 'exception', exception: pick(['missing_item', 'damaged']) });
      order = await call(`/orders/${order.id}`, shop.owner);
      if (chance(0.5)) order = await send(`/merchant/orders/${order.id}/lines/${pick(live(order)).id}`, shop.owner, { remove: true });
      if (over(order)) { note('handover problem ends it'); return order; }
      await pack(shop, order);
      order = await driverView(driver, order.id);
    }
    const { pickupCode } = (await call(`/orders/${order.id}`, shop.owner)).shop;
    order = await collect({ result: 'ok' }, pickupCode);
    const seals = () => order.shop.packages.filter(p => p.sealed).map(p => ({ no: p.no, intact: chance(0.9) }));
    const code = (await call(`/orders/${order.id}`, buyer)).handoverCode;
    while (chance(0.35)) {
      const reason = pick(['refused', 'absent', 'rescheduled', 'damaged', 'wrong_or_missing_item']);
      order = await send(`/orders/${order.id}/exception`, driver, { expectedStatus: 'in_transit', requestId: randomUUID(), reason, seals: seals() });
      const again = reason === 'rescheduled' && !(await all("SELECT detail FROM security_events WHERE order_id = ? AND action = 'EXCEPTION_RESOLVED'", order.id)).length && chance(0.7);
      await call(`/admin/orders/${order.id}/resolve`, admin, { action: again ? 'reattempt' : 'return', reason: 'Synthetic decision' });
      order = await driverView(driver, order.id);
      if (again) { note('second attempt'); continue; }
      const way = pick(['shop', 'office', 'support']);
      note(`returned to ${way}`);
      if (way === 'shop') order = await step(driver, order, { code: (await call(`/orders/${order.id}`, shop.owner)).shop.returnCode });
      else order = await call(`/admin/orders/${order.id}/resolve`, admin, { action: 'confirm_office_return', carrier: way === 'office' ? 'captain' : 'support', reason: 'Synthetic office receipt' });
      if (way !== 'shop' && chance(0.6)) await send(`/admin/orders/${order.id}/office`, admin, { action: 'received', perishable: chance(0.5), note: 'Synthetic shelf' });
      const result = pick(['none', 'wind', 'merchant']);
      await send(`/admin/orders/${order.id}/shop/fault`, admin, { result, note: 'Synthetic review' });
      if (result === 'none') await send(`/admin/users/${buyer.id}/shop-review`, admin, { note: 'Synthetic review of refusals' });
      if (result !== 'merchant') for (const line of order.shop.lines.filter(l => !l.removed && chance(0.5))) await send(`/admin/orders/${order.id}/shop/unsellable`, admin, { lineId: line.id, note: 'Synthetic spoiled goods' });
      return order;
    }
    const due = order.shop.cashAgorot, door = pick(['exact', 'exact', 'exact', 'part', 'nothing', 'over']);
    const collectedCents = door === 'exact' ? due : door === 'part' ? between(1, due - 1) : door === 'nothing' ? 0 : due + between(1, 5000);
    note(`delivered ${door}`);
    order = await step(driver, order, { code, seals: seals(), collectedCents,
      ...(door !== 'exact' && { varianceReason: door === 'part' ? 'PARTIAL_PAYMENT' : door === 'nothing' ? 'CUSTOMER_DID_NOT_PAY' : 'INCORRECT_CASH' }) });
    if (chance(0.4)) {
      const result = pick(['merchant', 'wind']);
      await send(`/admin/orders/${order.id}/shop/fault`, admin, { result, note: 'Synthetic review' });
      let left = Math.min(order.shop.goodsAgorot, Math.max(0, collectedCents - order.shop.deliveryFeeAgorot));
      const paidGoods = left;
      while (left > 0 && chance(0.6)) { const amountAgorot = between(1, left); left -= amountAgorot; note(`refund by ${result}`);
        await send(`/admin/orders/${order.id}/shop/refund`, admin, { amountAgorot, reason: 'Synthetic refund', requestId: randomUUID(),
          expectedRefundAgorot: paidGoods - left - amountAgorot, additionalRefund: true }); }
    }
    return order;
  }

  function deliveryCommission(order, fee) {
    if (order.collected_cents === 0 && order.variance_reason === 'CUSTOMER_DID_NOT_PAY') return 0;
    return commissionOn(fee / 100, defaultSettings.commission);
  }
  const sum = (rows, filter = () => true) => rows.filter(filter).reduce((n, r) => n + Number(r.amount_agorot), 0);
  /** One finished order: the customer's bill, the captain's cash, the shop's statement and Wind's book tell one story. */
  async function check(id) {
    const o = await one('SELECT * FROM orders WHERE id = ?', id), s = await one('SELECT * FROM shop_orders WHERE order_id = ?', id);
    const lines = await all('SELECT * FROM shop_lines WHERE order_id = ? AND removed = 0', id), book = await all('SELECT * FROM shop_ledger WHERE order_id = ?', id);
    const goods = lines.reduce((n, l) => n + Number(l.final_agorot ?? l.estimate_agorot), 0), fee = Number(s.delivery_fee_agorot), service = Number(s.service_fee_agorot);
    const at = (b, ...kinds) => sum(book, r => r.book === b && (!kinds.length || kinds.includes(r.kind)));
    const why = `order ${id} ${o.status} ${s.cancel_reason ?? ''} (seed ${seed})`;
    assert.equal(Math.round(Number(o.price) * 100), fee, `${why}: the fee on the order and in the shop part are one fee`);
    assert.ok(goods + fee + service <= 100_000, `${why}: never above the ceiling`);
    assert.equal(at('merchant', 'commission') + at('wind', 'commission'), 0, `${why}: what the shop is charged is what Wind earns`);
    assert.equal(at('captain', 'trip_pay') + at('wind', 'opex_trip'), 0, `${why}: captain pay comes from Wind`);
    assert.equal(at('captain'), at('captain', 'trip_pay', 'refund_relief'), `${why}: all captain entries explained`);
    assert.equal(at('merchant', 'unsellable') + at('wind', 'opex_unsellable'), 0, `${why}: spoiled goods are paid by Wind`);
    const shown = [];
    for (const who of [shops.find(x => x.id === Number(s.merchant_id)).owner, buyers.find(b => b.id === o.customer_id), drivers.find(d => d.id === o.driver_id), admin]) {
      if (!who) continue;
      const view = (await call(`/orders/${id}`, who)).shop;
      shown.push([view.goodsAgorot, view.deliveryFeeAgorot, view.serviceFeeAgorot, view.cashAgorot, live({ shop: view }).length]);
    }
    for (const view of shown) assert.deepEqual(view, [goods, fee, service, goods + fee + service, lines.length], `${why}: every party sees the same bill`);
    if (o.status === 'completed') {
      const paid = Number(o.collected_cents), kept = Math.max(0, paid - fee); // the captain keeps the delivery fee and hands over the rest
      assert.ok(goods > 0, `${why}: nobody pays delivery for an empty bag`);
      assert.equal(at('merchant', 'goods'), goods, `${why}: the shop is credited what it sold`);
      assert.equal(at('merchant', 'goods') + at('wind', 'service_fee', 'door_short', 'door_over'), kept, `${why}: the door cash is all accounted for`);
      const refunded = 0 - at('merchant', 'refund'), rate = Number((await one('SELECT commission_bps b FROM merchants WHERE id = ?', s.merchant_id)).b);
      const charged = Math.round(goods * rate / 10_000);
      assert.equal(at('merchant', 'commission') + charged - Math.round(refunded * charged / goods), 0, `${why}: commission is on goods kept`);
      assert.equal(o.commission, deliveryCommission(o, fee), `${why}: the captain's commission is on a delivery fee someone paid`);
      assert.equal(sum(book, r => r.kind === 'trip_pay' && !/reattempt/.test(r.business_ref)), 0, `${why}: a delivered trip is paid at the door`);
    } else {
      assert.equal(o.collected_cents, null, `${why}: nobody paid`);
      assert.ok(!Number(o.commission), `${why}: no commission without a sale`);
      assert.equal(at('merchant', 'goods', 'refund'), 0, `${why}: no sale`);
      assert.equal(at('wind', 'service_fee', 'door_short', 'door_over', 'refund'), 0, `${why}: no door money`);
      if (o.driver_id == null) assert.equal(at('captain'), 0, why); else assert.ok(at('captain') > 0, `${why}: the captain who went is paid`);
    }
    assert.equal((await one("SELECT COUNT(*) n FROM shop_changes WHERE order_id = ? AND status = 'pending'", id)).n, 0, `${why}: no question is left open`);
  }

  const owedBy = async driver => (await call('/driver/cash', driver)).owedCents;
  /** The captain hands the cash over at the office, or is paid what Wind owes them. */
  async function settle(driver) {
    const owed = await owedBy(driver);
    if (!owed) return;
    const { id } = await call(`/admin/cash/${owed > 0 ? 'remittance' : 'adjustment'}`, admin, { driverId: driver.id, amountCents: Math.abs(owed), requestId: randomUUID(), ...(owed < 0 && { intent: 'payout', reason: 'Synthetic payout' }) });
    if (owed > 0) await call(`/driver/cash/${id}/confirm`, driver, { decision: 'confirm' });
    settled.set(driver.id, (settled.get(driver.id) ?? 0) + owed);
    assert.equal(await owedBy(driver), 0);
  }
  const settled = new Map(), paidOut = new Map();
  let payoutSeq = 0;
  function blockedPayment(shop, amount) {
    if (amount < 100) return 'payout_under_minimum';
    if (paidOut.has(shop.id)) return 'not_due';
  }
  /** A shop can only claim cleared cash, at most once during this week's journeys. */
  async function payShop(shop) {
    const { balanceAgorot, payableAgorot } = await call('/merchant/statement', shop.owner);
    assert.ok(payableAgorot >= 0 && payableAgorot <= Math.max(0, balanceAgorot));
    await call(`/admin/merchants/${shop.id}/payout`, admin, { amountAgorot: Math.max(100, payableAgorot + 1), expectedTermsVersion: 1, reference: `BANK-${payoutSeq + 1}`, requestId: randomUUID() }, { expect: 409, error: 'insufficient_balance' });
    if (!payableAgorot) return;
    const payment = { amountAgorot: payableAgorot, expectedTermsVersion: 1, reference: `BANK-${++payoutSeq}`, requestId: randomUUID() };
    const path = `/admin/merchants/${shop.id}/payout`;
    const error = blockedPayment(shop, payableAgorot);
    if (error) {
      await call(path, admin, payment, { expect: 409, error });
      return;
    }
    const receipt = await call(path, admin, payment);
    assert.equal(receipt.entries[0].payoutChannel, 'office_cash');
    paidOut.set(shop.id, (paidOut.get(shop.id) ?? 0) + payableAgorot);
  }

  const ids = [];
  for (let n = Number(process.env.SHOP_ENDINGS ?? 60); n > 0; n--) {
    const { id } = await journey();
    await check(id);
    ids.push(id);
    for (const driver of drivers) if (chance(0.15) || await owedBy(driver) > 300_000) await settle(driver);
    if (chance(0.1)) await payShop(pick(shops));
  }

  // The balances each party sees are the sums of those orders and nothing else.
  let owed = 0;
  for (const driver of drivers) {
    const cash = await call('/driver/cash', driver);
    const orders = await all("SELECT o.*, s.delivery_fee_agorot fee FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.driver_id = ?", driver.id);
    const door = orders.filter(o => o.status === 'completed').reduce((n, o) => n + Math.max(0, Number(o.collected_cents) - Number(o.fee)), 0);
    const pay = sum(await all("SELECT amount_agorot FROM shop_ledger WHERE book = 'captain' AND driver_id = ?", driver.id));
    assert.equal(cash.shopCents, door - pay);
    assert.equal(cash.owedCents, door - pay + orders.reduce((n, o) => n + (['completed', 'returned'].includes(o.status) ? Math.round(Number(o.commission ?? 0) * 100) : 0), 0) - (settled.get(driver.id) ?? 0));
    assert.equal((await call('/admin/cash', admin)).find(d => d.driverId === driver.id).owedCents, cash.owedCents, 'the owner sees the captain\'s own figure');
    owed += cash.owedCents;
    await settle(driver);
  }
  for (const shop of shops) {
    const rows = await all("SELECT * FROM shop_ledger WHERE book = 'merchant' AND merchant_id = ?", shop.id), statement = await call('/merchant/statement', shop.owner);
    assert.equal(statement.balanceAgorot, sum(rows));
    assert.equal(sum(rows, r => r.kind === 'payout'), -(paidOut.get(shop.id) ?? 0));
    assert.equal(statement.payableAgorot, Math.max(0, statement.balanceAgorot), 'with every captain settled the whole balance can be paid');
    const admins = (await call('/admin/merchants', admin)).merchants.find(m => m.id === shop.id);
    assert.deepEqual([admins.balanceAgorot, admins.payableAgorot], [statement.balanceAgorot, statement.payableAgorot], 'the owner sees the shop\'s own figures');
    await payShop(shop);
  }
  console.log(`shop endings (seed ${seed}): ${ids.length} orders, captains owe ${owed / 100}`, Object.fromEntries([...seen].sort()));
} finally { await wind.close(); }
