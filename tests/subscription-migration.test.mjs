// T22: one pending subscription per user and plan. A legacy database that opens with duplicate pending
// rows collapses them to the newest while paid history stays untouched, and the fresh PostgreSQL schema
// carries the same unique constraint. Each stage runs in its own process because the schema module
// migrates once per process at import.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'wind-submigration-'));
const legacy = join(dir, 'legacy.db');
const MINIMAL_ENV_KEYS = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'];
const buildMinimalEnv = (overrides = {}) => ({
  NODE_ENV: 'test',
  ...Object.fromEntries(MINIMAL_ENV_KEYS.filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]])),
  ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)),
});
const node = (script, env = {}) => spawnSync(process.execPath,
  ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script],
  { env: buildMinimalEnv(env), encoding: 'utf8', timeout: 90_000 });
try {
  // Stage 1: a current-schema database, regressed to a pre-constraint state with duplicate pendings.
  const build = node(`
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(legacy)});
    const { initializeSqlite } = await import(${JSON.stringify(new URL('../server/db/sqlite-schema.ts', import.meta.url).href)});
    initializeSqlite(db);
    db.exec('DROP INDEX subscriptions_pending');
    const now = Date.now();
    db.prepare("INSERT INTO users (phone, name, password, role, status, created_at) VALUES ('0599600011','Dup','x','customer','active',?),('0599600012','Paid','x','driver','active',?)").run(now, now);
    const ids = db.prepare("INSERT INTO subscriptions (user_id, plan, status, price, created_at) VALUES (1,'plus','pending',10,?),(1,'plus','pending',10,?),(1,'plus','active',10,?) RETURNING id").all(now, now - 1000, now - 2000).map(r => r.id);
    db.prepare("UPDATE subscriptions SET activated_at=?, ends_at=? WHERE id=?").run(now - 2000, now + 30 * 86400000, ids[2]);
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, price, created_at) VALUES (2,'pro','pending',10,?)").run(now);
    db.close();
    console.log('built');`);
  assert.equal(build.status, 0, `legacy build failed: ${build.stderr}`);

  // Stage 2: reopening the same database runs the additive migration: the older duplicate pending is
  // rejected, the newest survives, the paid active row is untouched, and both indexes + request_id are in place.
  const verify = node(`
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(legacy)});
    const { initializeSqlite } = await import(${JSON.stringify(new URL('../server/db/sqlite-schema.ts', import.meta.url).href)});
    initializeSqlite(db);
    const rows = db.prepare('SELECT id, user_id, plan, status, ends_at FROM subscriptions ORDER BY id').all();
    const pendings = rows.filter(r => r.status === 'pending');
    const hasRequestCol = db.prepare('PRAGMA table_info(subscriptions)').all().some(c => c.name === 'request_id');
    const reqId = '11111111-1111-4111-8111-111111111111';
    const now = Date.now();
    db.prepare("INSERT INTO subscriptions (user_id, plan, status, price, created_at, request_id) VALUES (1,'pro','active',10,?,?)").run(now, reqId);
    let dupRequestRefused = false;
    try {
      db.prepare("INSERT INTO subscriptions (user_id, plan, status, price, created_at, request_id) VALUES (1,'pro','active',10,?,?)").run(now + 1, reqId);
    } catch (e) { dupRequestRefused = /subscriptions_user_request|UNIQUE constraint failed/i.test(String(e.message)); }
    console.log(JSON.stringify({ rows: rows.map(r => [r.id, r.user_id, r.status]), pendings: pendings.length,
      newestSurvives: pendings.some(r => r.id === rows[1].id),
      activeIntact: rows[2].status === 'active' && rows[2].ends_at > now,
      hasRequestCol, dupRequestRefused,
      index: db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='subscriptions_pending'").get() !== undefined,
      reqIndex: db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='subscriptions_user_request'").get() !== undefined }));
    db.close();`);
  assert.equal(verify.status, 0, `verify failed: ${verify.stderr}`);
  const state = JSON.parse(verify.stdout.trim().split('\n').at(-1));
  assert.equal(state.pendings, 2, `one pending per user: ${JSON.stringify(state)}`);
  assert.equal(state.newestSurvives, true, 'the newest pending survives the collapse');
  assert.equal(state.activeIntact, true, 'paid history and expiry are preserved');
  assert.equal(state.hasRequestCol, true, 'request_id column is added additively');
  assert.equal(state.dupRequestRefused, true, 'duplicate (user_id, request_id) is refused on SQLite');
  assert.equal(state.index, true, 'the unique pending index is rebuilt');
  assert.equal(state.reqIndex, true, 'the unique request_id index is built');

  // CON-07 domain helper matrix: plan scope, expiry boundary, role eligibility, and idempotency.
  const domain = await import('../server/domain/subscriptions.ts');
  assert.deepEqual([...domain.PLAN_COVERED_SERVICES.plus], ['ride', 'parcel', 'freight']);
  assert.deepEqual([...domain.PLAN_COVERED_SERVICES.pro], ['ride', 'parcel', 'freight']);
  assert.equal(domain.planCoversService('plus', 'ride'), true);
  assert.equal(domain.planCoversService('plus', 'parcel'), true);
  assert.equal(domain.planCoversService('plus', 'freight'), true);
  assert.equal(domain.planCoversService('plus', 'shop'), false, 'Plus never applies to shop');
  assert.equal(domain.planCoversService('pro', 'shop'), false, 'Pro never applies to shop commission');
  assert.equal(domain.planCoversService(null, 'ride'), false);
  assert.equal(domain.resolveSubscriptionPlan('customer', 'personal'), 'plus');
  assert.equal(domain.resolveSubscriptionPlan('driver', 'captain'), 'pro');
  assert.equal(domain.resolveSubscriptionPlan('customer', 'shop'), null, 'shop mode gets no plan');
  assert.equal(domain.resolveSubscriptionPlan('admin'), null, 'admin gets no plan');
  assert.equal(domain.subscriptionAdminEligibility('plus', { role: 'customer', status: 'active' }, false, false), true);
  assert.equal(domain.subscriptionAdminEligibility('plus', { role: 'customer', status: 'pending' }, false, false), false, 'pending customer cannot activate Plus');
  assert.equal(domain.subscriptionAdminEligibility('plus', { role: 'customer', status: 'blocked' }, false, false), false, 'blocked customer cannot activate Plus');
  assert.equal(domain.subscriptionAdminEligibility('pro', { role: 'customer', status: 'active' }, false, false), false, 'customer cannot activate Pro');
  assert.equal(domain.subscriptionAdminEligibility('plus', { role: 'driver', status: 'active' }, false, false), false, 'driver cannot activate Plus in single mode');
  assert.equal(domain.subscriptionAdminEligibility('pro', { role: 'customer', status: 'active' }, true, false), false, 'non-captain cannot activate Pro in multi-mode');
  assert.equal(domain.subscriptionAdminEligibility('pro', { role: 'customer', status: 'active' }, true, true), true, 'approved captain can activate Pro in multi-mode');
  assert.equal(domain.subscriptionAdminEligibility('plus', { role: 'admin', status: 'active' }, true, false), false, 'admin cannot hold Plus');
  const boundary = 1_700_000_000_000;
  assert.equal(domain.subscriptionRowStatus('active', boundary + 1, boundary), 'active');
  assert.equal(domain.subscriptionRowStatus('active', boundary, boundary), 'expired', 'exact endsAt boundary is expired');
  assert.equal(domain.subscriptionRowStatus('active', boundary - 1, boundary), 'expired');
  assert.equal(domain.subscriptionRowStatus('pending', null, boundary), 'pending');
  assert.deepEqual(domain.normalizeSubscriptionRequestId('22222222-2222-4222-8222-222222222222', undefined),
    { ok: true, requestId: '22222222-2222-4222-8222-222222222222' });
  assert.deepEqual(domain.normalizeSubscriptionRequestId(undefined, '33333333-3333-4333-8333-333333333333'),
    { ok: true, requestId: '33333333-3333-4333-8333-333333333333' });
  assert.deepEqual(domain.normalizeSubscriptionRequestId('not-a-uuid', undefined), { ok: false, error: 'invalid_request_id' });
  assert.equal(domain.subscriptionIdempotentAction(null, 'plus'), 'proceed');
  assert.equal(domain.subscriptionIdempotentAction('plus', 'plus'), 'replay');
  assert.equal(domain.subscriptionIdempotentAction('pro', 'plus'), 'conflict');
  assert.equal(domain.isUniqueConstraintError({ code: '23505' }), true);
  assert.equal(domain.isUniqueConstraintError({ code: 'SQLITE_CONSTRAINT_UNIQUE' }), true);
  assert.equal(domain.isUniqueConstraintError(new Error('UNIQUE constraint failed: subscriptions.user_id')), true);
  assert.equal(domain.isUniqueConstraintError({ code: '57014', message: 'timeout' }), false);

  // PostgreSQL: the same constraints ship with the schema; duplicate pending and duplicate request_id inserts are refused.
  const { freshPostgres, connectionString, dropSchema } = await import('./pg-support.mjs');
  const { database, schema } = await freshPostgres('subscriptions');
  try {
    const now = Date.now();
    const pgReq = '44444444-4444-4444-8444-444444444444';
    await database.run(`INSERT INTO users(phone,name,password,role,status,created_at,phone_verified_at)
      VALUES('0599600021','Pg customer','','customer','active',?,?)`, now, now);
    await database.run("INSERT INTO subscriptions (user_id, plan, status, price, created_at, request_id) VALUES (1,'plus','pending',10,?,?)", now, pgReq);
    await assert.rejects(
      () => database.run("INSERT INTO subscriptions (user_id, plan, status, price, created_at) VALUES (1,'plus','pending',10,?)", now + 1),
      /subscriptions_pending/, 'the second pending for the same user and plan is refused');
    await assert.rejects(
      () => database.run("INSERT INTO subscriptions (user_id, plan, status, price, created_at, request_id) VALUES (1,'pro','active',10,?,?)", now + 2, pgReq),
      /subscriptions_user_request/, 'the duplicate (user_id, request_id) is refused on PostgreSQL');
  } finally {
    await database.close();
    await dropSchema(schema);
  }

  // Endpoint-level concurrent same-key replay test helper (runs in an isolated process per backend).
  const runReplaySuite = (label, env) => {
    const res = node(`
      import assert from 'node:assert/strict';
      const { server, persistence, shutdown, promote } = await import(${JSON.stringify(new URL('../server/main.ts', import.meta.url).href)});
      await new Promise(resolve => server.listen(0, resolve));
      const base = \`http://127.0.0.1:\${server.address().port}/api\`;
      const call = async (path, token, body, expect = 200) => {
        const r = await fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers: { 'Content-Type': 'application/json', ...(token && { Authorization: \`Bearer \${token}\` }) },
          body: body && JSON.stringify(body),
        });
        const data = await r.json();
        assert.equal(r.status, expect, \`${label} \${path}: \${JSON.stringify(data)}\`);
        return data;
      };
      try {
        assert.equal(persistence.backend, '${label}', '${label}: selected expected persistence backend');
        const customer = await call('/auth/register', null, { phone: '0599600091', name: 'Replay Customer', password: 'synthetic-pass-only' });
        const key = '55555555-5555-4555-8555-555555555555';
        const burst = await Promise.all(Array.from({ length: 4 }, () => call('/subscriptions', customer.token, { requestId: key })));
        const rows = await persistence.all('SELECT id FROM subscriptions WHERE user_id = ?', customer.user.id);
        assert.equal(rows.length, 1, '${label}: exactly one subscription row created');
        const rowId = Number(rows[0].id);
        assert.ok(Number.isInteger(rowId) && rowId > 0, '${label}: persisted subscription id is a positive integer');
        for (const item of burst) {
          assert.equal(item.subscription?.id, rowId, '${label}: concurrent same-key request returns persisted subscription id');
        }
        // Sequential replay with the same key still succeeds with the same id.
        const replay = await call('/subscriptions', customer.token, { requestId: key });
        assert.equal(replay.subscription?.id, rowId, '${label}: sequential replay returns persisted subscription id');
        // Different key while pending is refused with 409 already_subscribed.
        const conflict = await call('/subscriptions', customer.token, { requestId: '66666666-6666-4666-8666-666666666666' }, 409);
        assert.equal(conflict.error, 'already_subscribed', '${label}: different key returns already_subscribed');

        // (a) Concurrent different keys for a fresh user: 1 succeeds, others get 409 already_subscribed.
        const racer = await call('/auth/register', null, { phone: '0599600092', name: 'Race Customer', password: 'synthetic-pass-only' });
        const diffKeys = ['77777777-7777-4777-8777-777777777777', '88888888-8888-4888-8888-888888888888', '99999999-9999-4999-8999-999999999999'];
        const raceResults = await Promise.all(diffKeys.map(async k => {
          const r = await fetch(base + '/subscriptions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: \`Bearer \${racer.token}\` },
            body: JSON.stringify({ requestId: k }),
          });
          return { status: r.status, body: await r.json() };
        }));
        const created = raceResults.filter(x => x.status === 200);
        const refused = raceResults.filter(x => x.status === 409);
        assert.equal(created.length, 1, '${label}: exactly one concurrent different-key request succeeds');
        assert.equal(refused.length, diffKeys.length - 1, '${label}: remaining concurrent different-key requests get 409');
        assert.ok(refused.every(x => x.body.error === 'already_subscribed'), '${label}: refused different-key requests say already_subscribed');

        // (b) Same key reused with a different plan returns 409 idempotency_conflict.
        const crossKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const crossUser = await call('/auth/register', null, { phone: '0599600093', name: 'Cross Plan', password: 'synthetic-pass-only' });
        await persistence.run("INSERT INTO subscriptions (user_id, plan, status, price, created_at, request_id) VALUES (?, 'pro', 'rejected', 10, ?, ?)",
          crossUser.user.id, Date.now(), crossKey);
        const planConflict = await call('/subscriptions', crossUser.token, { requestId: crossKey }, 409);
        assert.equal(planConflict.error, 'idempotency_conflict', '${label}: same key with different plan conflicts');

        // (c) Replay of K1 after admin rejects row A and K2 creates row B returns exact row A (not B).
        await call('/auth/register', null, { phone: '0599600094', name: 'Sub Admin', password: 'synthetic-pass-only' });
        await promote('0599600094');
        const admin = await call('/auth/login', null, { phone: '0599600094', password: 'synthetic-pass-only' });
        await call(\`/admin/subscriptions/\${rowId}\`, admin.token, { action: 'reject' });
        const key2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        const rowB = (await call('/subscriptions', customer.token, { requestId: key2 })).subscription;
        assert.notEqual(rowB.id, rowId, '${label}: K2 creates a new row B after A is rejected');
        const replayA = (await call('/subscriptions', customer.token, { requestId: key })).subscription;
        assert.equal(replayA.id, rowId, '${label}: replaying K1 returns row A, not B');
        assert.equal(replayA.status, 'rejected', '${label}: replaying K1 preserves rejected status of row A');
        const totalRows = (await persistence.all('SELECT id FROM subscriptions WHERE user_id = ?', customer.user.id)).length;
        assert.equal(totalRows, 2, '${label}: replaying K1 creates no new row');
      } finally {
        await new Promise(resolve => server.close(resolve));
        await shutdown?.();
      }
      console.log('ok');`, env);
    assert.equal(res.status, 0, `${label} concurrent replay failed: ${res.stderr || res.stdout}`);
  };

  // SQLite concurrent same-key replay (minimal explicit env).
  runReplaySuite('sqlite', { DB_PATH: join(dir, 'replay.db') });

  // PostgreSQL concurrent same-key replay on a fresh isolated schema (minimal explicit env).
  const pgApi = await freshPostgres('subreplay');
  await pgApi.database.close();
  try {
    runReplaySuite('postgres', {
      WIND_DATABASE_URL: connectionString,
      WIND_POSTGRES_TEST_ONLY: '1',
      WIND_POSTGRES_TEST_SCHEMA: pgApi.schema,
    });
  } finally {
    await dropSchema(pgApi.schema);
  }

  console.log('Subscription migration: legacy duplicates collapse to the newest with paid history intact, CON-07 scope holds, and SQLite + PostgreSQL enforce pending and idempotent request_id replay');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
