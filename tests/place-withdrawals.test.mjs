// Durable runtime place withdrawals (tombstones) and tokenized approved-suggestion matching.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { city } from '../src/model.ts';
import { withdrawalMatches } from '../server/domain/place-withdrawals.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-place-withdraw-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
delete process.env.WIND_CONTACT_VERIFICATION_REQUIRED;
delete process.env.WIND_IDENTITY_MODE;
const { shutdown, server, db, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);

try {
  const ramallah = city('ramallah');
  const tulkarm = city('tulkarm');
  const customer = await call('/auth/register', { body: { phone: '0599710001', name: 'Nour', password: 'secret1' } });
  const driver = await call('/auth/register', { body: { phone: '0599710002', name: 'Yousef', password: 'secret1', role: 'driver', vehicle: 'car' } });
  await call('/auth/register', { body: { phone: '0599710003', name: 'Admin', password: 'secret1' } });
  await promote('0599710003');
  const admin = (await call('/auth/login', { body: { phone: '0599710003', password: 'secret1' } })).token;
  const nearRam = `${ramallah.latitude},${ramallah.longitude}`;

  // Admin-only boundaries and input validation.
  await call('/admin/place-withdrawals', { token: customer.token, expect: 403 });
  await call('/admin/place-withdrawals', { token: driver.token, expect: 403 });
  await call('/admin/place-withdrawals', { token: customer.token, body: { targetKey: 'osm:n1', scope: 'phone', reason: 'Operator request' }, expect: 403 });
  for (const bad of [
    { targetKey: 'osm:n1', name: 'Test Place', latitude: 31.9, longitude: 35.2, scope: 'invalid', reason: 'Operator request' },
    { targetKey: 'osm:n1', name: 'Test Place', latitude: 31.9, longitude: 35.2, scope: 'phone', reason: 'no' },
    { targetKey: 'osm:n1', name: 'Test Place', latitude: 31.9, longitude: 35.2, scope: 'phone', reason: 'Call 0599123456 instead' },
    { targetKey: 'osm:n1', scope: 'phone', reason: 'Missing name and coordinates' },
    { scope: 'phone', reason: 'Missing target key and coordinates' },
  ]) {
    assert.equal((await call('/admin/place-withdrawals', { token: admin, body: bad, expect: 400 })).error, 'invalid_input');
  }

  // Pick a real OSM place with a phone in Ramallah.
  let target = null;
  for (const q of ['مستشفى', 'فندق', 'صيدلية', 'مطعم', 'بنك']) {
    const hits = (await call(`/places/suggest?q=${encodeURIComponent(q)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits;
    target = hits.find(h => h.phone && h.placeKey);
    if (target) break;
  }
  assert.ok(target, 'found an OSM place with phone and placeKey in Ramallah');
  assert.match(target.placeKey, /^osm:[nw]\d+$/, 'shipped v2 archive emits real OSM element placeKeys');
  assert.equal(target.source, 'osm');
  assert.equal(target.contactStatus, 'source_only');

  // 1. Field-level phone withdrawal strips phone across /suggest and /reverse while keeping the place searchable.
  const phoneW = await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: target.placeKey, name: target.name, latitude: target.latitude, longitude: target.longitude, scope: 'phone', reason: 'Operator reported stale phone' },
  });
  assert.equal(phoneW.duplicate, false);
  assert.equal(phoneW.withdrawal.status, 'active');
  const dupPhoneW = await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: target.placeKey, name: target.name, latitude: target.latitude, longitude: target.longitude, scope: 'phone', reason: 'Duplicate request' },
  });
  assert.equal(dupPhoneW.duplicate, true);
  assert.equal(dupPhoneW.withdrawal.id, phoneW.withdrawal.id);

  const afterPhone = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits
    .find(h => h.placeKey === target.placeKey);
  assert.ok(afterPhone, 'place remains searchable when only phone is withdrawn');
  assert.equal(afterPhone.phone, undefined, 'withdrawn phone is stripped from /suggest');

  const reverseAfterPhone = await call(`/places/reverse?at=${target.latitude},${target.longitude}&lang=ar`, { token: customer.token });
  assert.equal(reverseAfterPhone.phone, undefined, 'withdrawn phone is stripped from /reverse');

  // 2. Full record withdrawal hides the place from /suggest, /nearby, and /reverse (in both AR and EN).
  const recW = await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: target.placeKey, name: target.name, latitude: target.latitude, longitude: target.longitude, scope: 'record', reason: 'Closed and relocated permanently' },
  });
  assert.equal(recW.duplicate, false);

  const afterRecordAr = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits;
  assert.ok(!afterRecordAr.some(h => h.placeKey === target.placeKey), 'withdrawn record disappears from Arabic /suggest');
  const afterRecordEn = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=en&near=${nearRam}`, { token: customer.token })).hits;
  assert.ok(!afterRecordEn.some(h => h.placeKey === target.placeKey), 'withdrawn record disappears from English /suggest');
  const nearbyAfterRecord = (await call(`/places/nearby?near=${target.latitude},${target.longitude}&lang=ar`, { token: customer.token })).hits;
  assert.ok(!nearbyAfterRecord.some(h => h.placeKey === target.placeKey), 'withdrawn record disappears from /nearby');
  const reverseAfterRecord = await call(`/places/reverse?at=${target.latitude},${target.longitude}&lang=ar`, { token: customer.token });
  assert.notEqual(reverseAfterRecord.placeKey, target.placeKey, 'withdrawn record does not name /reverse');

  // 3. Restoring both withdrawals brings the place and phone back immediately and writes audit rows.
  const restoredRec = await call(`/admin/place-withdrawals/${recW.withdrawal.id}/restore`, { token: admin, body: { reason: 'Operator confirmed reopened' } });
  assert.equal(restoredRec.withdrawal.status, 'restored');
  await call(`/admin/place-withdrawals/${phoneW.withdrawal.id}/restore`, { token: admin, body: { reason: 'Operator confirmed phone active' } });

  const afterRestore = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits
    .find(h => h.placeKey === target.placeKey);
  assert.ok(afterRestore, 'restored record reappears in /suggest');
  assert.equal(afterRestore.phone, target.phone, 'restored phone reappears in /suggest');

  const auditActions = db.prepare('SELECT action FROM place_withdrawal_audit WHERE withdrawal_id = ? ORDER BY id').all(recW.withdrawal.id).map(r => r.action);
  assert.deepEqual(auditActions, ['withdraw', 'restore']);

  // 4. Atomic rollback on audit insert failure.
  db.exec(`CREATE TRIGGER test_withdrawal_audit_fail BEFORE INSERT ON place_withdrawal_audit
    WHEN NEW.action = 'withdraw' BEGIN SELECT RAISE(ABORT, 'audit fail'); END`);
  await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: 'osm:n999999', name: 'Test Pharmacy', latitude: ramallah.latitude, longitude: ramallah.longitude, scope: 'contacts', reason: 'Should roll back cleanly' },
    expect: 500,
  });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM place_withdrawals WHERE target_key = 'osm:n999999'").get().n, 0);
  db.exec('DROP TRIGGER test_withdrawal_audit_fail');

  // 5. Tokenized Arabic search & verified_public provenance on approved place_suggestions.
  const spot = { latitude: tulkarm.latitude + 0.0012, longitude: tulkarm.longitude + 0.0012 };
  const suggested = await call('/me/place-suggestions', {
    token: customer.token,
    body: { city: 'tulkarm', ...spot, nameAr: 'مخبز الأمل الحديث', nameEn: 'Al-Amal Modern Bakery', phone: '09 267 4321', hours: '07:00-21:00', consent: true },
  });
  await call(`/admin/place-suggestions/${suggested.suggestion.id}/approve`, { token: admin, body: {} });
  // Query omits ال and drops middle word -> tokenized matching finds it where raw substring .includes() failed!
  const tokenHits = (await call(`/places/suggest?q=${encodeURIComponent('مخبز امل حديث')}&lang=ar&near=${spot.latitude},${spot.longitude}`, { token: customer.token })).hits;
  const approvedHit = tokenHits.find(h => h.name === 'مخبز الأمل الحديث');
  assert.ok(approvedHit, 'tokenized Arabic search finds approved suggestion without exact substring');
  assert.equal(approvedHit.source, 'wind_verified');
  assert.equal(approvedHit.contactStatus, 'verified_public');
  assert.equal(approvedHit.phone, '09 267 4321');

  // 6. Cross-source protection: an osm:* withdrawal with name + coordinates also strips phone on a same-site approved suggestion.
  const crossW = await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: 'osm:n888001', name: 'مخبز الأمل الحديث', latitude: spot.latitude, longitude: spot.longitude, scope: 'phone', reason: 'Operator withdrew stale phone' },
  });
  const afterCross = (await call(`/places/suggest?q=${encodeURIComponent('مخبز امل حديث')}&lang=ar&near=${spot.latitude},${spot.longitude}`, { token: customer.token })).hits
    .find(h => h.name === 'مخبز الأمل الحديث');
  assert.ok(afterCross, 'approved suggestion stays visible on phone-only cross-source withdrawal');
  assert.equal(afterCross.phone, undefined, 'osm:* withdrawal blocks phone on same-site approved suggestion');
  await call(`/admin/place-withdrawals/${crossW.withdrawal.id}/restore`, { token: admin, body: { reason: 'Operator restored verified phone' } });
  const restoredCross = (await call(`/places/suggest?q=${encodeURIComponent('مخبز امل حديث')}&lang=ar&near=${spot.latitude},${spot.longitude}`, { token: customer.token })).hits
    .find(h => h.name === 'مخبز الأمل الحديث');
  assert.equal(restoredCross.phone, '09 267 4321', 'restored cross-source withdrawal immediately brings phone back');

  // 7. Distinct OSM IDs never suppress each other by proximity; cross-source fallback stays strictly within 30 m.
  const osmRule = { targetKey: 'osm:n10', foldedName: 'صيدليه النور', latitude: 31.9031, longitude: 35.2031 };
  assert.equal(withdrawalMatches(osmRule, { placeKey: 'osm:n10', name: 'صيدلية النور', latitude: 31.9031, longitude: 35.2031 }), true);
  assert.equal(withdrawalMatches(osmRule, { placeKey: 'osm:n11', name: 'صيدلية النور', latitude: 31.90311, longitude: 35.20311 }), false,
    'distinct osm:* elements within 30 m must not suppress each other');
  assert.equal(withdrawalMatches(osmRule, { placeKey: 'approved:5', name: 'صيدلية النور', latitude: 31.9032, longitude: 35.2031 }), true,
    'cross-source same-name hit within ~11 m (<= 30 m) is suppressed');
  assert.equal(withdrawalMatches(osmRule, { placeKey: 'approved:6', name: 'صيدلية النور', latitude: 31.9036, longitude: 35.2031 }), false,
    'cross-source same-name branch ~55 m away (> 30 m) is not suppressed');

  // 8. Legacy pre-diacritic-folding withdrawals (coord:* targetKey and foldedName) still match newly folded hits.
  const legacyCoordRule = { targetKey: 'coord:food:café:31.9038,35.2034', foldedName: 'café', latitude: 31.9038, longitude: 35.2034 };
  assert.equal(withdrawalMatches(legacyCoordRule, { placeKey: 'coord:food:cafe:31.9038,35.2034', name: 'Cafe', latitude: 31.9038, longitude: 35.2034 }), true,
    'legacy coord:* targetKey with diacritics matches newly folded coord:* placeKey');
  assert.equal(withdrawalMatches(legacyCoordRule, { placeKey: 'coord:food:cafe:31.9038,35.2034', name: 'Café', latitude: 31.9038, longitude: 35.2034 }), true,
    'legacy coord:* targetKey matches hit with accented display name');
  const legacyOsmRule = { targetKey: 'osm:n42', foldedName: 'café', latitude: 31.9038, longitude: 35.2034 };
  assert.equal(withdrawalMatches(legacyOsmRule, { placeKey: 'approved:9', name: 'Cafe', latitude: 31.90385, longitude: 35.2034 }), true,
    'legacy foldedName with diacritics matches cross-source hit within 30 m');
  assert.equal(withdrawalMatches(legacyOsmRule, { placeKey: 'approved:10', name: 'Cafe', latitude: 31.9045, longitude: 35.2034 }), false,
    'legacy foldedName still respects 30 m proximity boundary');
  assert.equal(withdrawalMatches(legacyOsmRule, { placeKey: 'osm:n43', name: 'Cafe', latitude: 31.9038, longitude: 35.2034 }), false,
    'distinct osm:* elements still never suppress each other even after diacritic folding');

  console.log('place withdrawals: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
