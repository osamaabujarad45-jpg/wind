// PostgreSQL W1B-1 contract.  The persistence runner supplies the isolated
// database and runs this file serially with the other PG suites.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshPostgres, selectRuntime } from './pg-support.mjs';

const migration = readFileSync(new URL('../server/db/postgres-merchant-ops.sql', import.meta.url), 'utf8');
const target = await freshPostgres('merchant_w1b');
selectRuntime(target.schema);
try {
  const { database, schema } = target;
  const columns = async table => new Set((await database.all(`SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?`, schema, table)).map(row => row.column_name));
  for (const [table, expected] of [
    ['merchant_items', ['deleted_at', 'unavailable_until']],
    ['merchants', ['rejected_at', 'reject_reason', 'auto_publish']],
    ['shop_orders', ['cancel_requested_at', 'cancel_request_reason']],
  ]) {
    const actual = await columns(table);
    for (const name of expected) assert.ok(actual.has(name), `${table}.${name}`);
  }
  assert.equal((await database.one("SELECT to_regclass('shop_towns') AS table_name")).table_name, 'shop_towns');
  assert.match(migration, /UPDATE merchants SET auto_publish = 0 WHERE status <> 'pending'/);
  assert.match(migration, /CHECK \(enabled IN \(0,1\)\)/);

  const now = Date.now();
  const owner = Number((await database.run(`INSERT INTO users(phone,name,password,role,status,created_at)
    VALUES('0599900101','W1B owner','synthetic','customer','active',?) RETURNING id`, now)).rows?.[0]?.id
    ?? (await database.one("SELECT id FROM users WHERE phone='0599900101'")).id);
  await database.run(`INSERT INTO merchants(owner_user_id,name,category,city,lat,lng,phone,status,paused_new,min_order_agorot,
    delivery_fee_agorot,service_fee_agorot,commission_bps,prep_minutes,licence_no,licence_expires_at,created_at,updated_at,auto_publish)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, owner, 'W1B PG', 'bakery', 'tulkarm', 32.312, 35.029, '0599900101', 'active', 0,
    100, 100, 0, 500, 20, 'W1B-PG', now + 86_400_000, now, now, 1);
  const merchant = Number((await database.one("SELECT id FROM merchants WHERE owner_user_id=?", owner)).id);
  await database.run('UPDATE merchants SET rejected_at=?, reject_reason=? WHERE id=?', now, 'missing permit', merchant);
  await database.run('INSERT INTO shop_towns(city,enabled,updated_at) VALUES(?,?,?) ON CONFLICT(city) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at', 'tulkarm', 1, now);
  assert.deepEqual(await database.one('SELECT rejected_at, reject_reason, auto_publish FROM merchants WHERE id=?', merchant),
    { rejected_at: now, reject_reason: 'missing permit', auto_publish: 1 });
  assert.deepEqual(await database.one('SELECT enabled FROM shop_towns WHERE city=?', 'tulkarm'), { enabled: 1 });

  // Re-running migration 73 against an existing non-pending shop must close
  // auto-publish before any later readiness write can expose the shop.
  await database.run('UPDATE merchants SET auto_publish=1,status=\'active\' WHERE id=?', merchant);
  await database.run(migration);
  assert.equal((await database.one('SELECT auto_publish FROM merchants WHERE id=?', merchant)).auto_publish, 0);

  const shopSource = readFileSync(new URL('../server/domain/shop.ts', import.meta.url), 'utf8');
  assert.match(shopSource, /merchant_state.*handed_over/);
  assert.match(shopSource, /UPDATE merchant_items SET deleted_at = \?, available = 0/);
  assert.match(shopSource, /auto_publish = 1 AND published_at IS NULL/);
  assert.match(shopSource, /dispatch_at is calculated once at acceptance/i);
  console.log(JSON.stringify({ suite: 'pg-merchant-w1b', schema, migration: 73, fresh: true, upgradedExisting: true, races: 'CAS/source guards present', ok: true }));
} finally {
  await target.database.close();
}
