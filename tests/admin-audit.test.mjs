import { saveAdminSettings } from './support/admin-settings.mjs';
// Admin revocation and attribution over HTTP, using an isolated SQLite database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

// Only the email provider is fake; codes are issued and consumed by the real API.
const inbox = [];
const mailServer = createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const mail = JSON.parse(raw);
    inbox.push(mail);
    res.end(JSON.stringify({ success: true, errors: [], result: { delivered: [mail.to], permanent_bounces: [], queued: [] } }));
  });
});
await new Promise(resolve => mailServer.listen(0, '127.0.0.1', resolve));
const dir = mkdtempSync(join(tmpdir(), 'wind-admin-audit-'));
Object.assign(process.env, { NODE_ENV: 'test', DB_PATH: join(dir, 'test.db'), WIND_ENABLED_SERVICES: 'parcel',
  WIND_EMAIL_FROM: 'no-reply@wind.example', CLOUDFLARE_ACCOUNT_ID: 'synthetic-admin-audit',
  CLOUDFLARE_EMAIL_TOKEN: 'synthetic-email-token',
  CLOUDFLARE_API_BASE: `http://127.0.0.1:${mailServer.address().port}/client/v4` });
for (const key of ['WIND_DATABASE_URL', 'DATABASE_URL', 'WIND_POSTGRES_STAGING']) delete process.env[key];
const { server, shutdown, db, persistence, promote, pruneExpired } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`);
const phones = [], names = [], email = 'recovery@wind.example', password = 'Synthetic-Audit-123';
let phone = 599860001;
async function register(role = 'customer') {
  const number = `0${phone++}`, name = `Synthetic audit ${phone}`;
  phones.push(number); names.push(name);
  return call('/auth/register', { body: { phone: number, name, password, role, vehicle: 'car' } });
}
const subscribe = account => db.prepare('INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,lang,created_at) VALUES(?,?,?,?,?,?)')
  .run(`https://push.example/synthetic/${account.user.id}`, account.user.id, 'synthetic-key', 'synthetic-auth', 'en', Date.now());
const subscriptions = account => db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?').get(account.user.id).n;
const events = action => db.prepare('SELECT * FROM security_events WHERE action=? ORDER BY id').all(action);
function audit(action, actor, detail, orderId = null) {
  const row = events(action).at(-1);
  assert.ok(row, `${action} was audited`);
  assert.equal(row.actor_id, actor.user.id, action);
  assert.equal(row.order_id, orderId, action);
  assert.deepEqual(JSON.parse(row.detail), detail, action);
  assert.ok(row.created_at > 0, action);
  for (const personal of [...phones, ...names, email]) assert.ok(!row.detail.includes(personal), `${action} detail contains no personal data`);
}
async function mailCode(count) {
  for (let i = 0; i < 100 && inbox.length < count; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(inbox.length, count, 'the API sent a code');
  return /: (\d{6})/.exec(inbox.at(-1).text)[1];
}

try {
  const admin = await register();
  await promote(phones[0]);
  admin.token = (await call('/auth/login', { body: { phone: phones[0], password } })).token;
  const customer = await register(), driver = await register('driver'), victim = await register(), removed = await register();
  const forbidden = (path, body = {}, method) => call(path, { token: customer.token, body: method === 'DELETE' ? undefined : body, method, expect: 403 });

  // Both edit aliases preserve push/session state for ordinary edits and revoke it for a block.
  subscribe(victim);
  await forbidden(`/admin/users/${victim.user.id}`, { name: 'Edited synthetic' });
  await forbidden(`/admin/users/${victim.user.id}`, { name: 'Edited synthetic' }, 'PATCH');
  await call(`/admin/users/${victim.user.id}`, { token: admin.token, body: { name: 'Edited synthetic' } });
  assert.equal(subscriptions(victim), 1, 'non-revoking edit keeps browser alerts');
  await call('/me', { token: victim.token });
  audit('USER_UPDATED', admin, { targetId: victim.user.id, fields: ['name'], identityChanged: false, roleChanged: false });
  const otherSession = await call('/auth/login', { body: { phone: victim.user.phone, password } });
  await call('/me/password', { token: victim.token, body: { current: password, password: 'Changed-Audit-123' } });
  assert.equal(subscriptions(victim), 0, "a self password change stops every browser's alerts: a stolen session's browser cannot be told apart");
  await call('/me', { token: victim.token });
  await call('/me', { token: otherSession.token, expect: 401 });
  subscribe(victim);
  await call(`/admin/users/${victim.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked' } });
  assert.equal(subscriptions(victim), 0, 'admin block removes browser alerts');
  await call('/me', { token: victim.token, expect: 401 });
  audit('USER_UPDATED', admin, { targetId: victim.user.id, fields: ['status'], identityChanged: false, roleChanged: false });

  // Self-service recovery uses a verified email and a real one-use reset code.
  const recovered = await register();
  await call('/me/email', { token: recovered.token, body: { current: password, email } });
  await call('/me/email/code', { token: recovered.token, body: { current: password } });
  await call('/me/email/verify', { token: recovered.token, body: { current: password, code: await mailCode(1) } });
  subscribe(recovered);
  await call('/auth/reset/code', { body: { identifier: email } });
  await call('/auth/reset', { body: { identifier: email, code: await mailCode(2), password: 'Recovered-Audit-123' } });
  assert.equal(subscriptions(recovered), 0, 'password reset by code removes browser alerts');
  await call('/me', { token: recovered.token, expect: 401 });

  // Support can attest only when there is no verified email path.
  subscribe(driver);
  const attestation = 'Checked the synthetic recovery evidence';
  await forbidden(`/admin/users/${driver.user.id}/password`, { attestation });
  async function atResetWrite(target, token, change) {
    const resetEntered = Promise.withResolvers(), resumeReset = Promise.withResolvers();
    const execute = persistence.exec;
    persistence.exec = async function(command) {
      if (command === 'BEGIN IMMEDIATE') {
        persistence.exec = execute;
        resetEntered.resolve();
        await resumeReset.promise;
      }
      return execute.call(this, command);
    };
    const heldReset = fetch(`http://127.0.0.1:${server.address().port}/api/admin/users/${target.user.id}/password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ attestation }), signal: AbortSignal.timeout(8_000),
    });
    try {
      await Promise.race([resetEntered.promise, heldReset.then(() => { throw new Error('Reset missed the write boundary'); })]);
      await change();
    } finally {
      resumeReset.resolve();
      persistence.exec = execute;
      await heldReset;
    }
    const response = await heldReset;
    return { status: response.status, error: (await response.json()).error };
  }
  const role = (id, next) => db.prepare('UPDATE users SET role=? WHERE id=?').run(next, id);
  try {
    assert.deepEqual(await atResetWrite(driver, admin.token, () => role(admin.user.id, 'customer')), { status: 403, error: 'forbidden' });
    assert.equal(subscriptions(driver), 1);
    await call('/me', { token: driver.token });
  } finally { role(admin.user.id, 'admin'); }

  const readPassword = account => db.prepare('SELECT password FROM users WHERE id=?').get(account.user.id).password;
  await test('SQLite support reset refuses a newly promoted target', async () => {
    const target = await register();
    const original = readPassword(target);
    const result = await atResetWrite(target, admin.token, () => promote(target.user.phone));
    assert.deepEqual(result, { status: 404, error: 'not_found' });
    assert.equal(readPassword(target), original);
  });
  await test('SQLite support reset refuses a signed-out caller', async () => {
    const target = await register();
    const original = readPassword(target);
    const result = await atResetWrite(target, admin.token, () => call('/auth/logout', { token: admin.token, body: {} }));
    assert.deepEqual(result, { status: 401, error: 'unauthorized' });
    assert.equal(readPassword(target), original);
    await call('/me', { token: target.token });
  });
  admin.token = (await call('/auth/login', { body: { phone: phones[0], password } })).token;
  const reset = await call(`/admin/users/${driver.user.id}/password`, { token: admin.token, body: { attestation } });
  assert.equal(subscriptions(driver), 0, 'support reset removes browser alerts');
  await call('/me', { token: driver.token, expect: 401 });
  audit('SUPPORT_PASSWORD_RESET', admin, { targetId: driver.user.id, sessionsRevoked: true, verification: { method: 'attested', note: attestation } });
  await call('/auth/login', { body: { phone: driver.user.phone, password: reset.password } });

  await forbidden(`/admin/users/${driver.user.id}/approve`);
  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  audit('USER_APPROVED', admin, { targetId: driver.user.id, role: 'driver', from: driver.user.status });

  // A session that simply expired ends the same way as a revoked one, but only once it is the user's last.
  const idle = await register(), lively = await register();
  subscribe(idle); subscribe(lively);
  db.prepare('UPDATE sessions SET created_at = 1, last_seen_at = 1 WHERE user_id = ?').run(idle.user.id);
  const routes = await call('/admin/roads', { token: admin.token, body: { name: 'Synthetic report cleanup', cities: ['tulkarm'] } });
  const checkpoint = routes.find(road => road.name === 'Synthetic report cleanup');
  const insertReport = db.prepare('INSERT INTO checkpoint_reports (checkpoint_id, reporter_id, status, created_at) VALUES (?, ?, ?, ?)');
  const old = insertReport.run(checkpoint.id, lively.user.id, 'slow', Date.now() - 31 * 86_400_000).lastInsertRowid;
  const latest = insertReport.run(checkpoint.id, lively.user.id, 'open', Date.now()).lastInsertRowid;
  await pruneExpired();
  const reports = db.prepare('SELECT id FROM checkpoint_reports WHERE checkpoint_id = ? ORDER BY id').all(checkpoint.id);
  assert.deepEqual(reports.map(report => report.id), [latest], `expired checkpoint report ${old} is removed by maintenance`);
  assert.equal(subscriptions(idle), 0, 'the browser of an expired last session stops alerting');
  assert.equal(subscriptions(lively), 1, 'a live session keeps its browser');

  // Activation and rejection are both attributed to the deciding admin.
  for (const [holder, decision] of [[customer, 'activate'], [removed, 'reject']]) {
    const requested = await call('/subscriptions', { token: holder.token, body: {} });
    const id = requested.subscription.id;
    await forbidden(`/admin/subscriptions/${id}`, { action: decision });
    await call(`/admin/subscriptions/${id}`, { token: admin.token, body: { action: decision } });
    audit('SUBSCRIPTION_DECIDED', admin, { subscriptionId: id, decision, ...(decision === 'activate' && { tender: 'cash', amount: requested.subscription.price }) });
  }

  await forbidden('/admin/settings', { parcelPrice: 25 });
  await saveAdminSettings(call, admin.token, { parcelPrice: 25, plusPrice: defaultSettings.plusPrice });
  audit('SETTINGS_UPDATED', admin, { changes: { parcelPrice: { old: defaultSettings.parcelPrice, new: 25 } } });
  await saveAdminSettings(call, admin.token, { parcelPrice: 27 });
  audit('SETTINGS_UPDATED', admin, { changes: { parcelPrice: { old: 25, new: 27 } } });
  const beforeInvalid = events('SETTINGS_UPDATED').length;
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 0 }, expect: 400 });
  assert.equal(events('SETTINGS_UPDATED').length, beforeInvalid, 'failed settings save writes no success audit');

  const promoBody = { code: 'AUDITTEST', amount: 5, maxUses: 1, days: 1 };
  await forbidden('/admin/promos', promoBody);
  const promos = await call('/admin/promos', { token: admin.token, body: promoBody });
  const promo = promos.find(p => p.code === promoBody.code);
  await forbidden(`/admin/promos/${promo.id}/deactivate`);
  await call(`/admin/promos/${promo.id}/deactivate`, { token: admin.token, body: {} });
  audit('PROMO_DEACTIVATED', admin, { promoId: promo.id });
  await call(`/admin/promos/${promo.id}/deactivate`, { token: admin.token, body: {}, expect: 404 });
  assert.equal(events('PROMO_DEACTIVATED').length, 1, 'a refused repeated deactivation writes no audit');

  const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Gate', dropoffNote: 'Door', contact: customer.user.phone, detail: 'Synthetic box' };
  // From the server: this customer's Plus plan, decided above, changes what the tariff alone would give.
  const book = async () => call('/orders', { token: customer.token, body: { ...input, quotedPrice: (await call('/price', { token: customer.token, body: input })).price } });
  const own = await book();
  await call(`/orders/${own.id}/cancel`, { token: customer.token, body: {} });
  assert.equal(events('ORDER_CANCELLED_BY_ADMIN').length, 0, 'customer cancellation writes no admin audit');
  const cancelled = await book();
  await call(`/orders/${cancelled.id}/cancel`, { token: admin.token, body: {} });
  audit('ORDER_CANCELLED_BY_ADMIN', admin, {}, cancelled.id);
  await call(`/orders/${cancelled.id}/cancel`, { token: admin.token, body: {} });
  assert.equal(events('ORDER_CANCELLED_BY_ADMIN').length, 1, 'cancel replay writes no new admin audit');

  await forbidden(`/admin/users/${removed.user.id}`, {}, 'DELETE');
  await call(`/admin/users/${removed.user.id}`, { token: admin.token, method: 'DELETE' });
  assert.equal(db.prepare('SELECT phone FROM users WHERE id=?').get(removed.user.id).phone, `deleted-${removed.user.id}`);
  audit('ACCOUNT_DELETED_BY_ADMIN', admin, { targetId: removed.user.id });
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0, 'scrubbed target and audit actor retain valid references');
  for (const row of db.prepare('SELECT detail FROM security_events').all())
    for (const personal of [...phones, ...names, email]) assert.ok(!row.detail.includes(personal), 'audit details contain no personal data');
  // Their own cancel is on record, so the order can say who ended it; nothing else of theirs is.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM security_events WHERE actor_id=? AND NOT (action='ORDER_CANCELLED_BY_CUSTOMER' AND order_id=?)").get(customer.user.id, own.id).n, 0, 'forbidden admin requests wrote no audits');
  console.log('admin-audit: ok');
} finally {
  await shutdown();
  await new Promise(resolve => mailServer.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
