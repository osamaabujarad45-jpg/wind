// F11 in production mode: a captain whose app was closed mid job is asked once to open Wind, and nobody is asked without a reason.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { productionServer } from './support/production.mjs';
import { LOCATION_SILENT_MS } from '../server/domain/location-silence.ts';
import { NONESSENTIAL_KINDS, PUSH_KINDS, URGENT_KINDS } from '../server/domain/native-push.ts';
import { pushChannelFor } from '../src/push-channels.ts';

const wind = await productionServer('location-silence');
const { call, persistence, sqliteOutbox, sweepSilentCaptains } = wind;
try {
  sqliteOutbox.setPaused(true);
  const owner = await wind.owner(), customer = await wind.register('0599690109', 'Synthetic Customer'), driver = await wind.captain(owner, '0599690102');
  const { x, y } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  await call('/push/subscribe', driver, { endpoint: 'https://fcm.googleapis.com/fcm/send/driver', bindSession: true, lang: 'ar',
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'), auth: Buffer.alloc(16, 9).toString('base64url') });
  const told = async () => Number((await persistence.one("SELECT COUNT(*) n FROM push_outbox WHERE user_id = ? AND kind = 'location_silent'", driver.id)).n);
  const share = () => call('/location', driver, { latitude: 31.91, longitude: 35.21, accuracy: 8 });
  const later = ms => sweepSilentCaptains(Date.now() + ms);

  const first = await wind.book(customer, 'parcel'), second = await wind.book(customer, 'parcel');
  for (const order of [first, second]) await call(`/jobs/${order.id}/accept`, driver, {});
  await later(LOCATION_SILENT_MS - 5_000); assert.equal(await told(), 0, 'a short silence is ordinary');
  await persistence.run('UPDATE orders SET assigned_at = assigned_at - 1000');
  assert.equal(await later(LOCATION_SILENT_MS), 1); assert.equal(await told(), 1, 'one notice for two parcels, also when no place ever came');
  assert.equal(await later(LOCATION_SILENT_MS + 60_000), 0); assert.equal(await told(), 1, 'once for one silence');

  // Sharing again supersedes a notice that is still waiting, and starts a new count.
  await persistence.run("UPDATE push_outbox SET occurred_at = occurred_at - 1000 WHERE kind = 'location_silent'");
  await share();
  const [row] = (await sqliteOutbox.claimBatch(20)).filter(r => r.kind === 'location_silent');
  assert.equal(await sqliteOutbox.freshnessReason(row, Date.now()), 'superseded_state');
  assert.equal(await later(LOCATION_SILENT_MS - 5_000), 0);
  assert.equal(await later(LOCATION_SILENT_MS + 5_000), 1); assert.equal(await told(), 2, 'a second silence is a second notice');

  // A captain whose phone takes no notices is left out: they would hold the places of the captains a notice can reach.
  await persistence.run('DELETE FROM push_outbox WHERE kind = ?', 'location_silent');
  // A subscription bound to a session follows its owner, so it leaves the session while another person holds it.
  const { auth_session_hash: session } = await persistence.one('SELECT auth_session_hash FROM push_subscriptions WHERE user_id = ?', driver.id);
  await persistence.run('UPDATE push_subscriptions SET user_id = ?, auth_session_hash = NULL WHERE user_id = ?', customer.id, driver.id);
  assert.equal(await later(LOCATION_SILENT_MS + 5_000), 0);
  await persistence.run('UPDATE push_subscriptions SET user_id = ?, auth_session_hash = ? WHERE user_id = ?', driver.id, session, customer.id);

  // Not after an hour, not for a job booked for later, not once the jobs are over.
  await persistence.run("DELETE FROM push_outbox WHERE kind = 'location_silent'");
  assert.equal(await later(61 * 60_000), 0);
  await persistence.run('UPDATE orders SET scheduled_for = ?', Date.now() + 3 * 3_600_000); assert.equal(await later(LOCATION_SILENT_MS + 5_000), 0);
  await persistence.run('UPDATE orders SET scheduled_for = NULL'); assert.equal(await later(LOCATION_SILENT_MS + 5_000), 1);
  await persistence.run("DELETE FROM push_outbox WHERE kind = 'location_silent'");
  for (const order of [first, second]) await call(`/orders/${order.id}/release`, driver, {});
  assert.equal(await later(LOCATION_SILENT_MS + 5_000), 0);

  assert.ok(PUSH_KINDS.includes('location_silent') && URGENT_KINDS.includes('location_silent') && !NONESSENTIAL_KINDS.includes('location_silent'));
  assert.equal(pushChannelFor('location_silent'), 'jobs.v1');
  console.log('A closed captain app: told once per silence, never early, late, ahead of time or after the job');
} finally { await wind.close(); }
