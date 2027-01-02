import { saveAdminSettings } from './support/admin-settings.mjs';
// A cashier's independent day book. Only the commands below move money. No order,
// cash or ledger rows are read back to calculate the expected amounts.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { reconcileShift } from '../scripts/shift-reconcile.mjs';
import { cashLines } from '../src/cash-lines.ts';
import { copy } from '../src/copy.ts';
import { productionServer } from './support/production.mjs';

const seed = 20261227;
let state = seed;
function pick(...choices) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return choices[Math.floor(state / 2 ** 32 * choices.length)];
}

const start = new Date(2026, 11, 27, 8).getTime();
mock.timers.enable({ apis: ['Date'], now: start });
const wind = await productionServer('shift-day', { OSRM_URL: '', WIND_SHOP_TOWN: 'tulkarm' });
const { call } = wind;
const advance = (driver, id, expectedStatus, fields = {}) =>
  call(`/orders/${id}/advance`, driver, { expectedStatus, requestId: randomUUID(), ...fields });

async function returnToSender(admin, driver, sender, id, seals) {
  const shop = !!seals;
  await call(`/orders/${id}/exception`, driver, {
    expectedStatus: 'in_transit', requestId: randomUUID(), reason: shop ? 'wrong_or_missing_item' : 'refused',
    seals, note: 'One piece missing at delivery',
  });
  await call(`/admin/orders/${id}/resolve`, admin, { action: 'return', reason: 'Incomplete delivery refused' });
  const order = await call(`/orders/${id}`, sender);
  const code = shop ? order.shop.returnCode : order.returnCode;
  assert.equal((await advance(driver, id, 'returning', { code })).status, 'returned');
}

async function trip(admin, driver, customer, service, first, promoCode) {
  const parcel = service === 'parcel';
  const returned = parcel && (first || pick(true, false, false, false, false, false));
  const senderPays = parcel && (first || pick(true, false));
  const large = parcel && pick(true, false);
  // Fixed Tulkarm–Nablus tariff: ₪42 private ride, ₪20 small / ₪30 large parcel.
  const quoted = parcel ? (large ? 3000 : 2000) : 4200;
  const changed = parcel && !first && pick(true, false, false);
  const fare = changed ? quoted + pick(-200, 100, 300) : quoted;
  const discount = promoCode ? 300 : 0;
  const due = fare - discount;
  const booking = wind.booking(service, {
    contact: customer.phone, quotedPrice: quoted / 100,
    ...(parcel && { option: large ? 'large' : 'small', pieceCount: pick(2, 3, 4), cashPayer: senderPays ? 'sender' : 'recipient' }),
    ...(changed && { pricing: 'smart' }),
    ...(promoCode && { promoCode, expectedDiscount: discount / 100 }),
  });
  const { id, pickupCode, handoverCode } = await call('/orders', customer, booking);
  if (changed) {
    await call(`/jobs/${id}/offer`, driver, { price: fare / 100 });
    await call(`/orders/${id}/offers/${driver.id}/accept`, customer, { expectedPrice: fare / 100 });
  } else await call(`/jobs/${id}/accept`, driver, {});
  const atPickup = await advance(driver, id, 'assigned');
  assert.equal(atPickup.price, fare / 100, `agreed fare on ${id}`);
  if (first) {
    const active = await call('/driver/cash', driver);
    // The first parcel is still in hand. Its promo cannot reduce the hold before completion.
    assert.deepEqual([active.owedCents, active.exposureCents], [0, fare * 15 / 100]);
  }
  await advance(driver, id, 'at_pickup', { code: pickupCode, ...(senderPays && { collectedCents: due }) });
  if (returned) await returnToSender(admin, driver, customer, id);
  else {
    const done = await advance(driver, id, 'in_transit', {
      code: handoverCode, ...(parcel && !senderPays && { collectedCents: due }),
    });
    assert.equal(done.status, 'completed');
  }
  // A sender's pickup receipt remains evidence even after the captain gives that cash back.
  return { service, fare, changed, discount, returned, door: parcel && (senderPays || !returned) ? due : 0, variance: 0 };
}

const serviceFee = 137;
async function shopTrip(admin, driver, customer, shop) {
  const units = pick(1, 2, 3);
  const missing = pick(true, false, false, false);
  const returned = pick(true, false, false, false, false, false);
  const fare = pick(700, 800, 900, 1000);
  const goods = 500 * units + (missing ? 0 : 1990);
  const { id } = await call('/orders', customer, {
    service: 'shop', merchantId: shop.id, dropoffCity: 'tulkarm', dropoffPoint: wind.shopDoor,
    dropoffNote: 'West door', contact: customer.phone, requestId: randomUUID(),
    expectedGoodsAgorot: 500 * units + 1990, expectedDeliveryFeeAgorot: 1000, expectedServiceFeeAgorot: serviceFee,
    lines: [{ itemId: shop.items[0].id, qtyMilli: units * 1000, policy: 'remove' },
      { itemId: shop.items[2].id, qtyMilli: 1000, policy: 'remove' }],
  });
  const merchant = (action, body) => call(`/merchant/orders/${id}/${action}`, shop.owner, body);
  const ready = () => merchant('ready', { packages: [{ sealed: true }] });
  await merchant('accept', { prepMinutes: 5 });
  const preparing = await merchant('preparing', {});
  await ready();
  await wind.shopSweep();
  await call(`/jobs/${id}/accept`, driver, { deliveryFee: fare / 100 });
  let current = await advance(driver, id, 'assigned');
  const handover = (check, code) => call(`/orders/${id}/shop/handover`, driver, {
    expectedAssignedAt: current.assignedAt, expectedReadySnapshotId: current.shop.readySnapshotId,
    expectedStatus: 'at_pickup', requestId: randomUUID(), check, code,
  });
  if (missing) {
    const problem = await handover({ result: 'exception', exception: 'missing_item' });
    assert.equal(problem.shop.handoverException, 'missing_item');
    const line = preparing.shop.lines.find(l => l.itemId === shop.items[2].id);
    await merchant(`lines/${line.id}`, { remove: true });
    await ready();
    current = await call(`/orders/${id}`, driver);
  }
  const { pickupCode } = (await call(`/orders/${id}`, shop.owner)).shop;
  const transit = await handover({ result: 'ok' }, pickupCode);
  const seals = transit.shop.packages.map(p => ({ no: p.no, intact: true }));
  const due = goods + fare + serviceFee;
  assert.equal(transit.shop.cashAgorot, due, `final basket on ${id}`);
  const variance = returned ? 0 : pick(0, 0, 0, 17, -9);
  const door = returned ? 0 : due - variance;
  if (returned) await returnToSender(admin, driver, shop.owner, id, seals);
  else {
    const { handoverCode } = await call(`/orders/${id}`, customer);
    const done = await advance(driver, id, 'in_transit', { code: handoverCode, seals, collectedCents: door,
      ...(variance && { varianceReason: variance > 0 ? 'PARTIAL_PAYMENT' : 'INCORRECT_CASH' }) });
    assert.equal(done.status, 'completed');
  }
  return { service: 'shop', fare, changed: fare !== 1000, discount: 0, missing, returned, door, variance };
}

// Immediately after the first return, the office records a payout but hands over
// nothing. Read the earlier window *after* the reversal so retroactive netting fails.
async function checkCorrections(admin, driver, credit) {
  const receipts = [];
  const window = (from, to, drawer, opening, closing, manual = 0, payout = drawer === 0 ? 0 : -drawer) => {
    const report = reconcileShift(process.env.DB_PATH, from, to, drawer);
    const t = report.totals;
    assert.equal(report.expectedDrawerDeltaCents, drawer, `drawer for [${from}, ${to})`);
    assert.deepEqual([report.ok, report.drawerVarianceCents, t.ledgerUnexplainedAgorot], [true, 0, 0]);
    assert.deepEqual([t.openingOwedCents, t.closingOwedCents, t.shiftManualAdjCents, t.shiftPayoutsCents],
      [opening, closing, manual, payout]);
  };
  for (const [intent, amount] of [['payout', 113], ['charge', 53]]) {
    mock.timers.tick(1);
    const from = Date.now();
    const { id } = await call('/admin/cash/adjustment', admin, {
      driverId: driver.id, amountCents: amount, intent, reason: 'Office cash entry', requestId: randomUUID(),
    });
    mock.timers.tick(1);
    const split = Date.now();
    await call(`/admin/cash/${id}/reverse`, admin, { reason: 'Cash never changed hands', requestId: randomUUID() });
    receipts.push([intent === 'payout' ? 'payout' : 'adjustment', amount, 'confirmed'], ['adjustment', -amount, 'confirmed']);
    window(from, split + 1, 0, -credit, -credit);
    if (intent === 'payout') {
      window(from, split, -amount, -credit, amount - credit, 0, amount);
      window(split, split + 1, amount, amount - credit, -credit, 0, -amount);
    } else {
      window(from, split, 0, -credit, amount - credit, amount, 0);
      window(split, split + 1, 0, amount - credit, -credit, -amount, 0);
    }
  }
  mock.timers.tick(1);
  return receipts;
}

async function settle(admin, driver, index) {
  const charge = 201 + index;
  const record = (kind, amountCents, intent) => call(`/admin/cash/${kind}`, admin, {
    driverId: driver.id, amountCents, intent, requestId: randomUUID(), reason: 'Office equipment charge',
  });
  const mistake = await record('adjustment', charge * 10, 'charge');
  await call(`/admin/cash/${mistake.id}/reverse`, admin, { reason: 'Extra zero on charge', requestId: randomUUID() });
  await record('adjustment', charge, 'charge');
  const disputed = 5317 + index, confirmed = 5217 + index, pending = 819 + index;
  for (const [amount, decision] of [[disputed, 'dispute'], [confirmed, 'confirm'], [pending, null]]) {
    const { id } = await record('remittance', amount);
    if (decision) await call(`/driver/cash/${id}/confirm`, driver, { decision });
  }
  return { charge, disputed, confirmed, pending };
}

function expectedDay(events, { charge, disputed, confirmed, pending }) {
  let commission = 0, discounts = 0, gross = 0, tripPay = 0, shop = 0, collected = 0, variance = 0;
  const receipts = [];
  let payout = 0, customerCash = 0;
  for (const event of events) {
    const { service, fare, discount, returned, door } = event;
    collected += door;
    variance += event.variance;
    if (returned) {
      // No fare or promo on returns. Pay both legs, through the appropriate book (DRV-17).
      if (service === 'shop') {
        gross += 2 * fare;
        shop -= 2 * fare;
      } else {
        tripPay += 2 * fare;
        receipts.push(['trip_pay', -2 * fare, 'confirmed']);
      }
    } else {
      // Ride fares have no door receipt. A sender-paid return gave back the whole pickup amount.
      customerCash += service === 'ride' ? fare - discount : door;
      gross += fare;
      commission += Math.round(fare * 15 / 100);
      discounts += discount;
      if (service === 'shop') shop += door - fare;
    }
    if (event.corrections) receipts.push(...event.corrections);
    if (event.payout) {
      payout += event.payout;
      receipts.push(['payout', event.payout, 'confirmed']);
    }
  }
  receipts.push(['adjustment', charge * 10, 'confirmed'], ['adjustment', -charge * 10, 'confirmed'],
    ['adjustment', charge, 'confirmed'], ['remittance', disputed, 'disputed'],
    ['remittance', confirmed, 'confirmed'], ['remittance', pending, 'pending']);
  const adjustments = charge + payout - tripPay;
  const earnedNet = gross - commission + tripPay;
  // Count cash retained after office transfers, then take out the captain's earnings.
  const owed = customerCash + payout - confirmed - earnedNet + charge;
  return {
    receipts: receipts.reverse(),
    earnings: { jobs: events.length, gross, commission, net: gross - commission, tripPay, earnedNet },
    cash: { commissionCents: commission, discountsCents: discounts, adjustmentsCents: adjustments, remittedCents: confirmed,
      shopCents: shop, pendingCents: pending, owedCents: owed },
    shift: { openingOwedCents: 0, shiftCommCents: commission, shiftDiscCents: discounts, shiftShopCents: shop,
      shiftCaptainPayCents: -tripPay, shiftManualAdjCents: charge, shiftPayoutsCents: payout, shiftRemConfirmedCents: confirmed,
      closingOwedCents: owed, ledgerUnexplainedAgorot: 0, pendingRemCents: pending, disputedRemCents: disputed,
      doorCollectedCents: collected, doorVarianceCents: variance, strandedSenderCashCents: 0, floatCommAnomalies: 0,
      missingDoorCashRows: 0, undatedFinishedOrders: 0 },
  };
}

const fields = (row, expected) => Object.fromEntries(Object.keys(expected).map(key => [key, row[key]]));
function total(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map(key => [key, rows.reduce((sum, row) => sum + row[key], 0)]));
}
function earningsInAgorot(bucket) {
  const cents = value => {
    const amount = value * 100;
    assert.ok(Math.abs(amount - Math.round(amount)) < 1e-6, `fractional agorot in earnings: ${value}`);
    return Math.round(amount);
  };
  return { jobs: bucket.jobs, gross: cents(bucket.gross), commission: cents(bucket.commission), net: cents(bucket.net),
    tripPay: bucket.tripPayCents, earnedNet: cents(bucket.earnedNet) };
}

async function reconcile(admin, captains, expected) {
  const shift = total(expected.map(day => day.shift));
  const drawer = shift.shiftRemConfirmedCents - shift.shiftPayoutsCents;
  const report = reconcileShift(process.env.DB_PATH, start, Date.now() + 1, drawer);
  assert.deepEqual(report.exceptions, []);
  assert.equal(report.expectedDrawerDeltaCents, drawer);
  assert.equal(report.drawerVarianceCents, 0);
  assert.equal(report.ok, true);
  const office = await call('/admin/cash', admin);
  assert.equal(report.drivers.length, captains.length);
  assert.equal(office.length, captains.length);
  const earnings = [], statements = [], balances = [], inHand = [];
  for (const [i, driver] of captains.entries()) {
    const day = expected[i], who = `captain ${driver.id}`;
    const row = report.drivers.find(r => r.driver_id === driver.id);
    const shiftRow = Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), value]));
    assert.deepEqual(fields(shiftRow, day.shift), day.shift, `${who} shift`);
    const balance = fields(office.find(r => r.driverId === driver.id), day.cash);
    assert.deepEqual(balance, day.cash, `${who} admin cash`);
    const { today } = await call('/driver/earnings', driver);
    const earned = earningsInAgorot(today);
    assert.deepEqual(earned, day.earnings, `${who} earnings`);
    const statement = await call('/driver/cash', driver);
    assert.deepEqual(fields(statement, day.cash), day.cash, `${who} statement`);
    assert.deepEqual(statement.entries.map(e => [e.source ?? e.kind, e.amountCents, e.status]), day.receipts, `${who} receipts`);
    const lines = cashLines(copy.ar, statement).map(([, amount]) => amount);
    assert.deepEqual(lines, [day.cash.commissionCents, day.cash.shopCents, -day.cash.discountsCents,
      day.cash.adjustmentsCents, -day.cash.remittedCents].filter(n => n !== 0), `${who} statement lines`);
    // No jobs left in hand. A disputed or pending receipt cannot lower exposure.
    assert.equal(statement.exposureCents, day.cash.owedCents, `${who} in hand`);
    console.log(who, JSON.stringify({ earnedNet: earned.earnedNet, shift: row.closing_owed_cents,
      statement: statement.owedCents, inHand: statement.exposureCents, admin: balance.owedCents }));
    earnings.push(earned);
    statements.push(fields(statement, day.cash));
    balances.push(balance);
    inHand.push({ exposureCents: statement.exposureCents });
  }
  assert.deepEqual(report.totals, { ...shift, orderExceptions: 0 }, 'shift totals');
  const cash = total(expected.map(day => day.cash));
  assert.deepEqual(total(balances), cash, 'admin totals');
  assert.deepEqual(total(statements), cash, 'statement totals');
  assert.deepEqual(total(earnings), total(expected.map(day => day.earnings)), 'earnings totals');
  assert.equal(total(inHand).exposureCents, cash.owedCents, 'in hand total');
  console.log('shift-day agorot', JSON.stringify({ shift: report.totals, drawer: report.expectedDrawerDeltaCents,
    earnings: total(earnings), statement: total(statements), admin: total(balances), inHand: total(inHand) }));
}

try {
  wind.sqliteOutbox.setPaused(true);
  const admin = await wind.owner();
  await saveAdminSettings((path, { token, body }) => call(path, token, body), admin, { driverCashCap: 5000, commission: 0.15 });
  const customer = await wind.register('0599690009', 'Synthetic customer');
  const shop = await wind.shop(admin, '0599690010', { minOrderAgorot: 0, serviceFeeAgorot: serviceFee, commissionBps: 1000 });
  const captains = [];
  for (let i = 0; i < 4; i++) captains.push(await wind.captain(admin, `059969002${i}`));
  const books = captains.map(() => []);
  // Stagger four captains over nine hours. Start each with a return so the
  // office can actually pay a credit before the first cash handover.
  for (let round = 0; round < 54; round++) {
    for (const [i, driver] of captains.entries()) {
      await call('/jobs', driver); // reading the board keeps the captain online throughout the shift
      const service = round === 0 ? 'parcel' : pick('ride', 'parcel', 'shop');
      const promoCode = service !== 'shop' && round % 5 === 0 ? `DAY${round}C${i}` : undefined;
      if (promoCode) await call('/admin/promos', admin, { code: promoCode, amount: 3, maxUses: 1, days: 1 });
      const event = service === 'shop' ? await shopTrip(admin, driver, customer, shop)
        : await trip(admin, driver, customer, service, round === 0, promoCode);
      books[i].push(event);
      if (round === 0) {
        if (i === 0) event.corrections = await checkCorrections(admin, driver, 2 * event.fare);
        event.payout = 113 + i;
        await call('/admin/cash/adjustment', admin, {
          driverId: driver.id, amountCents: event.payout, intent: 'payout', reason: 'Morning return pay', requestId: randomUUID(),
        });
      }
      mock.timers.tick(150_000);
    }
  }
  const events = books.flat();
  const counts = { orders: events.length, rides: 0, parcels: 0, shops: 0, parcelReturns: 0, shopReturns: 0,
    missingAtPickup: 0, discounts: 0, returnedPromos: 0, changedFares: 0, changedFees: 0, short: 0, over: 0 };
  for (const e of events) {
    counts[e.service + 's']++;
    if (e.returned) counts[e.service + 'Returns']++;
    if (e.missing) counts.missingAtPickup++;
    if (e.discount) counts[e.returned ? 'returnedPromos' : 'discounts']++;
    if (e.changed) counts[e.service === 'shop' ? 'changedFees' : 'changedFares']++;
    if (e.variance) counts[e.variance > 0 ? 'short' : 'over']++;
  }
  console.log('shift-day mix', JSON.stringify({ seed, ...counts }));
  assert.ok(events.length >= 200);
  for (const [name, count] of Object.entries(counts)) assert.ok(count > 0, name);
  const expected = [];
  for (const [i, driver] of captains.entries()) {
    const cash = await settle(admin, driver, i);
    expected.push(expectedDay(books[i], cash));
  }
  await reconcile(admin, captains, expected);
  console.log('shift-reconcile-day: ok');
} finally {
  await wind.close();
  mock.timers.reset();
}
