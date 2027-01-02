// Persistent, isolated USB sandbox. No production data or authentication bypass routes.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

// Pure local QA provenance helpers. Importing this module must not open a server or touch a device.
export function candidateRevision(root, expected, run = execFileSync) {
  const git = args => run('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const revision = git(['rev-parse', 'HEAD']);
  assert.match(revision, /^[a-f0-9]{40}$/, 'Missing candidate revision');
  if (expected !== undefined) assert.equal(revision, expected, 'Phone candidate revision differs from the expected revision');
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Phone candidate checkout must be clean');
  return revision;
}
export function writePhoneReceipt(target, value) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(temporary, target);
}
export function webExportDigest(directory) {
  assert.ok(existsSync(join(directory, 'index.html')) && statSync(join(directory, 'index.html')).isFile(), 'Missing web export index');
  const digest = createHash('sha256');
  const visit = (dir, prefix = '') => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = join(dir, entry.name), relative = prefix + entry.name;
      if (entry.isDirectory()) visit(file, relative + '/');
      else {
        assert.ok(entry.isFile(), 'Web export must contain ordinary files only');
        const bytes = readFileSync(file);
        digest.update(JSON.stringify([relative, bytes.length, createHash('sha256').update(bytes).digest('hex')]));
      }
    }
  };
  visit(directory);
  return digest.digest('hex');
}
export function verifyWebEvidence(evidence, revision, base, actualDigest) {
  assert.equal(evidence?.revision, revision, 'Web export revision mismatch');
  assert.equal(evidence?.base, base, 'Web export base mismatch');
  assert.match(evidence?.sha256 ?? '', /^[a-f0-9]{64}$/, 'Missing web export digest');
  if (actualDigest !== undefined) assert.equal(evidence.sha256, actualDigest, 'Web export digest mismatch');
  return { revision, base, sha256: evidence.sha256 };
}
export function recordWebExport(directory, revision, base) {
  const evidence = { revision, base, sha256: webExportDigest(directory) };
  writePhoneReceipt(directory + '.receipt.json', evidence);
  return evidence;
}
export function verifyWebExport(directory, revision, base) {
  const receipt = directory + '.receipt.json';
  assert.ok(existsSync(receipt), 'Missing web export receipt; rebuild instead of reusing');
  return verifyWebEvidence(JSON.parse(readFileSync(receipt, 'utf8')), revision, base, webExportDigest(directory));
}

const RUN_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function verifyFixtureStart(seed, revision, base) {
  assert.match(seed?.fixtureRunId ?? '', RUN_ID, 'Missing fixture run identity');
  return { fixtureRunId: seed.fixtureRunId, ...verifyWebEvidence(seed.webEvidence, revision, base) };
}

// Drain the existing private fixture output throughout the run. Resolve setup
// as soon as the initial frame arrives; never retain unrelated output or
// confuse a previous run's final proof with the current one.
export function collectFixtureProof(lines) {
  let initial = null, final = null, invalid = false, resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  const finished = (async () => {
    try {
      for await (const line of lines) {
        const start = line.startsWith('WIND_FIXTURES ');
        const end = line.startsWith('WIND_FIXTURES_DONE ');
        if (start || end) {
          try {
            const value = JSON.parse(line.slice(start ? 'WIND_FIXTURES '.length : 'WIND_FIXTURES_DONE '.length));
            assert.ok(value && typeof value === 'object' && !Array.isArray(value));
            if (start && !initial && !final) { initial = value; resolveReady(value); }
            else if (end && initial && !final) final = value;
            else { invalid = true; if (!initial) resolveReady(null); }
          } catch { invalid = true; if (!initial) resolveReady(null); }
        }
      }
    } catch { invalid = true; }
    resolveReady(null);
    return { ok: !invalid && initial !== null && final !== null, final };
  })();
  return { ready, finished };
}

// A receipt is complete only after all required owned cleanup and the final
// same-artifact proof. Cleanup runs even when an earlier action failed; an
// optional diagnostic screenshot is not a required cleanup action.
export async function finishPhoneReceipt(target, { runId, summary, initial, cleanup, completion, checkRevision }) {
  let failure, ended;
  for (const action of cleanup) {
    try { await action(); } catch (error) { failure ??= error ?? new Error('Required phone cleanup failed'); }
  }
  try { ended = await completion(); } catch (error) { failure ??= error ?? new Error('Fixture completion failed'); }
  if (failure) throw failure;
  if (!summary) return null; // a failed setup must retain the incomplete receipt
  assert.match(runId, RUN_ID, 'Missing local phone run identity');
  assert.ok(summary.status === 'passed' && summary.passed === true || summary.status === 'failed' && summary.passed === false, 'Invalid phone check outcome');
  assert.ok(ended?.exit?.code === 0 && ended.exit.signal === null && !ended.exit.failed, 'Fixture did not exit cleanly');
  assert.ok(ended.proof?.ok, 'Missing final fixture proof');
  const final = verifyFixtureStart(ended.proof.final, initial.revision, initial.base);
  assert.equal(final.fixtureRunId, initial.fixtureRunId, 'Fixture run changed during QA');
  assert.equal(final.sha256, initial.sha256, 'Web export digest changed during QA');
  await checkRevision();
  const receipt = { ...summary, ...final, runId };
  writePhoneReceipt(target, receipt);
  return receipt;
}

async function main() {
if (process.env.NODE_ENV === 'production') throw new Error('Phone sandbox refuses production mode');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, '.expo', 'phone-qa');
mkdirSync(dir, { recursive: true });
const activity = { status: 'incomplete', run: randomUUID(), customer: 0, driver: 0, admin: 0, ordinary: 0 };
const saveActivity = () => writePhoneReceipt(join(dir, 'request-evidence.json'), activity);
saveActivity();
const { restorePhoneTestIdentity } = await import('./phone-test-state.mjs');
process.env.DB_PATH = join(dir, 'sandbox.db');
if (existsSync(join(dir, 'web', 'index.html'))) process.env.WEB_ROOT = join(dir, 'web');
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_DRIVER_PRESENCE = 'off'; // the phone tests the same driver flow production has on SQLite
// Match the three lines on the release candidate in this isolated sandbox.
process.env.WIND_ENABLED_SERVICES = 'parcel,ride,shop';
process.env.WIND_CONTACT_VERIFICATION_REQUIRED = 'false';
// Public demonstration routing is sufficient for low-volume synthetic QA, never a production fallback.
process.env.OSRM_URL ??= 'https://router.project-osrm.org';
for (const key of ['WIND_EMAIL_FROM', 'CLOUDFLARE_EMAIL_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'SOUQ_PARTNER_KEY',
  'WIND_DATABASE_URL', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA', 'DATABASE_URL']) delete process.env[key];
const { db, server, promote, shutdown } = await import('../server/main.ts');
// The restart fixture uses its own ephemeral port, even with a live phone tunnel.
const port = Number(process.env.WIND_PHONE_SERVER_PORT ?? 4191);
assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535);
await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
const apiUrl = `http://127.0.0.1:${server.address().port}`;
async function call(path, token, body) {
  const res = await fetch(`${apiUrl}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const value = await res.json();
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(value)}`);
  return value;
}
const provisionPath = join(dir, 'provision.json');
const provision = existsSync(provisionPath) ? JSON.parse(readFileSync(provisionPath, 'utf8')) : { apiUrl, roles: {} };
provision.apiUrl = apiUrl;
const labels = { customer: ['0599000101', 'عميل تجريبي'], driver: ['0599000102', 'سائق تجريبي'], admin: ['0599000109', 'إدارة تجريبية'] };
for (const [role, [identifier, name]] of Object.entries(labels)) {
  const saved = provision.roles[role];
  const password = saved?.password ?? randomBytes(24).toString('base64url');
  restorePhoneTestIdentity(db, saved, role, identifier);
  const existing = db.prepare('SELECT id FROM users WHERE phone=?').get(identifier);
  let result;
  if (!existing) result = await call('/auth/register', null, {
    phone: identifier, name, email: `phone-${role}@example.test`, consent: true, password,
    ...(role === 'driver' && { role, registrationRole: 'driver', vehicle: 'van', plate: 'QA-1' }),
  });
  else result = await call('/auth/login', null, { identifier, password });
  if (role === 'admin') {
    await promote(identifier);
    result = await call('/auth/login', null, { identifier, password });
  }
  provision.roles[role] = { identifier, password, token: result.token, userId: result.user.id, ...(saved?.baseline && { baseline: saved.baseline }) };
}
const { customer, driver, admin } = provision.roles;
// With WIND_PROFILE_SWITCHING=1 an approval names the exact application; an already approved captain has none.
const switching = process.env.WIND_PROFILE_SWITCHING === '1';
const { captainApproval } = switching
  ? (await call(`/admin/users?role=driver&q=${driver.identifier}`, admin.token)).find(user => user.id === driver.userId) ?? {} : {};
if (!switching || captainApproval) await call(`/admin/users/${driver.userId}/approve`, admin.token, captainApproval
  ? { expectedApplicationId: captainApproval.applicationId, expectedRevision: captainApproval.revision, expectedState: captainApproval.state } : {});
if (switching) {
  // Deleting the captain's account also erases the captain profile, which a restart cannot rebuild.
  if (db.prepare('SELECT state FROM captain_profiles WHERE user_id=?').get(driver.userId)?.state !== 'approved')
    throw new Error('The test captain was erased or changed. Delete .expo/phone-qa and start again.');
  // Before the first approval the driver's token is Personal. On restart, identity recovery
  // already signs in as Captain; signing in again while that session exists would get Personal.
  const current = await call('/me', driver.token);
  const refreshed = current.accountProfile?.mode === 'captain' ? null
    : await call('/auth/login', null, { identifier: driver.identifier, password: driver.password });
  const captain = refreshed ?? current;
  if (captain.accountProfile?.mode !== 'captain' || captain.user.role !== 'driver')
    throw new Error('The test driver did not receive a Captain session. Restart the isolated phone sandbox.');
  if (refreshed) driver.token = refreshed.token;
}
// Capture only after final promotion/approval so restarting restores immediately usable roles.
for (const role of Object.keys(labels)) {
  const saved = provision.roles[role];
  saved.baseline ??= db.prepare('SELECT * FROM users WHERE id=?').get(saved.userId);
}
// Keep current test work on restart. Seed useful history only once; with profile switching the tester makes it (each write needs the mode revision).
if (!switching && !db.prepare('SELECT id FROM orders LIMIT 1').get()) {
  const base = { service: 'parcel', shared: false, option: 'small', contact: customer.identifier,
    pickupCity: 'ramallah', dropoffCity: 'bireh', pickupNote: 'استلام تجريبي — لا يوجد طرد حقيقي',
    dropoffNote: 'تسليم تجريبي', detail: 'بيانات اختبار فقط', loadingHelp: false };
  async function book(extra = {}) {
    const body = { ...base, ...extra };
    body.quotedPrice = (await call('/price', customer.token, body)).price;
    return call('/orders', customer.token, body);
  }
  const completed = await book();
  await call(`/jobs/${completed.id}/accept`, driver.token, {});
  let current = completed;
  for (const status of ['assigned', 'at_pickup', 'in_transit']) {
    current = await call(`/orders/${completed.id}/advance`, driver.token,
      { expectedStatus: status, requestId: randomUUID(), ...(status === 'in_transit' && { code: completed.handoverCode }) });
  }
  assert.equal(current.status, 'completed');
  await call(`/orders/${completed.id}/rate`, customer.token, { rating: 5 });
  await book();
  await book({ scheduledFor: Math.ceil((Date.now() + 24 * 3_600_000) / 900_000) * 900_000 });
}
// Test-only USB proof: never log paths, tokens, bodies or identities. The ordinary
// app asks for recovery capabilities. Scripted cold starts create a role-bound session.
const latest = db.prepare('SELECT COALESCE(MAX(created_at), 0) AS login FROM sessions WHERE user_id = ?');
const lastLogin = role => latest.get(provision.roles[role].userId).login;
saveActivity();
server.prependListener('request', (req, res) => {
  const path = req.url?.split('?')[0];
  if (path === '/api/ready') res.setHeader('X-Wind-QA-Run', activity.run);
  if (!/okhttp|Android/i.test(req.headers['user-agent'] ?? '')) return;
  const anonymous = path === '/api/phone/capabilities';
  if (!anonymous && path !== '/api/auth/login') return;
  const before = Object.keys(labels).map(role => [role, lastLogin(role)]);
  res.once('finish', () => {
    if (res.statusCode !== 200) return;
    if (anonymous) activity.ordinary++;
    else for (const [role, at] of before) if (lastLogin(role) > at) activity[role]++;
    saveActivity();
  });
});
provision.startedAt = new Date().toISOString();
writeFileSync(provisionPath, JSON.stringify(provision, null, 2), { mode: 0o600 });
activity.status = 'ready';
saveActivity();
console.log(`Phone sandbox ready on ${apiUrl}; customer, driver and admin provisioned. Credentials remain in ignored .expo/phone-qa/.`);
console.log('Ordinary sign-in app (wind-test ordinary): type these on its normal sign-in screen (synthetic, sandbox only):');
// Passwords reach a terminal only; start-phone-tests.ps1 captures stdout into server.log.
for (const role of Object.keys(labels)) console.log(`  ${role}: ${provision.roles[role].identifier} / ${process.stdout.isTTY ? provision.roles[role].password : 'password: .expo/phone-qa/provision.json'}`);
console.log('Restarting this sandbox restores the three test identities after destructive account tests; delivery history remains. QA routing uses OSRM:', process.env.OSRM_URL);
let ending = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (ending) return;
  ending = true;
  await shutdown();
  process.exit(0);
});
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
