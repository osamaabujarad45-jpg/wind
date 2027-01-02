import { saveAdminSettings } from './support/admin-settings.mjs';
// Driver offers (SPEC-driver-offers.md): smart recommended price, driver-named prices, customer choice, price rating.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOSED_MINUTES, commissionOn, defaultSettings as s, distanceKm, quote, SLOW_MINUTES, smartPrice } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-offers-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel,ride'; // offers are for rides and freight; Souq partner orders are parcels
process.env.SOUQ_PARTNER_KEY = 'test-partner-key-that-is-at-least-32-characters';
delete process.env.OSRM_URL; // no routing here: the straight-line estimate path
const { persistence, shutdown, server, db, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

const call = apiCaller(() => base);
const advance = (token, order, extra = {}) => call(`/orders/${order.id}/advance`, { token, body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });

try {
  const admin = await call('/auth/register', { body: { phone: '0599200001', name: 'Admin', password: 'secret1' } });
  await promote('0599200001');
  admin.token = (await call('/auth/login', { body: { phone: '0599200001', password: 'secret1' } })).token;
  const customer = await call('/auth/register', { body: { phone: '0599200002', name: 'Lina', password: 'secret1' } });
  const driver = async (phone, name) => {
    const d = await call('/auth/register', { body: { phone, name, password: 'secret1', role: 'driver', vehicle: 'car' } });
    await call(`/admin/users/${d.user.id}/approve`, { token: admin.token, body: {} });
    return d;
  };
  const sami = await driver('0599200003', 'Sami'), rami = await driver('0599200004', 'Rami'), omar = await driver('0599200005', 'Omar');

  const pickupPoint = { latitude: 31.9022, longitude: 35.2063 }, dropoffPoint = { latitude: 32.2211, longitude: 35.2544 };
  const trip = { service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', pickupPoint, dropoffPoint };
  const km = distanceKm(pickupPoint, dropoffPoint);
  const expected = delayMinutes => smartPrice(s, { service: 'ride', option: '1', km, minutes: Math.round(km * 1.2), delayMinutes, at: Date.now() });

  // ---- recommended price and its reasons ----
  let rec = await call('/price', { token: customer.token, body: trip });
  assert.equal(rec.estimated, true); // no OSRM in tests: straight km × 1.3 between the pins
  assert.equal(rec.km, km);
  assert.equal(rec.price, expected(0));
  await call('/price', { token: sami.token, body: trip, expect: 403 });
  await call('/price', { token: customer.token, body: { ...trip, option: 'huge' }, expect: 400 });
  // Road state from Wind's own reports: a slow checkpoint and a closed one without a position, both tied to Ramallah.
  const [surda] = await call('/admin/roads', { token: admin.token, body: { name: 'Surda', cities: ['ramallah', 'bireh'] } });
  const atara = (await call('/admin/roads', { token: admin.token, body: { name: 'Atara', cities: ['ramallah'] } })).find(r => r.name === 'Atara');
  await call(`/roads/${surda.id}/report`, { token: sami.token, body: { status: 'slow' } });
  rec = await call('/price', { token: customer.token, body: trip });
  assert.deepEqual(rec.slow, ['Surda']);
  assert.equal(rec.price, expected(SLOW_MINUTES));
  await call(`/roads/${atara.id}/report`, { token: rami.token, body: { status: 'closed' } });
  rec = await call('/price', { token: customer.token, body: trip });
  assert.deepEqual(rec.closed, ['Atara']);
  assert.equal(rec.delayMinutes, SLOW_MINUTES + CLOSED_MINUTES);
  assert.equal(rec.price, expected(0), 'pilot cash pricing never adds a checkpoint delay surcharge');

  // ---- booking at the recommendation; a moved price asks again ----
  const input = { ...trip, shared: false, pickupNote: 'Al-Manara', dropoffNote: 'Hospital', contact: '0599200002', detail: 'Box', pricing: 'smart' };
  const book = (extra = {}) => call('/orders', { token: customer.token, body: { ...input, quotedPrice: rec.price, requestId: randomUUID(), ...extra } });
  await call('/orders', { token: customer.token, body: { ...input, quotedPrice: rec.price + 1, requestId: randomUUID() }, expect: 409 });
  let order = await book();
  assert.equal(order.recommendedPrice, rec.price);
  assert.equal(order.price, rec.price);
  assert.deepEqual(order.offers, []);
  // The job card shows the km the price used (pins), not the city-centre estimate.
  assert.equal((await call('/jobs', { token: sami.token })).find(j => j.id === order.id).routeKm, rec.km);
  // ---- old apps and Souq keep the fixed tariff and cannot be offered on ----
  const otherRider = await call('/auth/register', { body: { phone: '0599200006', name: 'Other rider', password: 'secret1' } });
  const legacyBody = { ...input, contact: otherRider.user.phone, pricing: undefined, pickupPoint: undefined, dropoffPoint: undefined };
  const legacy = await call('/orders', { token: otherRider.token, body: { ...legacyBody, quotedPrice: quote(s, { ...trip, shared: false }), requestId: randomUUID() } });
  assert.equal(legacy.recommendedPrice, null);
  assert.equal(legacy.routeKm, null);
  assert.equal(legacy.offers, undefined);
  await call(`/jobs/${legacy.id}/offer`, { token: sami.token, body: { price: legacy.price }, expect: 409 });
  const partnerKey = process.env.SOUQ_PARTNER_KEY;
  const souqInput = { pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false };
  const souq = await call('/partner/orders', { partnerKey, body: { ...souqInput, pickupNote: 'Shop', dropoffNote: 'Home', contact: '0599200002', detail: 'Lamp',
    externalRef: 'l:b:r', quotedPrice: (await call('/partner/quotes', { partnerKey, body: souqInput })).price } });
  assert.equal(souq.recommendedPrice, null);
  await call(`/jobs/${souq.id}/offer`, { token: sami.token, body: { price: souq.price }, expect: 409 });
  await call(`/orders/${legacy.id}/cancel`, { token: otherRider.token, body: {} });
  await call(`/partner/orders/${souq.id}/cancel`, { partnerKey, body: {} });

  // ---- drivers name prices inside the 80–125% band; the customer sees them cheapest first, with stats ----
  const low = Math.ceil(rec.price * 0.8), high = Math.floor(rec.price * 1.25);
  for (const bad of [low - 1, high + 1, 30.5, '40', null]) await call(`/jobs/${order.id}/offer`, { token: sami.token, body: { price: bad }, expect: 400 });
  await call(`/jobs/${order.id}/offer`, { token: customer.token, body: { price: rec.price }, expect: 403 });
  let mine = await call(`/jobs/${order.id}/offer`, { token: sami.token, body: { price: rec.price + 5 } });
  assert.deepEqual(mine.myOffer.price, rec.price + 5);
  const firstRevision = (await call(`/orders/${order.id}`, { token: customer.token })).offers.find(o => o.driverId === sami.user.id).revision;
  assert.match(firstRevision, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  mine = await call(`/jobs/${order.id}/offer`, { token: sami.token, body: { price: rec.price + 3 } }); // replaces, not adds
  await call(`/jobs/${order.id}/offer`, { token: rami.token, body: { price: rec.price - 2 } });
  assert.equal((await call('/jobs', { token: rami.token })).find(j => j.id === order.id).myOffer.price, rec.price - 2);
  order = await call(`/orders/${order.id}`, { token: customer.token });
  assert.deepEqual(order.offers.map(o => [o.name, o.price]), [['Rami', rec.price - 2], ['Sami', rec.price + 3]]);
  assert.deepEqual(Object.keys(order.offers[0]).sort(), ['createdAt', 'driverId', 'name', 'price', 'priceRating', 'rating', 'revision', 'trips', 'vehicle']);
  const editedRevision = order.offers.find(o => o.driverId === sami.user.id).revision;
  assert.notEqual(editedRevision, firstRevision, 'editing an offer issues a new revision');
  db.prepare('DELETE FROM order_offers WHERE order_id = ? AND driver_id = ?').run(order.id, sami.user.id);
  await call(`/jobs/${order.id}/offer`, { token: sami.token, body: { price: rec.price + 3 } });
  const recreatedRevision = (await call(`/orders/${order.id}`, { token: customer.token })).offers.find(o => o.driverId === sami.user.id).revision;
  assert.ok(![firstRevision, editedRevision].includes(recreatedRevision), 're-created offers never reuse a revision');
  // An offer written without a revision (an older build after a rollback) gets one at the next start.
  db.prepare('UPDATE order_offers SET revision = NULL WHERE order_id = ? AND driver_id = ?').run(order.id, sami.user.id);
  const { initializeSqlite } = await import('../server/db/sqlite-schema.ts');
  initializeSqlite(db);
  const refilled = db.prepare('SELECT revision FROM order_offers WHERE order_id = ? AND driver_id = ?').get(order.id, sami.user.id).revision;
  assert.match(refilled, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a start fills a missing offer revision');
  assert.ok(![firstRevision, editedRevision, recreatedRevision].includes(refilled));
  assert.equal(order.offers[0].trips, 0);
  assert.equal((await call(`/orders/${order.id}`, { token: sami.token })).offers, undefined); // offers are the customer's

  // A lowered cash ceiling hides only the now-unacceptable price on both customer reads.
  const originalOffers = (await call(`/orders/${order.id}`, { token: customer.token })).offers;
  const setCeiling = value => saveAdminSettings(call, admin.token, { orderCashCeiling: value });
  try {
    await setCeiling(rec.price - 2);
    const inLimit = originalOffers.filter(o => o.driverId === rami.user.id);
    assert.deepEqual((await call(`/orders/${order.id}`, { token: customer.token })).offers, inLimit);
    assert.deepEqual((await call('/orders', { token: customer.token })).find(o => o.id === order.id).offers, inLimit);
    const rejected = await call(`/orders/${order.id}/offers/${sami.user.id}/accept`, { token: customer.token, body: {}, expect: 409 });
    assert.equal(rejected.error, 'over_cash_ceiling');
    assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).status, 'searching');
  } finally { await setCeiling(s.orderCashCeiling); }
  assert.deepEqual((await call(`/orders/${order.id}`, { token: customer.token })).offers, originalOffers, 'same live offer and revision restored');

  // Captain cap includes the current rate and the current cash exposure, including only confirmed handovers.
  const setCap = driverCashCap => saveAdminSettings(call, admin.token, { driverCashCap });
  const ramiCap = commissionOn(rec.price - 2, s.commission);
  const ramiOffer = originalOffers.filter(o => o.driverId === rami.user.id);
  const proOffer = originalOffers.filter(o => o.driverId === sami.user.id);
  const visible = async () => (await call(`/orders/${order.id}`, { token: customer.token })).offers;
  try {
    await setCap(ramiCap);
    assert.deepEqual(await visible(), ramiOffer, 'the exact captain cap is allowed; the larger commission is refused');
    assert.deepEqual((await call('/orders', { token: customer.token })).find(o => o.id === order.id).offers, ramiOffer);
    assert.equal((await call(`/orders/${order.id}/offers/${sami.user.id}/accept`, { token: customer.token, body: {}, expect: 409 })).error, 'offer_expired');
    await call('/admin/cash/adjustment', { token: admin.token, body: { driverId: rami.user.id, amountCents: 1, intent: 'charge', reason: 'Synthetic courier cash charge' } });
    assert.deepEqual(await visible(), [], 'one agora of new cash exposure hides the formerly affordable offer');
    assert.equal((await call(`/orders/${order.id}/offers/${rami.user.id}/accept`, { token: customer.token, body: {}, expect: 409 })).error, 'offer_expired');
    const remittance = await call('/admin/cash/remittance', { token: admin.token, body: { driverId: rami.user.id, amountCents: 1, note: 'Synthetic handover' } });
    assert.deepEqual(await visible(), [], 'a pending handover cannot lower exposure yet');
    await call(`/driver/cash/${remittance.id}/confirm`, { token: rami.token, body: { decision: 'confirm' } });
    assert.deepEqual(await visible(), ramiOffer, 'confirming the handover restores the same offer');
    const at = Date.now();
    const sub = db.prepare("INSERT INTO subscriptions(user_id,plan,status,price,activated_at,ends_at,created_at) VALUES(?,'pro','active',1,?,?,?)")
      .run(sami.user.id, at, at + 60000, at).lastInsertRowid;
    try {
      await setCap(commissionOn(rec.price + 3, s.proCommission));
      assert.deepEqual(await visible(), proOffer, 'current Pro rate can keep a quote within the cap');
      db.prepare('UPDATE subscriptions SET ends_at = ? WHERE id = ?').run(at - 1, sub);
      assert.deepEqual(await visible(), [], 'expired Pro uses the ordinary rate');
      assert.equal((await call(`/orders/${order.id}/offers/${sami.user.id}/accept`, { token: customer.token, body: {}, expect: 409 })).error, 'offer_expired');
    } finally { db.prepare('UPDATE subscriptions SET ends_at = ? WHERE id = ?').run(at - 1, sub); }
  } finally { await setCap(s.driverCashCap); }
  assert.deepEqual(await visible(), originalOffers, 'raising the cap restores both live quote revisions');

  // ---- an expired offer disappears and cannot be accepted ----
  db.prepare('UPDATE order_offers SET created_at = created_at - 11 * 60000 WHERE driver_id = ?').run(sami.user.id);
  assert.deepEqual((await call(`/orders/${order.id}`, { token: customer.token })).offers.map(o => o.name), ['Rami']);
  await call(`/orders/${order.id}/offers/${sami.user.id}/accept`, { token: customer.token, body: {}, expect: 409 });
  await call(`/orders/${order.id}/offers/${rami.user.id}/accept`, { token: sami.token, body: {}, expect: 403 });

  // ---- accepting assigns at the driver's price; a second accept loses the race ----
  await call(`/jobs/${order.id}/offer`, { token: sami.token, body: { price: rec.price } });
  const [a, b] = await Promise.all([rami, sami].map(d => fetch(`${base}/orders/${order.id}/offers/${d.user.id}/accept`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer.token}` }, body: '{}' })));
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  order = await call(`/orders/${order.id}`, { token: customer.token });
  assert.equal(order.status, 'assigned');
  const [winner, paid] = order.driverId === rami.user.id ? [rami, rec.price - 2] : [sami, rec.price]; // whichever accept committed first
  assert.equal(order.price, paid);
  assert.equal(order.commission, commissionOn(paid, s.commission));
  assert.equal(order.offers, undefined);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_offers WHERE order_id = ?').get(order.id).n, 0);

  // ---- release never silently raises the customer's agreed fare (7 Dec 2026) ----
  await call(`/orders/${order.id}/release`, { token: winner.token, body: {} });
  order = await call(`/orders/${order.id}`, { token: customer.token });
  assert.equal(order.status, 'searching');
  assert.equal(order.price, Math.min(paid, rec.price));
  assert.deepEqual(order.reassignedFrom, { driverName: winner.user.name, agreedPrice: Math.min(paid, rec.price) });
  await call(`/jobs/${order.id}/offer`, { token: winner.token, body: { price: rec.price }, expect: 404 }); // released it

  // ---- exact-amount offer consent, captain withdraw, and customer decline (O-Offers / D-OfferRange / O-PriceChanged) ----
  const offerPrice = rec.price + 2;
  await call(`/jobs/${order.id}/offer`, { token: omar.token, body: { price: offerPrice } });
  const oldOffer = (await call(`/orders/${order.id}`, { token: customer.token })).offers.find(o => o.driverId === omar.user.id);
  const stalePriceAccept = await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, { token: customer.token, body: { expectedPrice: rec.price + 1 }, expect: 409 });
  assert.equal(stalePriceAccept.error, 'offer_changed', 'accept refuses when offer changed from expectedPrice');
  for (const expectedRevision of ['not-a-uuid', 42, 'ABCDEF01-2345-4678-9ABC-DEF012345678']) {
    const malformed = await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, { token: customer.token, body: { expectedRevision, expectedPrice: offerPrice }, expect: 400 });
    assert.equal(malformed.error, 'invalid_input', `a malformed revision (${expectedRevision}) is refused as input`);
  }
  await call(`/jobs/${order.id}/offer`, { token: omar.token, body: { price: offerPrice } }); // same amount, new revision
  const staleRevisionAccept = await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: offerPrice, expectedRevision: oldOffer.revision }, expect: 409 });
  assert.equal(staleRevisionAccept.error, 'offer_changed', 'accept refuses an old revision even when the amount is unchanged');
  const currentOffer = (await call(`/orders/${order.id}`, { token: customer.token })).offers.find(o => o.driverId === omar.user.id);
  db.prepare('UPDATE order_offers SET revision = NULL WHERE order_id = ? AND driver_id = ?').run(order.id, omar.user.id);
  const nullRevisionAccept = await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: offerPrice, expectedRevision: currentOffer.revision }, expect: 409 });
  assert.equal(nullRevisionAccept.error, 'offer_changed', 'a missing revision fails closed');
  const nullCardAccept = await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: offerPrice, expectedRevision: null }, expect: 409 });
  assert.equal(nullCardAccept.error, 'offer_changed', 'a card shown without a revision gets the refresh message, even against a NULL row');
  db.prepare('UPDATE order_offers SET revision = ? WHERE order_id = ? AND driver_id = ?').run(currentOffer.revision, order.id, omar.user.id);
  const afterDecline = await call(`/orders/${order.id}/offers/${omar.user.id}/decline`, { token: customer.token, body: {} });
  assert.equal((afterDecline.offers ?? []).some(o => o.driverId === omar.user.id), false, 'Keep looking removes the declined higher offer');
  await call(`/jobs/${order.id}/offer`, { token: omar.token, body: { price: rec.price + 1 } });
  const afterWithdraw = await call(`/jobs/${order.id}/offer`, { token: omar.token, method: 'DELETE' });
  assert.equal(afterWithdraw.myOffer, null, 'captain can withdraw live offer before customer accepts');

  // ---- a busy driver's offer is hidden and refused ----
  await call(`/jobs/${order.id}/offer`, { token: omar.token, body: { price: rec.price + 1 } });
  const other = await call('/orders', { token: otherRider.token, body: { ...input, contact: otherRider.user.phone, quotedPrice: rec.price, requestId: randomUUID() } });
  await call(`/jobs/${other.id}/accept`, { token: omar.token, body: {} }); // takes another job at the recommendation
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_offers WHERE driver_id = ?').get(omar.user.id).n, 0); // taking a job drops his offers
  // Backstop for any other way a driver becomes busy: a fresh offer row from a busy driver stays hidden and refused.
  db.prepare('INSERT INTO order_offers (order_id, driver_id, price, created_at) VALUES (?, ?, ?, ?)').run(order.id, omar.user.id, rec.price + 1, Date.now());
  assert.equal((await call(`/orders/${order.id}`, { token: customer.token })).offers.some(o => o.name === 'Omar'), false);
  await call(`/orders/${order.id}/offers/${omar.user.id}/accept`, { token: customer.token, body: {}, expect: 409 });
  await call(`/jobs/${order.id}/offer`, { token: omar.token, body: { price: rec.price }, expect: 409 }); // busy
  await call(`/orders/${other.id}/cancel`, { token: otherRider.token, body: {} });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });

  // ---- 2-seat shared ride offer band rounds per seat (₪9/seat -> ₪8–11/seat -> ₪16–22, never ₪15) ----
  const sharedInput = { ...input, option: '2', shared: true, pickupCity: 'tulkarm', dropoffCity: 'nablus', pickupPoint: null, dropoffPoint: null };
  const sharedRec = await call('/price', { token: customer.token, body: sharedInput });
  const sharedOrder = await call('/orders', { token: customer.token, body: { ...sharedInput, quotedPrice: sharedRec.price, requestId: randomUUID() } });
  const perSeatLo = Math.max(1, Math.ceil((sharedRec.price / 2) * 0.8));
  const perSeatHi = Math.max(1, Math.floor((sharedRec.price / 2) * 1.25));
  await call(`/jobs/${sharedOrder.id}/offer`, { token: rami.token, body: { price: perSeatLo * 2 - 1 }, expect: 400 });
  await call(`/jobs/${sharedOrder.id}/offer`, { token: rami.token, body: { price: perSeatHi * 2 + 1 }, expect: 400 });
  await call(`/jobs/${sharedOrder.id}/offer`, { token: rami.token, body: { price: perSeatLo * 2 } });
  await call(`/orders/${sharedOrder.id}/cancel`, { token: customer.token, body: {} });

  // ---- a promo discount never exceeds a cheaper accepted price minus ₪1 ----
  await call('/admin/promos', { token: admin.token, body: { code: 'OFFER50', amount: 50, maxUses: 5, days: 30 } });
  const near = { ...input, dropoffCity: 'bireh', dropoffPoint: { latitude: 31.9106, longitude: 35.2167 } };
  const nearRec = await call('/price', { token: customer.token, body: near });
  let promo = await call('/orders', { token: customer.token, body: { ...near, quotedPrice: nearRec.price, promoCode: 'OFFER50',
    expectedDiscount: Math.min(50, nearRec.price - 1), requestId: randomUUID() } });
  const cheapest = Math.ceil(nearRec.price * 0.8);
  assert.ok(cheapest - 1 < Math.min(50, nearRec.price - 1), 'the test needs an offer below the promo');
  await call(`/jobs/${promo.id}/offer`, { token: sami.token, body: { price: cheapest } });
  const samiOffer = (await call(`/orders/${promo.id}`, { token: customer.token })).offers.find(o => o.driverId === sami.user.id);
  assert.ok(samiOffer, 'the promo order lists the offer');
  assert.match(samiOffer.revision, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'the accept below really carries a revision');
  promo = await call(`/orders/${promo.id}/offers/${sami.user.id}/accept`, { token: customer.token,
    body: { expectedPrice: cheapest, expectedRevision: samiOffer.revision } }); // the matching revision accepts
  assert.equal(promo.status, 'assigned', 'accept takes the matching offer revision');
  assert.equal(promo.price, cheapest);
  assert.equal(promo.discount, cheapest - 1);
  const accepted = db.prepare('SELECT accepted_offer_revision, updated_at FROM orders WHERE id = ?').get(promo.id);
  assert.equal(accepted.accepted_offer_revision, samiOffer.revision, 'the accepted offer revision is stored');
  const replay = await call(`/orders/${promo.id}/offers/${sami.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: cheapest, expectedRevision: samiOffer.revision } });
  assert.deepEqual({ id: replay.id, driverId: replay.driverId, price: replay.price, status: replay.status },
    { id: promo.id, driverId: promo.driverId, price: promo.price, status: 'assigned' });
  assert.equal(db.prepare('SELECT updated_at FROM orders WHERE id = ?').get(promo.id).updated_at, accepted.updated_at,
    'a replay does not write the order');
  await call(`/orders/${promo.id}/offers/${sami.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: cheapest, expectedRevision: randomUUID() }, expect: 409 });
  await call(`/orders/${promo.id}/offers/${sami.user.id}/accept`, {
    token: customer.token, body: { expectedPrice: cheapest }, expect: 409 });

  // A direct captain accept and a customer offer accept serialize to one assignment, whichever comes first. The captain has the job
  // either way, so their reply is always the job; the customer's is refused when the captain's own accept came first.
  const offered = rec.price + 1; // not the shown price, so the row says whose accept wrote it
  for (const first of ['captain', 'customer', 'together']) {
    const raceOrder = await call('/orders', { token: otherRider.token, body: { ...input, contact: otherRider.user.phone, quotedPrice: rec.price, requestId: randomUUID() } });
    await call(`/jobs/${raceOrder.id}/offer`, { token: rami.token, body: { price: offered } });
    const raceOffer = (await call(`/orders/${raceOrder.id}`, { token: otherRider.token })).offers.find(o => o.driverId === rami.user.id);
    const post = (path, token, body) => fetch(`${base}${path}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(res => res.status);
    const captainAccept = () => post(`/jobs/${raceOrder.id}/accept`, rami.token, {});
    const customerAccept = () => post(`/orders/${raceOrder.id}/offers/${rami.user.id}/accept`, otherRider.token, { expectedPrice: offered, expectedRevision: raceOffer.revision });
    let captain, customerStatus;
    if (first === 'captain') { captain = await captainAccept(); customerStatus = await customerAccept(); }
    else if (first === 'customer') { customerStatus = await customerAccept(); captain = await captainAccept(); }
    else [captain, customerStatus] = await Promise.all([captainAccept(), customerAccept()]);
    assert.equal(captain, 200, first);
    if (first === 'together') assert.ok([200, 409].includes(customerStatus), String(customerStatus));
    else assert.equal(customerStatus, first === 'customer' ? 200 : 409, first);
    const won = await persistence.one('SELECT driver_id, price, commission, commission_rate, accepted_offer_revision FROM orders WHERE id = ?', raceOrder.id);
    const price = customerStatus === 200 ? offered : rec.price;
    assert.deepEqual({ ...won }, { driver_id: rami.user.id, price, commission: commissionOn(price, won.commission_rate), commission_rate: won.commission_rate,
      accepted_offer_revision: customerStatus === 200 ? raceOffer.revision : null }, `${first}: one accept wrote the assignment`);
    assert.ok(won.commission > 0);
    await call(`/orders/${raceOrder.id}/cancel`, { token: otherRider.token, body: {} });
  }

  // ---- the customer rates the driver and the price separately, once each ----
  promo = await advance(sami.token, promo);
  promo = await advance(sami.token, promo);
  const code = (await call(`/orders/${promo.id}`, { token: customer.token })).handoverCode;
  promo = await advance(sami.token, promo, { code });
  assert.equal(promo.status, 'completed');
  for (const bad of [{}, { priceRating: 6 }, { rating: 0 }, { priceRating: 'x' }]) await call(`/orders/${promo.id}/rate`, { token: customer.token, body: bad, expect: 409 });
  promo = await call(`/orders/${promo.id}/rate`, { token: customer.token, body: { rating: 5 } });
  assert.deepEqual([promo.rating, promo.priceRating], [5, null]);
  promo = await call(`/orders/${promo.id}/rate`, { token: customer.token, body: { priceRating: 3 } });
  assert.deepEqual([promo.rating, promo.priceRating], [5, 3]);
  await call(`/orders/${promo.id}/rate`, { token: customer.token, body: { priceRating: 4 }, expect: 409 });
  await call(`/orders/${promo.id}/rate`, { token: customer.token, body: { rating: 4 }, expect: 409 });
  const me = await call('/me', { token: sami.token });
  assert.deepEqual([me.user.rating, me.user.priceRating, me.user.trips], [5, 3, 1]);

  console.log('Driver offers checks passed');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
