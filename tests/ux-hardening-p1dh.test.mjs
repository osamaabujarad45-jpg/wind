// PR-P1-D/H (Lock 3): Real-user UX dead-ends, truthful copy, hardware BackHandler, proofLocked surfacing & account isolation.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';

// 1. Copy truth & accessibility checks (both AR and EN).
for (const lang of ['ar', 'en']) {
  const c = copy[lang];
  assert.ok(!/بدون إنترنت|without internet/i.test(c.tripCodeOfflineNote), `${lang}: tripCodeOfflineNote must not falsely claim offline validation`);
  assert.ok(!/سالب|negative/i.test(c.cashAdjustAmount), `${lang}: cashAdjustAmount must match positive-only validator`);
  assert.ok(!/بالأحمر|in red/i.test(c.fixMarked), `${lang}: fixMarked must not rely on colour alone`);
  assert.ok(!/\(GPS\)|\bGPS\b/.test(c.sharingLocation), `${lang}: sharingLocation drops GPS jargon`);
  assert.ok(!/\(GPS\)|\bGPS\b/.test(c.locationStarting), `${lang}: locationStarting drops GPS jargon`);
  assert.ok(!/\(GPS\)|\bGPS\b/.test(c.locationOff), `${lang}: locationOff drops GPS jargon`);
  assert.ok(c.cashCapNear.trim().length > 0, `${lang}: cashCapNear present for 75% cap warning`);
  assert.ok(c.bookingCheckStatus.trim().length > 0, `${lang}: bookingCheckStatus present for read-only check`);
}

// 2. Structural screen guarantees.
const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const orderSrc = read('src/app/order/[id].tsx');
assert.match(orderSrc, /BackHandler\.addEventListener\('hardwareBackPress'/, 'order/[id].tsx handles hardware Back on focused panels');
assert.match(orderSrc, /error === 'not_found' \|\| error === 'forbidden'/, 'order/[id].tsx avoids dead-end Retry on terminal 403/404');
assert.match(orderSrc, /order\.proofLocked/, 'order/[id].tsx surfaces proofLocked lockout + Support CTA');
assert.match(orderSrc, /c\.bookingRecoveryChecking/, 'order/[id].tsx uses bookingRecoveryChecking instead of bare loadingState');

const receiptSrc = read('src/app/receipt/[id].tsx');
assert.match(receiptSrc, /error === 'not_found' \|\| error === 'forbidden'/, 'receipt/[id].tsx avoids dead-end Retry on terminal 403/404');

const captainApplySrc = read('src/app/captain-apply.tsx');
assert.match(captainApplySrc, /BackHandler\.addEventListener\('hardwareBackPress'/, 'captain-apply.tsx handles hardware Back on Step 3/camera');

const trackSrc = read('src/app/track/[token].tsx');
assert.match(trackSrc, /title=\{err\(error\)\}/, 'track/[token].tsx surfaces real error copy instead of hardcoded err_network');

const earningsSrc = read('src/app/driver/earnings.tsx');
assert.ok(!/if \(selected === null && pending\.length === 1\) setSelected/.test(earningsSrc), 'earnings.tsx avoids render-time setSelected');
assert.match(earningsSrc, /meter\?\.warn &&.*c\.cashCapNear/, 'earnings.tsx shows text cue at 75% cash cap');
assert.match(earningsSrc, /text=\{c\.cashCapReached\} action=\{c\.help\}/, 'earnings.tsx offers Help CTA at 100% cap');

const supportSrc = read('src/app/support.tsx');
assert.match(supportSrc, /<SupportThread key=\{me\?\.user\.id \?\? 'anon'\} \/>/, 'support.tsx keys thread by user id');
assert.match(supportSrc, /apiSessionRevision\(\)/, 'support.tsx guards async calls with apiSessionRevision');

const bookSrc = read('src/app/book.tsx');
assert.match(bookSrc, /title=\{c\.bookingCheckStatus\}.*checkPending\(pending\)/, 'book.tsx offers read-only Check now on pending booking');

// 3. Live API test: proofLocked omitted before 5 misses, emitted on 5th miss, and cleared on proof reset; 5th-miss push targets /order/:id.
const dir = mkdtempSync(join(tmpdir(), 'wind-p1dh-'));
process.env.DB_PATH = join(dir, 'wind.db');
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-p1dh@example.invalid';

const { server, shutdown, db, promote, sqliteOutbox } = await import('../server/main.ts');
sqliteOutbox.setPaused(true);
const b64u = s => Buffer.from(s, 'base64url');
const browserKeys = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  return { p256dh: Buffer.concat([Buffer.from([4]), b64u(jwk.x), b64u(jwk.y)]).toString('base64url'), auth: Buffer.alloc(16, 9).toString('base64url'), bindSession: true };
};
let base = '';
const req = async (method, path, body, token) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const reg = async (phone, name, role = 'customer', vehicle = undefined) => {
    const r = await req('POST', '/api/auth/register', { phone, name, password: 'Password123!', role, ...(vehicle ? { vehicle } : {}) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json;
  };
  await reg('0599200001', 'Admin', 'customer');
  await promote('0599200001');
  const adminToken = (await req('POST', '/api/auth/login', { phone: '0599200001', password: 'Password123!' })).json.token;
  assert.equal((await req('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/p1dh-admin', ...browserKeys(), lang: 'en' }, adminToken)).status, 200);
  const sender = await reg('0599200002', 'Sender', 'customer');
  const driver = await reg('0599200003', 'Captain', 'driver', 'car');
  assert.equal((await req('PATCH', `/api/admin/users/${driver.user.id}`, { status: 'active' }, adminToken)).status, 200);
  const driverToken = (await req('POST', '/api/auth/login', { phone: '0599200003', password: 'Password123!' })).json.token;

  const price = (await req('POST', '/api/price', { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, sender.token)).json.price;
  const order = (await req('POST', '/api/orders', {
    requestId: randomUUID(), service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small',
    pickupNote: 'A', dropoffNote: 'B', detail: 'Box', contact: '0599200002', recipientName: 'Rec', recipientPhone: '0599200099', cashPayer: 'recipient', quotedPrice: price,
  }, sender.token)).json;
  assert.equal((await req('POST', `/api/jobs/${order.id}/accept`, {}, driverToken)).status, 200);
  assert.equal((await req('POST', `/api/orders/${order.id}/advance`, { requestId: randomUUID(), expectedStatus: 'assigned' }, driverToken)).status, 200);

  // Before 5 misses: proofLocked is omitted and pickupCode is issued.
  const before = (await req('GET', `/api/orders/${order.id}`, undefined, sender.token)).json;
  assert.ok(before.pickupCode, 'parcel with cashPayer issues pickupCode');
  assert.equal(before.proofLocked, undefined);

  const wrong = before.pickupCode === '0000' ? '9999' : '0000';
  for (let i = 0; i < 5; i++) {
    const miss = await req('POST', `/api/orders/${order.id}/advance`, { requestId: randomUUID(), expectedStatus: 'at_pickup', code: wrong }, driverToken);
    assert.equal(miss.status, 400);
    assert.equal(miss.json.error, 'wrong_code');
  }
  const lockedSender = (await req('GET', `/api/orders/${order.id}`, undefined, sender.token)).json;
  const lockedDriver = (await req('GET', `/api/orders/${order.id}`, undefined, driverToken)).json;
  assert.equal(lockedSender.proofLocked, true, 'sender sees proofLocked on 5th miss');
  assert.equal(lockedDriver.proofLocked, true, 'captain sees proofLocked on 5th miss');

  // Verify 5th-miss outbox row targets /order/:id (not /admin/orders).
  const outboxRow = db.prepare(`SELECT path FROM push_outbox WHERE order_id = ? AND kind = 'attention' ORDER BY id DESC LIMIT 1`).get(order.id);
  assert.equal(outboxRow?.path, `/order/${order.id}`, '5th-miss admin push links directly to /order/:id');

  // Admin proof-reset clears proofLocked.
  const reset = await req('POST', `/api/admin/orders/${order.id}/proof-reset`, { reason: 'Verified both parties on phone' }, adminToken);
  assert.equal(reset.status, 200, JSON.stringify(reset.json));
  assert.equal((await req('GET', `/api/orders/${order.id}`, undefined, driverToken)).json.proofLocked, undefined);

  console.log('ux-hardening-p1dh: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
