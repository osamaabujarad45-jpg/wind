// One generated working day, three shifts, rides, parcels and shop baskets side by side: returns, disputes, corrections, missing
// pieces, promo codes and prices that change on the way. The test keeps its own cash book in whole agorot from the rules people
// were told, and the shift report, the captain's screens and the owner's cash and money screens must all say the same.
// SHIFT_DAY_SEED repeats a day; SHIFT_DAY_ORDERS sets its length. Synthetic people only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productionServer } from './support/production.mjs';
import { reconcileShift } from '../scripts/shift-reconcile.mjs';

const seed = Number(process.env.SHIFT_DAY_SEED ?? 20261227) >>> 0, wanted = Number(process.env.SHIFT_DAY_ORDERS ?? 210);
let state = seed;
const random = () => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
const chance = p => random() < p, between = (a, b) => a + Math.floor(random() * (b - a + 1)), pick = list => list[between(0, list.length - 1)];
const seen = new Map(), note = what => seen.set(what, (seen.get(what) ?? 0) + 1);

// The day runs on its own clock, from 02:00 to before midnight tomorrow, so every shift has real edges.
const realNow = Date.now, dayStart = new Date(realNow() + 86_400_000).setHours(2, 0, 0, 0), dayEnd = new Date(dayStart).setHours(23, 59, 59, 999);
let clock = dayStart;
Date.now = () => clock;
const pass = (seconds = between(8, 40)) => { clock += seconds * 1000; assert.ok(clock < dayEnd, 'the day is over'); };

const wind = await productionServer('shift-day');
const { call, persistence, sqliteOutbox, shopSweep } = wind;

// ---- the test's own book, one page per captain, whole agorot ----
const page = () => ({ jobs: 0, fares: 0, commission: 0, discount: 0, shop: 0, shopPay: 0, captainPay: 0, manual: 0, payouts: 0, handedOver: 0, disputed: 0, door: 0, doorShort: 0 });
const day = new Map(), shift = new Map(), held = new Map(), pending = new Map();
const owes = p => p.commission - p.discount + p.shop + p.captainPay + p.manual + p.payouts - p.handedOver;
const wallet = { income: 0, moved: 0, promo: 0, completed: 0, returned: 0 }; // what the owner's money screen should show
function write(captain, amounts) {
  for (const book of [day, shift]) {
    const p = book.get(captain.id);
    for (const [line, amount] of Object.entries(amounts)) { assert.ok(line in p && Number.isSafeInteger(amount), `${line}: ${amount}`); p[line] += amount; }
  }
}
const earn = amounts => { for (const [line, amount] of Object.entries(amounts)) { assert.ok(line in wallet && Number.isSafeInteger(amount), `${line}: ${amount}`); wallet[line] += amount; } };
const agorot = shekels => { const n = Math.round(shekels * 100); assert.ok(Math.abs(n - shekels * 100) < 1e-6, `${shekels} is not a whole number of agorot`); return n; };
const share = (amount, bps) => Math.floor((amount * bps + 5000) / 10_000); // rounded half up, integers only
const WIND_BPS = 1500; // Wind's 15% of a fare
/** A finished fare: Wind's share goes on the captain's page, a promo comes off it. */
function fare(captain, cents, discount = 0) {
  write(captain, { jobs: 1, fares: cents, commission: share(cents, WIND_BPS), discount });
  earn({ income: share(cents, WIND_BPS), moved: cents, promo: discount, completed: 1 });
}
/** What was taken at a door against what was due. */
const door = (captain, due, taken) => write(captain, { door: taken, doorShort: due - taken });

try {
  sqliteOutbox.setPaused(true);
  const owner = await wind.owner();
  await call('/admin/settings', owner, { driverCashCap: 5_000, orderCashCeiling: 1_000 });
  const shops = [];
  for (const [i, terms] of [{ minOrderAgorot: 3000, serviceFeeAgorot: 200, commissionBps: 1000 }, { minOrderAgorot: 0, serviceFeeAgorot: 0, commissionBps: 750 }].entries())
    shops.push({ ...await wind.shop(owner, `05996901${i}0`, terms), bps: terms.commissionBps });
  const captains = [], customers = [];
  for (let i = 1; i <= 5; i++) captains.push(await wind.captain(owner, `059969030${i}`));
  for (let i = 1; i <= 6; i++) customers.push({ ...await wind.register(`059969020${i}`, `Synthetic Customer ${i}`), codes: [] });
  for (const captain of captains) { day.set(captain.id, page()); shift.set(captain.id, page()); held.set(captain.id, 0); pending.set(captain.id, []); }
  let codes = 0;

  // ---- shared steps ----
  const view = (id, who) => call(`/orders/${id}`, who);
  const advance = (captain, id, expectedStatus, extra = {}) => call(`/orders/${id}/advance`, captain, { expectedStatus, requestId: randomUUID(), ...extra });
  /** Half an hour without a tap takes a captain offline; he goes online again before the next job. */
  const online = async captain => { captain.revision = (await call('/session/captain/availability', captain, { online: true, expectedRevision: captain.revision })).accountProfile.revision; };
  const promo = async customer => {
    if (customer.codes.length) { note('dispute credit spent'); const { code, amount } = customer.codes.pop(); return { promoCode: code, expectedDiscount: amount }; }
    if (chance(0.25)) { // one use each, so every code is a new one
      const code = `DAY${++codes}X`, amount = between(1, 6);
      await call('/admin/promos', owner, { code, amount, maxUses: 1, days: 7 });
      note('promo code');
      return { promoCode: code, expectedDiscount: amount };
    }
    return {};
  };
  /** Mostly the exact amount; sometimes less, nothing, or more, each with the reason the app asks for. */
  function atDoor(due) {
    const how = pick(['exact', 'exact', 'exact', 'exact', 'part', 'nothing', 'over']);
    note(`door ${how}`);
    return how === 'exact' ? { collectedCents: due } : how === 'part' ? { collectedCents: between(1, due - 1), varianceReason: 'PARTIAL_PAYMENT' }
      : how === 'nothing' ? { collectedCents: 0, varianceReason: 'CUSTOMER_DID_NOT_PAY' } : { collectedCents: due + between(1, 5000), varianceReason: 'INCORRECT_CASH' };
  }
  /** A complaint after the end; support may answer with a credit for the next booking, which is a promo Wind pays for. */
  async function complain(customer, id) {
    if (!chance(0.15)) return;
    note('customer dispute');
    await call(`/orders/${id}/dispute`, customer, { reason: 'Synthetic complaint about this order' });
    const dispute = (await call('/admin/disputes', owner)).find(d => d.orderId === id), credit = chance(0.6) ? between(1, 6) : null;
    await call(`/admin/disputes/${dispute.id}/resolve`, owner, { resolution: 'Synthetic answer', ...(credit && { creditShekels: credit }) });
    if (credit) customer.codes.push({ code: (await persistence.one('SELECT p.code FROM order_disputes d JOIN promo_codes p ON p.id = d.credit_promo_id WHERE d.id = ?', dispute.id)).code, amount: credit });
  }

  // ---- the three kinds of order; each pauses between steps so that several are open at once ----
  async function* ride(captain, customer) {
    const smart = chance(0.5), form = wind.booking('ride', { contact: customer.phone, ...await promo(customer) });
    let order = await call('/orders', customer, { ...form, quotedPrice: (await call('/price', customer, form)).price, ...(smart && { pricing: 'smart' }) }), price = order.price;
    yield;
    if (chance(0.06)) { note('ride cancelled'); await call(`/orders/${order.id}/cancel`, customer, { reason: 'plans' }); return; }
    await online(captain);
    if (smart && chance(0.6)) {
      note('ride price agreed by offer');
      price += between(1, 3);
      await call(`/jobs/${order.id}/offer`, captain, { price });
      const [offer] = (await view(order.id, customer)).offers;
      assert.equal(offer.price, price);
      await call(`/orders/${order.id}/offers/${captain.id}/accept`, customer, { expectedPrice: price, expectedRevision: offer.revision });
    } else await call(`/jobs/${order.id}/accept`, captain, {});
    yield;
    if (chance(0.25)) {
      const quote = await call(`/orders/${order.id}/destination/quote`, customer, { city: pick(['ramallah', 'jenin']), note: 'Clock square', point: null });
      await call(`/orders/${order.id}/destination/propose`, customer, { id: quote.id });
      const agreed = chance(0.7);
      await call(`/orders/${order.id}/destination/decision`, captain, { id: quote.id, decision: agreed ? 'accept' : 'decline' });
      if (agreed) { note('ride price changed on the way'); price = quote.price; }
    }
    await advance(captain, order.id, 'assigned'); yield;
    await advance(captain, order.id, 'at_pickup'); yield;
    order = await advance(captain, order.id, 'in_transit', { code: (await view(order.id, customer)).handoverCode });
    note('ride finished');
    assert.equal(order.price, price);
    fare(captain, agorot(price), agorot(order.discount));
    await complain(customer, order.id);
  }

  async function* parcel(captain, customer) {
    const payer = pick(['sender', 'recipient']), form = wind.booking('parcel', { contact: customer.phone, option: pick(['small', 'large']), cashPayer: payer, pieceCount: between(1, 4), ...await promo(customer) });
    let order = await call('/orders', customer, { ...form, quotedPrice: (await call('/price', customer, form)).price });
    const price = agorot(order.price), discount = agorot(order.discount), due = price - discount;
    yield;
    if (chance(0.06)) { note('parcel cancelled'); await call(`/orders/${order.id}/cancel`, customer, {}); return; }
    await online(captain);
    await call(`/jobs/${order.id}/accept`, captain, {}); yield;
    await advance(captain, order.id, 'assigned'); yield;
    const paidFirst = payer === 'sender' ? atDoor(due) : {};
    await advance(captain, order.id, 'at_pickup', { code: (await view(order.id, customer)).pickupCode, ...paidFirst });
    if (payer === 'sender') held.set(captain.id, held.get(captain.id) + paidFirst.collectedCents); // he carries the sender's cash until the parcel ends
    const release = () => { if (payer === 'sender') held.set(captain.id, held.get(captain.id) - paidFirst.collectedCents); };
    yield;
    let failed = 0;
    while (failed < 2 && chance(0.3)) {
      failed++;
      const reason = pick(['absent', 'refused', 'unreachable', 'damaged']);
      await call(`/orders/${order.id}/exception`, captain, { expectedStatus: 'in_transit', requestId: randomUUID(), reason });
      yield;
      if (failed < 2 && chance(0.5)) { note('parcel second attempt'); await call(`/admin/orders/${order.id}/resolve`, owner, { action: 'reattempt', reason: 'Synthetic second attempt' }); yield; continue; }
      await call(`/admin/orders/${order.id}/resolve`, owner, { action: 'return', reason: 'Synthetic return decision' });
      yield;
      // Back to the sender: one leg. The captain takes it to the office: two. Support fetched it from him: none.
      const way = pick(['sender', 'desk', 'office', 'support']), legs = { sender: 1, desk: 1, office: 2, support: 0 }[way];
      note(`parcel returned: ${way}`);
      if (way === 'sender') await advance(captain, order.id, 'returning', { code: (await view(order.id, customer)).returnCode });
      else await call(`/admin/orders/${order.id}/resolve`, owner, way === 'desk' ? { action: 'confirm_sender_return', reason: 'Synthetic sender has it' }
        : { action: 'confirm_office_return', carrier: way === 'office' ? 'captain' : 'support', reason: 'Synthetic office receipt' });
      release();
      const pay = (failed + legs) * price;
      // No fare, no commission. Cash the sender paid goes back with the parcel, or is owed to the office that pays him back.
      write(captain, { jobs: 1, captainPay: -pay, ...(payer === 'sender' && (way === 'office' || way === 'support') && { manual: paidFirst.collectedCents }) });
      if (payer === 'sender') door(captain, due, paidFirst.collectedCents);
      earn({ income: -pay, returned: 1 });
      return;
    }
    const paidLast = payer === 'recipient' ? atDoor(due) : {};
    order = await advance(captain, order.id, 'in_transit', { code: (await view(order.id, customer)).handoverCode, ...paidLast });
    release();
    note('parcel delivered');
    assert.deepEqual([order.status, agorot(order.price)], ['completed', price]);
    fare(captain, price, discount);
    door(captain, due, (payer === 'sender' ? paidFirst : paidLast).collectedCents);
    if (failed) { write(captain, { captainPay: -failed * price }); earn({ income: -failed * price }); }
    await complain(customer, order.id);
  }

  async function* basket(captain, customer) {
    const shop = pick(shops), lines = [];
    if (chance(0.3)) { // the shop changes a price before this customer orders
      const item = pick(shop.items);
      item.priceAgorot += between(-3, 6) * 10;
      await call(`/merchant/items/${item.id}`, shop.owner, { section: 'Food', nameAr: item.nameAr, nameEn: item.nameEn, priceAgorot: item.priceAgorot, byWeight: item.byWeight });
      note('shop price changed');
    }
    for (let goods = 0; goods < Math.max(shop.minOrderAgorot, 1) || chance(0.4) && lines.length < 5;) {
      const item = pick(shop.items), qtyMilli = item.byWeight ? 50 * between(5, 40) : 1000 * between(1, 3);
      lines.push({ itemId: item.id, qtyMilli, policy: pick(['remove', 'similar']) });
      goods += Math.round(item.priceAgorot * qtyMilli / 1000);
    }
    let order = await call('/orders', customer, { service: 'shop', merchantId: shop.id, lines, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor, dropoffNote: 'Second floor',
      contact: customer.phone, agreeLimit: 0.2, requestId: randomUUID() });
    const live = () => order.shop.lines.filter(l => !l.removed), at = `/merchant/orders/${order.id}`;
    const ended = () => ['completed', 'cancelled', 'returned'].includes(order.status);
    if (chance(0.06)) { note('basket cancelled'); await call(`/orders/${order.id}/cancel`, customer, {}); return; }
    order = await call(`${at}/accept`, shop.owner, { prepMinutes: 5 });
    order = await call(`${at}/preparing`, shop.owner, {});
    await shopSweep();
    await online(captain);
    let fee = order.shop.deliveryFeeAgorot;
    if (chance(0.3) && fee > 700) { fee = 100 * between(7, fee / 100); note('delivery fee set by the captain'); }
    await call(`/jobs/${order.id}/accept`, captain, fee !== order.shop.deliveryFeeAgorot ? { deliveryFee: fee / 100 } : {});
    const bill = () => live().reduce((sum, l) => sum + (l.finalAgorot ?? l.estimateAgorot), 0);
    /** Support stops the order before it left the shop: half the fee for a captain on his way, all of it for one at the shop. */
    const stopped = (pay, why) => { note(why); write(captain, { shop: -pay, shopPay: pay }); earn({ income: -pay }); };
    yield;
    // Real weights, a swap, a missing line: the goods cost what is left.
    for (const line of [...live()]) {
      if (ended()) break;
      const kind = line.byWeight ? 'weight' : live().length > 1 && chance(0.15) ? 'remove' : null;
      if (!kind) continue;
      note(kind === 'remove' ? 'missing line taken off' : 'weighed');
      order = await call(`${at}/lines/${line.id}`, shop.owner, kind === 'remove' ? { remove: true } : { weightGrams: Math.max(1, Math.round(line.qtyMilli * (0.85 + random() * 0.2))) });
      if (order.shop.state === 'awaiting_approval') {
        const asked = (await view(order.id, customer)).shop.change;
        note('customer asked about a change');
        await call(`/orders/${order.id}/shop/consent`, customer, { changeId: asked.id, decision: pick(['approve', 'approve', 'decline']) });
        order = await call(`/orders/${order.id}`, shop.owner);
      }
    }
    if (ended()) { stopped(Math.round(fee / 2), 'nothing left to buy'); return; }
    if (chance(0.06)) { await call(`/admin/orders/${order.id}/shop/cancel`, owner, { reason: 'operational', note: 'Synthetic decision' }); stopped(Math.round(fee / 2), 'support stops a basket'); return; }
    order = await call(`${at}/ready`, shop.owner, { packages: [{ sealed: true }] });
    yield;
    order = await advance(captain, order.id, 'assigned');
    yield;
    const collect = async (check, code) => { order = await call(`/orders/${order.id}/shop/handover`, captain, { expectedStatus: 'at_pickup', requestId: randomUUID(), expectedAssignedAt: order.assignedAt,
      expectedReadySnapshotId: order.shop.readySnapshotId, code, check }); };
    if (chance(0.2)) {
      note('piece missing at the counter');
      await collect({ result: 'exception', exception: 'missing_item' });
      order = await call(`/orders/${order.id}`, shop.owner);
      if (live().length > 1) order = await call(`${at}/lines/${pick(live()).id}`, shop.owner, { remove: true });
      if (ended()) { stopped(fee, 'nothing left at the counter'); return; }
      await call(`${at}/ready`, shop.owner, { packages: [{ sealed: true }] });
      order = await view(order.id, captain);
    }
    await collect({ result: 'ok' }, (await call(`/orders/${order.id}`, shop.owner)).shop.pickupCode);
    yield;
    const seals = () => order.shop.packages.filter(p => p.sealed).map(p => ({ no: p.no, intact: true })), goods = bill(), service = order.shop.serviceFeeAgorot;
    let again = 0;
    while (chance(0.25)) {
      const reason = pick(['refused', 'rescheduled', 'wrong_or_missing_item']);
      order = await call(`/orders/${order.id}/exception`, captain, { expectedStatus: 'in_transit', requestId: randomUUID(), reason, seals: seals() });
      yield;
      if (reason === 'rescheduled' && !again) { again = 1; note('basket second attempt'); await call(`/admin/orders/${order.id}/resolve`, owner, { action: 'reattempt', reason: 'Synthetic second attempt' }); order = await view(order.id, captain); yield; continue; }
      await call(`/admin/orders/${order.id}/resolve`, owner, { action: 'return', reason: 'Synthetic return decision' });
      order = await view(order.id, captain);
      yield;
      const way = pick(['shop', 'office', 'support']), pay = ({ shop: 2, office: 3, support: 1 }[way] + again) * fee;
      note(`basket returned: ${way}`);
      if (way === 'shop') await advance(captain, order.id, 'returning', { code: (await call(`/orders/${order.id}`, shop.owner)).shop.returnCode });
      else await call(`/admin/orders/${order.id}/resolve`, owner, { action: 'confirm_office_return', carrier: way === 'office' ? 'captain' : 'support', reason: 'Synthetic office receipt' });
      write(captain, { jobs: 1, shop: -pay, shopPay: pay });
      earn({ income: -pay, returned: 1 });
      return;
    }
    const due = goods + fee + service, paid = atDoor(due), taken = paid.collectedCents;
    order = await advance(captain, order.id, 'in_transit', { code: (await view(order.id, customer)).handoverCode, seals: seals(), ...paid });
    note('basket delivered');
    assert.deepEqual([order.shop.goodsAgorot, order.shop.cashAgorot], [goods, due]);
    fare(captain, fee);
    door(captain, due, taken);
    // The captain keeps the delivery fee and owes everything he took above it.
    const kept = Math.max(0, taken - fee), sold = share(goods, shop.bps);
    write(captain, { shop: kept - again * fee, shopPay: again * fee });
    earn({ income: service + sold + Math.min(0, kept - goods - service) - again * fee, moved: goods + service });
    if (chance(0.25)) {
      const payer = pick(['merchant', 'wind']), refund = between(1, Math.min(goods, kept) || 1);
      if (refund <= Math.min(goods, kept)) {
        note(`refund for a missing piece by ${payer}`);
        await call(`/admin/orders/${order.id}/shop/fault`, owner, { result: payer, note: 'Synthetic review' });
        await call(`/admin/orders/${order.id}/shop/refund`, owner, { amountAgorot: refund, reason: 'Synthetic missing piece', requestId: randomUUID() });
        // A refund the shop pays takes Wind's share of it back too; one Wind pays is Wind's loss alone.
        const back = Math.floor((2 * refund * sold + goods) / (2 * goods));
        earn({ income: payer === 'merchant' ? -back : -refund, moved: -refund });
      }
    }
  }

  // ---- the office: cash handed over, disputed, corrected and paid out ----
  const cashOf = captain => call('/driver/cash', captain);
  async function office(captain) {
    const book = day.get(captain.id), waiting = pending.get(captain.id), owed = owes(book), free = owed - waiting.reduce((sum, e) => sum + e.amount, 0);
    const adjust = (body, reason) => call('/admin/cash/adjustment', owner, { driverId: captain.id, reason, requestId: randomUUID(), ...body });
    if (waiting.length && chance(0.7)) {
      const entry = waiting.shift(), decision = pick(['confirm', 'confirm', 'confirm', 'dispute']), byOwner = chance(0.3);
      note(`handover ${decision}${byOwner ? ' by the office' : ''}`);
      if (byOwner) await call(`/admin/cash/${entry.id}/resolve`, owner, { decision, reason: 'Synthetic count at the desk' });
      else await call(`/driver/cash/${entry.id}/confirm`, captain, { decision });
      write(captain, decision === 'confirm' ? { handedOver: entry.amount } : { disputed: entry.amount });
    } else if (free > 0 && chance(0.8)) {
      const amount = chance(0.5) ? free : between(1, free);
      waiting.push({ id: (await call('/admin/cash/remittance', owner, { driverId: captain.id, amountCents: Math.min(amount, 1_000_000), requestId: randomUUID() })).id, amount: Math.min(amount, 1_000_000) });
    } else if (owed < 0 && !waiting.length) {
      const amount = Math.min(-owed, 1_000_000), paid = await adjust({ amountCents: amount, intent: 'payout' }, 'Synthetic payout');
      note('payout');
      write(captain, { payouts: amount });
      if (chance(0.25)) { note('payout taken back'); pass(); await call(`/admin/cash/${paid.id}/reverse`, owner, { reason: 'Cash was not given', requestId: randomUUID() }); write(captain, { manual: -amount }); }
    } else {
      const amount = between(1, 20_000), wrong = await adjust({ amountCents: amount, intent: 'charge' }, 'Synthetic charge');
      note('charge');
      write(captain, { manual: amount });
      if (chance(0.7)) { note('charge corrected'); pass(); await call(`/admin/cash/${wrong.id}/reverse`, owner, { reason: 'Typed by mistake', requestId: randomUUID() }); write(captain, { manual: -amount }); }
    }
  }

  // ---- what everyone is shown ----
  const why = where => `${where} (seed ${seed})`;
  async function compareScreens(where) {
    const admin = await call('/admin/cash', owner);
    for (const captain of captains) {
      const book = day.get(captain.id), waiting = pending.get(captain.id).reduce((sum, e) => sum + e.amount, 0), cash = await cashOf(captain), row = admin.find(r => r.driverId === captain.id);
      const mine = { owedCents: owes(book), commissionCents: book.commission, discountsCents: book.discount, adjustmentsCents: book.captainPay + book.manual + book.payouts, remittedCents: book.handedOver, shopCents: book.shop, pendingCents: waiting };
      for (const [key, value] of Object.entries(mine)) {
        assert.equal(row[key], value, why(`${where}: the owner's cash screen, captain ${captain.id}, ${key}`));
        assert.equal(cash[key], value, why(`${where}: the captain's cash screen, captain ${captain.id}, ${key}`));
      }
      const { today, all } = await call('/driver/earnings', captain), gross = book.fares + book.shopPay;
      for (const [name, shown] of [['today', today], ['all', all]]) assert.deepEqual(
        [shown.jobs, agorot(shown.gross), agorot(shown.commission), agorot(shown.net), shown.tripPayCents, agorot(shown.earnedNet)],
        [book.jobs, gross, book.commission, gross - book.commission, 0 - book.captainPay, gross - book.commission - book.captainPay], why(`${where}: the captain's earnings ${name}, captain ${captain.id}`));
    }
  }
  /** The shift report against the pages the test kept: `from` is what each captain owed when the shift opened. */
  function compareShift(where, start, end, opened, pages, now = true) {
    const report = reconcileShift(process.env.DB_PATH, start, end);
    for (const captain of captains) {
      const p = pages.get(captain.id), row = report.drivers.find(r => r.driver_id === captain.id), expected = {
        opening_owed_cents: opened.get(captain.id), closing_owed_cents: opened.get(captain.id) + owes(p), ledger_unexplained_agorot: 0,
        shift_comm_cents: p.commission, shift_disc_cents: p.discount, shift_shop_cents: p.shop, shift_captain_pay_cents: p.captainPay, shift_manual_adj_cents: p.manual, shift_payouts_cents: p.payouts,
        shift_rem_confirmed_cents: p.handedOver, disputed_rem_cents: p.disputed, door_collected_cents: p.door, door_variance_cents: p.doorShort,
        float_comm_anomalies: 0, missing_door_cash_rows: 0, undated_finished_orders: 0,
        ...(now && { pending_rem_cents: pending.get(captain.id).reduce((sum, e) => sum + e.amount, 0), stranded_sender_cash_cents: held.get(captain.id) }) };
      for (const [key, value] of Object.entries(expected)) assert.equal(Number(row[key]), value, why(`${where}: the shift report, captain ${captain.id}, ${key}`));
    }
    assert.deepEqual(report.exceptions, [], why(where));
    assert.equal(report.expectedDrawerDeltaCents, captains.reduce((sum, c) => sum + pages.get(c.id).handedOver - pages.get(c.id).payouts, 0), why(`${where}: the drawer`));
    assert.equal(report.ok, report.totals.strandedSenderCashCents === 0, why(where));
    return report;
  }

  // ---- the day: up to four orders open at a time, three shifts, the office in between ----
  const kinds = { ride, parcel, basket }, open = [], shifts = [];
  let started = 0, opened = new Map(captains.map(c => [c.id, 0])), shiftStart = dayStart;
  const count = { ride: 0, parcel: 0, basket: 0 };
  async function closeShift() {
    pass(1);
    const where = `shift ${shifts.length + 1}`;
    await compareScreens(where);
    compareShift(where, shiftStart, clock, opened, shift);
    shifts.push({ start: shiftStart, end: clock, opened, pages: structuredClone(shift) });
    opened = new Map(captains.map(c => [c.id, owes(day.get(c.id))]));
    for (const c of captains) shift.set(c.id, page());
    shiftStart = clock;
  }
  while (started < wanted || open.length) {
    const freeCaptains = captains.filter(c => !open.some(o => o.captain === c)), freeCustomers = customers.filter(c => !open.some(o => o.customer === c));
    if (started < wanted && open.length < 4 && chance(0.6)) {
      const kind = pick(Object.keys(kinds)), captain = pick(freeCaptains), customer = pick(freeCustomers);
      open.push({ captain, customer, run: kinds[kind](captain, customer) });
      count[kind]++; started++;
      if (started === Math.floor(wanted / 3) || started === Math.floor(wanted * 2 / 3)) await closeShift(); // orders stay open across it
    }
    if (open.length) {
      const job = pick(open);
      pass();
      if ((await job.run.next()).done) open.splice(open.indexOf(job), 1);
    }
    const near = captains.find(c => owes(day.get(c.id)) > 250_000 && !open.some(o => o.captain === c));
    if (near || chance(0.12)) { pass(); await office(near ?? pick(captains)); }
  }
  await closeShift();

  // ---- the whole day, and each shift read again after it ----
  const finished = compareShift('the whole day', dayStart, clock, new Map(captains.map(c => [c.id, 0])), day);
  for (const [i, s] of shifts.entries()) compareShift(`shift ${i + 1}, read again at the end`, s.start, s.end, s.opened, s.pages, false);
  assert.ok(finished.ok, 'the day closes clean');
  assert.equal(finished.totals.closingOwedCents, (await call('/admin/cash', owner)).reduce((sum, r) => sum + r.owedCents, 0));
  const money = (await call('/admin/owner-money?days=7', owner)).total, treasury = await call(`/admin/treasury/summary?from=${dayStart}&to=${clock}`, owner);
  assert.deepEqual([money.finishedOrders, money.incomeMinor, money.valueMovedMinor, money.promoBurnMinor], [wallet.completed + wallet.returned, wallet.income, wallet.moved, wallet.promo], why('the owner\'s money screen'));
  assert.deepEqual([treasury.completedCount, treasury.returnedCount, treasury.commissionMinor, treasury.gmvMinor, treasury.promoBurnMinor], [wallet.completed, wallet.returned, wallet.income, wallet.moved, wallet.promo], why('the treasury summary'));
  assert.equal(treasury.confirmedRemittancesMinor, captains.reduce((sum, c) => sum + day.get(c.id).handedOver, 0), why('the treasury\'s handovers'));

  // Money is whole agorot wherever it is stored.
  for (const [table, columns] of [['cash_entries', ['amount_cents']], ['shop_ledger', ['amount_agorot']], ['orders', ['collected_cents', 'door_expected_cents']], ['shop_orders', ['goods_agorot', 'delivery_fee_agorot', 'service_fee_agorot']]])
    for (const column of columns) assert.equal((await persistence.one(`SELECT COUNT(*) n FROM ${table} WHERE ${column} IS NOT NULL AND typeof(${column}) <> 'integer'`)).n, 0, `${table}.${column}`);
  assert.equal((await persistence.one('SELECT COUNT(*) n FROM orders')).n, wanted);
  if (wanted >= 200) for (const [kind, n] of Object.entries(count)) assert.ok(n >= 40, `${kind}: ${n}`);
  console.log(`shift day (seed ${seed}): ${wanted} orders`, count, `${wallet.completed} finished, ${wallet.returned} returned, captains owe ${finished.totals.closingOwedCents} agorot at the end, 0 unexplained`);
  console.log(Object.fromEntries([...seen].sort()));
} finally { Date.now = realNow; await wind.close(); }
