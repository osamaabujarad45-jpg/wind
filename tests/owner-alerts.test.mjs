// Wind Control has no push in production, so WIND_ALERT_USER_ID names one ordinary account whose phone rings instead:
// it hears that something needs review, never what or whose, and an unanswered safety report keeps ringing.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-owner-alerts-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:owner-alerts@example.invalid';
process.env.WIND_ALERT_USER_ID = '2'; // the second account registered below
const { shutdown, server, db, promote, sqliteOutbox, remindOpenIncidents, alertAccountProblem, alertAccountId } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const realFetch = globalThis.fetch;
let sent = [];
globalThis.fetch = (url, init) => {
  if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, init);
  sent.push(String(url).split('/').at(-1));
  return Promise.resolve(new Response(null, { status: 201 }));
};
const call = apiCaller(() => base, realFetch);
const keys = () => {
  const { x, y } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  return { p256dh: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'),
    auth: Buffer.alloc(16, 9).toString('base64url'), bindSession: true, lang: 'en' };
};

try {
  sqliteOutbox.setPaused(true);
  const register = (phone, name, extra = {}) => call('/auth/register', { body: { phone, name, password: 'secret1', ...extra } });
  await register('0599580001', 'Admin');
  await promote('0599580001');
  const admin = await call('/auth/login', { body: { phone: '0599580001', password: 'secret1' } });
  // A blank or mistyped setting turns alerts off; it never stops the server.
  for (const setting of ['', '0', '-2', '2x', '1e3', '0599580002']) assert.equal(alertAccountId(setting), null, setting);
  assert.equal(alertAccountId('2'), 2);
  assert.match(await alertAccountProblem(), /does not exist/);
  const owner = await register('0599580002', 'Owner phone');
  assert.equal(owner.user.id, 2);
  const customer = await register('0599580003', 'Rana');
  const driver = await register('0599580004', 'Omar', { role: 'driver', vehicle: 'van' });
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  assert.match(await alertAccountProblem(), /notifications/);
  for (const [who, name] of [[admin, 'admin'], [owner, 'owner']])
    await call('/push/subscribe', { token: who.token, body: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, ...keys() } });
  assert.equal(await alertAccountProblem(), null);
  for (const [set, back, says] of [["role = 'admin'", "role = 'customer'", /administrator/], ["status = 'blocked'", "status = 'active'", /not active/]]) {
    db.exec(`UPDATE users SET ${set} WHERE id = 2`);
    assert.match(await alertAccountProblem(), says);
    db.exec(`UPDATE users SET ${back} WHERE id = 2`);
  }
  const body = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: '0599580003', detail: 'Box' };
  const order = await call('/orders', { token: customer.token, body: { ...body, quotedPrice: quote(defaultSettings, body) } });
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
  await sqliteOutbox.drainBatch();

  const incidentId = async () => (await call('/admin/incidents', { token: admin.token }))[0].id;
  sent = [];
  await call(`/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'threat', note: 'Private words' } });
  const incident = await incidentId();
  // As in production from here: the administrator's own devices stay silent.
  process.env.WIND_CONTROL_OWNER_ID = String(admin.user.id);
  await sqliteOutbox.drainBatch();
  assert.deepEqual(sent, ['owner']);
  const row = db.prepare('SELECT kind, order_id, path, change_id FROM push_outbox WHERE user_id = 2').all();
  assert.deepEqual(row.map(r => ({ ...r })), [{ kind: 'safety', order_id: 0, path: '/', change_id: null }], 'the alert names no order');
  await call(`/orders/${order.id}`, { token: owner.token, expect: 404 }); // and gives no access to it

  // Nobody answers: it rings again after 15 minutes, once per quarter hour, and stops when support resolves it.
  sent = [];
  const filed = db.prepare('SELECT created_at FROM safety_incidents').get().created_at;
  assert.equal(await remindOpenIncidents(filed + 14 * 60_000), false);
  assert.equal(await remindOpenIncidents(filed + 15 * 60_000), true);
  assert.equal(await remindOpenIncidents(filed + 16 * 60_000), false, 'one reminder per quarter hour');
  await sqliteOutbox.drainBatch();
  assert.deepEqual(sent, ['owner']);
  db.prepare('DELETE FROM request_limits').run(); // the next quarter hour
  assert.equal(await remindOpenIncidents(filed + 31 * 60_000), true);
  db.prepare('DELETE FROM request_limits').run();
  assert.equal(await remindOpenIncidents(filed + 25 * 3_600_000), false, 'a report left for a day stays on the Dashboard');
  delete process.env.WIND_CONTROL_OWNER_ID;
  await call(`/admin/incidents/${incident}/resolve`, { token: admin.token, body: { resolution: 'Called both sides' } });
  assert.equal(await remindOpenIncidents(filed + 46 * 60_000), false);
  console.log('owner alerts: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
