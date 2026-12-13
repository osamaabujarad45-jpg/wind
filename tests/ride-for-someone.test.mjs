// G-U-04 (REA 11, owner decision 11 Dec 2026): a customer may book a ride for someone else. The rider's phone travels as
// pickupContact; a phone other than the booker's own needs riderConsent: true (400 rider_consent_needed), and nothing new is
// stored. The rider's phone reaches only the booker, the assigned captain and admin, and only inside the contact window.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const postgres = process.argv.includes('--postgres') ? await import('./pg-support.mjs') : null;
const directory = mkdtempSync(join(tmpdir(), 'wind-ride-for-someone-'));
const target = postgres && await postgres.freshPostgres('rideforsomeone');
if (target) {
  await target.database.close();
  postgres.selectRuntime(target.schema);
} else {
  delete process.env.WIND_DATABASE_URL;
  delete process.env.WIND_POSTGRES_TEST_ONLY;
  delete process.env.WIND_POSTGRES_TEST_SCHEMA;
}
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: join(directory, 'ride-for-someone.db'),
  WIND_ENABLED_SERVICES: 'parcel,ride',
  WIND_IDENTITY_MODE: '',
  WIND_CONTACT_VERIFICATION_REQUIRED: 'false',
  WIND_SEARCHING_LIMIT: '20',
  WIND_SQLITE_QUOTES: '1', // both booking paths (locked quote and legacy quotedPrice) on both databases
});
delete process.env.OSRM_URL;

const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const DAY = 86_400_000;
const RIDER = '0599740101';

const rideInput = account => ({ service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus', option: '1', shared: false,
  pickupNote: 'Gate', dropoffNote: 'Square', contact: account.user.phone, detail: '' });
/** Books through the locked quote when `quote` is asked, otherwise through the legacy quotedPrice path. */
async function book(account, extra = {}, { quote = false, expect = 200, input = rideInput(account) } = {}) {
  const priced = await call('/price', { token: account.token, body: input });
  if (quote) assert.ok(priced.quoteId, 'the server locks a quote, so the quote-bound path is exercised');
  const pricing = quote ? { pricing: 'smart', quoteId: priced.quoteId } : { quotedPrice: priced.price };
  return call('/orders', { token: account.token, expect, body: { ...input, ...pricing, ...extra, requestId: randomUUID() } });
}
const orderCount = async id => Number((await persistence.one('SELECT COUNT(*) AS n FROM orders WHERE customer_id = ?', id)).n);

try {
  const booker = await call('/auth/register', { body: { phone: '0599740001', name: 'Booker', password: 'secret1' } });
  const stranger = await call('/auth/register', { body: { phone: '0599740002', name: 'Stranger', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599740003', name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
  const otherCaptain = await call('/auth/register', { body: { phone: '0599740005', name: 'Other', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call('/auth/register', { body: { phone: '0599740004', name: 'Admin', password: 'secret1' } });
  await promote('0599740004');
  const admin = await call('/auth/login', { body: { phone: '0599740004', password: 'secret1' } });
  for (const driver of [captain, otherCaptain]) await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  const cancel = order => call(`/orders/${order.id}/cancel`, { token: booker.token, body: {} });

  // ---- consent: another person's phone without riderConsent: true is refused on both paths, and nothing is stored ----
  for (const quote of [false, true]) {
    for (const consent of [{}, { riderConsent: false }, { riderConsent: 'true' }, { riderConsent: 1 }]) {
      const before = await orderCount(booker.user.id);
      const refused = await book(booker, { pickupContact: RIDER, ...consent }, { quote, expect: 400 });
      assert.equal(refused.error, 'rider_consent_needed', `quote=${quote} ${JSON.stringify(consent)}`);
      assert.equal(await orderCount(booker.user.id), before, 'a refused booking stores no order');
    }
    // Any spelling of another person's number is still another person.
    assert.equal((await book(booker, { pickupContact: '+970 599 740 101' }, { quote, expect: 400 })).error, 'rider_consent_needed');
    // Putting another person's phone in `contact` (omitted pickupContact, or own pickupContact + foreign contact) also requires consent.
    // Price without contact (as the app does) so the quote leaves contact open until commit.
    const openContactInput = { ...rideInput(booker), contact: undefined };
    const beforeBypass = await orderCount(booker.user.id);
    assert.equal((await book(booker, { contact: RIDER }, { quote, expect: 400, input: openContactInput })).error, 'rider_consent_needed', `quote=${quote} foreign contact without pickupContact`);
    assert.equal((await book(booker, { contact: RIDER, pickupContact: booker.user.phone }, { quote, expect: 400, input: openContactInput })).error, 'rider_consent_needed', `quote=${quote} foreign contact with own pickupContact`);
    assert.equal(await orderCount(booker.user.id), beforeBypass, 'refused foreign-contact bypass stores no order');
    const allowedForeignContact = await book(booker, { contact: RIDER, riderConsent: true }, { quote, input: openContactInput });
    assert.equal(allowedForeignContact.pickupContact, RIDER, `quote=${quote} foreign contact succeeds with consent`);
    await cancel(allowedForeignContact);
    // An invalid rider phone stays invalid_phone, consent or not.
    assert.equal((await book(booker, { pickupContact: '12345', riderConsent: true }, { quote, expect: 400 })).error, 'invalid_phone');
  }
  // /price itself must not store a rider phone on a quote without consent.
  assert.equal((await call('/price', { token: booker.token, body: { ...rideInput(booker), pickupContact: RIDER }, expect: 400 })).error, 'rider_consent_needed');
  assert.equal((await call('/price', { token: booker.token, body: { ...rideInput(booker), contact: RIDER }, expect: 400 })).error, 'rider_consent_needed');

  // ---- for self: the booker's own phone (any spelling) or no pickupContact needs no consent ----
  for (const quote of [false, true]) {
    for (const self of [{}, { pickupContact: '0599740001' }, { pickupContact: '+970599740001' }]) {
      const order = await book(booker, self, { quote });
      assert.equal(order.pickupContact, '0599740001', `quote=${quote} ${JSON.stringify(self)}: the booker rides`);
      await cancel(order);
    }
  }

  // ---- with consent: stored as the order's pickup contact (no new column), on both paths ----
  for (const quote of [false, true]) {
    const order = await book(booker, { pickupContact: '+970 599 740 101', riderConsent: true }, { quote });
    assert.equal(order.pickupContact, RIDER, `quote=${quote}: the booker sees the rider's normalized phone`);
    assert.equal(order.contact, '0599740001', "the booker's own contact is unchanged");
    const row = await persistence.one('SELECT pickup_contact, contact FROM orders WHERE id = ?', order.id);
    assert.deepEqual([row.pickup_contact, row.contact], [RIDER, '0599740001']);
    await cancel(order);
  }

  // ---- idempotency: the same command replays its order; a changed consent is a different command ----
  {
    const priced = await call('/price', { token: booker.token, body: rideInput(booker) });
    const body = { ...rideInput(booker), quotedPrice: priced.price, pickupContact: RIDER, riderConsent: true, requestId: randomUUID() };
    const first = await call('/orders', { token: booker.token, body });
    const again = await call('/orders', { token: booker.token, body });
    assert.equal(again.id, first.id, 'a retried command returns its order');
    const { riderConsent: _dropped, ...withoutConsent } = body;
    assert.equal((await call('/orders', { token: booker.token, body: withoutConsent, expect: 409 })).error, 'idempotency_conflict');
    await cancel(first);
  }

  // ---- visibility: booker, assigned captain and admin only, inside the contact window ----
  const order = await book(booker, { pickupContact: RIDER, riderConsent: true });
  const card = (await call('/jobs', { token: captain.token })).find(job => job.id === order.id);
  assert.ok(card, 'the ride is offered to the captain');
  assert.equal(card.pickupContact, null, 'an unassigned captain never sees the rider phone on a job card');
  assert.ok(!JSON.stringify(card).includes(RIDER));
  await call(`/orders/${order.id}`, { token: stranger.token, expect: 404 });
  const { path } = await call(`/orders/${order.id}/share`, { token: booker.token, body: {} });
  assert.ok(!JSON.stringify(await call(path)).includes(RIDER), 'the public share link never shows the rider phone');

  const taken = await call(`/jobs/${order.id}/accept`, { token: captain.token, body: {} });
  assert.equal(taken.pickupContact, RIDER, 'the assigned captain sees the rider phone');
  const otherView = await fetch(`http://127.0.0.1:${server.address().port}/api/orders/${order.id}`,
    { headers: { Authorization: `Bearer ${otherCaptain.token}` } }).then(res => res.text());
  assert.ok(!otherView.includes(RIDER), 'another captain never sees it');
  assert.equal((await call(`/orders/${order.id}`, { token: admin.token })).pickupContact, RIDER, 'admin sees it inside the window');
  assert.equal((await call(`/orders/${order.id}`, { token: booker.token })).pickupContact, RIDER);
  assert.ok(!JSON.stringify(await call(path)).includes(RIDER), 'still not on the public page once assigned');

  let done = taken;
  while (done.status !== 'completed') {
    done = await call(`/orders/${order.id}/advance`, { token: captain.token,
      body: { expectedStatus: done.status, requestId: randomUUID(), ...(done.status === 'in_transit' && { code: order.handoverCode }) } });
  }
  assert.equal((await call(`/orders/${order.id}`, { token: captain.token })).pickupContact, RIDER, 'a just-finished ride keeps it for a day');
  await persistence.run('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now() - 2 * DAY, order.id);
  for (const [who, account] of [['captain', captain], ['booker', booker], ['admin', admin]])
    assert.equal((await call(`/orders/${order.id}`, { token: account.token })).pickupContact, null, `${who}: hidden after the contact window`);

  // ---- parcels are unchanged: a pickup contact other than the sender needs no rider consent ----
  const parcel = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: booker.user.phone, detail: 'Box' };
  const sent = await book(booker, { pickupContact: RIDER }, { input: parcel });
  assert.equal(sent.pickupContact, RIDER, 'a parcel pickup contact books as before');

  console.log(`Ride for someone else: ${target ? 'PostgreSQL' : 'SQLite'} consent, self, idempotency, visibility window and parcel parity passed`);
} finally {
  await shutdown();
  rmSync(directory, { recursive: true, force: true });
}
