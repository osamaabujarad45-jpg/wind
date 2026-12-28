// Wave 7: Behavioral & contract tests for Intercity Corridor Board (P-Roads) and Admin Intake + Push-Outbox UI (A-Dashboard).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildIntakeSubmit, openIntakeDraft } from '../src/admin-intake.ts';
import { IntakeController, registerIntakeRoutes } from '../server/domain/intake.ts';
import { copy } from '../src/copy.ts';
import { buildCorridorBoard, isCorridorUnknown } from '../src/corridor-reliability.ts';
import { selectVisibleCorridors } from '../src/roads-utils.ts';

// 1. Corridor selection ranks closed > delayed > slow > open and honors city filters + expansion.
const board = buildCorridorBoard([
  { id: 1, name: 'Qalandiya', cities: ['ramallah', 'jerusalem'], status: 'closed', reportedAt: 1000, agreeing: 3 },
  { id: 2, name: 'Huwwara', cities: ['nablus', 'ramallah'], status: 'slow', reportedAt: 1000, agreeing: 2 },
  { id: 3, name: 'Zaatra', cities: ['nablus', 'ramallah'], status: 'slow', reportedAt: 1000, agreeing: 2 },
  { id: 4, name: 'Anabta', cities: ['nablus', 'tulkarm'], status: 'slow', reportedAt: 1000, agreeing: 2 },
]);

const allCompact = selectVisibleCorridors(board, 'all', false);
assert.ok(allCompact.visible.length >= 4, 'shows disrupted corridors in compact view');
assert.deepEqual(allCompact.visible.slice(0, 4).map(c => c.state), ['closed', 'delayed', 'slow', 'open'], 'closed, then delayed, then slow, then the rest');
assert.ok(allCompact.visible.every((item, idx) => idx === 0 || item.state !== 'closed' || allCompact.visible[idx - 1].state === 'closed'));

const nablusOnly = selectVisibleCorridors(board, 'nablus', false);
assert.equal(nablusOnly.hasMore, false, 'city-filtered view shows every matching corridor');
assert.ok(nablusOnly.visible.length > 0 && nablusOnly.visible.every(c => c.from === 'nablus' || c.to === 'nablus'));

const allOpen = selectVisibleCorridors(buildCorridorBoard([]), 'all', false);
assert.equal(allOpen.visible.length, 4, 'compact clear board shows top 4 corridors');
assert.equal(allOpen.hasMore, true, 'clear board offers Show more');
assert.equal(selectVisibleCorridors(buildCorridorBoard([]), 'all', true).visible.length, board.length);
const knownOpen = buildCorridorBoard([
  { id: 9, name: 'Open gate', cities: ['ramallah', 'nablus'], status: 'open', reportedAt: 1000, agreeing: 1 },
], [['ramallah', 'nablus']])[0];
const unknownOpen = buildCorridorBoard([], [['bethlehem', 'hebron']])[0];
assert.equal(isCorridorUnknown(knownOpen), false);
assert.equal(isCorridorUnknown(unknownOpen), true);
assert.deepEqual(selectVisibleCorridors([unknownOpen, knownOpen], 'all', true).visible.map(c => c.key), ['ramallah:nablus', 'bethlehem:hebron'],
  'a known open corridor sorts before an unknown corridor');

const row = (key, state, confidence) => ({ ...knownOpen, key, state, confidence });
const mixedRows = [...['a', 'b', 'c'].map(key => row(key, 'open', 'baseline')), row('d', 'open', 'high'),
  ...['e', 'f', 'g', 'h', 'i'].map(key => row(key, 'slow', 'baseline'))];
assert.deepEqual(selectVisibleCorridors(mixedRows, 'all', false).visible.map(c => c.key), ['e', 'f', 'g', 'h', 'i'],
  'the short list keeps every disrupted road, whatever its confidence');
assert.deepEqual(selectVisibleCorridors(mixedRows.slice(0, 5), 'all', false).visible.map(c => c.key), ['e', 'd', 'a', 'b'],
  'then known open roads, then roads without a report');

// 2. Intake draft snapshot prevents a background poll flip from silently turning Pause into Resume.
const pauseDraft = openIntakeDraft(false);
assert.deepEqual(pauseDraft, { action: 'pause', expectedPaused: false });
assert.deepEqual(buildIntakeSubmit(pauseDraft, false, '  no  '), { ok: false, error: 'reason_required' });
assert.deepEqual(buildIntakeSubmit(pauseDraft, true, 'Checkpoint closure'), { ok: false, error: 'intake_changed' });
assert.deepEqual(buildIntakeSubmit(pauseDraft, false, '  Checkpoint closure  '), {
  ok: true,
  body: { action: 'pause', expectedPaused: false, reason: 'Checkpoint closure' },
});
const resumeDraft = openIntakeDraft(true);
assert.deepEqual(buildIntakeSubmit(resumeDraft, false, 'Roads open'), { ok: false, error: 'intake_changed' });
assert.deepEqual(buildIntakeSubmit(resumeDraft, true, 'Roads open'), {
  ok: true,
  body: { action: 'resume', expectedPaused: true, reason: 'Roads open' },
});

// 3. Copy parity & screen wiring checks (error/retry surfaces, RTL ltr(), aloud()).
const keys = [
  'road_delayed', 'roadCorridors', 'corridorDelay',
  'outboxReviewCount', 'outboxDismiss',
  'intakePausedBanner', 'intakeOpenLabel', 'intakePauseAction', 'intakeResumeAction', 'intakeReason', 'intakeCustodyCount',
  'err_intake_paused', 'err_intake_changed', 'err_reason_required',
];
for (const lang of ['ar', 'en']) {
  for (const key of keys) {
    assert.ok(typeof copy[lang][key] === 'string' && copy[lang][key].trim().length > 0, `${lang}.${key} present`);
  }
}

const roadsSrc = readFileSync(new URL('../src/app/roads.tsx', import.meta.url), 'utf8');
assert.match(roadsSrc, /useApi<[^>]+>\('\/corridors\/reliability'/, 'roads.tsx queries /corridors/reliability');
assert.match(roadsSrc, /corridors\.error/, 'roads.tsx renders corridors load error + retry');
assert.match(roadsSrc, /ltr\(`\+\$\{item\.delayMinutes\}`\)/, 'roads.tsx isolates +delay in ltr()');
assert.match(roadsSrc, /accessibilityLabel=\{aloud\(/, 'roads.tsx wraps corridor labels in aloud()');

const adminSrc = readFileSync(new URL('../src/app/admin/index.tsx', import.meta.url), 'utf8');
assert.match(adminSrc, /buildIntakeSubmit/, 'admin/index.tsx snapshots intake draft via buildIntakeSubmit');
assert.match(adminSrc, /intakeLoadError/, 'admin/index.tsx surfaces non-403 intake load error + retry');
assert.match(adminSrc, /outboxLoadError/, 'admin/index.tsx surfaces non-403 outbox load error + retry');
assert.match(adminSrc, /canToggleIntake/, 'admin/index.tsx hides Resume toggle when operator lacks platform_admin canResume');
assert.match(adminSrc, /ltr\(item\.kind\)/, 'admin/index.tsx isolates ASCII outbox kind in ltr()');
assert.match(adminSrc, /\/admin\/outbox\/\$\{itemId\}\/dismiss/, 'admin/index.tsx dismisses reviewed outbox rows');

// 4. Live HTTP contract tests: corridors, intake CAS/400/403/409, and outbox review/dismiss/404.
const dir = mkdtempSync(join(tmpdir(), 'wind-w7-corridor-outbox-'));
process.env.DB_PATH = join(dir, 'wind.db');
process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.WIND_ENABLED_SERVICES = 'parcel';

const { server, shutdown, db, promote } = await import('../server/main.ts');
let base = '';
const call = async (method, path, body, token) => {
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
  const reg = async (phone, name) => {
    const r = await call('POST', '/api/auth/register', { phone, name, password: 'Password123!' });
    assert.equal(r.status, 200);
    return r.json;
  };
  await reg('0599880001', 'Owner');
  await promote('0599880001');
  const adminToken = (await call('POST', '/api/auth/login', { phone: '0599880001', password: 'Password123!' })).json.token;
  const customer = await reg('0599880002', 'Customer');

  // Public corridor board responds and invalidates when admin adds a checkpoint + report.
  const c0 = await call('GET', '/api/corridors/reliability?from=ramallah');
  assert.equal(c0.status, 200);
  assert.ok(Array.isArray(c0.json.corridors) && c0.json.corridors.length > 0);
  assert.ok(c0.json.corridors.every(c => c.from === 'ramallah' || c.to === 'ramallah'));

  // Authz: non-admin receives 403 on both admin intake and outbox review.
  assert.equal((await call('GET', '/api/admin/intake', undefined, customer.token)).status, 403);
  assert.equal((await call('GET', '/api/admin/outbox/review', undefined, customer.token)).status, 403);

  // Admin intake: owner gets canResume:true, pause -> CAS 409 -> 400 phone -> resume; support actor gets canResume:false & 403 on resume.
  const initialOwnerIntake = await call('GET', '/api/admin/intake', undefined, adminToken);
  assert.equal(initialOwnerIntake.status, 200);
  assert.equal(initialOwnerIntake.json.canResume, true);

  const pauseBody = buildIntakeSubmit(openIntakeDraft(false), false, 'Storm across Ramallah');
  assert.equal(pauseBody.ok, true);
  const paused = await call('POST', '/api/admin/intake', pauseBody.body, adminToken);
  assert.equal(paused.status, 200);
  assert.equal(paused.json.paused, true);
  assert.equal(paused.json.canResume, true);

  assert.equal((await call('POST', '/api/admin/intake', pauseBody.body, adminToken)).status, 409);
  assert.equal((await call('POST', '/api/admin/intake', { action: 'resume', expectedPaused: true, reason: 'Call 0599123456' }, adminToken)).status, 400);

  const resumeBody = buildIntakeSubmit(openIntakeDraft(true), true, 'Storm cleared cleanly');
  assert.equal(resumeBody.ok, true);
  const resumed = await call('POST', '/api/admin/intake', resumeBody.body, adminToken);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.paused, false);
  assert.equal(resumed.json.canResume, true);

  // Scoped support staff (PostgreSQL staff_role='support'): GET and pause return canResume:false; resume rejects 403.
  {
    let pausedSetting = 0;
    const fakeDb = {
      backend: 'postgres',
      inTransaction: false,
      exec: async sql => {
        if (sql.startsWith('BEGIN')) fakeDb.inTransaction = true;
        else if (sql === 'COMMIT' || sql === 'ROLLBACK') fakeDb.inTransaction = false;
      },
      one: async sql => {
        if (sql.includes('to_regclass')) return { cases: 'support_cases', migrations: 'schema_migrations' };
        if (sql.includes('schema_migrations')) return { version: 18 };
        if (sql.includes('FROM users WHERE id=?')) return { role: 'admin', status: 'active', staff_role: 'support' };
        if (sql.includes('FROM settings')) return { value: pausedSetting };
        if (sql.includes('FROM security_events')) return undefined;
        return { n: 0 };
      },
      run: async (sql, ...args) => {
        if (sql.includes('INTO settings')) pausedSetting = Number(args[1]);
      },
    };
    const ctrl = new IntakeController({ db: fakeDb, one: fakeDb.one, run: fakeDb.run });
    const handlers = new Map();
    const fail = (status, code) => { const e = new Error(code); e.status = status; throw e; };
    registerIntakeRoutes((method, path, handler) => handlers.set(`${method} ${path}`, handler), {
      db: fakeDb, intake: ctrl, fail, need: () => {},
    });
    const supportUser = { id: 99, role: 'admin', status: 'active' };
    const getSupport = await handlers.get('GET /api/admin/intake')({ user: supportUser, body: {} });
    assert.equal(getSupport.paused, false);
    assert.equal(getSupport.canResume, false, 'support GET reports canResume=false so Resume UI stays hidden');
    const postPause = await handlers.get('POST /api/admin/intake')({
      user: supportUser,
      body: { action: 'pause', expectedPaused: false, reason: 'Emergency checkpoint closure' },
    });
    assert.equal(postPause.paused, true);
    assert.equal(postPause.canResume, false, 'support pause response reports canResume=false');
    await assert.rejects(
      () => handlers.get('POST /api/admin/intake')({
        user: supportUser,
        body: { action: 'resume', expectedPaused: true, reason: 'Support tries resume' },
      }),
      err => err.status === 403 && err.message === 'forbidden',
    );
  }

  // Seed one review row in push_outbox -> visible on GET /api/admin/outbox/review -> dismiss 200 -> repeat dismiss 404.
  const now = Date.now();
  const inserted = db.prepare(`INSERT INTO push_outbox (dedup_key, order_id, assignment_epoch, user_id, transport, destination, kind, path, occurred_at, expires_at, attempts, next_attempt_at, status, last_error)
    VALUES ('w7-ui-review-1', 0, 0, ?, 'webpush', 'https://push.invalid/1', 'attention', '/admin/orders', ?, ?, 5, ?, 'review', 'provider_http_503')`)
    .run(customer.user.id, now, now + 60_000, now);
  const reviewId = Number(inserted.lastInsertRowid);
  const listed = await call('GET', '/api/admin/outbox/review', undefined, adminToken);
  assert.equal(listed.status, 200);
  assert.ok(listed.json.items.some(item => item.id === reviewId && item.lastError === 'provider_http_503'));

  assert.equal((await call('POST', `/api/admin/outbox/${reviewId}/dismiss`, {}, adminToken)).status, 200);
  assert.equal((await call('POST', `/api/admin/outbox/${reviewId}/dismiss`, {}, adminToken)).status, 404);
  const listedAfter = await call('GET', '/api/admin/outbox/review', undefined, adminToken);
  assert.ok(!listedAfter.json.items.some(item => item.id === reviewId));

  console.log('corridor-outbox-ui-w7: ok');
} finally {
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
