// Phase 2 authorization matrix (route × role, demotion, blocked session, cross-party isolation) and design-token guard.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, quote } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';
import { checkRouteInventory } from './support/route-inventory.mjs';
import { adminRequestAllowed } from '../server/domain/owner-control.ts';

const root = new URL('../', import.meta.url);
const installed = JSON.parse(readFileSync(new URL('docs/implementation/contracts/endpoints.json', root), 'utf8'));
const additions = JSON.parse(readFileSync(new URL('docs/implementation/contracts/additive-endpoints.json', root), 'utf8'));

const dir = mkdtempSync(join(tmpdir(), 'wind-authz-matrix-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = join(dir, 'authz.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
for (const key of ['WIND_DATABASE_URL', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA', 'DATABASE_URL',
  'WIND_EMAIL_FROM', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_EMAIL_TOKEN', 'WIND_FIREBASE_API_KEY', 'WIND_FIREBASE_SERVICE_ACCOUNT']) {
  delete process.env[key];
}

const { server, db, promote, shutdown } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

const fillPath = (rawPath, ids) => rawPath
  .replace(/^\/api/, '')
  .replace(':id', String(ids.orderId))
  .replace(/:\w+/g, '999999')
  .replaceAll('([^/]+)', '00000000-0000-4000-8000-000000000001');

try {
  // 1. Verify full route inventory parity so no route escapes the matrix.
  await checkRouteInventory(installed, call);

  const register = (phone, name, extra = {}) =>
    call('/auth/register', { body: { phone, name, password: 'Matrix_Password_2026', ...extra } });

  const admin = await register('0599810001', 'Matrix Admin');
  await promote('0599810001');
  admin.token = (await call('/auth/login', { body: { phone: '0599810001', password: 'Matrix_Password_2026' } })).token;
  const customer = await register('0599810002', 'Matrix Customer');
  const foreignCustomer = await register('0599810003', 'Foreign Customer');
  const driver = await register('0599810004', 'Matrix Driver', { role: 'driver', vehicle: 'car' });
  const spareDriver = await register('0599810005', 'Spare Driver', { role: 'driver', vehicle: 'car' });
  const pendingDriver = await register('0599810006', 'Pending Driver', { role: 'driver', vehicle: 'van' });
  const blockedUser = await register('0599810007', 'Blocked User');
  const demotedAdmin = await register('0599810008', 'Demoted Admin');
  await promote('0599810008');
  demotedAdmin.token = (await call('/auth/login', { body: { phone: '0599810008', password: 'Matrix_Password_2026' } })).token;
  assert.equal((await call('/admin/routing', { token: demotedAdmin.token })).provider, 'osrm');
  // Both admins already have sessions when the pilot restricts administration to the owner's PC.
  const privateHeaders = { Host: '127.0.0.1:4142', 'X-Wind-Control': 'owner-pc' };
  const ownerId = String(admin.user.id);
  // Native HTTP preserves the private Host supplied by the test proxy. Fetch replaces Host.
  const proxyRequest = (path, headers, body) => new Promise((resolve, reject) => {
    const req = request(base + path, { method: body ? 'POST' : 'GET', headers }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(raw) }));
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
  const controlLogin = (phone, headers) => proxyRequest('/auth/login', { 'Content-Type': 'application/json', ...headers },
    { phone, password: 'Matrix_Password_2026' });
  const controlCash = (token, headers) => proxyRequest('/admin/cash', { ...headers, Authorization: 'Bearer ' + token });
  process.env.WIND_CONTROL_OWNER_ID = ownerId;
  try {
    const knownKey = `login-known:${createHash('sha256').update('0599810001').digest('hex')}:%`;
    db.prepare('DELETE FROM request_limits WHERE key LIKE ?').run(knownKey);
    const used = () => db.prepare("SELECT COALESCE(SUM(count),0) n FROM request_limits WHERE key LIKE '/api/auth/login:%'").get().n;
    const before = used();
    assert.deepEqual(await controlLogin('0599810001', {}), { status: 401, data: { error: 'wrong_credentials' } });
    assert.equal(used(), before + 1, 'a refused sign-in still uses the address allowance');
    assert.equal(db.prepare('SELECT 1 FROM request_limits WHERE key LIKE ?').get(knownKey), undefined);
    assert.equal((await controlLogin('0599810001', privateHeaders)).status, 200);
    assert.equal((await controlLogin('0599810008', privateHeaders)).status, 401);
    assert.equal((await controlCash(admin.token, {})).status, 401);
    assert.equal((await controlCash(admin.token, { Host: privateHeaders.Host })).status, 401);
    assert.equal((await controlCash(admin.token, { 'X-Wind-Control': 'owner-pc' })).status, 401);
    assert.equal((await controlCash(demotedAdmin.token, privateHeaders)).status, 401);
    assert.equal((await controlCash(admin.token, privateHeaders)).status, 200);
    const stats = await proxyRequest('/admin/stats', { ...privateHeaders, Authorization: 'Bearer ' + admin.token });
    assert.equal(stats.status, 200);
    assert.equal(stats.data.adminPushAvailable, false);
    db.prepare("UPDATE users SET status='pending' WHERE id=?").run(admin.user.id);
    try {
      assert.equal((await controlLogin('0599810001', privateHeaders)).status, 401);
      assert.equal((await controlCash(admin.token, privateHeaders)).status, 401);
    } finally { db.prepare("UPDATE users SET status='active' WHERE id=?").run(admin.user.id); }
    assert.equal((await call('/me', { token: customer.token })).user.id, customer.user.id);
    // Private owner-device token gate (ps.wind.app.control): fail-closed unless hash + active owner match.
    const deviceSecret = 'owner-device-secret-token-20261213-high-entropy-value';
    const deviceHash = createHash('sha256').update(deviceSecret).digest('hex');
    assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': deviceSecret })).status, 401);
    assert.equal((await controlCash(admin.token, { 'X-Wind-Control-Device': deviceSecret })).status, 401);
    process.env.WIND_CONTROL_DEVICE_TOKEN_HASH = 'not-a-valid-sha256';
    assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': deviceSecret })).status, 401);
    assert.equal((await controlLogin('0599810001', privateHeaders)).status, 200);
    process.env.WIND_CONTROL_DEVICE_TOKEN_HASH = deviceHash;
    try {
      assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': 'wrong-token-value-with-enough-length-for-check' })).status, 401);
      assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': [deviceSecret, deviceSecret] })).status, 401);
      assert.equal(adminRequestAllowed(admin.user.id, 'admin', {
        socket: { remoteAddress: '198.51.100.10' },
        headers: { host: 'windapp-ps.israelcentral.cloudapp.azure.com', 'x-wind-control-device': `${deviceSecret}, ${deviceSecret}` },
        headersDistinct: { 'x-wind-control-device': [deviceSecret, deviceSecret] },
      }, 'active'), false, 'duplicate X-Wind-Control-Device headers must be rejected');
      assert.equal((await controlLogin('0599810008', { 'X-Wind-Control-Device': deviceSecret })).status, 401);
      assert.equal((await controlCash(demotedAdmin.token, { 'X-Wind-Control-Device': deviceSecret })).status, 401);
      assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': deviceSecret })).status, 200);
      assert.equal((await controlCash(admin.token, { 'X-Wind-Control-Device': deviceSecret })).status, 200);
      for (const badStatus of ['pending', 'blocked']) {
        db.prepare('UPDATE users SET status=? WHERE id=?').run(badStatus, admin.user.id);
        try {
          assert.equal((await controlLogin('0599810001', { 'X-Wind-Control-Device': deviceSecret })).status, 401);
          assert.equal((await controlCash(admin.token, { 'X-Wind-Control-Device': deviceSecret })).status, 401);
        } finally { db.prepare("UPDATE users SET status='active' WHERE id=?").run(admin.user.id); }
      }
      // Public ps.wind.app and web builds must never embed or load an owner-device token.
      const apiSource = readFileSync(new URL('src/api.ts', root), 'utf8');
      assert.doesNotMatch(apiSource, /expoConfig\?\.extra/);
      const {
        OWNER_CONTROL_PACKAGE,
        OWNER_DEVICE_TOKEN_KEY,
        OWNER_PROVISION_PREFIX,
        isOwnerControlAndroidTarget,
        loadOrProvisionOwnerDeviceToken,
        provisionOwnerDeviceTokenFromUrl,
      } = await import(new URL('src/owner-device.ts', root));
      const { inProcess } = await import(new URL('src/serial-lock.ts', root));
      assert.equal(OWNER_CONTROL_PACKAGE, 'ps.wind.app.control');
      assert.equal(isOwnerControlAndroidTarget('android', 'ps.wind.app.control'), true);
      assert.equal(isOwnerControlAndroidTarget('android', 'ps.wind.app'), false);
      assert.equal(isOwnerControlAndroidTarget('android', 'ps.wind.app.testadmin'), false);
      assert.equal(isOwnerControlAndroidTarget('web', 'ps.wind.app.control'), false);
      assert.equal(isOwnerControlAndroidTarget('ios', 'ps.wind.app.control'), false);
      // Public build exclusion: disabled target touches neither storage nor Linking nor configure.
      let publicTouches = 0;
      const publicStorage = {
        exclusive: async fn => { publicTouches++; return fn(); },
        get: async () => { publicTouches++; return null; },
        set: async () => { publicTouches++; },
      };
      await loadOrProvisionOwnerDeviceToken({
        enabled: false,
        storage: publicStorage,
        getInitialUrl: async () => { publicTouches++; return `${OWNER_PROVISION_PREFIX}${deviceSecret}`; },
        configure: () => { publicTouches++; },
      });
      await provisionOwnerDeviceTokenFromUrl({
        enabled: false,
        url: `${OWNER_PROVISION_PREFIX}${deviceSecret}`,
        storage: publicStorage,
        configure: () => { publicTouches++; },
      });
      assert.equal(publicTouches, 0, 'public/non-owner builds never touch owner-device storage or provisioning');
      // Concurrent initial + runtime provisioning: serialized through exclusive lock, first writer wins, second never overwrites.
      const makeStore = (initial = null) => {
        let value = initial, writes = 0, reads = 0;
        return {
          get value() { return value; },
          get writes() { return writes; },
          get reads() { return reads; },
          exclusive: (fn, lock = 'test.owner') => inProcess(lock, fn),
          get: async key => { assert.equal(key, OWNER_DEVICE_TOKEN_KEY); reads++; await new Promise(r => setTimeout(r, 10)); return value; },
          set: async (key, next) => { assert.equal(key, OWNER_DEVICE_TOKEN_KEY); writes++; value = next; },
        };
      };
      const firstToken = 'first-owner-device-token-20261213-high-entropy-aaa';
      const secondToken = 'second-owner-device-token-20261213-high-entropy-bbb';
      const concurrentStore = makeStore(null);
      const configured = [];
      await Promise.all([
        loadOrProvisionOwnerDeviceToken({
          enabled: true,
          storage: concurrentStore,
          getInitialUrl: async () => `${OWNER_PROVISION_PREFIX}${firstToken}`,
          configure: t => configured.push(t),
        }),
        provisionOwnerDeviceTokenFromUrl({
          enabled: true,
          url: `${OWNER_PROVISION_PREFIX}${secondToken}`,
          storage: concurrentStore,
          configure: t => configured.push(t),
        }),
      ]);
      assert.equal(concurrentStore.writes, 1, 'concurrent initial + runtime links write exactly once');
      assert.equal(concurrentStore.value, firstToken, 'first serialized link persists and cannot be overwritten');
      assert.deepEqual(configured, [firstToken]);
      // Existing malformed stored credential: fail closed, never configured, and never overwritten by initial or runtime links.
      const malformedStore = makeStore('corrupted-short-value');
      const malformedConfigured = [];
      await loadOrProvisionOwnerDeviceToken({
        enabled: true,
        storage: malformedStore,
        getInitialUrl: async () => `${OWNER_PROVISION_PREFIX}${firstToken}`,
        configure: t => malformedConfigured.push(t),
      });
      await provisionOwnerDeviceTokenFromUrl({
        enabled: true,
        url: `${OWNER_PROVISION_PREFIX}${secondToken}`,
        storage: malformedStore,
        configure: t => malformedConfigured.push(t),
      });
      assert.equal(malformedStore.writes, 0, 'malformed existing credential must never be overwritten');
      assert.equal(malformedStore.value, 'corrupted-short-value');
      assert.deepEqual(malformedConfigured, [], 'malformed existing credential fails closed');
      // Tracked app.config.js variant: WIND_OWNER_APP=1 registers ps.wind.app.control + wind-control, disables OTA, refuses EAS.
      const { execFileSync } = await import('node:child_process');
      const cfgOut = execFileSync(process.execPath, ['-e', `
        const base = require('./app.json').expo;
        const cfg = require('./app.config.js')({ config: base });
        console.log(JSON.stringify({ name: cfg.name, scheme: cfg.scheme, pkg: cfg.android.package, updatesEnabled: cfg.updates.enabled, extraKeys: Object.keys(cfg.extra), hasSharing: cfg.plugins.some(p => (Array.isArray(p) ? p[0] : p) === 'expo-sharing') }));
      `], { cwd: new URL('.', root), env: { ...process.env, WIND_OWNER_APP: '1', EXPO_PUBLIC_API_URL: 'https://windapp-ps.israelcentral.cloudapp.azure.com', EAS_BUILD: '', WIND_LOCAL_TEST: '' }, encoding: 'utf8' });
      const ownerCfg = JSON.parse(cfgOut.trim());
      assert.equal(ownerCfg.name, 'Wind Control');
      assert.equal(ownerCfg.scheme, 'wind-control');
      assert.equal(ownerCfg.pkg, 'ps.wind.app.control');
      assert.equal(ownerCfg.updatesEnabled, false);
      assert.equal(ownerCfg.hasSharing, false, 'Wind Control does not register as a map-pin share target');
      assert.ok(!ownerCfg.extraKeys.includes('ownerControlDeviceToken'), 'app.config.js never puts secrets in extra');
      assert.throws(() => execFileSync(process.execPath, ['-e', `require('./app.config.js')`], {
        cwd: new URL('.', root),
        env: { ...process.env, WIND_OWNER_APP: '1', EAS_BUILD: '1', EXPO_PUBLIC_API_URL: 'https://windapp-ps.israelcentral.cloudapp.azure.com' },
        stdio: 'pipe',
      }), 'WIND_OWNER_APP=1 must be refused under EAS_BUILD');
    } finally { delete process.env.WIND_CONTROL_DEVICE_TOKEN_HASH; }
    const request = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: privateHeaders.Host, 'x-wind-control': 'owner-pc' } };
    assert.equal(adminRequestAllowed(admin.user.id, 'admin', { ...request, socket: { remoteAddress: '192.0.2.3' } }, 'active'), false);
    process.env.NODE_ENV = 'production';
    for (const invalid of [undefined, '', '0', '01', 'any']) {
      if (invalid === undefined) delete process.env.WIND_CONTROL_OWNER_ID;
      else process.env.WIND_CONTROL_OWNER_ID = invalid;
      assert.equal(adminRequestAllowed(admin.user.id, 'admin', request, 'active'), false);
    }
  } finally {
    process.env.NODE_ENV = 'test';
    delete process.env.WIND_CONTROL_OWNER_ID;
  }
  // Demote staff role directly and verify bearer session loses admin authority on the very next request.
  db.prepare("UPDATE users SET role = 'customer' WHERE id = ?").run(demotedAdmin.user.id);

  await call(`/admin/users/${driver.user.id}/approve`, { token: admin.token, body: {} });
  await call(`/admin/users/${spareDriver.user.id}/approve`, { token: admin.token, body: {} });
  await call(`/admin/users/${blockedUser.user.id}`, { method: 'PATCH', token: admin.token, body: { status: 'blocked' } });

  const orderInput = {
    service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Pickup gate', dropoffNote: 'Dropoff door', contact: '0599810002', detail: 'Box',
  };
  const order = await call('/orders', {
    token: customer.token,
    body: { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) },
  });
  await call(`/jobs/${order.id}/accept`, { token: driver.token, body: {} });

  const ids = { orderId: order.id };
  const bodyFor = method => (['POST', 'PATCH', 'PUT'].includes(method) ? { body: {} } : {});

  // 2. Every admin route across installed + additive inventories refuses customer, driver, pending-driver, demoted-admin, and blocked tokens.
  const installedAdmin = installed.endpoints.filter(e => e.roles === 'admin' || e.path.startsWith('/api/admin/')).map(e => ({ ...e, additive: false }));
  const additiveAdmin = additions.modules.flatMap(m => m.endpoints)
    .filter(e => e.path.startsWith('/api/admin/'))
    .map(e => ({ ...e, additive: true }));
  assert.ok(additiveAdmin.some(e => e.method === 'POST' && e.path === '/api/admin/orders/:id/pickup-pay-review'));
  const adminEndpoints = [...installedAdmin, ...additiveAdmin];
  assert.ok(adminEndpoints.length >= 25, `Expected admin route surface, saw ${adminEndpoints.length}`);
  const assertRefused = async (res, additive, detail) => {
    if (res.status === 403) return;
    // SQLite answers additive routes at the capability gate; their role checks run on PostgreSQL in tests/pg-contracts.mjs.
    if (additive && res.status === 409) {
      const payload = await res.json();
      assert.match(String(payload?.error ?? ''), /_unavailable$/, `${detail}: 409 on SQLite must be a capability gate, got ${JSON.stringify(payload)}`);
      return;
    }
    assert.fail(`${detail}, got ${res.status}`);
  };
  for (const ep of adminEndpoints) {
    const path = fillPath(ep.path, ids);
    for (const [label, actor] of [
      ['customer', customer],
      ['driver', driver],
      ['pending-driver', pendingDriver],
      ['demoted-admin', demotedAdmin],
    ]) {
      const res = await fetch(`${base}${path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.token}` },
        ...(bodyFor(ep.method).body ? { body: '{}' } : {}),
      });
      await assertRefused(res, ep.additive, `${label} must be refused on ${ep.method} ${ep.path}`);
    }
    const blockedRes = await fetch(`${base}${path}`, {
      method: ep.method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${blockedUser.token}` },
      ...(bodyFor(ep.method).body ? { body: '{}' } : {}),
    });
    assert.ok([401, 403].includes(blockedRes.status), `blocked token refused on ${ep.method} ${ep.path}, got ${blockedRes.status}`);
  }

  // A blocked customer is refused on its own customer routes too, not only where its role already fails.
  const ordersBefore = db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
  for (const [method, path, body] of [['GET', '/orders'], ['POST', '/orders', { ...orderInput, quotedPrice: quote(defaultSettings, orderInput) }], ['POST', '/price', orderInput]]) {
    const res = await fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${blockedUser.token}` }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.ok([401, 403].includes(res.status), `blocked customer refused on ${method} ${path}, got ${res.status}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, ordersBefore, 'a blocked customer books nothing');

  // 3. Every driver-only route refuses customers; active-driver work routes refuse unapproved pending drivers.
  const driverOnly = [
    ...installed.endpoints.filter(e => e.roles === 'driver').map(e => ({ ...e, additive: false })),
    ...additions.modules.flatMap(m => m.endpoints).filter(e => e.path.startsWith('/api/driver/')).map(e => ({ ...e, additive: true })),
  ];
  for (const ep of driverOnly) {
    const path = fillPath(ep.path, ids);
    const custRes = await fetch(`${base}${path}`, {
      method: ep.method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer.token}` },
      ...(bodyFor(ep.method).body ? { body: '{}' } : {}),
    });
    await assertRefused(custRes, ep.additive, `customer must be refused on driver route ${ep.method} ${ep.path}`);
  }
  for (const [method, path] of [['GET', '/jobs'], ['POST', `/jobs/${order.id}/accept`], ['POST', '/location']]) {
    await call(path, { method, token: pendingDriver.token, ...(method === 'POST' ? { body: { latitude: 31.9, longitude: 35.2 } } : {}), expect: 403 });
  }

  // 4. Customer-only routes refuse drivers, and order-scoped routes isolate foreign customers and unassigned drivers.
  for (const ep of installed.endpoints.filter(e => e.roles === 'customer')) {
    const path = fillPath(ep.path, ids);
    const drvRes = await fetch(`${base}${path}`, {
      method: ep.method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${driver.token}` },
      ...(bodyFor(ep.method).body ? { body: '{}' } : {}),
    });
    assert.equal(drvRes.status, 403, `driver must receive 403 on customer route ${ep.method} ${ep.path}, got ${drvRes.status}`);
  }
  // Owner-only mutations (share links, recipient, return, offer choice, cancel) included: the order must not change.
  const orderState = () => db.prepare(`SELECT status, driver_id, share_token_hash, share_created_at, recipient_name, recipient_phone,
    return_requested_at, accepted_offer_revision, updated_at FROM orders WHERE id = ?`).get(order.id);
  const before = orderState();
  for (const [actorLabel, actor] of [['foreign-customer', foreignCustomer], ['unassigned-driver', spareDriver]]) {
    for (const [method, path, body] of [
      ['GET', `/orders/${order.id}`],
      ['GET', `/orders/${order.id}/live`],
      ['GET', `/orders/${order.id}/messages`],
      ['POST', `/orders/${order.id}/messages`, { body: 'probe' }],
      ['POST', `/orders/${order.id}/share`, {}],
      ['POST', `/orders/${order.id}/share/revoke`, {}],
      ['POST', `/orders/${order.id}/recipient`, { recipientName: 'Probe', recipientPhone: '0599810099' }],
      ['POST', `/orders/${order.id}/return-request`, {}],
      ['POST', `/orders/${order.id}/offers/${driver.user.id}/accept`, {}],
      ['POST', `/orders/${order.id}/cancel`, {}],
    ]) {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor.token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.ok([403, 404].includes(res.status), `${actorLabel} must not read/mutate foreign order via ${method} ${path}, got ${res.status}`);
    }
  }
  assert.deepEqual(orderState(), before, 'foreign probes leave the order, its share link and recipient untouched');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_messages WHERE order_id = ?').get(order.id).n, 0, 'no foreign message was stored');

  // 5. Phase 2 design-token guard: no raw hex literals in src/ outside the token files (src/ui.tsx palette, src/theme.ts
  // design system v2 roles) and documented chart/map-ground constants.
  const allowedHexFiles = new Set(['ui.tsx', 'theme.ts', 'map-page.tsx', 'map-page.native.tsx', 'app/admin/index.tsx', 'background-location.ts']);
  const srcFiles = readdirSync(new URL('src/', root), { recursive: true })
    .map(f => String(f).replaceAll('\\', '/'))
    .filter(f => /\.(ts|tsx)$/.test(f));
  const drifted = [];
  for (const rel of srcFiles) {
    if (allowedHexFiles.has(rel)) continue;
    const content = readFileSync(new URL(`src/${rel}`, root), 'utf8');
    const hits = content.match(/#[0-9a-fA-F]{3,8}\b/g);
    if (hits) drifted.push(`${rel}: ${hits.join(', ')}`);
  }
  assert.deepEqual(drifted, [], `Design-token colour drift found outside src/ui.tsx: ${drifted.join('; ')}`);

  console.log(`Authorization matrix (${adminEndpoints.length} admin, ${driverOnly.length} driver, cross-party order isolation, demotion) and token-drift checks passed`);
} finally {
  await shutdown();
}
