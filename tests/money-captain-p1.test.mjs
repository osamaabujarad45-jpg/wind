// Phases 9 & 14: exact integer-agorot ₪500 cash ceiling boundary, BigInt cash sum safety,
// zero-PII audit hygiene on cash resolution, captain Jobs-board cap banner, and admin order-code search.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cashCeilingMinor, defaultSettings, overCashCeiling } from '../src/model.ts';
import { cashOwed, sumMinor } from '../server/domain/money.ts';

// 1. Exact integer-agorot cash ceiling boundary (₪499.99 / ₪500.00 / ₪500.01 + fractional ceilings like 499.999 & 19.99).
{
  const s = { orderCashCeiling: 500 };
  assert.equal(cashCeilingMinor(500), 50000);
  assert.equal(cashCeilingMinor(499.999), 49999, 'fractional ceiling never rounds up');
  assert.equal(cashCeilingMinor(19.99), 1999, 'IEEE-754 n.99*100 stays exact');
  assert.equal(overCashCeiling(s, 499.99), false, '₪499.99 allowed');
  assert.equal(overCashCeiling(s, 500), false, '₪500.00 allowed');
  assert.equal(overCashCeiling(s, 500.00), false, '₪500.00 exact float allowed');
  assert.equal(overCashCeiling(s, 100.1 + 399.9), false, 'float sum 100.1 + 399.9 = 500.00 allowed');
  assert.equal(overCashCeiling(s, 500.01), true, '₪500.01 refused');
  assert.equal(overCashCeiling(s, 501), true, '₪501 refused');
  assert.equal(overCashCeiling({ orderCashCeiling: 499.999 }, 500), true, 'fractional 499.999 rejects 500.00');
  assert.equal(overCashCeiling({ orderCashCeiling: 499.999 }, 499.99), false, 'fractional 499.999 allows 499.99');
  assert.match(readFileSync(new URL('../server/domain/payments.ts', import.meta.url), 'utf8'), /cashCeilingMinor\(ceiling\)/);
  assert.match(readFileSync(new URL('../server/domain/shop.ts', import.meta.url), 'utf8'), /cashCeilingMinor\(\(await settings\(\)\)\.orderCashCeiling\)/);
}

// 2. Exact BigInt integer-agorot summation & overflow guards.
{
  assert.equal(sumMinor(100, 250, -50), 300);
  assert.equal(cashOwed(10_000, 2_500, 500, 3_000), 5_000);
  assert.throws(() => sumMinor(Number.MAX_SAFE_INTEGER, 1), RangeError);
  assert.throws(() => sumMinor(12.5), RangeError);
}

// 3. Structural UI guarantees: Jobs-board cash cap banner + admin order-code search.
{
  const driverIndex = readFileSync(new URL('../src/app/driver/index.tsx', import.meta.url), 'utf8');
  assert.match(driverIndex, /useApi<\{ owedCents: number; capCents\?: number; exposureCents\?: number \}>\(active \? '\/driver\/cash' : null/, 'driver/index loads /driver/cash');
  assert.match(driverIndex, /const cashLive = !cash\.error \? cash\.data : undefined;/, 'driver/index suppresses stale cash cap banner during /driver/cash failure');
  assert.match(driverIndex, /error \|\| work\.error \|\| cash\.error/, 'driver/index surfaces cash.error truthfully');
  assert.match(driverIndex, /text=\{c\.cashCapFull\} action=\{c\.earnings\}/, 'driver/index shows 100% cap alert with Earnings CTA');
  assert.match(driverIndex, /text=\{c\.cashCapNear\} action=\{c\.earnings\}/, 'driver/index shows 75% cap warning with Earnings CTA');

  const adminOrders = readFileSync(new URL('../src/app/admin/orders.tsx', import.meta.url), 'utf8');
  assert.match(adminOrders, /directOrderId/, 'admin/orders parses direct order code jump');
  assert.match(adminOrders, /placeholder=\{c\.search\}/, 'admin/orders reuses c.search with zero text-budget inflation');
}

// 4. Live API integration: zero-PII phone guard on POST /api/admin/cash/:id/resolve (ASCII + Arabic-Indic digits).
const dir = mkdtempSync(join(tmpdir(), 'wind-p914-money-'));
process.env.DB_PATH = join(dir, 'wind.db');
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.WIND_ENABLED_SERVICES = 'parcel';

const { server, shutdown, promote } = await import('../server/main.ts');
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
  await reg('0599220001', 'Admin', 'customer');
  await promote('0599220001');
  const adminToken = (await req('POST', '/api/auth/login', { phone: '0599220001', password: 'Password123!' })).json.token;
  const sender = await reg('0599220002', 'Sender', 'customer');
  const driver = await reg('0599220003', 'Captain', 'driver', 'car');
  assert.equal((await req('PATCH', `/api/admin/users/${driver.user.id}`, { status: 'active' }, adminToken)).status, 200);
  const driverToken = (await req('POST', '/api/auth/login', { phone: '0599220003', password: 'Password123!' })).json.token;

  // Complete one parcel so the captain owes commission, then open a pending remittance.
  const price = (await req('POST', '/api/price', { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small' }, sender.token)).json.price;
  const order = (await req('POST', '/api/orders', {
    requestId: randomUUID(), service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small',
    pickupNote: 'A', dropoffNote: 'B', detail: 'Box', contact: '0599220002', recipientName: 'Rec', recipientPhone: '0599220099', quotedPrice: price,
  }, sender.token)).json;
  assert.equal((await req('POST', `/api/jobs/${order.id}/accept`, {}, driverToken)).status, 200);
  assert.equal((await req('POST', `/api/orders/${order.id}/advance`, { requestId: randomUUID(), expectedStatus: 'assigned' }, driverToken)).status, 200);
  assert.equal((await req('POST', `/api/orders/${order.id}/advance`, { requestId: randomUUID(), expectedStatus: 'at_pickup' }, driverToken)).status, 200);
  const code = (await req('GET', `/api/orders/${order.id}`, undefined, sender.token)).json.handoverCode;
  assert.equal((await req('POST', `/api/orders/${order.id}/advance`, { requestId: randomUUID(), expectedStatus: 'in_transit', code }, driverToken)).status, 200);

  const bal = (await req('GET', '/api/driver/cash', undefined, driverToken)).json;
  assert.ok(bal.owedCents > 0);
  const rem = (await req('POST', '/api/admin/cash/remittance', { driverId: driver.user.id, amountCents: bal.owedCents, note: 'Shift handover' }, adminToken)).json;
  assert.equal(rem.status, 'pending');

  // Phone numbers in reason or evidenceRef (ASCII, Arabic-Indic, fullwidth, landline, international) are refused.
  for (const bad of [
    { decision: 'confirm', reason: 'Confirmed with 0599123456 at desk', evidenceRef: 'SAFE-2026-114' },
    { decision: 'confirm', reason: 'Confirmed with ٠٥٩٩١٢٣٤٥٦ at desk', evidenceRef: 'SAFE-2026-114' },
    { decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: 'ref-0599123456' },
    { decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: '02 234 5678' },
    { decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: '+1 202 555 0123' },
    { decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: '０５９９１２３４５６' },
    { decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: 'SAFE-2026-114 call 02 234 5678' },
  ]) {
    const res = await req('POST', `/api/admin/cash/${rem.id}/resolve`, bad, adminToken);
    assert.equal(res.status, 400, `phone number in ${JSON.stringify(bad)} must be refused`);
    assert.equal(res.json.error, 'invalid_input');
  }

  // Clean structured receipt reference succeeds.
  const ok = await req('POST', `/api/admin/cash/${rem.id}/resolve`, {
    decision: 'confirm', reason: 'Office counted the envelope', evidenceRef: 'SAFE-2026-114',
  }, adminToken);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.status, 'confirmed');
  assert.equal((await req('GET', '/api/driver/cash', undefined, driverToken)).json.owedCents, 0);

  // Sanity: defaultSettings.orderCashCeiling stays 500 ILS.
  assert.equal(defaultSettings.orderCashCeiling, 500);

  console.log('money-captain-p1: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
