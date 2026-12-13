// SHIP-02 (REA 03, owner decision G-S-01): a sender gets back up to five recipients from their OWN parcel orders of the
// last 30 days, can remove one for good, and nobody else ever sees them. The captain contact window stays as it was.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';

const postgres = process.argv.includes('--postgres') ? await import('./pg-support.mjs') : null;
const directory = mkdtempSync(join(tmpdir(), 'wind-recent-recipients-'));
const target = postgres && await postgres.freshPostgres('recentrecipients');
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
  DB_PATH: join(directory, 'recent-recipients.db'),
  WIND_ENABLED_SERVICES: 'parcel,ride',
  WIND_IDENTITY_MODE: '',
  WIND_CONTACT_VERIFICATION_REQUIRED: 'false',
  WIND_SEARCHING_LIMIT: '20',
});
delete process.env.OSRM_URL;

const { server, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const DAY = 86_400_000;
const recipients = async account => (await call('/me/recipients', { token: account.token })).recipients;
const phones = list => list.map(item => item.phone);

async function book(account, recipientName, recipientPhone) {
  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: account.user.phone, detail: 'Box',
    ...(recipientPhone !== undefined && { recipientName, recipientPhone }) };
  const priced = await call('/price', { token: account.token, body: input });
  return call('/orders', { token: account.token, body: { ...input, quotedPrice: priced.price, requestId: randomUUID() } });
}
const age = (order, ms) => persistence.run('UPDATE orders SET created_at = ? WHERE id = ?', Date.now() - ms, order.id);

try {
  const sender = await call('/auth/register', { body: { phone: '0599720001', name: 'Sender', password: 'secret1' } });
  const other = await call('/auth/register', { body: { phone: '0599720002', name: 'Other', password: 'secret1' } });
  const captain = await call('/auth/register', { body: { phone: '0599720003', name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call('/auth/register', { body: { phone: '0599720004', name: 'Admin', password: 'secret1' } });
  await promote('0599720004');
  const admin = await call('/auth/login', { body: { phone: '0599720004', password: 'secret1' } });
  await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });

  // Anonymous callers, captains and malformed removals are refused before any read.
  await call('/me/recipients', { expect: 401 });
  await call('/me/recipients/remove', { body: { phone: '0599720101' }, expect: 401 });
  await call('/me/recipients', { token: captain.token, expect: 403 });
  assert.deepEqual(await recipients(sender), [], 'a sender with no orders has no suggestions');

  // Seven parcel orders, one 31 days old and one without a recipient; R1 is used twice, the newest name wins.
  const plan = [
    ['0599720101', 'Old Ali', 20 * DAY], ['0599720102', 'Basel', 5 * DAY], ['0599720103', 'Carim', 4 * DAY],
    ['0599720104', 'Dana', 3 * DAY], ['0599720105', 'Eyad', 2 * DAY], ['0599720106', 'Fadi', 1 * DAY],
    ['+970 599 720 101', 'Ali', 3_600_000], ['0599720107', 'Stale', 31 * DAY],
  ];
  const orders = [];
  for (const [phone, name, ms] of plan) { const order = await book(sender, name, phone); await age(order, ms); orders.push(order); }
  await age(await book(sender), 60_000); // no recipient: nothing to offer
  // Orders by another account never feed the sender's list.
  const othersOrder = await book(other, 'Not yours', '0599720109');

  let list = await recipients(sender);
  assert.deepEqual(phones(list), ['0599720101', '0599720106', '0599720105', '0599720104', '0599720103'],
    'five distinct phones, most recent first; the 31-day order and the sixth-newest phone are left out');
  assert.equal(list[0].name, 'Ali', 'a repeated phone carries its most recent name');
  assert.ok(list.every(item => Number.isSafeInteger(item.lastUsedAt) && item.lastUsedAt > Date.now() - 30 * DAY), 'each suggestion says when it was last used');
  assert.ok(list[0].lastUsedAt > list[1].lastUsedAt);
  assert.ok(!phones(list).includes('0599720107'), 'orders older than 30 days are excluded');
  assert.ok(!phones(list).includes('0599720109'), "another account's recipients never appear");
  assert.deepEqual((await recipients(other)).map(({ name, phone }) => ({ name, phone })), [{ name: 'Not yours', phone: '0599720109' }],
    "the other account sees only its own recipient, never the sender's");

  // Removal: idempotent, accepts any spelling of the number, and survives a new order to the same phone.
  for (const invalid of [{}, { phone: '' }, { phone: '12345' }, { phone: 42 }])
    assert.equal((await call('/me/recipients/remove', { token: sender.token, body: invalid, expect: 400 })).error, 'invalid_phone');
  assert.deepEqual(await call('/me/recipients/remove', { token: sender.token, body: { phone: '00970599720103' } }), { ok: true });
  assert.deepEqual(await call('/me/recipients/remove', { token: sender.token, body: { phone: '0599720103' } }), { ok: true }, 'removing twice is fine');
  list = await recipients(sender);
  assert.deepEqual(phones(list), ['0599720101', '0599720106', '0599720105', '0599720104', '0599720102'], 'the removed phone is gone and the next one fills in');
  await age(await book(sender, 'Carim again', '0599720103'), 1_000);
  assert.ok(!phones(await recipients(sender)).includes('0599720103'), 'a removed recipient never returns, even after a new order');

  // Isolation: another account removing the sender's recipient changes nothing for the sender, and it is stored per account.
  await call('/me/recipients/remove', { token: other.token, body: { phone: '0599720104' } });
  assert.ok(phones(await recipients(sender)).includes('0599720104'), "one account's removal never touches another's list");
  const hiddenFor = async id => Number((await persistence.one('SELECT COUNT(*) AS n FROM hidden_recipients WHERE user_id = ?', id)).n);
  assert.equal(await hiddenFor(sender.user.id), 1);
  assert.equal(await hiddenFor(other.user.id), 1);

  // The contact window keeps governing order views: once it has passed, the captain (and the order view) no longer get the
  // phone, while the sender's own suggestion list still offers it.
  const latest = orders[6];
  const taken = await call(`/jobs/${latest.id}/accept`, { token: captain.token, body: {} });
  assert.equal(taken.recipientPhone, '0599720101', 'the assigned captain sees the phone inside the window');
  let done = taken;
  for (const extra of [{}, {}, { code: latest.handoverCode }])
    done = await call(`/orders/${latest.id}/advance`, { token: captain.token, body: { expectedStatus: done.status, requestId: randomUUID(), ...extra } });
  assert.equal(done.status, 'completed');
  await persistence.run('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now() - 2 * DAY, latest.id);
  assert.equal((await call(`/orders/${latest.id}`, { token: captain.token })).recipientPhone, null, 'the captain loses the phone after the window');
  assert.equal((await call(`/orders/${latest.id}`, { token: sender.token })).recipientPhone, null, 'the order view keeps its window too');
  assert.equal((await recipients(sender))[0].phone, '0599720101', "the sender's own list still offers the recipient");

  // Account deletion scrubs the deleted account's removals and rejects concurrent/post-deletion removals.
  await call(`/orders/${othersOrder.id}/cancel`, { token: other.token, body: {} });
  const raceUser = await call('/auth/register', { body: { phone: '0599720099', name: 'Race User', password: 'secret1' } });
  const [delRes, remRes] = await Promise.allSettled([
    call('/me/delete', { token: raceUser.token, body: { password: 'secret1' } }),
    call('/me/recipients/remove', { token: raceUser.token, body: { phone: '0599720199' } }),
  ]);
  assert.equal(delRes.status, 'fulfilled', 'account deletion succeeds under concurrent recipient removal');
  if (remRes.status === 'rejected') {
    assert.match(String(remRes.reason?.message ?? remRes.reason), /\b401\b/, 'concurrent removal after deletion must fail with 401, not 500');
  }
  assert.equal(await hiddenFor(raceUser.user.id), 0, 'concurrent deletion leaves zero hidden_recipients rows');
  await call('/me/recipients/remove', { token: raceUser.token, body: { phone: '0599720198' }, expect: 401 });
  assert.equal(await hiddenFor(raceUser.user.id), 0, 'post-deletion removal is rejected and leaves zero hidden_recipients rows');
  await call('/me/delete', { token: other.token, body: { password: 'secret1' } });
  assert.equal(await hiddenFor(other.user.id), 0, 'deleting an account removes its hidden recipients');
  assert.equal(await hiddenFor(sender.user.id), 1, "another account's removals stay");

  // Profile-switching regression: an active captain in personal mode (stored role='driver', accountMode='personal') can remove a recipient.
  {
    const { registerRecentRecipientRoutes } = await import('../server/domain/recent-recipients.ts');
    const handlers = new Map();
    const reg = (m, p, h) => handlers.set(`${m} ${p}`, h);
    registerRecentRecipientRoutes(reg, {
      db: persistence,
      need: () => {},
      needActive: () => {},
      limit: async () => {},
      identityKey: (k, v) => `${k}:${v}`,
      fail: (s, msg) => { throw Object.assign(new Error(`${s} ${msg}`), { status: s }); },
      normalizePhone: v => /^05[69]\d{7}$/.test(v) ? v : null,
      all: (sql, ...args) => persistence.all(sql, ...args),
      one: (sql, ...args) => persistence.one(sql, ...args),
      run: (sql, ...args) => persistence.run(sql, ...args),
    });
    const removeHandler = handlers.get('POST /api/me/recipients/remove');
    await persistence.scope(() => removeHandler({
      user: { id: captain.user.id, role: 'customer', status: 'active', accountMode: 'personal', phone: captain.user.phone, name: captain.user.name },
      body: { phone: '0599720177' },
    }));
    assert.equal(await hiddenFor(captain.user.id), 1, 'captain in personal mode can hide a recent recipient');
    await persistence.run('DELETE FROM hidden_recipients WHERE user_id = ?', captain.user.id);
  }

  // Backward pagination: >200 repeated orders to one recipient still discover earlier distinct recipients inside 30 days.
  const repeater = await call('/auth/register', { body: { phone: '0599720088', name: 'Repeater', password: 'secret1' } });
  const nowMs = Date.now();
  await persistence.run(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,recipient_name,recipient_phone,created_at,updated_at)
    VALUES(?,'parcel',0,'ramallah','nablus','A','B',?,'Box','small',0,20,3,'completed','Earlier Four','0599720201',?,?)`,
    repeater.user.id, repeater.user.phone, nowMs - 10 * DAY, nowMs - 10 * DAY);
  for (let i = 0; i < 205; i++) {
    await persistence.run(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,commission,status,recipient_name,recipient_phone,created_at,updated_at)
      VALUES(?,'parcel',0,'ramallah','nablus','A','B',?,'Box','small',0,20,3,'completed','Repeat One','0599720200',?,?)`,
      repeater.user.id, repeater.user.phone, nowMs - 205_000 + i * 1_000, nowMs - 205_000 + i * 1_000);
  }
  const pagedPhones = phones(await recipients(repeater));
  assert.deepEqual(pagedPhones, ['0599720200', '0599720201'], 'backward paging looks past >200 duplicate rows to find distinct recipients');

  console.log(`Recent recipients: ${target ? 'PostgreSQL' : 'SQLite'} own-orders, 30-day window, removal, isolation and deletion passed`);
} finally {
  await shutdown();
  rmSync(directory, { recursive: true, force: true });
}
