// PR-P0-F (Lock 2 Security & Privacy Hardening):
// Covers S-02 (complete deleteAccount scrub), S-03 (zero-PII deletion tombstone ledger), S-06 (custody role/status authz),
// S-07 (JSON depth/array DoS guard), S-08 (SSRF IP/DNS guard + redirect:error), S-09 (WebView/iframe/map+legal HTTP CSP),
// S-10 (Caddyfile header hygiene), S-11b (session idle check in native-push/presence), S-13 (LIKE escape, Entra hash,
// phone recovery limits, ops LIMIT), and S-14 (deep-link allowlist).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultSettings, quote } from '../src/model.ts';
import { isPublicIp, assertPublicHost } from '../server/domain/ssrf-guard.ts';
import { resolveSharedLink, LinkError } from '../server/domain/place-link.ts';
import { apiCaller } from './support/api.mjs';

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');

// 1. S-08: SSRF IPv4/IPv6/IMDS/v4-mapped IP filter + DNS lookup refusal before any socket opens.
for (const blocked of [
  '127.0.0.1', '127.255.255.254', '0.0.0.0', '10.0.0.1', '172.16.0.1', '172.31.255.255',
  '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255',
  '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
  '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:10.0.0.5', '::ffff:a9fe:a9fe',
]) {
  assert.equal(isPublicIp(blocked), false, `must block non-public IP ${blocked}`);
}
for (const ok of ['8.8.8.8', '1.1.1.1', '142.250.185.78', '2606:4700:4700::1111']) {
  assert.equal(isPublicIp(ok), true, `must allow global unicast IP ${ok}`);
}
let sentCalls = 0;
for (const badIp of ['127.0.0.1', '169.254.169.254', '10.0.0.5', '::1', '::ffff:169.254.169.254', 'fd00::1']) {
  await assert.rejects(
    () => resolveSharedLink('https://maps.app.goo.gl/abc123', {
      lookup: async () => [{ address: badIp }],
      send: async () => { sentCalls++; return new Response(null, { status: 302, headers: { location: 'https://www.google.com/maps/@31.9038,35.2034,17z' } }); },
    }),
    err => err instanceof LinkError && err.code === 'link_not_resolved',
    `DNS returning ${badIp} must be refused before send()`,
  );
}
assert.equal(sentCalls, 0, 'blocked SSRF DNS must never invoke outbound fetch');
await assertPublicHost('maps.app.goo.gl', async () => [{ address: '142.250.185.78' }]);

// Verify redirect: 'error' on outbound server fetches.
assert.match(read('../server/domain/place-search.ts'), /redirect:\s*'error'/);
const mainSrc = read('../server/main.ts');
assert.match(mainSrc, /email\/sending\/send[\s\S]{0,120}redirect:\s*'error'/);
assert.match(mainSrc, /\/route\/v1\/driving\/[\s\S]{0,160}redirect:\s*'error'/);

// 2. S-09, S-10, S-14, S-06, S-11b, S-13 static invariants.
const nativeMap = read('../src/map-page.native.tsx');
assert.doesNotMatch(nativeMap, /originWhitelist=\{\['\*'\]\}/, 'WebView must not wildcard originWhitelist');
for (const prop of ['allowFileAccess={false}', 'allowFileAccessFromFileURLs={false}', 'allowUniversalAccessFromFileURLs={false}',
  'mixedContentMode="never"', 'geolocationEnabled={false}', 'javaScriptCanOpenWindowsAutomatically={false}']) {
  assert.ok(nativeMap.includes(prop), `WebView missing ${prop}`);
}
assert.ok(nativeMap.includes('isAttributionUrl(r.url)'), 'WebView restricts Linking.openURL to verified attribution hosts');

const webMap = read('../src/map-page.tsx');
assert.ok(webMap.includes('event.origin === window.location.origin'), 'web iframe verifies postMessage origin');
assert.ok(webMap.includes('sandbox="allow-scripts allow-same-origin"'), 'web iframe sets sandbox');

const caddyLegacy = read('../infra/vm/Caddyfile');
const caddyIsrael = read('../infra/vm-israel/Caddyfile');
assert.ok(caddyLegacy.includes('request_header -X-Wind-Control'), 'legacy Caddyfile strips X-Wind-Control');
assert.ok(caddyIsrael.includes('request_header -X-Wind-Control'), 'Israel Caddyfile strips X-Wind-Control');
assert.ok(caddyIsrael.includes('Strict-Transport-Security "max-age=31536000; includeSubDomains"'), 'Israel Caddyfile /download/* sets HSTS');
assert.ok(caddyIsrael.includes('max_size 2MB'), 'Israel Caddyfile caps request bodies');
assert.ok(caddyIsrael.includes('Referrer-Policy "no-referrer"'), 'Israel Caddyfile /download/* sets Referrer-Policy');

const intentSrc = read('../src/app/+native-intent.ts');
assert.ok(intentSrc.includes('ALLOWED_DEEP_LINK') && intentSrc.includes('sanitizeIncomingPath'));
// Validate the exact regex from +native-intent.ts against safe & unsafe deep links.
const deepRegex = /const ALLOWED_DEEP_LINK = (\/[^;]+\/i);/.exec(intentSrc);
assert.ok(deepRegex, 'ALLOWED_DEEP_LINK regex found');
const allowRe = new RegExp(deepRegex[1].slice(1, -2), 'i');
assert.equal(allowRe.test('/'), true);
assert.equal(allowRe.test('/book?from=ramallah'), true);
assert.equal(allowRe.test(`/track/${'a'.repeat(64)}`), true);
assert.equal(allowRe.test('/order/123'), true);
assert.equal(allowRe.test('/admin/users'), false);
assert.equal(allowRe.test('/merchant/index'), false);
assert.equal(allowRe.test('/driver/index'), false);
assert.equal(allowRe.test('/track/not-hex'), false);

const scopeSrc = read('../server/domain/resource-scope.ts');
assert.match(scopeSrc, /if \(kind === 'collected' && !assignedDriver && !isAdmin\) this\.fail\(403, 'forbidden'\)/);
assert.match(scopeSrc, /kind === 'collected' \? \['assigned', 'at_pickup', 'in_transit'\]/);
assert.match(scopeSrc, /\['on_hold', 'returning', 'returned'\]/);

const opsSrc = read('../server/domain/ops.ts');
assert.match(opsSrc, /ORDER BY id DESC LIMIT 200/);
const presenceSrc = read('../server/domain/presence.ts');
assert.match(presenceSrc, /SESSION_IDLE_DAYS/);
assert.match(mainSrc, /sha\(idToken\)/, 'entra-attempt hashes full idToken');
assert.doesNotMatch(mainSrc, /idToken\.slice\(-24\)/, 'no trailing-24-char entra throttle bypass');
assert.match(mainSrc, /'\/api\/auth\/phone\/recovery\/verify':\s*20/, 'phone recovery verify endpoint is IP rate-limited');
assert.match(read('../server/domain/place-link.ts'), /pinnedHttpsRequest/, 'default resolveSharedLink pins validated DNS IP at connect time');

// 3. Live SQLite server integration tests (S-02, S-03, S-07, S-09 HTTP CSP, S-11b idle native-push, S-13e LIKE escape).
const dir = mkdtempSync(join(tmpdir(), 'wind-p0f-sec-'));
const ledgerPath = join(dir, 'deletion-ledger.jsonl');
process.env.DB_PATH = join(dir, 'sec.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_PUSH_SUBJECT = 'mailto:wind-p0f-suite@example.invalid';
process.env.WIND_DELETION_LEDGER_PATH = ledgerPath;
process.env.WIND_EXPO_PUSH_ENABLED = '1';
delete process.env.OSRM_URL;

const { shutdown, server, promote, db } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const call = apiCaller(() => `${origin}/api`);

try {
  // S-09: HTTP CSP & Permissions-Policy on legal pages and /map.html.
  const mapHtml = read('../public/map.html');
  const script = mapHtml.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g, '\n');
  const expectedHash = createHash('sha256').update(script).digest('base64');
  for (const path of ['/privacy', '/terms', '/account-deletion']) {
    const res = await fetch(`${origin}${path}`);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/, `${path} CSP`);
    assert.match(res.headers.get('permissions-policy') ?? '', /geolocation=\(\)/, `${path} disables geolocation`);
  }
  const apiRes = await fetch(`${origin}/api/markets`);
  assert.match(apiRes.headers.get('permissions-policy') ?? '', /geolocation=\(self\)/, 'app origin preserves geolocation=(self) for web pickup/driver');
  const mapRes = await fetch(`${origin}/map.html`);
  assert.equal(mapRes.status, 200);
  const mapCsp = mapRes.headers.get('content-security-policy') ?? '';
  assert.ok(mapCsp.includes(`'sha256-${expectedHash}'`), '/map.html HTTP CSP matches inline module SHA-256');
  assert.ok(mapCsp.includes("frame-ancestors 'self'"), '/map.html HTTP CSP enforces frame-ancestors self');
  assert.match(mapRes.headers.get('permissions-policy') ?? '', /geolocation=\(\)/, '/map.html disables geolocation');

  // S-07: top-level JSON array and deeply nested JSON object rejected 400 invalid_json (never 500 RangeError).
  const arrayRes = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[{"a":1}]',
  });
  assert.equal(arrayRes.status, 400);
  assert.equal((await arrayRes.json()).error, 'invalid_json');
  const deepJson = `${'{"a":'.repeat(60)}1${'}'.repeat(60)}`;
  const deepRes = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: deepJson,
  });
  assert.equal(deepRes.status, 400);
  assert.equal((await deepRes.json()).error, 'invalid_json');

  // Setup admin + customer + driver.
  await call('/auth/register', { body: { phone: '0599560001', name: 'Sec Admin', password: 'secret1' } });
  await promote('0599560001');
  const admin = await call('/auth/login', { body: { phone: '0599560001', password: 'secret1' } });
  const customer = await call('/auth/register', { body: { phone: '0599560002', name: 'Victim_Name', password: 'secret1' } });
  const other = await call('/auth/register', { body: { phone: '0599560003', name: 'OtherUser', password: 'secret1' } });

  // S-13e: LIKE wildcard escaping in GET /api/admin/users.
  const pctUsers = await call('/admin/users?q=%25%25', { token: admin.token });
  assert.equal(pctUsers.length, 0, 'literal %% must not match every user');
  const underscoreUsers = await call('/admin/users?q=Victim_Name', { token: admin.token });
  assert.equal(underscoreUsers.length, 1);
  assert.equal(underscoreUsers[0].id, customer.user.id);

  // S-11b: native-push rejects idle-expired session (created 10d ago, last_seen 31d ago).
  const otherHash = createHash('sha256').update(other.token).digest('hex');
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(Date.now() - 31 * 86_400_000, otherHash);
  await call('/push/native/register', {
    token: other.token,
    body: { expoPushToken: `ExponentPushToken[idle-${randomUUID().slice(0, 8)}]`, deviceId: randomUUID(), platform: 'android' },
    expect: 401,
  });

  // S-02 + S-03: complete account deletion scrubs orders.return_code, orders.exception_detail, pending place_suggestions PII, and writes zero-PII tombstone ledger.
  const parcel = { service: 'parcel', pickupCity: 'ramallah', dropoffCity: 'nablus', option: 'small', shared: false,
    pickupNote: 'Private Gate', dropoffNote: 'Private Door', contact: '0599560002', detail: 'Private Box' };
  const order = await call('/orders', { token: customer.token, body: { ...parcel, quotedPrice: quote(defaultSettings, parcel) } });
  await call(`/orders/${order.id}/cancel`, { token: customer.token, body: { requestId: randomUUID() } });
  db.prepare("UPDATE orders SET return_code = '4829', exception_detail = 'Call 0599560002 at back door' WHERE id = ?").run(order.id);
  db.prepare(`INSERT INTO place_suggestions (author_id, name_ar, name_en, city, note, dedupe_key, lat, lng, phone, website, hours, consent_at, consent_version, status, created_at, updated_at)
    VALUES (?, 'بيت لينا', 'Lina House', 'ramallah', 'Secret note', 'ramallah:lina-house', 31.9038, 35.2034, '0599560002', 'https://lina.example', '09:00-17:00', ?, 'v1', 'pending', ?, ?)`)
    .run(customer.user.id, Date.now(), Date.now(), Date.now());

  // Place-code shares have no route any more, but rows from earlier releases are still erased with the account.
  db.prepare(`INSERT INTO place_code_shares (token_hash, owner_user_id, place_code, city_id, lat, lng, entrance_role, label, expires_at, created_at)
    VALUES (?, ?, 'WD-RAM-507S-39WK', 'ramallah', 31.9038, 35.2034, 'gate', 'Rear entrance', ?, ?)`)
    .run('a'.repeat(64), customer.user.id, Date.now() + 86_400_000, Date.now());

  // Pre-create ledger with permissive mode 0o644 to verify deleteAccount tightens it to 0o600 on POSIX.
  writeFileSync(ledgerPath, '');
  // A private runner's umask can otherwise start the fixture at 0600 and mask a regression.
  if (process.platform !== 'win32') chmodSync(ledgerPath, 0o644);

  db.prepare(`INSERT INTO push_outbox (dedup_key, user_id, transport, destination, kind, occurred_at, expires_at, status)
    VALUES ('old-notice', ?, 'webpush', 'https://fcm.googleapis.com/fcm/send/their-phone', 'cash', 1, 2, 'delivered')`).run(customer.user.id);

  await call('/me/delete', { token: customer.token, body: { password: 'secret1' } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_outbox WHERE user_id = ?').get(customer.user.id).n, 0, 'push addresses erased on deletion');

  // A deleted captain's plate goes from the papers, and the next driver of that car can register it.
  const papers = plate => ({ plate, vehicleClass: 'car', validUntil: Date.now() + 7 * 86_400_000, evidenceRef: 'DOC-P0F-1', reason: 'Papers checked at the office',
    checks: ['driver_license', 'vehicle_registration', 'vehicle_inspection'].map(kind => ({ kind, outcome: 'approved', validFrom: Date.now() - 1000, expiresAt: Date.now() + 7 * 86_400_000 })) });
  const captains = [];
  for (const phone of ['0599560004', '0599560005']) {
    const captain = await call('/auth/register', { body: { phone, name: 'Captain', password: 'secret1', role: 'driver', vehicle: 'car' } });
    await call(`/admin/users/${captain.user.id}/approve`, { token: admin.token, body: {} });
    captains.push(captain);
  }
  await call(`/admin/driver-docs/${captains[0].user.id}`, { token: admin.token, body: papers('P0F-CAR-1') });
  await call(`/admin/driver-docs/${captains[1].user.id}`, { token: admin.token, body: papers('P0F-CAR-1'), expect: 409 });
  await call('/me/delete', { token: captains[0].token, body: { password: 'secret1' } });
  await call(`/admin/driver-docs/${captains[0].user.id}`, { token: admin.token, body: papers('P0F-CAR-9'), expect: 404 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM driver_doc_vehicles WHERE plate = 'P0F-CAR-1'").get().n, 0, 'plate erased on deletion');
  await call(`/admin/driver-docs/${captains[1].user.id}`, { token: admin.token, body: papers('P0F-CAR-1') });

  if (process.platform !== 'win32') {
    assert.equal(statSync(ledgerPath).mode & 0o777, 0o600, 'tombstone ledger tightened to 0600 even when pre-existing');
  }

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?').get(customer.user.id).n, 0, 'place-code shares erased on deletion');

  const scrubbedOrder = db.prepare('SELECT contact, return_code, exception_detail, pickup_note, dropoff_note FROM orders WHERE id = ?').get(order.id);
  assert.equal(scrubbedOrder.contact, '');
  assert.equal(scrubbedOrder.return_code, null, 'return_code scrubbed on deletion');
  assert.equal(scrubbedOrder.exception_detail, null, 'exception_detail scrubbed on deletion');

  const scrubbedSug = db.prepare('SELECT status, author_id, name_ar, name_en, phone, website, hours, note, lat, lng FROM place_suggestions').get();
  assert.equal(scrubbedSug.status, 'hidden');
  assert.equal(scrubbedSug.author_id, null);
  assert.equal(scrubbedSug.name_ar, '—');
  assert.equal(scrubbedSug.name_en, '');
  assert.equal(scrubbedSug.phone, '', 'pending place_suggestion phone scrubbed');
  assert.equal(scrubbedSug.website, '', 'pending place_suggestion website scrubbed');
  assert.equal(scrubbedSug.hours, '', 'pending place_suggestion hours scrubbed');
  assert.equal(scrubbedSug.note, '', 'pending place_suggestion note scrubbed');
  assert.equal(scrubbedSug.lat, 0, 'pending place_suggestion lat zeroed');
  assert.equal(scrubbedSug.lng, 0, 'pending place_suggestion lng zeroed');

  const ledgerLines = readFileSync(ledgerPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(ledgerLines.length, 2);

  // A backup from before the deletions brings everything back. restore.sh marks the copy, and the API erases again before it listens.
  const data = join(dir, 'restored'); mkdirSync(data);
  const copy = join(data, 'wind.db');
  db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  const old = new DatabaseSync(copy);
  old.prepare("UPDATE users SET phone = ?, status = 'active' WHERE id = ?").run('0599560002', customer.user.id);
  old.prepare("UPDATE driver_doc_vehicles SET plate = 'P0F-OLD' WHERE id = (SELECT vehicle_id FROM driver_doc_eligibility WHERE driver_id = ?)").run(captains[0].user.id);
  old.prepare(`INSERT INTO merchants (id, owner_user_id, name, category, city, lat, lng, phone, status, min_order_agorot, delivery_fee_agorot, service_fee_agorot, commission_bps, prep_minutes, licence_no, licence_expires_at, created_at, updated_at)
    VALUES (1, ?, 'Old Shop', 'grocery', 'ramallah', 31.9, 35.2, '0599560002', 'active', 0, 0, 0, 0, 20, 'TL-1', 9, 1, 1)`).run(customer.user.id);
  old.prepare(`INSERT INTO shop_orders (order_id, merchant_id, accept_deadline, goods_estimate_agorot, goods_cap_agorot, delivery_fee_agorot, service_fee_agorot, agree_limit, pickup_code)
    VALUES (?, 1, 1, 1, 1, 0, 0, 0, '1234')`).run(order.id);
  old.prepare("UPDATE orders SET pickup_contact = '0599560002', contact = '0599560002', recipient_phone = '0599560002', pickup_note = 'Private Gate', pickup_lat = 31.9 WHERE id = ?").run(order.id);
  // An account deleted by a release that kept no ledger.
  old.prepare("INSERT INTO users (id, phone, name, password, role, status, created_at) VALUES (900, 'deleted-900', '—', '', 'customer', 'blocked', 1)").run();
  old.close();
  // The ledger also holds deletions by other people who had a living customer's id, before and after them.
  appendFileSync(ledgerPath, `\n${[2, 9e15].map(at => JSON.stringify({ schemaVersion: 2, userId: other.user.id, createdAt: at - 1, reason: 'self', deletedAt: at })).join('\n')}`);
  // From here the API finds the ledger where production keeps it: beside the database.
  const liveLedger = join(data, 'deletions.jsonl');
  copyFileSync(ledgerPath, liveLedger);
  const restore = read('../infra/vm-israel/restore.sh');
  const emailJs = /EMAIL_RECORDS_JS='([\s\S]*?)'\n/.exec(restore)[1];
  const staging = /STAGED=\$\([^\n]*-e "\n([\s\S]*?)\n" 8<&-\)/.exec(restore)[1].replaceAll('\\"', '"').replace('$EMAIL_RECORDS_JS', () => emailJs);
  execFileSync(process.execPath, ['-e', staging], { env: { ...process.env, DB: copy, EXPECTED_SCHEMA: '3' } });
  const boot = () => new Promise((done, fail) => {
    const api = spawn(process.execPath, ['server/main.ts'], { cwd: new URL('../', import.meta.url), env: { PATH: process.env.PATH, HOME: process.env.HOME,
      NODE_ENV: 'production', DB_PATH: copy, PORT: '0', HOST: '127.0.0.1', TZ: 'Asia/Hebron', WIND_ENABLED_SERVICES: 'parcel', WIND_DRIVER_PRESENCE: 'off',
      WIND_IDENTITY_MODE: 'self-service', SUPPORT_CONTACT: '+972597127547', WIND_TRUST_PROXY: '1', WIND_PUSH_SUBJECT: 'https://wind.example.invalid' } });
    let out = '';
    const timer = setTimeout(() => { api.kill('SIGKILL'); fail(Error(`API did not start: ${out}`)); }, 40_000);
    const seen = chunk => { out += chunk; if (out.includes('Wind API on')) api.kill('SIGTERM'); };
    api.stdout.on('data', seen); api.stderr.on('data', seen);
    api.on('exit', () => { clearTimeout(timer); if (out.includes('Wind API on')) done(out); else fail(Error(out)); });
  });
  assert.match(await boot(), /Restored backup: 1 deleted accounts erased again/);
  const restored = new DatabaseSync(copy, { readOnly: true });
  const phoneOf = id => restored.prepare('SELECT phone FROM users WHERE id = ?').get(id).phone;
  assert.equal(phoneOf(customer.user.id), `deleted-${customer.user.id}`);
  assert.doesNotMatch(phoneOf(other.user.id), /^deleted-/, 'a reused id is not erased for its previous holder');
  assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM driver_doc_vehicles WHERE plate = 'P0F-OLD'").get().n, 0);
  assert.deepEqual({ ...restored.prepare('SELECT status, phone, licence_no FROM merchants WHERE id = 1').get() }, { status: 'paused', phone: null, licence_no: '—' });
  assert.deepEqual({ ...restored.prepare('SELECT pickup_contact, contact, recipient_phone, pickup_note, pickup_lat FROM orders WHERE id = ?').get(order.id) },
    { pickup_contact: '', contact: '', recipient_phone: null, pickup_note: '', pickup_lat: null });
  assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM push_outbox').get().n, 0);
  assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'deletion_replay'").get().n, 0);
  restored.close();
  const recorded = () => readFileSync(liveLedger, 'utf8').split('\n').filter(line => line.includes('"userId":900')).map(line => JSON.parse(line).reason);
  assert.deepEqual(recorded(), ['recorded_later']);
  assert.doesNotMatch(await boot(), /erased again/, 'an ordinary start replays nothing');
  assert.deepEqual(recorded(), ['recorded_later'], 'and records nothing twice');
  // A corrupt trailing line stops a restored backup (fail closed) and leaves deletion_replay intact.
  const validLedger = readFileSync(liveLedger, 'utf8');
  writeFileSync(liveLedger, `${validLedger}\n{"schemaVersion":2,"us`);
  const markedCorrupt = new DatabaseSync(copy);
  markedCorrupt.exec('CREATE TABLE deletion_replay (id INTEGER)');
  markedCorrupt.close();
  await assert.rejects(boot());
  const stillMarked = new DatabaseSync(copy, { readOnly: true });
  assert.equal(stillMarked.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'deletion_replay'").get().n, 1);
  stillMarked.close();
  const clearMarked = new DatabaseSync(copy);
  clearMarked.exec('DROP TABLE deletion_replay');
  clearMarked.close();
  writeFileSync(liveLedger, validLedger);
  // An unreadable ledger never stops an ordinary start, and always stops a restored one.
  rmSync(liveLedger); mkdirSync(liveLedger);
  await boot();
  const marked = new DatabaseSync(copy);
  marked.exec('CREATE TABLE deletion_replay (id INTEGER)');
  marked.close();
  await assert.rejects(boot());

  // A link in place of the ledger is refused, the file it leads to is untouched, and the account stays.
  if (process.platform !== 'win32') {
    const linked = await call('/auth/register', { body: { phone: '0599560007', name: 'Linked', password: 'secret1' } });
    const kept = join(dir, 'kept-ledger'), target = join(dir, 'target');
    renameSync(ledgerPath, kept); writeFileSync(target, 'untouched');
    chmodSync(target, 0o644);
    for (const link of [symlinkSync, linkSync]) {
      link(target, ledgerPath);
      await call('/me/delete', { token: linked.token, body: { password: 'secret1' }, expect: 500 });
      rmSync(ledgerPath);
    }
    assert.equal(readFileSync(target, 'utf8'), 'untouched');
    assert.equal(statSync(target).mode & 0o777, 0o644);
    assert.equal((await call('/me', { token: linked.token })).user.id, linked.user.id);
    renameSync(kept, ledgerPath);
  }

  // A deletion that fails at the commit is taken back in the ledger, so no later restore erases the account.
  const stays = await call('/auth/register', { body: { phone: '0599560006', name: 'Stays', password: 'secret1' } });
  db.exec(`CREATE TABLE commit_fails (id INTEGER REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER commit_fails_now AFTER DELETE ON sessions WHEN OLD.user_id = ${stays.user.id} BEGIN INSERT INTO commit_fails VALUES (-1); END;`);
  await call('/me/delete', { token: stays.token, body: { password: 'secret1' }, expect: 500 });
  db.exec('DROP TRIGGER commit_fails_now; DROP TABLE commit_fails');
  assert.equal((await call('/me', { token: stays.token })).user.id, stays.user.id);
  assert.deepEqual(readFileSync(ledgerPath, 'utf8').split('\n').filter(line => line.includes(`"userId":${stays.user.id},`)).map(line => JSON.parse(line).reason), ['self', 'not_deleted']);
  assert.equal(ledgerLines[0].userId, customer.user.id);
  assert.equal(ledgerLines[0].reason, 'self');
  assert.ok(!JSON.stringify(ledgerLines[0]).includes('0599'), 'tombstone ledger contains zero phone PII');

  console.log('security-privacy-p0f: ok (S-02/S-03/S-06/S-07/S-08/S-09/S-10/S-11b/S-13/S-14 verified)');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
