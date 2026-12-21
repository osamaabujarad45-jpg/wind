// Phase 23 (L1): Wind Place Codes — <=4m precision, GF(32) single-error & transposition detection,
// Crockford normalization, revocable expiring share tokens, zero-PII guard, and account-deletion erasure.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crowKm, serviceCities } from '../src/model.ts';
import { decodePlaceCode, encodePlaceCode, isValidPlaceCode, normalizePlaceCode, PLACE_CODE_PRECISION_METERS } from '../src/place-code.ts';
import { apiCaller } from './support/api.mjs';

// 1. Round-trip precision <= 4m across every served West Bank city and offset entrance pins.
for (const city of serviceCities) {
  const offsets = [
    { latitude: city.latitude, longitude: city.longitude },
    { latitude: city.latitude + 0.004123, longitude: city.longitude - 0.002917 },
    { latitude: city.latitude - 0.001777, longitude: city.longitude + 0.003333 },
  ];
  for (const pt of offsets) {
    const code = encodePlaceCode(pt, city.id);
    assert.match(code, /^WD-[A-Z]{3}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/, `valid code format for ${city.id}`);
    const decoded = decodePlaceCode(code);
    assert.ok(decoded, `decodes ${code}`);
    assert.equal(decoded.cityId, city.id, `city prefix preserved for ${city.id}`);
    assert.equal(decoded.precisionMeters, PLACE_CODE_PRECISION_METERS);
    const errorMeters = crowKm(pt, decoded.point) * 1000;
    assert.ok(errorMeters <= 4, `${city.id} precision ${errorMeters.toFixed(2)}m must be <= 4m`);
  }
}

// 2. Crockford normalization (lowercase, spaces, lookalikes O->0, I/L->1) decodes identically.
const sample = encodePlaceCode({ latitude: 31.903812, longitude: 35.203419 }, 'ramallah');
const normalized = normalizePlaceCode(`  ${sample.toLowerCase().replace(/-/g, ' ')}  `);
assert.equal(normalized, sample);
assert.ok(isValidPlaceCode(sample.replace(/-/g, '')));
assert.ok(isValidPlaceCode(sample.replace(/0/g, 'O').replace(/1/g, 'l')));

// 3. GF(32) checksum catches 100% of single-character substitutions and ALL adjacent transpositions (including payload<->checksum).
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
for (const pt of [
  { latitude: 31.903812, longitude: 35.203419 },
  { latitude: 32.2211, longitude: 35.2544 },
  { latitude: 31.5326, longitude: 35.0998 },
]) {
  const code = encodePlaceCode(pt);
  const bare = code.replace(/-/g, '');
  for (let pos = 5; pos < bare.length; pos++) {
    const orig = bare[pos];
    for (const alt of alphabet) {
      if (alt === orig) continue;
      const mutated = bare.slice(0, pos) + alt + bare.slice(pos + 1);
      assert.equal(isValidPlaceCode(mutated), false, `single-char mutation at ${pos} (${orig}->${alt}) must fail`);
    }
  }
  for (let pos = 5; pos < bare.length - 1; pos++) {
    if (bare[pos] === bare[pos + 1]) continue;
    const swapped = bare.slice(0, pos) + bare[pos + 1] + bare[pos] + bare.slice(pos + 2);
    assert.equal(isValidPlaceCode(swapped), false, `adjacent swap at ${pos} (${bare[pos]}<->${bare[pos + 1]}) must fail`);
  }
}

// 4. Out-of-bounds coordinates are rejected cleanly.
assert.throws(() => encodePlaceCode({ latitude: 51.5074, longitude: -0.1278 }), /point_outside_place_code_bounds/);

// 5. Live SQLite API test: create -> resolve code -> resolve shareToken -> zero-PII guard -> revoke -> 404.
const dir = mkdtempSync(join(tmpdir(), 'wind-place-codes-'));
process.env.DB_PATH = join(dir, 'place-codes.db');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
const { server, db, shutdown } = await import('../server/main.ts');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const call = apiCaller(() => `http://127.0.0.1:${port}/api`);
const raw = async (method, path, { token, body } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

try {
  // Anonymous refused (401).
  assert.equal((await raw('POST', '/place-codes', { body: { latitude: 31.9038, longitude: 35.2034 } })).status, 401);
  assert.equal((await raw('GET', `/place-codes/${sample}`)).status, 401);

  const owner = await call('/auth/register', { body: { phone: '0599441101', name: 'Owner One', email: 'pc1@example.test', password: 'Password_123', consent: true } });
  const other = await call('/auth/register', { body: { phone: '0599441102', name: 'Other Two', email: 'pc2@example.test', password: 'Password_123', consent: true } });

  // Zero-PII phone guard on label.
  const piiRes = await raw('POST', '/place-codes', { token: owner.token, body: { latitude: 31.9038, longitude: 35.2034, label: 'Call 0599123456 at gate' } });
  assert.equal(piiRes.status, 400);
  assert.equal(piiRes.data.error, 'pii_not_allowed');

  // Outside service area rejected.
  const outsideRes = await raw('POST', '/place-codes', { token: owner.token, body: { latitude: 33.2, longitude: 35.5 } });
  assert.equal(outsideRes.status, 400);
  assert.equal(outsideRes.data.error, 'outside_service_area');

  // Valid creation returns deterministic code + revocable capability token.
  const created = await call('/place-codes', { token: owner.token, body: { latitude: 31.903812, longitude: 35.203419, entranceRole: 'gate', label: 'Blue steel gate', ttlHours: 24 } });
  assert.equal(created.code, sample);
  assert.equal(created.cityId, 'ramallah');
  assert.equal(created.entranceRole, 'gate');
  assert.match(created.shareToken, /^[a-f0-9]{48}$/);

  // Resolve deterministic code (shared=false, <=4m grid center).
  const byCode = await call(`/place-codes/${created.code}`, { token: other.token });
  assert.equal(byCode.shared, false);
  assert.equal(byCode.code, created.code);
  assert.ok(crowKm({ latitude: 31.903812, longitude: 35.203419 }, byCode.point) * 1000 <= 4);

  // Resolve capability token (shared=true, exact pin + entranceRole + label).
  const byToken = await call(`/place-codes/${created.shareToken}`, { token: other.token });
  assert.equal(byToken.shared, true);
  assert.equal(byToken.point.latitude, 31.903812);
  assert.equal(byToken.point.longitude, 35.203419);
  assert.equal(byToken.entranceRole, 'gate');
  assert.equal(byToken.label, 'Blue steel gate');

  // Non-owner cannot revoke another user's share token.
  const nonOwnerRevoke = await raw('POST', '/place-codes/revoke', { token: other.token, body: { shareToken: created.shareToken } });
  assert.equal(nonOwnerRevoke.status, 404);

  // Owner revokes -> token immediately stops resolving (404).
  const revoked = await call('/place-codes/revoke', { token: owner.token, body: { shareToken: created.shareToken } });
  assert.equal(revoked.revoked, true);
  assert.equal((await raw('GET', `/place-codes/${created.shareToken}`, { token: other.token })).status, 404);

  // Account deletion wipes any remaining active place_code_shares rows for that user.
  const second = await call('/place-codes', { token: owner.token, body: { latitude: 31.904, longitude: 35.204, label: 'Rear entrance' } });
  await call('/me/delete', { token: owner.token, body: { password: 'Password_123' } });
  assert.equal((await raw('GET', `/place-codes/${second.shareToken}`, { token: other.token })).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM place_code_shares WHERE owner_user_id = ?').get(owner.user.id).n, 0);

  // Confirm SQLite PRAGMA user_version remains 3 for rollback compatibility.
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}

console.log('place-codes-w3: ok');
