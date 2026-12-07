// PostgreSQL proof for runtime place withdrawals: real atomic transaction rollback on audit failure + zero-cache live propagation.
import { connect, freshPostgres, selectRuntime } from './pg-support.mjs';
const pg = await freshPostgres('places');
await pg.database.close();
selectRuntime(pg.schema);

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { city } from '../src/model.ts';
import { apiCaller } from './support/api.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-pg-place-withdraw-'));
process.env.DB_PATH = join(dir, 'unused.db');
process.env.WIND_ENABLED_SERVICES = 'parcel';
delete process.env.WIND_CONTACT_VERIFICATION_REQUIRED;
delete process.env.WIND_IDENTITY_MODE;

const { shutdown, server, promote } = await import('../server/main.ts');
await new Promise(resolve => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = apiCaller(() => base);
const inspect = connect(pg.schema);

try {
  const ramallah = city('ramallah');
  const nearRam = `${ramallah.latitude},${ramallah.longitude}`;
  const customer = await call('/auth/register', { body: { phone: '0599720001', name: 'Nour', password: 'secret1' } });
  await call('/auth/register', { body: { phone: '0599720002', name: 'Admin', password: 'secret1' } });
  await promote('0599720002');
  const admin = (await call('/auth/login', { body: { phone: '0599720002', password: 'secret1' } })).token;

  let target = null;
  for (const q of ['مستشفى', 'فندق', 'صيدلية', 'مطعم', 'بنك']) {
    const hits = (await call(`/places/suggest?q=${encodeURIComponent(q)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits;
    target = hits.find(h => h.phone && h.placeKey);
    if (target) break;
  }
  assert.ok(target, 'found an OSM place with phone and placeKey in Ramallah on PG');

  // 1. Atomic PostgreSQL rollback when place_withdrawal_audit insert fails inside the same transaction.
  await inspect.run(`CREATE OR REPLACE FUNCTION fail_withdrawal_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action = 'withdraw' THEN RAISE EXCEPTION 'simulated audit write failure'; END IF;
      RETURN NEW;
    END;
    $$`);
  await inspect.run(`CREATE TRIGGER trg_fail_withdrawal_audit_test
    BEFORE INSERT ON place_withdrawal_audit
    FOR EACH ROW EXECUTE FUNCTION fail_withdrawal_audit_test()`);
  await call('/admin/place-withdrawals', {
    token: admin,
    body: { targetKey: 'osm:n777777', name: 'Rollback Pharmacy', latitude: ramallah.latitude, longitude: ramallah.longitude, scope: 'phone', reason: 'Verify PG transaction rollback' },
    expect: 500,
  });
  const orphaned = await inspect.one("SELECT COUNT(*)::int AS n FROM place_withdrawals WHERE target_key = 'osm:n777777'");
  assert.equal(orphaned.n, 0, 'failed PostgreSQL audit insert rolls back the place_withdrawals row atomically');
  await inspect.run('DROP TRIGGER trg_fail_withdrawal_audit_test ON place_withdrawal_audit');
  await inspect.run('DROP FUNCTION fail_withdrawal_audit_test()');

  // 2. Live multi-connection propagation (no process-local TTL cache): an out-of-band PG insert/update takes effect immediately.
  const now = Date.now();
  await inspect.run(
    `INSERT INTO place_withdrawals (target_key, folded_name, lat, lng, scope, status, reason, created_by, created_at, updated_at)
     VALUES (?, '', ?, ?, 'phone', 'active', 'Out-of-band worker write', NULL, ?, ?)`,
    target.placeKey, target.latitude, target.longitude, now, now,
  );
  const afterDirect = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits
    .find(h => h.placeKey === target.placeKey);
  assert.ok(afterDirect, 'place remains searchable on phone-only out-of-band withdrawal');
  assert.equal(afterDirect.phone, undefined, 'out-of-band PG withdrawal takes effect immediately with zero cache lag');

  await inspect.run(`UPDATE place_withdrawals SET status = 'restored', restored_at = ?, updated_at = ? WHERE target_key = ?`, now + 1, now + 1, target.placeKey);
  const afterDirectRestore = (await call(`/places/suggest?q=${encodeURIComponent(target.name)}&lang=ar&near=${nearRam}`, { token: customer.token })).hits
    .find(h => h.placeKey === target.placeKey);
  assert.equal(afterDirectRestore.phone, target.phone, 'out-of-band PG restore takes effect immediately with zero cache lag');

  console.log('pg place withdrawals: ok');
} finally {
  await inspect.close();
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
