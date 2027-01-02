// WP03 runs the WP01 frozen HTTP corpus unchanged; only isolated storage setup/assertion reads are adapted.
import {freshPostgres,selectRuntime} from './pg-support.mjs';
// WP01 installed-client baseline. Uses only a fresh temporary SQLite database and loopback HTTP.
// Update fixtures deliberately with --record, review the diff, then run again without --record.
import assert from 'node:assert/strict';
import { createECDH, createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCaller } from './support/api.mjs';
import { activeStatuses, finishedStatuses, orderCode, statusFlow } from '../src/model.ts';
import { checkRouteInventory } from './support/route-inventory.mjs';

const directory = new URL('../docs/implementation/contracts/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
const recording = false; // Frozen expectations are never rerecorded by PostgreSQL tests.
const inventory = read('endpoints.json');
const lifecycle = read('lifecycle.json');
const observed = { formatVersion: 1, environment: 'isolated synthetic default-parcel server; no providers', exchanges: [] };
const transitions = new Set();
const phones = ['0599600001', '0599600002', '0599600003', '0599600004', '0599600005'];
const labels = ['admin', 'customer', 'driver', 'foreign-customer', 'spare-driver'];
const secrets = new Map(phones.map((phone, index) => [phone, `<${labels[index]}-phone>`]));

// Environment-independent: neither real providers nor production storage may be inherited.
process.env.NODE_ENV = 'test';
// Retained under OS temp; this packet does not issue filesystem deletion commands.
process.env.DB_PATH = process.env.WP03_SNAPSHOT_FILE ?? join(mkdtempSync(join(tmpdir(), 'wind-wp03-contracts-')), 'synthetic.db');
if (!process.env.WP03_SNAPSHOT_FILE) {
  if (process.env.WP03_RESTORE_SCHEMA) selectRuntime(process.env.WP03_RESTORE_SCHEMA);
  else { const target = await freshPostgres('contracts'); await target.database.close(); selectRuntime(target.schema); }
} else { delete process.env.WIND_DATABASE_URL; }
process.env.SOUQ_PARTNER_KEY = 'wp01-isolated-synthetic-partner-key-for-tests-only';
for (const key of ['WIND_ENABLED_SERVICES', 'WIND_IDENTITY_MODE', 'WIND_CONTACT_VERIFICATION_REQUIRED',
  'OSRM_URL', 'WIND_EMAIL_FROM', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_EMAIL_TOKEN', 'WEB_ROOT']) delete process.env[key];
const { server, db, persistence, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

function redact(value, key = '') {
  if (value == null) return value;
  if (key === 'ar') return '<ar>';
  if (key === 'customerName' && typeof value === 'string' && value.length > 0 && !value.startsWith('Synthetic')) return '<partner-name>';
  if (key === 'currency' && value === 'ILS') return '<currency>';
  if (['password', 'current', 'token', 'key', 'code', 'handoverCode', 'returnCode', 'quoteId', 'quoteExpiresAt', 'itineraryHash', 'tariffVersion'].includes(key)) return `<${key}>`;
  if (['requestId', 'externalRef'].includes(key)) return `<${key}>`;
  if (typeof value === 'number' && /(?:At|For)$/.test(key)) return '<server-timestamp>';
  if (typeof value === 'string') {
    if (secrets.has(value)) return secrets.get(value);
    if (/\/track\/[a-f0-9]{64}/.test(value)) return value.replace(/\/track\/[a-f0-9]{64}/g, '/track/<share-token>');
    if (/\b05[69]\d{7}\b/.test(value)) return '<phone>';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return '<calendar-date>';
    if (key === 'ref') return '<link-scoped-driver-reference>';
  }
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  return value;
}

async function exchange(id, role, path, options = {}) {
  const result = await call(path, options);
  observed.exchanges.push({ id, role, method: options.method ?? (options.body ? 'POST' : 'GET'),
    path: redact(path), ...(options.body && { request: redact(options.body) }),
    httpStatus: options.expect ?? 200, response: redact(result) });
  return result;
}

async function transition(id, role, before, path, options, target) {
  const result = await exchange(id, role, path, options);
  const after = result.status ? result : await call(`/orders/${before.id}`, { token: customer.token });
  assert.equal(after.id, before.id, id);
  assert.equal(after.status, target, id);
  transitions.add(id);
  return after;
}

const input = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
  pickupNote: 'Synthetic pickup landmark', dropoffNote: 'Synthetic destination landmark', contact: phones[1],
  recipientName: 'Synthetic recipient', recipientPhone: phones[3], detail: 'Synthetic box', quotedPrice: 20 };
let customer, driver, admin, spare;
const book = (extra = {}) => call('/orders', { token: customer.token, body: { ...input, requestId: randomUUID(), ...extra } });
const accept = order => call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });
const step = (order, extra = {}) => call(`/orders/${order.id}/advance`, { token: driver.token,
  body: { expectedStatus: order.status, requestId: randomUUID(), ...extra } });
const exception = order => call(`/orders/${order.id}/exception`, { token: driver.token,
  body: { expectedStatus: order.status, requestId: randomUUID(), reason: 'absent', note: 'Synthetic unanswered handoff' } });
const resolve = (order, action) => call(`/admin/orders/${order.id}/resolve`, { token: admin.token,
  body: { action, reason: 'Synthetic support verification' } });
const inTransit = async () => step(await step(await accept(await book())));

try {
  // Every registered route has a frozen anonymous/public access-boundary response.
  const additiveBoundaries=await checkRouteInventory(inventory,call);
  for (const endpoint of inventory.endpoints) {
    const path = endpoint.path.replace(/^\/api/, '').replace(/:\w+/g, '999999999').replace('([a-f0-9]{64})', '0'.repeat(64));
    await exchange(`boundary:${endpoint.method}:${endpoint.path}`, 'anonymous', path, {
      method: endpoint.method, ...(endpoint.method === 'POST' || endpoint.method === 'PATCH' ? { body: {} } : {}),
      expect: endpoint.anonymousStatus,
    });
  }
  // Preserve numeric IDs and installed scrypt/bearer behavior; credentials never enter stored fixtures.
  const actors = [];
  for (let index = 0; index < phones.length; index++) {
    actors.push(await call('/auth/register', { body: { phone: phones[index], name: `Synthetic ${labels[index]}`,
      password: 'synthetic-local-password', ...(index === 2 || index === 4 ? { role: 'driver', vehicle: 'car' } : {}) } }));
  }
  [admin, customer, driver, , spare] = actors;
  const foreign = actors[3];
  await promote(phones[0]);
  admin.token = (await call('/auth/login', { body: { phone: phones[0], password: 'synthetic-local-password' } })).token;
  await exchange('pending-driver', 'driver', '/jobs', { token: driver.token, expect: 403 });
  for (const actor of [driver, spare]) await call(`/admin/users/${actor.user.id}/approve`, { token: admin.token, body: {} });
  // Additive admin and driver routes enforce their roles here, where no SQLite capability gate answers first (authz-matrix covers SQLite).
  let roleRefusals = 0;
  const ask = async (endpoint, path, token) => {
    const res = await fetch(`${base}${path}`, { method: endpoint.method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(['POST', 'PATCH', 'PUT'].includes(endpoint.method) ? { body: '{}' } : {}) });
    return { status: res.status, error: String((await res.json().catch(() => ({}))).error) };
  };
  for (const endpoint of read('additive-endpoints.json').modules.flatMap(m => m.endpoints)) {
    const admin_ = endpoint.path.startsWith('/api/admin/'), driver_ = endpoint.path.startsWith('/api/driver/');
    if (!admin_ && !driver_) continue;
    const path = endpoint.path.replace(/^\/api/, '').replace(/:\w+/g, '999999999').replaceAll('([^/]+)', '00000000-0000-4000-8000-000000000001');
    const actors_ = admin_ ? [['customer', customer], ['driver', driver]] : [['customer', customer]];
    for (const [label, actor] of actors_)
    {
      const answer = await ask(endpoint, path, actor.token);
      if (answer.status === 403) { roleRefusals++; continue; }
      // A module this schema has not migrated answers its capability gate first. Only accept that when an admin gets the very same
      // answer, so it is the module's gate and not a role-dependent result.
      const control = admin_ ? await ask(endpoint, path, admin.token) : null;
      assert.ok(answer.status === 409 && /_unavailable$/.test(answer.error) && (!control || (control.status === 409 && control.error === answer.error)),
        `${label} must be refused on PostgreSQL ${endpoint.method} ${endpoint.path}, got ${answer.status} ${answer.error} (admin: ${JSON.stringify(control)})`);
    }
  }
  assert.ok(roleRefusals > 0, 'at least the migrated additive modules prove their role check with a 403');
  const session = await exchange('customer-session', 'customer', '/me', { token: customer.token });
  assert.deepEqual(session.capabilities.enabledServices, ['parcel']);
  assert.equal(session.capabilities.pooling, false);
  assert.equal(session.capabilities.declaredScope, persistence.backend === 'postgres' ? true : undefined,
    'scope forms follow the migrated server capability');
  assert.equal(typeof session.user.id, 'number');
  await exchange('driver-earnings', 'driver', '/driver/earnings', { token: driver.token });
  for (const actor of actors) assert.equal((await persistence.one('SELECT token_hash FROM sessions WHERE user_id = ?', actor.user.id)).token_hash.length, 64);
  assert.equal((await persistence.one('SELECT 1 FROM sessions WHERE token_hash = ?', customer.token)), undefined);
  assert.match((await persistence.one('SELECT password FROM users WHERE id = ?', customer.user.id)).password, /^[a-f0-9]{32}:[a-f0-9]{64}$/);

  if (persistence.backend === 'postgres') {
    // Real PG route coverage for moderated places: placeholders, INSERT ... RETURNING, commit effects and takedown.
    const point = { latitude: 32.3116, longitude: 35.0279 };
    const submitted = await call('/me/place-suggestions', { token: customer.token, body: { city: 'tulkarm', ...point,
      nameAr: 'مخبز العقد', nameEn: 'PG Contract Bakery', phone: '٠٩ ٢٦٧ ١٢٣٤', website: 'pg-bakery.example', hours: '06:00-22:00', consent: true } });
    assert.equal(submitted.suggestion.status, 'pending');
    assert.equal(submitted.suggestion.phone, '09 267 1234');
    await call(`/admin/place-suggestions/${submitted.suggestion.id}/approve`, { token: admin.token, body: {} });
    const near = `${point.latitude},${point.longitude}`;
    const found = (await call(`/places/suggest?q=${encodeURIComponent('PG Contract Bakery')}&lang=en&near=${near}`, { token: customer.token })).hits;
    assert.ok(found.some(hit => hit.name === 'PG Contract Bakery' && hit.website === 'https://pg-bakery.example/'));
    const nearby = (await call(`/places/nearby?near=${near}&lang=en`, { token: customer.token })).hits;
    assert.ok(nearby.some(hit => hit.name === 'PG Contract Bakery'));
    await call(`/admin/place-suggestions/${submitted.suggestion.id}/hide`, { token: admin.token, body: { reason: 'Not a public place' } });
    const hidden = (await call(`/places/suggest?q=${encodeURIComponent('PG Contract Bakery')}&lang=en&near=${near}`, { token: customer.token })).hits;
    assert.ok(!hidden.some(hit => hit.name === 'PG Contract Bakery'));
  }

  for (const service of ['ride', 'freight']) await exchange(`default-disabled:${service}`, 'customer', '/orders', {
    token: customer.token, body: { ...input, service, option: service === 'ride' ? '1' : 'small' }, expect: 409 });

  await exchange('wrong-role-jobs', 'customer', '/jobs', { token: customer.token, expect: 403 });
  await exchange('wrong-role-admin', 'customer', '/admin/settings', { token: customer.token, body: { commission: 0.2 }, expect: 403 });
  // Freeze the pricing instant so the night disclosure does not drift with the wall clock.
  // Night/DST boundaries have their own literal fixtures in contracts-money.test.mjs.
  await exchange('quote', 'customer', '/price', { token: customer.token,
    body: { ...input, scheduledFor: Date.parse('2026-10-26T12:00:00Z') } });
  const booking = { ...input, requestId: randomUUID() };
  const first = await exchange('booking', 'customer', '/orders', { token: customer.token, body: booking });
  assert.equal(typeof first.id, 'number');
  assert.equal(orderCode(first.id), `W-${String(first.id).padStart(5, '0')}`);
  await exchange('foreign-order', 'foreign-customer', `/orders/${first.id}`, { token: foreign.token, expect: 404 });
  await exchange('job-card', 'driver', `/orders/${first.id}`, { token: driver.token });
  await exchange('admin-order', 'admin', `/orders/${first.id}`, { token: admin.token });
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 21 } });
  assert.equal((await exchange('booking-replay-after-price-change', 'customer', '/orders', { token: customer.token, body: booking })).id, first.id);
  await exchange('booking-changed-payload', 'customer', '/orders', { token: customer.token, body: { ...booking, detail: 'Changed box' }, expect: 409 });
  await exchange('price-changed', 'customer', '/orders', { token: customer.token, body: { ...input, requestId: randomUUID() }, expect: 409 });
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 20 } });
  let order = await transition('accept', 'driver', first, `/jobs/${first.id}/accept`, { token: driver.token, body: {} }, 'assigned');
  assert.equal(order.handoverCode, null);
  await exchange('stale-location', 'driver', '/location', { token: driver.token, body: { latitude: 31.9038, longitude: 35.2034, age: 61000 } });
  const second = await accept(await book());
  assert.equal(second.driverId, order.driverId, 'courier may carry several parcels');
  await exchange('parcel-batch', 'customer', `/orders/${order.id}`, { token: customer.token });
  await call(`/orders/${second.id}/cancel`, { token: customer.token, body: {} });
  const arrival = { requestId: randomUUID(), expectedStatus: 'assigned' };
  order = await transition('arrival', 'driver', order, `/orders/${order.id}/advance`, { token: driver.token, body: arrival }, 'at_pickup');
  await exchange('arrival-replay', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: arrival });
  await exchange('arrival-altered-replay', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: { ...arrival, code: 'altered' }, expect: 409 });
  order = await transition('pickup', 'driver', order, `/orders/${order.id}/advance`, { token: driver.token,
    body: { expectedStatus: order.status, requestId: randomUUID() } }, 'in_transit');
  await exchange('custody-cannot-cancel', 'customer', `/orders/${order.id}/cancel`, { token: customer.token, body: {}, expect: 409 });
  const wrongCode = first.handoverCode === '0000' ? '0001' : '0000';
  const proof = { expectedStatus: order.status, requestId: randomUUID(), code: wrongCode };
  await exchange('wrong-proof', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: proof, expect: 400 });
  await exchange('wrong-proof-replay', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: proof, expect: 400 });
  assert.equal((await persistence.one('SELECT failures FROM proof_attempts WHERE order_id = ?', order.id)).failures, 1);
  const completion = { expectedStatus: order.status, requestId: randomUUID(), code: first.handoverCode };
  order = await transition('completion', 'driver', order, `/orders/${order.id}/advance`, { token: driver.token, body: completion }, 'completed');
  await exchange('completion-replay', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: completion });
  for (const [actor, body] of [[customer, { rating: 4, priceRating: 3 }], [driver, { customerRating: 5 }]]) {
    await exchange(`completed-rating:${actor.user.role}`, actor.user.role, `/orders/${order.id}/rate`, { token: actor.token, body });
    await exchange(`completed-rating-replay:${actor.user.role}`, actor.user.role, `/orders/${order.id}/rate`, { token: actor.token, body });
  }
  await exchange('customer-rating-privacy', 'customer', `/orders/${order.id}`, { token: customer.token });

  const remittance = await exchange('cash-remittance', 'admin', '/admin/cash/remittance', { token: admin.token,
    body: { driverId: driver.user.id, amountCents: 300, requestId: randomUUID(), note: 'Synthetic two-person handover' } });
  await exchange('cash-pending', 'driver', '/driver/cash', { token: driver.token });
  await exchange('cash-confirm', 'driver', `/driver/cash/${remittance.id}/confirm`, { token: driver.token, body: { decision: 'confirm' } });
  await exchange('cash-settled', 'driver', '/driver/cash', { token: driver.token });

  order = await inTransit();
  order = await transition('delivery-exception', 'driver', order, `/orders/${order.id}/exception`, { token: driver.token,
    body: { requestId: randomUUID(), expectedStatus: 'in_transit', reason: 'refused' } }, 'on_hold');
  order = await transition('reattempt', 'admin', order, `/admin/orders/${order.id}/resolve`, { token: admin.token,
    body: { action: 'reattempt', reason: 'Synthetic recipient confirmation' } }, 'in_transit');
  order = await exception(order);
  order = await transition('return-decision', 'admin', order, `/admin/orders/${order.id}/resolve`, { token: admin.token,
    body: { action: 'return', reason: 'Synthetic sender return approval' } }, 'returning');
  assert.equal(order.returnCode, null);
  const senderView = await exchange('sender-return-code', 'customer', `/orders/${order.id}`, { token: customer.token });
  assert.match(senderView.returnCode, /^\d{4}$/);
  assert.equal((await exchange('driver-return-privacy', 'driver', `/orders/${order.id}`, { token: driver.token })).returnCode, null);
  assert.equal((await exchange('admin-return-privacy', 'admin', `/orders/${order.id}`, { token: admin.token })).returnCode, null);
  const returnProof = { expectedStatus: 'returning', requestId: randomUUID(), code: senderView.returnCode };
  order = await transition('sender-return', 'driver', order, `/orders/${order.id}/advance`, { token: driver.token, body: returnProof }, 'returned');
  const completedAt = (await persistence.one('SELECT completed_at FROM orders WHERE id = ?', order.id)).completed_at;
  assert.equal((await exchange('return-replay', 'driver', `/orders/${order.id}/advance`, { token: driver.token, body: returnProof })).status, 'returned');
  assert.equal((await persistence.one('SELECT completed_at FROM orders WHERE id = ?', order.id)).completed_at, completedAt);
  assert.equal(order.driverId, driver.user.id);
  for (const actor of [customer, driver]) await exchange(`returned-rating-denied:${actor.user.role}`, actor.user.role, `/orders/${order.id}/rate`, {
    token: actor.token, body: actor === customer ? { rating: 4, priceRating: 4 } : { customerRating: 4 }, expect: 409 });
  await exchange('returned-dispute', 'customer', `/orders/${order.id}/dispute`, { token: customer.token, body: { reason: 'Synthetic return handling review' } });
  await exchange('finished-cash', 'driver', '/driver/cash', { token: driver.token });

  for (const stage of ['searching', 'assigned', 'at_pickup']) {
    let current = await book();
    if (stage !== 'searching') current = await accept(current);
    if (stage === 'at_pickup') current = await step(current);
    await transition(`cancel:${stage}`, 'customer', current, `/orders/${current.id}/cancel`, { token: customer.token, body: {} }, 'cancelled');
  }
  for (const stage of ['assigned', 'at_pickup']) {
    let current = await accept(await book());
    if (stage === 'at_pickup') current = await step(current);
    await transition(`release:${stage}`, 'driver', current, `/orders/${current.id}/release`, { token: driver.token, body: {} }, 'searching');
    await exchange(`release-replay:${stage}`, 'driver', `/orders/${current.id}/release`, { token: driver.token, body: {} });
    await call(`/orders/${current.id}/cancel`, { token: customer.token, body: {} });
  }
  order = await step(await accept(await book()));
  await transition('pickup-failed', 'driver', order, `/orders/${order.id}/exception`, { token: driver.token,
    body: { expectedStatus: 'at_pickup', requestId: randomUUID(), reason: 'absent' } }, 'cancelled');
  order = await resolve(await exception(await inTransit()), 'return');
  await transition('support-return', 'admin', order, `/admin/orders/${order.id}/resolve`, { token: admin.token,
    body: { action: 'confirm_return', reason: 'Synthetic sender handback verified' } }, 'returned');

  // Public tracking has an explicit allowlist and rotation/revocation semantics.
  order = await book();
  const share = await call(`/orders/${order.id}/share`, { token: customer.token, body: {} });
  await exchange('public-tracking', 'public-tracking', share.path);
  await exchange('public-live', 'public-tracking', `${share.path}/live`);
  await exchange('public-eta', 'public-tracking', `${share.path}/eta`);
  await call(`/orders/${order.id}/share/revoke`, { token: customer.token, body: {} });
  for (const suffix of ['', '/live', '/eta']) await exchange(`revoked-share:${suffix}`, 'public-tracking', `${share.path}${suffix}`, { expect: 404 });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });

  // Partner bridge replays the same numeric order even after tariffs change.
  const partnerKey = process.env.SOUQ_PARTNER_KEY;
  await exchange('partner-config', 'partner', '/partner/config', { partnerKey });
  const partnerQuote = await exchange('partner-quote', 'partner', '/partner/quotes', { partnerKey, body: input });
  const partnerBody = { ...input, externalRef: 'wp01:synthetic:external-reference', quotedPrice: partnerQuote.price };
  let partnerOrder = await exchange('partner-booking', 'partner', '/partner/orders', { partnerKey, body: partnerBody });
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 22 } });
  assert.equal((await exchange('partner-replay', 'partner', '/partner/orders', { partnerKey,
    body: Object.fromEntries(Object.entries(partnerBody).reverse()) })).id, partnerOrder.id);
  await exchange('partner-altered-replay', 'partner', '/partner/orders', { partnerKey, body: { ...partnerBody, detail: 'Changed scope' }, expect: 409 });

  await exchange('partner-reference', 'partner', `/partner/orders/by-reference?externalRef=${partnerBody.externalRef}`, { partnerKey });
  await exchange('partner-foreign-order', 'partner', `/partner/orders/${first.id}`, { partnerKey, expect: 404 });
  await call('/admin/settings', { token: admin.token, body: { parcelPrice: 20 } });
  partnerOrder = await step(await step(await accept(partnerOrder)));
  await exception(partnerOrder);
  await resolve(partnerOrder, 'return');
  const partnerReturn = await exchange('partner-return-code', 'partner', `/partner/orders/${partnerOrder.id}`, { partnerKey });
  assert.match(partnerReturn.returnCode, /^\d{4}$/);
  await step(partnerReturn, { code: partnerReturn.returnCode });
  await exchange('partner-returned', 'partner', `/partner/orders/${partnerOrder.id}`, { partnerKey });

  // Safety hold does not rename the public status and blocks ordinary progression.
  order = await accept(await book());
  await exchange('safety-hold', 'customer', `/orders/${order.id}/sos`, { token: customer.token, body: { kind: 'other', note: 'Synthetic safety drill' } });
  await exchange('safety-blocks-progress', 'driver', `/orders/${order.id}/advance`, { token: driver.token,
    body: { expectedStatus: 'assigned', requestId: randomUUID() }, expect: 409 });
  const incident = (await call('/admin/incidents', { token: admin.token }))[0];
  await call(`/admin/incidents/${incident.id}/resolve`, { token: admin.token, body: { resolution: 'Synthetic drill resolved' } });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: {} });

  // Blocking preserves in-custody returns and releases only uncollected parcels.
  const blocked = [];
  for (const stage of ['assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning']) {
    let current = await accept(await book());
    if (stage !== 'assigned') current = await step(current);
    if (!['assigned', 'at_pickup'].includes(stage)) current = await step(current);
    if (stage === 'on_hold' || stage === 'returning') current = await exception(current);
    if (stage === 'returning') current = await resolve(current, 'return');
    blocked.push(current);
  }
  await exchange('block-without-recovery', 'admin', `/admin/users/${driver.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked' }, expect: 409 });
  await exchange('block-recovery', 'admin', `/admin/users/${driver.user.id}`, { token: admin.token, method: 'PATCH', body: { status: 'blocked', recovery: 'return' } });
  await exchange('blocked-session', 'driver', '/me', { token: driver.token, expect: 401 });
  for (const before of blocked) {
    const after = await exchange(`block:${before.status}`, 'customer', `/orders/${before.id}`, { token: customer.token });
    const released = ['assigned', 'at_pickup'].includes(before.status);
    assert.equal(after.status, released ? 'searching' : 'returning');
    assert.equal(after.driverId, released ? null : driver.user.id);
    transitions.add(`block:${before.status}`);
  }
  const last = blocked.at(-1);
  await transition('blocked-support-return', 'admin', last, `/admin/orders/${last.id}/resolve`, { token: admin.token,
    body: { action: 'confirm_return', reason: 'Synthetic blocked courier recovery' } }, 'returned');
  // Logout revokes every session for that user; the public 401 remains stable.
  await exchange('logout', 'foreign-customer', '/auth/logout', { token: foreign.token, body: {} });
  await exchange('logged-out-session', 'foreign-customer', '/me', { token: foreign.token, expect: 401 });

  assert.deepEqual(statusFlow, lifecycle.statusFlow);
  assert.deepEqual(activeStatuses, lifecycle.activeStatuses);
  assert.deepEqual(finishedStatuses, lifecycle.finishedStatuses);
  for (const item of lifecycle.transitions) assert.ok(transitions.has(item.fixture), `Missing transition fixture ${item.fixture}`);
  if (persistence.backend === 'sqlite') {
    assert.ok(db, 'SQLite mode exposes its database handle');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    const schema = { formatVersion: 1, sqliteUserVersion: db.prepare('PRAGMA user_version').get().user_version,
      objects: db.prepare("SELECT type, name, tbl_name AS tableName, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(row => ({ ...row })),
      tables: db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => ({ name,
        columns: db.prepare(`PRAGMA table_info(${name})`).all().map(row => ({ ...row })),
        foreignKeys: db.prepare(`PRAGMA foreign_key_list(${name})`).all().map(row => ({ ...row })),
      })) };
    if (recording) {
      writeFileSync(new URL('schema.json', directory), `${JSON.stringify(schema, null, 2)}\n`);
    } else {
      assert.deepEqual(schema, read('schema.json'), 'SQLite schema drift requires explicit import/compatibility review');
    }
  } else {
    assert.equal(db, null, 'PostgreSQL mode must not open SQLite');
  }
  if (recording) {
    writeFileSync(new URL('fixtures.json', directory), `${JSON.stringify(observed, null, 2)}\n`);
  } else {
    // WP08: price now returns quote metadata (quoteId, expires, minor units, versions, ETA band) on Postgres;
    // the frozen SQLite fixture does not have those, so strip them for the Postgres comparison.
    const cleanObserved = JSON.parse(JSON.stringify(observed));
    // Ledger row 46: canChangeDestination follows table capability on both backends and stays in the frozen comparison.
    const expectedContracts = JSON.parse(JSON.stringify(read('fixtures.json')));
    for (const ex of cleanObserved.exchanges) {
      // The new capability is asserted above; installed clients ignore the
      // optional PostgreSQL extension. Keep every frozen field in the comparison.
      if (ex.id === 'customer-session' && persistence.backend === 'postgres') delete ex.response.capabilities.declaredScope;
      // Assert the selected backend and the real PG migration version before comparing the frozen SQLite contract.
      if (persistence.backend === 'postgres' && ex.id === 'boundary:GET:/api/ready' && ex.response && typeof ex.response === 'object') {
        assert.equal(ex.response.schema, 75, 'readiness reports the subscription idempotency migration');
        assert.equal(ex.response.backend, 'postgres', 'readiness exposes the selected persistence backend');
        ex.response.schema = 3;
        delete ex.response.backend;
      }
      if (ex.id === 'quote' && ex.response && typeof ex.response === 'object') {
        delete ex.response.quoteId;
        delete ex.response.quoteExpiresAt;
        delete ex.response.currency;
        delete ex.response.priceMinor;
        delete ex.response.commissionMinor;
        delete ex.response.tariffVersion;
        delete ex.response.tariffBasisPoints;
        delete ex.response.graphVersion;
        delete ex.response.profileVersion;
        delete ex.response.restrictionVersion;
        delete ex.response.providerVersion;
        delete ex.response.etaBand;
        delete ex.response.feasibility;
        delete ex.response.reasons;
        delete ex.response.disclosures;
        delete ex.response.lines;
        delete ex.response.itineraryHash;
        // The fixture keeps the legacy at/line keys (redacted/null); normalize
        // the server timestamp instead of dropping keys the fixture retains.
        ex.response.at = '<at>';
      }
    }
    if (persistence.backend === 'postgres') {
      const pgIndexes = new Set((await persistence.all(`SELECT indexname FROM pg_indexes
        WHERE schemaname = current_schema() AND tablename IN ('subscriptions','sessions','security_events')`)).map(row => row.indexname));
      for (const index of ['subscriptions_user_status', 'sessions_user', 'security_events_action_id'])
        assert.ok(pgIndexes.has(index), `PostgreSQL migration 49 creates ${index}`);
      const pushEndpoint = `https://push.invalid/pg-contract-${randomUUID()}`;
      await persistence.run(`INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,lang,created_at)
        VALUES(?,?,?,?,?,?)`, pushEndpoint, customer.user.id, 'synthetic-key', 'synthetic-auth', 'en', Date.now());
      const delivery = await persistence.one(`SELECT * FROM push_subscriptions
        WHERE endpoint = ? AND user_id = ? AND auth_session_hash IS ?`, pushEndpoint, customer.user.id, null);
      assert.equal(delivery?.endpoint, pushEndpoint, 'PostgreSQL web push delivery lookup accepts legacy unbound rows');
      const removed = await persistence.run('DELETE FROM push_subscriptions WHERE user_id = ? AND auth_session_hash IS NULL', customer.user.id);
      assert.equal(removed.changes, 1, 'PostgreSQL sign-out-other-phones cleanup removes unbound rows');
      // A subscription bound to a session belongs to that session only and leaves with it.
      const boundSession = `pg-contract-session-${randomUUID()}`, boundEndpoint = `${pushEndpoint}-bound`;
      await persistence.run('INSERT INTO sessions(token_hash,user_id,created_at) VALUES(?,?,?)', boundSession, customer.user.id, Date.now());
      await assert.rejects(persistence.run(`INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,lang,created_at,auth_session_hash)
        VALUES(?,?,?,?,?,?,?)`, `${boundEndpoint}-foreign`, foreign.user.id, 'synthetic-key', 'synthetic-auth', 'en', Date.now(), boundSession),
      { code: '23503' }, 'a subscription cannot bind to another user\'s session');
      await persistence.run(`INSERT INTO push_subscriptions(endpoint,user_id,p256dh,auth,lang,created_at,auth_session_hash)
        VALUES(?,?,?,?,?,?,?)`, boundEndpoint, customer.user.id, 'synthetic-key', 'synthetic-auth', 'en', Date.now(), boundSession);
      await persistence.run('DELETE FROM sessions WHERE token_hash = ?', boundSession);
      assert.equal(await persistence.one('SELECT endpoint FROM push_subscriptions WHERE endpoint = ?', boundEndpoint), undefined,
        'ending a session removes the web push subscription bound to it');
      // The route itself ties a current browser to its sign-in, and an older one to none.
      const browser = createECDH('prime256v1'), viaRoute = 'https://fcm.googleapis.com/fcm/send/pg-contract-bound';
      const keys = { endpoint: viaRoute, p256dh: browser.generateKeys().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') };
      const bound = async () => (await persistence.one('SELECT auth_session_hash FROM push_subscriptions WHERE endpoint = ?', viaRoute))?.auth_session_hash;
      await call('/push/subscribe', { token: customer.token, body: { ...keys, bindSession: true } });
      assert.equal(await bound(), createHash('sha256').update(customer.token).digest('hex'));
      await call('/push/subscribe', { token: customer.token, body: keys });
      assert.equal(await bound(), null);
      await call('/push/unsubscribe', { token: customer.token, body: { endpoint: viaRoute } });
      assert.equal(await bound(), undefined);
    }
    assert.deepEqual(cleanObserved, expectedContracts, 'Public behavior changed; review the redacted fixture diff');
    // Another device turns alerts on while the password changes: it is subscribed or signed out, never an error.
    if (persistence.backend === 'postgres') {
      const phone = '0599600098', send = (path, token, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
      let password = 'synthetic-local-password-0', owner = await call('/auth/register', { body: { phone, name: 'Synthetic racer', password } });
      const p256dh = createECDH('prime256v1').generateKeys().toString('base64url'), auth = Buffer.alloc(16, 7).toString('base64url');
      for (let round = 1; round <= 4; round++) {
        const other = await call('/auth/login', { body: { phone, password } }), next = `synthetic-local-password-${round}`;
        const [changed, ...subscribed] = await Promise.all([send('/me/password', owner.token, { current: password, password: next }),
          ...[1, 2, 3].map(n => send('/push/subscribe', other.token, { endpoint: `https://fcm.googleapis.com/fcm/send/race-${round}-${n}`, p256dh, auth, bindSession: true }))]);
        assert.equal(changed.status, 200);
        assert.deepEqual(subscribed.map(r => r.status).filter(status => ![200, 401].includes(status)), []);
        assert.equal((await persistence.all('SELECT endpoint FROM push_subscriptions WHERE user_id = ?', owner.user.id)).length, 0, 'the signed-out device keeps no alerts');
        password = next;
      }
    }
    // T20 runs after the frozen comparison so its extra orders cannot shift recorded ids.
    // A retry that races its own first attempt must still create one order and answer every caller with it.
    const priced = { ...input, quotedPrice: (await call('/price', { token: customer.token, body: input })).price };
    const raced = { ...priced, requestId: randomUUID() };
    const racedOrders = await Promise.all(Array.from({ length: 4 }, () => call('/orders', { token: customer.token, body: raced })));
    assert.equal(new Set(racedOrders.map(o => o.id)).size, 1, 'concurrent same-request retry creates once');
    assert.equal((await call('/orders', { token: customer.token, body: { ...raced, detail: 'Changed box' }, expect: 409 })).error, 'idempotency_conflict');
    // Identity stays optional: a client that omits requestId keeps per-call creation until a transition is agreed.
    const legacy = await Promise.all([call('/orders', { token: customer.token, body: priced }), call('/orders', { token: customer.token, body: priced })]);
    assert.notEqual(legacy[0].id, legacy[1].id, 'missing identity still creates a new order');
    // The key is scoped to its user, so another customer reusing it gets a separate order.
    const other = await call('/auth/register', { body: { phone: '0599600099', name: 'Synthetic other', password: 'synthetic-local-password' } });
    const stolen = await call('/orders', { token: other.token, body: raced });
    assert.notEqual(stolen.id, racedOrders[0].id);
    for (const extra of [...racedOrders, ...legacy]) await call(`/orders/${extra.id}/cancel`, { token: customer.token, body: {} });
    await call(`/orders/${stolen.id}/cancel`, { token: other.token, body: {} });
    // Concurrent partner retries of one external reference map to one order, never a constraint error.
    const partnerQuoteNow = (await call('/partner/quotes', { partnerKey, body: input })).price;
    const partnerRace = { ...input, externalRef: 'wp01:synthetic:concurrent-reference', quotedPrice: partnerQuoteNow };
    const partnerRaced = await Promise.all(Array.from({ length: 4 }, () => call('/partner/orders', { partnerKey, body: partnerRace })));
    assert.equal(new Set(partnerRaced.map(o => o.id)).size, 1, 'concurrent partner retry maps to one order');
    assert.equal((await call('/partner/orders', { partnerKey, body: { ...partnerRace, detail: 'Changed scope' }, expect: 409 })).error, 'idempotency_conflict');
    await call(`/partner/orders/${partnerRaced[0].id}/cancel`, { partnerKey, body: {} });
    // Ledger row 46: PostgreSQL customers see canChangeDestination on eligible assigned orders and complete the full proposal flow.
    const destBooked = await call('/orders', { token: customer.token, body: { ...priced, requestId: randomUUID() } });
    assert.equal(destBooked.canChangeDestination, false, 'searching orders cannot change destination yet');
    const destAssigned = await call(`/jobs/${destBooked.id}/accept`, { token: spare.token, body: {} });
    const messages = `/orders/${destAssigned.id}/messages`;
    const previous = await call(messages, { token: customer.token, expect: 409,
      body: { body: 'Earlier directions', expectedAssignment: `${driver.user.id}:${destAssigned.assignedAt}` } });
    assert.equal(previous.error, 'chat_closed');
    const directions = { body: 'Current directions', requestId: randomUUID(), expectedAssignment: `${spare.user.id}:${destAssigned.assignedAt}` };
    await call(messages, { token: customer.token, body: directions });
    await call(messages, { token: customer.token, body: directions });
    assert.deepEqual((await call(messages, { token: spare.token })).map(m => m.body), ['Current directions']);
    assert.equal((await call(`/orders/${destAssigned.id}`, { token: customer.token })).canChangeDestination, true,
      'PostgreSQL customer view exposes canChangeDestination when destination_changes exists');
    assert.equal('canChangeDestination' in destAssigned, false, 'driver view never receives customer-only canChangeDestination');
    const destQuote = await call(`/orders/${destAssigned.id}/destination/quote`, {
      token: customer.token,
      body: { city: 'hebron', note: 'PG destination parity check', point: { latitude: 31.5326, longitude: 35.0998 } },
    });
    const destProposed = await call(`/orders/${destAssigned.id}/destination/propose`, { token: customer.token, body: { id: destQuote.id } });
    assert.equal(destProposed.destinationChange.id, destQuote.id);
    const destAccepted = await call(`/orders/${destAssigned.id}/destination/decision`, { token: spare.token, body: { id: destQuote.id, decision: 'accept' } });
    assert.equal(destAccepted.dropoffCity, 'hebron');
    await call(`/orders/${destAssigned.id}/cancel`, { token: customer.token, body: {} });
    if (persistence.backend === 'postgres') {
      // The same payment guard against the real PostgreSQL payment and receipt tables.
      const paymentRequest = { city: 'hebron', note: 'PG payment guard', point: { latitude: 31.5326, longitude: 35.0998 } };
      const paymentPost = (id, action, token, body, expect = 200) => call(`/orders/${id}/destination/${action}`, { token, body, expect });
      const paymentOrder = async () => {
        await call('/admin/settings', { token: admin.token, body: { parcelPrice: 34 } });
        const quotedPrice = (await call('/price', { token: customer.token, body: input })).price;
        const booked = await call('/orders', { token: customer.token, body: { ...input, requestId: randomUUID(), quotedPrice } });
        const assigned = await call(`/jobs/${booked.id}/accept`, { token: spare.token, body: {} });
        await call('/admin/settings', { token: admin.token, body: { parcelPrice: 20 } });
        return assigned;
      };
      const insertIntent = (order, status) => persistence.run("INSERT INTO payment_intents(id,business_ref,order_id,quote_id,amount_minor,currency,status,provider,actor_id,created_at,updated_at) VALUES(?::uuid,?,?,NULL,?,'ILS',?,'fake',?,?,?)",
        randomUUID(), `order:${order.id}:payment`, order.id, Math.round(order.price * 100), status, customer.user.id, Date.now(), Date.now());
      const paymentError = result => assert.equal(result.error, 'payment_in_progress');
      const captainRefused = result => assert.equal(result.error, 'destination_unavailable');

      let clear = await paymentOrder();
      const clearQuote = await paymentPost(clear.id, 'quote', customer.token, paymentRequest);
      await paymentPost(clear.id, 'propose', customer.token, { id: clearQuote.id });
      clear = await paymentPost(clear.id, 'decision', spare.token, { id: clearQuote.id, decision: 'accept' });
      assert.equal(clear.price, 20, 'PostgreSQL fare change proceeds without payment records');
      await call(`/orders/${clear.id}/cancel`, { token: customer.token, body: {} });

      const live = await paymentOrder();
      const livePreQuote = await paymentPost(live.id, 'quote', customer.token, paymentRequest);
      await insertIntent(live, 'pending');
      paymentError(await paymentPost(live.id, 'quote', customer.token, paymentRequest, 409));
      paymentError(await paymentPost(live.id, 'propose', customer.token, { id: livePreQuote.id }, 409));

      const raced = await paymentOrder();
      const racedQuote = await paymentPost(raced.id, 'quote', customer.token, paymentRequest);
      await paymentPost(raced.id, 'propose', customer.token, { id: racedQuote.id });
      await insertIntent(raced, 'created');
      captainRefused(await paymentPost(raced.id, 'decision', spare.token, { id: racedQuote.id, decision: 'accept' }, 409));
      assert.equal((await paymentPost(raced.id, 'decision', spare.token, { id: racedQuote.id, decision: 'decline' })).price, 34,
        'PostgreSQL decline stays open with a live intent');

      const receipt = await paymentOrder();
      const receiptQuote = await paymentPost(receipt.id, 'quote', customer.token, paymentRequest);
      await persistence.run("INSERT INTO cash_receipts(order_id,driver_id,customer_id,due_minor,receipt_ref,status,created_at) VALUES(?,?,?,?,?,'due',?)",
        receipt.id, spare.user.id, customer.user.id, Math.round(receipt.price * 100), `CR-${receipt.id}`, Date.now());
      paymentError(await paymentPost(receipt.id, 'quote', customer.token, paymentRequest, 409));
      paymentError(await paymentPost(receipt.id, 'propose', customer.token, { id: receiptQuote.id }, 409));
      // Any status past 'due' carries the collected amount (postgres-ledger.sql CHECK).
      await persistence.run("UPDATE cash_receipts SET status='settled', collected_minor=due_minor, collector_id=?, collected_at=? WHERE order_id=?",
        spare.user.id, Date.now(), receipt.id);
      await paymentPost(receipt.id, 'propose', customer.token, { id: receiptQuote.id });
      assert.equal((await paymentPost(receipt.id, 'decision', spare.token, { id: receiptQuote.id, decision: 'accept' })).price, 20);

      const receiptAccept = await paymentOrder();
      const receiptAcceptQuote = await paymentPost(receiptAccept.id, 'quote', customer.token, paymentRequest);
      await paymentPost(receiptAccept.id, 'propose', customer.token, { id: receiptAcceptQuote.id });
      await persistence.run("INSERT INTO cash_receipts(order_id,driver_id,customer_id,due_minor,receipt_ref,status,created_at) VALUES(?,?,?,?,?,'due',?)",
        receiptAccept.id, spare.user.id, customer.user.id, Math.round(receiptAccept.price * 100), `CR-${receiptAccept.id}`, Date.now());
      captainRefused(await paymentPost(receiptAccept.id, 'decision', spare.token, { id: receiptAcceptQuote.id, decision: 'accept' }, 409));
      await persistence.run("UPDATE cash_receipts SET status='settled', collected_minor=due_minor, collector_id=?, collected_at=? WHERE order_id=?",
        spare.user.id, Date.now(), receiptAccept.id);
      assert.equal((await paymentPost(receiptAccept.id, 'decision', spare.token, { id: receiptAcceptQuote.id, decision: 'accept' })).price, 20);
    }
  }
  console.log(`WP03 PostgreSQL frozen contracts: ${inventory.endpoints.length} installed + ${additiveBoundaries} additive endpoint boundaries, ${transitions.size} transitions, ${observed.exchanges.length} exchanges; schema/auth/return/cash/rating/partner checks passed${recording ? ' (fixtures recorded; rerun read-only)' : ''}`);
} finally {
  await shutdown();
}
