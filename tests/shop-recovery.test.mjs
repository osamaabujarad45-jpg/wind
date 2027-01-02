import { saveAdminSettings } from './support/admin-settings.mjs';
// Shop orders when something goes missing on the way: a lost reply, a shop that never says "ready", a captain who gave up at the
// counter, two people acting at once. Production mode, synthetic people.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productionServer } from './support/production.mjs';
import { fetchReorder, reorderChanges } from '../src/shop-reorder.ts';

const wind = await productionServer('shop-recovery');
const { call, persistence, shopSweep } = wind;
const minute = 60_000;
try {
  wind.sqliteOutbox.setPaused(true);
  const admin = await wind.owner();
  const shop = await wind.shop(admin, '0599690110', { minOrderAgorot: 1000, serviceFeeAgorot: 200, commissionBps: 1000 });
  const open = await wind.shop(admin, '0599690120', { minOrderAgorot: 0 });
  const buyer = await wind.register('0599690201', 'Synthetic Buyer');
  const captains = [await wind.captain(admin, '0599690301'), await wind.captain(admin, '0599690302', 'motorcycle')];
  const [bread, cheese] = shop.items;
  const place = (lines = [[bread, 4000, 'remove'], [cheese, 1000, 'remove']], at = shop) => call('/orders', buyer, { service: 'shop', merchantId: at.id, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor,
    dropoffNote: 'Second floor', contact: buyer.phone, requestId: randomUUID(), lines: lines.map(([item, qtyMilli, policy]) => ({ itemId: item.id, qtyMilli, policy })) });
  const does = (order, action, body = {}, at = shop) => call(`/merchant/orders/${order.id}/${action}`, at.owner, body);
  const view = (order, who) => call(`/orders/${order.id}`, who);
  const events = async (order, action) => (await persistence.all('SELECT detail FROM security_events WHERE order_id = ? AND action = ?', order.id, action)).length;

  const money = async (o, who = buyer) => {
    const r = await view(o, who);
    const row = await persistence.one(`SELECT o.price, o.status, o.driver_id, o.commission, s.delivery_fee_agorot
      FROM orders o JOIN shop_orders s ON s.order_id = o.id WHERE o.id = ?`, o.id);
    return { price: Number(row.price), status: row.status, driverId: row.driver_id, commission: row.commission, fee: Number(row.delivery_fee_agorot),
      publicPrice: r.price, goods: r.shop.goodsAgorot, service: r.shop.serviceFeeAgorot, cash: r.shop.cashAgorot, publicFee: r.shop.deliveryFeeAgorot,
      originalFee: r.shop.originalDeliveryFeeAgorot };
  };
  const sameMoney = (after, before) => {
    assert.deepEqual([after.price, after.publicPrice, after.fee, after.publicFee, after.goods, after.service, after.cash, after.originalFee],
      [before.fee / 100, before.fee / 100, before.fee, before.fee, before.goods, before.service, before.cash, before.originalFee],
      'requeue preserves accepted shop snapshot and repairs its order price mirror');
  };
  const ceiling = value => saveAdminSettings((path, { token, body }) => call(path, token, body), admin, { orderCashCeiling: value });
  const previousCeiling = (await call('/me', buyer)).settings.orderCashCeiling;

  // ---- a new item whose reply was lost, corrected before it is saved again: one item, at the price the shop means ----
  const draft = { section: 'Food', nameAr: 'Hummus', nameEn: 'Hummus', priceAgorot: 9000, requestId: randomUUID() };
  const lost = await call('/merchant/items', shop.owner, draft);
  const saved = await call('/merchant/items', shop.owner, { ...draft, priceAgorot: 900 });
  assert.deepEqual([saved.id, saved.priceAgorot], [lost.id, 900]);
  assert.equal((await call('/merchant/catalogue', shop.owner)).items.filter(i => i.nameEn === 'Hummus').length, 1);

  // ---- the shop accepts, the reply is lost, and the search for a captain starts before the shop taps again ----
  let order = await place();
  await does(order, 'accept', { prepMinutes: 5 });
  await shopSweep();
  assert.equal((await view(order, buyer)).status, 'searching');
  assert.equal((await does(order, 'accept', { prepMinutes: 5 })).shop.state, 'accepted');
  assert.equal(await events(order, 'SHOP_ACCEPTED'), 1);

  // ---- a shop that accepted and went quiet: the customer cannot cancel and the captain waits, so support hears of it once ----
  const flagged = async () => (await call('/admin/shop/attention', admin)).orders.some(o => o.id === order.id);
  await call(`/jobs/${order.id}/accept`, captains[0], {});
  await shopSweep(Date.now() + 14 * minute);
  assert.equal(await events(order, 'SHOP_READY_LATE'), 0, 'five minutes promised and ten of grace');
  assert.equal(await flagged(), false);
  const realNow = Date.now;
  await shopSweep(Date.now() + 16 * minute); await shopSweep(Date.now() + 30 * minute);
  assert.equal(await events(order, 'SHOP_READY_LATE'), 1);
  Date.now = () => realNow() + 16 * minute;
  try { assert.equal(await flagged(), true); } finally { Date.now = realNow; }
  // Time the customer took to answer is not the shop's delay.
  await persistence.run('UPDATE shop_orders SET paused_ms = ? WHERE order_id = ?', 20 * minute, order.id);
  Date.now = () => realNow() + 16 * minute;
  try { assert.equal(await flagged(), false); } finally { Date.now = realNow; }
  await persistence.run('UPDATE shop_orders SET paused_ms = 0 WHERE order_id = ?', order.id);

  // ---- one captain's wrong codes never lock out the next captain at the counter ----
  await does(order, 'preparing');
  await does(order, 'ready', { packages: [{ sealed: true }] });
  Date.now = () => realNow() + 16 * minute;
  try { assert.equal(await flagged(), false, 'ready ends it'); } finally { Date.now = realNow; }
  const code = (await view(order, shop.owner)).shop.pickupCode, wrong = code === '1111' ? '2222' : '1111';
  const arrive = who => call(`/orders/${order.id}/advance`, who, { expectedStatus: 'assigned', requestId: randomUUID() });
  const collect = (who, at, extra, options) => call(`/orders/${order.id}/shop/handover`, who, { expectedStatus: 'at_pickup', requestId: randomUUID(), expectedAssignedAt: at.assignedAt,
    expectedReadySnapshotId: at.shop.readySnapshotId, check: { result: 'ok' }, ...extra }, options);
  let at = await arrive(captains[0]);
  // A refused report writes nothing: the order is still ready to collect.
  await collect(captains[0], at, { check: { result: 'exception', exception: 'damaged', note: 'x'.repeat(201) } }, { expect: 400, error: 'invalid_input' });
  assert.deepEqual([(await view(order, buyer)).shop.state, (await view(order, buyer)).shop.handoverException], ['ready', null]);
  for (let i = 0; i < 5; i++) await collect(captains[0], at, { code: wrong }, { expect: 400, error: 'wrong_code' });
  await collect(captains[0], at, { code }, { expect: 409, error: 'proof_locked' });
  assert.equal(await flagged(), true, 'support sees the locked code');
  const bookedMoney = await money(order);
  await ceiling(5); // Below the agreed ₪10 delivery fee, and even the voluntary discount floor of ₪7.
  try {
    await call(`/orders/${order.id}/release`, captains[0], {});
    const returned = await money(order);
    sameMoney(returned, bookedMoney);
    assert.deepEqual([returned.status, returned.driverId, returned.commission], ['searching', null, null]);
  } finally { await ceiling(previousCeiling); }
  await call(`/orders/${order.id}/release`, captains[0], {}); // Lost reply, after the operator changes the setting again.
  sameMoney(await money(order), bookedMoney);
  assert.equal(Number((await persistence.one('SELECT COUNT(*) n FROM order_releases WHERE order_id = ?', order.id)).n), 1);
  assert.equal(await flagged(), false);
  await call(`/jobs/${order.id}/accept`, captains[1], {});
  at = await arrive(captains[1]);
  for (let i = 0; i < 4; i++) await collect(captains[1], at, { code: wrong }, { expect: 400, error: 'wrong_code' });
  assert.equal((await collect(captains[1], at, { code })).status, 'in_transit', 'the second captain had five tries of their own');
  const carriedMoney = await money(order);
  await ceiling(5);
  try {
    await call(`/orders/${order.id}/release`, captains[1], {}, { expect: 409, error: 'cannot_release' });
    assert.deepEqual(await money(order), carriedMoney, 'an order already in custody cannot release or reprice');
  } finally { await ceiling(previousCeiling); }

  // ---- a shop without a minimum: taking the last item off ends the order instead of sending an empty bag ----
  const small = await place([[open.items[0], 1000, 'remove']], open);
  await does(small, 'accept', { prepMinutes: 5 }, open); await does(small, 'preparing', {}, open);
  const only = `lines/${small.shop.lines[0].id}`;
  const ended = await does(small, only, { remove: true }, open);
  assert.deepEqual([ended.status, ended.shop.cancelReason], ['cancelled', 'below_minimum']);
  assert.equal((await does(small, only, { remove: true }, open)).status, 'cancelled', 'and the same tap again reads it back');
  assert.equal(await events(small, 'SHOP_CANCELLED'), 1);

  // ---- the shop's changes sent twice are made once; a different change is still judged on its own ----
  const swap = await place([[bread, 4000, 'similar'], [cheese, 1000, 'ask_first']]);
  await does(swap, 'accept'); await does(swap, 'preparing');
  const [breadLine, cheeseLine] = swap.shop.lines.map(l => l.id), labneh = shop.items[2];
  const change = { substituteItemId: labneh.id, qtyMilli: 1000, expectedAgorot: 1990 };
  for (let i = 0; i < 2; i++) assert.equal((await does(swap, `lines/${breadLine}`, change)).shop.lines.filter(l => l.substituteFor === breadLine).length, 1);
  await call(`/merchant/orders/${swap.id}/lines/${breadLine}`, shop.owner, { substituteItemId: cheese.id }, { expect: 404 });
  await call(`/merchant/orders/${swap.id}/lines/${breadLine}`, shop.owner, { remove: true }, { expect: 404 });
  const batch = { changes: [{ lineId: cheeseLine, ...change }] };
  const asked = (await does(swap, 'changes/batch', batch)).shop.change;
  assert.equal((await does(swap, 'changes/batch', batch)).shop.change.id, asked.id, 'one question, not two');
  await call(`/merchant/orders/${swap.id}/changes/batch`, shop.owner, { changes: [{ lineId: cheeseLine, remove: true }] }, { expect: 409, error: 'shop_state' });

  // ---- two people at once: one of them wins, and both read the same order afterwards ----
  const settle = async (...tries) => (await Promise.allSettled(tries)).map(t => t.status === 'fulfilled');
  const contested = await place();
  assert.deepEqual((await settle(call(`/orders/${contested.id}/cancel`, buyer, {}), does(contested, 'accept'))).sort(), [false, true]);
  const answered = await settle(call(`/orders/${swap.id}/shop/consent`, buyer, { changeId: asked.id, decision: 'approve' }), call(`/orders/${swap.id}/shop/consent`, buyer, { changeId: asked.id, decision: 'decline' }));
  assert.deepEqual(answered.sort(), [false, true]);
  for (const o of [contested, swap]) assert.deepEqual((await view(o, buyer)).shop.goodsAgorot, (await view(o, shop.owner)).shop.goodsAgorot);

  // ---- order again starts from what the customer last asked for, their own edit included ----
  const edited = await place([[bread, 4000, 'remove']]);
  const { shop: now } = await view(edited, buyer);
  await call(`/orders/${edited.id}/shop/edit`, buyer, { basketRevision: now.basketRevision, lines: [{ lineId: now.lines[0].id, itemId: bread.id, qtyMilli: 6000, policy: 'remove' }] });
  await does(edited, 'accept'); await does(edited, 'preparing'); await does(edited, `lines/${now.lines[0].id}`, { remove: true });
  const again = order => fetchReorder(order.id, (path, body) => call(path, buyer, body));
  assert.deepEqual((await again(edited)).cart.lines.map(l => l.qtyMilli), [6000]);
  // An item sold with choices is still on sale: the customer is sent to choose, never told that it is gone.
  const size = { id: 'size', nameAr: 'الحجم', nameEn: 'Size', required: true, minSelect: 1, maxSelect: 1, options: [{ id: 's', nameAr: 'صغير', nameEn: 'Small', deltaAgorot: 0, available: true }, { id: 'l', nameAr: 'كبير', nameEn: 'Large', deltaAgorot: 500, available: true }] };
  const pizza = await call('/merchant/items', shop.owner, { section: 'Food', nameAr: 'بيتزا', nameEn: 'Pizza', priceAgorot: 3000, variantGroups: [size], requestId: randomUUID() });
  const withChoice = extra => call('/orders', buyer, { service: 'shop', merchantId: shop.id, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor, dropoffNote: 'Second floor', contact: buyer.phone, requestId: randomUUID(),
    lines: [{ itemId: pizza.id, qtyMilli: 1000, policy: 'remove', variants: [{ groupId: 'size', optionIds: ['l'] }] }, ...extra] });
  assert.deepEqual(await again(await withChoice([])), { kind: 'choose_fresh', merchantId: shop.id });
  const mixed = await again(await withChoice([{ itemId: bread.id, qtyMilli: 1000, policy: 'remove' }]));
  assert.equal(mixed.cart.lines.length, 1);
  assert.equal(reorderChanges(mixed.again, 'en', 'not available now', String, group => `Choose ${group}`), 'Pizza · Large: Choose Size');
  // Requeue from a block has the same fee contract, including exact fractional fees and a previously discounted fee.
  const fractional = await wind.shop(admin, '0599690130', { minOrderAgorot: 0, deliveryFeeAgorot: 1250, serviceFeeAgorot: 200 });
  for (const scenario of [
    { suffix: '11', at: fractional, cap: 5 },
    { suffix: '12', at: fractional, cap: 12.5 },
    { suffix: '13', at: shop, cap: 5, discount: 8, staleMirror: 4 },
  ]) {
    const rider = await wind.register('05996902' + scenario.suffix, 'Synthetic Requeue Buyer');
    const captain = await wind.captain(admin, '05996903' + scenario.suffix);
    const booked = await call('/orders', rider, { service: 'shop', merchantId: scenario.at.id, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor,
      dropoffNote: 'Second floor', contact: rider.phone, requestId: randomUUID(), lines: [{ itemId: scenario.at.items[0].id, qtyMilli: 4000, policy: 'remove' }] });
    await does(booked, 'accept', { prepMinutes: 5 }, scenario.at);
    await shopSweep();
    await call(`/jobs/${booked.id}/accept`, captain, scenario.discount === undefined ? {} : { deliveryFee: scenario.discount });
    const acceptedMoney = await money(booked, rider);
    assert.equal(acceptedMoney.fee, scenario.discount === undefined ? 1250 : 800);
    if (scenario.discount !== undefined) assert.equal(acceptedMoney.originalFee, 1000);
    if (scenario.staleMirror !== undefined) {
      // An older release may have written only orders.price. The customer-confirmed shop fee never changed.
      await persistence.run('UPDATE orders SET price = ? WHERE id = ?', scenario.staleMirror, booked.id);
      assert.equal((await money(booked, rider)).price, scenario.staleMirror);
    }
    const block = () => call(`/admin/users/${captain.id}`, admin, { status: 'blocked', recovery: 'return' }, { method: 'PATCH' });
    await ceiling(scenario.cap);
    try {
      await block();
      const returned = await money(booked, rider);
      sameMoney(returned, acceptedMoney);
      assert.deepEqual([returned.status, returned.driverId, returned.commission], ['searching', null, null]);
    } finally { await ceiling(previousCeiling); }
    await block(); // Idempotent retry after the ceiling is restored.
    sameMoney(await money(booked, rider), acceptedMoney);
    assert.equal(await events(booked, 'COURIER_BLOCKED'), 1);
  }
  console.log('shop recovery: lost replies, a silent shop, a fresh start for the next captain, empty bags, simultaneous answers and order again');
} finally { await wind.close(); }
