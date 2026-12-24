// RIDE-05 in production mode: a request no captain takes rings again, tells the customer, can be searched again, and a ride ends.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { productionServer } from './support/production.mjs';
import { SEARCH_QUIET_MS as clientQuiet, searchUnanswered } from '../src/ride-flow.ts';
import { RIDE_SEARCH_MS, SEARCH_QUIET_MS, UNANSWERED_NOTICE_MS } from '../server/domain/open-search.ts';

const wind = await productionServer('open-search');
const { call, persistence, sqliteOutbox, sweepOpenSearches, expireStaleDemand } = wind;
const minute = 60_000;
try {
  sqliteOutbox.setPaused(true);
  const owner = await wind.owner();
  const customer = await wind.register('0599690009', 'Synthetic Customer');
  const stranger = await wind.register('0599690008', 'Another Customer');
  const driver = await wind.captain(owner, '0599690002');
  const subscribe = (who, name) => {
    const { x, y } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
    return call('/push/subscribe', who, { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, bindSession: true, lang: 'ar',
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'), auth: Buffer.alloc(16, 9).toString('base64url') });
  };
  await subscribe(customer, 'customer'); await subscribe(driver, 'driver');
  // Counted by event, so a queued push that was already replaced still counts once.
  const rings = async (who, kind, order) => (await persistence.all('SELECT DISTINCT dedup_key FROM push_outbox WHERE user_id = ? AND kind = ? AND order_id = ?', who.id, kind, order.id)).length;
  const age = (order, by) => persistence.run('UPDATE orders SET created_at = created_at - ?, updated_at = updated_at - ?, job_alerted_at = job_alerted_at - ? WHERE id = ?', by, by, by, order.id);

  const ride = await wind.book(customer, 'ride');
  assert.equal(await rings(driver, 'job', ride), 1);
  await sweepOpenSearches();
  assert.equal(await rings(driver, 'job', ride), 1, 'a fresh request is left alone');

  await age(ride, SEARCH_QUIET_MS + 1_000);
  const quiet = await call(`/orders/${ride.id}`, customer);
  assert.equal(clientQuiet, SEARCH_QUIET_MS);
  assert.equal(searchUnanswered(quiet, Date.now()), true, 'the screen offers another search at the same moment');
  await sweepOpenSearches(); await sweepOpenSearches();
  assert.equal(await rings(driver, 'job', ride), 2, 'captains hear it once more');
  assert.equal(await rings(customer, 'unaccepted', ride), 0);

  await age(ride, UNANSWERED_NOTICE_MS - SEARCH_QUIET_MS);
  await sweepOpenSearches(); await sweepOpenSearches();
  assert.equal(await rings(customer, 'unaccepted', ride), 1, 'the customer is told once');

  await call(`/orders/${ride.id}/search-again`, stranger, {}, { expect: 404 });
  await call(`/orders/${ride.id}/search-again`, driver, {}, { expect: 403 });
  const [again] = await Promise.all([1, 2, 3].map(() => call(`/orders/${ride.id}/search-again`, customer, {})));
  assert.equal(again.status, 'searching');
  assert.equal(again.price, ride.price, 'the price stays the same');
  assert.equal(searchUnanswered(again, Date.now()), false);
  assert.equal(await rings(driver, 'job', ride), 3, 'three presses at once ring one time');

  // Another hour of nobody: the ride leaves the board, a parcel booked at the same moment stays for the day.
  const parcel = await wind.book(customer, 'parcel');
  await age(ride, RIDE_SEARCH_MS - minute);
  await expireStaleDemand();
  assert.equal((await call(`/orders/${ride.id}`, customer)).status, 'searching', 'the hour starts again from the last search');
  await age(ride, 2 * minute); await age(parcel, RIDE_SEARCH_MS + minute);
  assert.equal(await expireStaleDemand(), 1);
  assert.equal((await call(`/orders/${ride.id}`, customer)).status, 'cancelled');
  assert.equal(await rings(customer, 'cancelled', ride), 1);
  assert.equal((await call(`/orders/${parcel.id}`, customer)).status, 'searching');
  await call(`/orders/${ride.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  await call(`/jobs/${ride.id}/accept`, driver, {}, { expect: 404 });

  // A request with an offer on the table is not unanswered; one already taken cannot be searched for.
  await call(`/orders/${parcel.id}/search-again`, customer, {});
  await call(`/jobs/${parcel.id}/accept`, driver, {});
  await call(`/orders/${parcel.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  const later = await wind.book(customer, 'ride', { scheduledFor: Math.ceil((Date.now() + 24 * 60 * minute) / (15 * minute)) * 15 * minute });
  await call(`/orders/${later.id}/search-again`, customer, {}, { expect: 409, error: 'cannot_search_again' });
  await age(later, 2 * 60 * minute); await sweepOpenSearches(); await expireStaleDemand();
  assert.equal((await call(`/orders/${later.id}`, customer)).status, 'searching', 'a ride booked ahead waits for its own time');
  console.log('open search: ok');
} finally { await wind.close(); }
