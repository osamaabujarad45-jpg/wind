// RG-06A on PostgreSQL: the server is killed, or the unsynced writes of its ext4 disk are dropped (ext4 shutdown), while eight parcels move at once and the
// API stays up. Compares immutable acknowledged request/response witnesses, ledger_entries, /admin/ledger and /admin/cash figures before and after every restart,
// and runs an fsync=off negative control so the drill proves it can fail. A physical power cut stays open. How and when to run it: docs/operations/storage-drills.md.
// Needs Linux, root, Docker, `cc` and `mkfs.ext4` (for full durable + control runs), so it is not part of `npm test`.
// `--part=kill` runs only killed-server rounds + immutable money/row checks on a throwaway container (no loop mount or ext4 shutdown).
//   sudo --preserve-env=WIND_DRILL_FIXTURE_HOST_ID,WIND_DRILL_DOCKER_ID node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18 [--rounds=12] [--port=55492] [--part=durable|control|kill]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { Persistence } from '../server/db/persistence.ts';
import { initializePostgres } from '../server/db/postgres-schema.ts';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';
import { assertDedicatedHost, classifyNegativeControl, createDrillOwner, cutEnvironment, cutIdentity, ownedSchemaHook, pinFixtureDocker, verifyCutReceipt, verifyPostgresDestination } from './support/drill-owner.mjs';
import { assertOneOutcomeEach, expectedParcelOwedCents, journey, saved, seedPeople } from './support/durable-journey.mjs';

const option = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const requestedImage = option('image'), major = option('major'), part = option('part');
const rounds = Number(option('rounds', part === 'kill' ? 4 : 12)), port = Number(option('port', 55492));
const validParts = ['durable', 'control', 'kill'];
assert.ok(requestedImage && !requestedImage.startsWith('-') && /^\d+$/.test(major ?? ''), 'Name the server image and its major version: --image=postgis/postgis:18-3.6 --major=18');
assert.ok(!part || validParts.includes(part), `--part is one of ${validParts.join(', ')}`);
assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, '--port takes a TCP port between 1024 and 65535');
const minRounds = part === 'kill' ? 1 : 2;
assert.ok(Number.isSafeInteger(rounds) && rounds >= minRounds,
  part === 'kill' ? '--rounds takes a whole number from 1' : '--rounds takes a whole number from 2: one dropped-writes round and one killed server');
const needsLoop = part !== 'kill';
if (needsLoop) assertDedicatedHost();
if (needsLoop) assert.ok(process.platform === 'linux' && process.getuid() === 0, 'This drill mounts disk images: run it as root on Linux (or pass --part=kill for killed-server rounds only)');

const hasTool = name => spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', '_', name], { stdio: 'ignore', timeout: 5_000, killSignal: 'SIGKILL' }).status === 0;
const neededTools = needsLoop ? ['docker', 'cc', 'mkfs.ext4', 'mount', 'umount'] : ['docker'];
const missingTools = neededTools.filter(name => !hasTool(name));
assert.equal(missingTools.length, 0, `Missing required tools on PATH: ${missingTools.join(', ')}`);

const verifyDaemon = needsLoop ? pinFixtureDocker() : undefined;
const owner = createDrillOwner({ kind: 'pg-cut', verifyDaemon });
const removeSignals = owner.installSignalHandlers({ discoverDocker: true });
const sh = (command, ...args) => execFileSync(command, args, { timeout: 60_000, killSignal: 'SIGKILL', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const delay = ms => new Promise(done => setTimeout(done, ms));
const connectionString = `postgresql://fastship_test@127.0.0.1:${port}/fastship_test`, schema = `wp03_cut_${randomBytes(8).toString('hex')}`;
const ownerMarker = `wind-pg-cut:${owner.runId}:${schema}`;
const owed = expectedParcelOwedCents;
const moneyClient = api => apiCaller(() => api.base, (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(15_000) }));
const RECOVERY_PANIC_RE = /(?:PANIC|FATAL):[^\n]*(?:could not locate a valid checkpoint record|invalid primary checkpoint record|invalid magic number in (?:WAL|log) segment|page verification failed)/i;
const totalAcknowledged = journeys => journeys.reduce((n, one) => n + one.acknowledged.length, 0);
let work, database, fixture, image = requestedImage;

const guardFor = container => {
  owner.verifyContainer(container);
  const expectedServerAddress = sh('docker', 'inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', container.id).trim();
  assert.match(expectedServerAddress, /^\d+\.\d+\.\d+\.\d+$/, 'missing dedicated PostgreSQL container address');
  return { requiredMajor: major, expectedCluster: owner.runId, expectedServerAddress, schema, ownerMarker };
};

const startApi = name => owner.trackApiPromise(() => startApiProcess({
  DB_PATH: join(work, name), WIND_DATABASE_URL: connectionString, WIND_POSTGRES_TEST_ONLY: '1',
  WIND_POSTGRES_TEST_SCHEMA: schema, WIND_POSTGRES_TEST_GUARD: JSON.stringify(fixture),
}));

const connect = () => new Persistence({ connectionString, poolSize: 2, pool: {
  options: `-c search_path=${schema},public -c application_name=wind-cut-${owner.runId}`,
  onConnect: ownedSchemaHook(connectionString, fixture),
}, statementTimeoutMs: 30_000, lockTimeoutMs: 30_000 });

async function createOwnedSchema() {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await verifyPostgresDestination(client, connectionString, fixture);
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`COMMENT ON SCHEMA "${schema}" IS '${ownerMarker.replaceAll("'", "''")}'`);
    await client.query('COMMIT');
  } finally { await client.end(); }
}

async function attestDatabase(db) {
  const client = await db.pool.connect();
  let healthy = false;
  try {
    const destination = await verifyPostgresDestination(client, connectionString, { ...fixture, env: process.env });
    const app = (await client.query("SELECT current_setting('application_name') AS name")).rows[0]?.name;
    assert.equal(app, `wind-cut-${owner.runId}`, 'PostgreSQL session is not bound to this disposable drill run');
    const marker = (await client.query("SELECT current_schema() AS schema, obj_description($1::regnamespace, 'pg_namespace') AS marker", [schema])).rows[0];
    assert.equal(marker?.schema, schema, 'PostgreSQL session selected an unexpected schema');
    assert.equal(marker?.marker, ownerMarker, 'PostgreSQL session is not bound to the owned fixture schema');
    healthy = true;
    return destination;
  } finally { client.release(!healthy); }
}

class RecoveryFailure extends Error {}

async function connectProbe(probe) {
  try {
    await probe.connect();
    return { connected: true, error: null };
  } catch (error) {
    return { connected: false, error };
  }
}

async function probePostgresOnce() {
  const probe = new pg.Client({ connectionString, connectionTimeoutMillis: 1_000, query_timeout: 3_000 });
  try {
    const { connected, error } = await connectProbe(probe);
    if (!connected) return { version: null, error };
    const version = (await verifyPostgresDestination(probe, connectionString, fixture)).serverVersion;
    return { version, error: null };
  } finally {
    await probe.end();
  }
}

function readContainerTailLogs({ container, since }) {
  const logArgs = ['logs', ...(since ? ['--since', since] : []), '--tail', '80', container.id];
  const logs = spawnSync('docker', logArgs, { encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL' });
  if (logs.error || logs.status !== 0) {
    throw new Error('Cannot verify PostgreSQL recovery log', { cause: logs.error });
  }
  return `${logs.stdout}\n${logs.stderr}`;
}

function throwIfContainerExited({ container, since }) {
  owner.verifyContainer(container);
  const state = sh('docker', 'inspect', '-f', '{{.State.Status}}', container.id).trim();
  if (!['exited', 'dead'].includes(state)) return;
  const evidence = readContainerTailLogs({ container, since });
  if (since && RECOVERY_PANIC_RE.test(evidence)) {
    throw new RecoveryFailure(`Owned PostgreSQL exited during recovery since ${since}: ${evidence}`);
  }
  throw new Error(`PostgreSQL (${container.name}) exited: ${evidence}`);
}

async function answering(container, { maxTries = 80, since } = {}) {
  owner.verifyContainer(container);
  let lastError;
  for (let i = 0; i < maxTries; i++) {
    owner.assertRunning();
    const probed = await probePostgresOnce();
    if (probed.version) return probed.version;
    lastError = probed.error;
    if (i >= 4) throwIfContainerExited({ container, since });
    await delay(250);
  }
  throw new Error(`PostgreSQL (${container.name}) did not come back: ${lastError?.message}`);
}

function isIntegerInput(value) {
  if (typeof value === 'number') return true;
  return typeof value === 'string' && /^-?\d+$/.test(value);
}

function integer(value) {
  const numeric = Number(value);
  if (!isIntegerInput(value) || !Number.isSafeInteger(numeric)) {
    throw new Error('Invalid numeric value in money probe');
  }
  return numeric;
}

function isIdentifierInput(value) {
  return typeof value === 'string' || typeof value === 'number';
}

function identifier(value) {
  if (!isIdentifierInput(value) || !String(value).trim()) {
    throw new Error('Invalid identity in money probe');
  }
  return String(value);
}

async function readLedgerEntries(db) {
  const rows = await db.all(`
    SELECT e.id, e.journal_id, j.business_ref, j.kind, j.order_id, j.cash_entry_id,
           a.code AS account_code, a.kind AS account_kind, a.owner_id,
           e.debit_minor, e.credit_minor
    FROM ledger_entries e
    JOIN ledger_journals j ON j.id = e.journal_id
    JOIN ledger_accounts a ON a.id = e.account_id
    ORDER BY e.id
  `);
  return rows.map(row => ({
    id: integer(row.id),
    journalId: identifier(row.journal_id),
    businessRef: identifier(row.business_ref),
    kind: identifier(row.kind),
    orderId: row.order_id == null ? null : integer(row.order_id),
    cashEntryId: row.cash_entry_id == null ? null : integer(row.cash_entry_id),
    accountCode: identifier(row.account_code),
    accountKind: identifier(row.account_kind),
    ownerId: row.owner_id == null ? null : integer(row.owner_id),
    debitMinor: integer(row.debit_minor),
    creditMinor: integer(row.credit_minor),
  }));
}

async function readAdminCash(call, adminToken) {
  const rows = await call('/admin/cash', { token: adminToken });
  return rows.map(row => ({
    driverId: integer(row.driverId),
    commissionCents: integer(row.commissionCents),
    discountsCents: integer(row.discountsCents),
    adjustmentsCents: integer(row.adjustmentsCents),
    remittedCents: integer(row.remittedCents),
    pendingCents: integer(row.pendingCents),
    shopCents: integer(row.shopCents),
    owedCents: integer(row.owedCents),
    lastRemittanceAt: row.lastRemittanceAt == null ? null : integer(row.lastRemittanceAt),
  })).sort((a, b) => a.driverId - b.driverId);
}

async function readAdminLedger(call, adminToken) {
  const rows = await call('/admin/ledger', { token: adminToken });
  return rows.map(row => ({
    code: identifier(row.code),
    kind: identifier(row.kind),
    ownerId: row.owner_id == null ? null : integer(row.owner_id),
    balanceMinor: integer(row.balance_minor),
  })).sort((a, b) => a.code.localeCompare(b.code));
}

async function snapshotMoney(db, call, adminToken) {
  // Complete and validate all I/O before the pure money comparison. HTTP assertions are probe errors.
  const entries = await readLedgerEntries(db);
  const adminCash = await readAdminCash(call, adminToken);
  const adminLedger = await readAdminLedger(call, adminToken);
  const counts = await db.all(`
    SELECT driver_id, SUM(done) AS done, SUM(confirmed) AS confirmed, SUM(pending) AS pending
    FROM (
      SELECT driver_id, 1 AS done, 0 AS confirmed, 0 AS pending FROM orders WHERE status = 'completed'
      UNION ALL
      SELECT driver_id, 0, CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END, CASE WHEN status = 'pending' THEN 1 ELSE 0 END
      FROM cash_entries WHERE kind = 'remittance'
    ) AS payments GROUP BY driver_id`);
  const perDriver = new Map(counts.map(row => [integer(row.driver_id), {
    done: integer(row.done), confirmed: integer(row.confirmed), pending: integer(row.pending),
  }]));
  return { entries, adminCash, adminLedger, perDriver };
}

class MoneyDiscrepancyError extends Error {}

async function assertMoneyConsistent({ db, call, adminToken, journeys, before, label }) {
  const now = await snapshotMoney(db, call, adminToken);
  compareMoney({ now, journeys, before, label });
  return now;
}

function compareMoney({ now, journeys, before, label }) {
  try { checkBalances({ now, journeys, before, label }); }
  catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error;
    throw new MoneyDiscrepancyError(error.message, { cause: error });
  }
}

function assertBaselineMonotonic({ now, before, label }) {
  if (!before) return;
  assert.ok(now.entries.length >= before.entries.length, `${label}: ledger_entries shrank (${now.entries.length} < ${before.entries.length})`);
  assert.deepEqual(now.entries.slice(0, before.entries.length), before.entries, `${label}: pre-cut ledger_entries changed or disappeared`);
  assert.equal(now.adminCash.length, before.adminCash.length, `${label}: captain count in /admin/cash changed`);
  for (const row of now.adminCash) {
    const prev = before.adminCash.find(item => item.driverId === row.driverId);
    assert.ok(prev, `${label}: missing captain ${row.driverId} in pre-cut /admin/cash`);
    assert.ok(row.commissionCents >= prev.commissionCents, `${label}: captain ${row.driverId} commissionCents dropped (${row.commissionCents} < ${prev.commissionCents})`);
    assert.ok(row.remittedCents >= prev.remittedCents, `${label}: captain ${row.driverId} remittedCents dropped (${row.remittedCents} < ${prev.remittedCents})`);
  }
}

function indexLedgerEntries(entries) {
  const byJournal = new Map(), byRef = new Map(), balances = new Map();
  for (const entry of entries) {
    (byJournal.get(entry.journalId) ?? byJournal.set(entry.journalId, []).get(entry.journalId)).push(entry);
    (byRef.get(entry.businessRef) ?? byRef.set(entry.businessRef, []).get(entry.businessRef)).push(entry);
    balances.set(entry.accountCode, (balances.get(entry.accountCode) ?? 0) + entry.debitMinor - entry.creditMinor);
  }
  return { byJournal, byRef, balances };
}

function assertBalancedJournals({ byJournal, label }) {
  for (const [journalId, lines] of byJournal) {
    assert.ok(lines.length >= 2, `${label}: journal ${journalId} has fewer than 2 entries`);
    const debits = lines.reduce((sum, line) => sum + line.debitMinor, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditMinor, 0);
    assert.ok(debits > 0 && debits === credits, `${label}: journal ${journalId} is unbalanced (${debits} vs ${credits})`);
  }
}

function journalExpectationFor(write) {
  if (write.step === 'deliver') {
    return {
      ref: `order:${write.orderId}:commission`,
      kindLabel: 'commission',
      subject: `order ${write.orderId}`,
      expected: [[`driver:${write.captainId}:receivable`, owed, 0], ['platform:revenue', 0, owed]],
    };
  }
  return {
    ref: `cash-entry:${write.entryId}`,
    kindLabel: 'remittance',
    subject: `cash_entry ${write.entryId}`,
    expected: [[`driver:${write.captainId}:receivable`, 0, owed], ['platform:provider_clearing', owed, 0]],
  };
}

function assertWriteJournal({ write, byRef, label }) {
  if (write.step !== 'deliver' && write.step !== 'confirm') return;
  const { ref, kindLabel, subject, expected } = journalExpectationFor(write);
  const lines = byRef.get(ref);
  assert.ok(lines && lines.length === 2, `${label}: missing ${kindLabel} journal for ${subject}`);
  const sorted = lines.map(l => [l.accountCode, l.debitMinor, l.creditMinor]).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(sorted, expected, `${label}: wrong ${kindLabel} entries for ${subject}`);
}

function assertAdminCashParity({ now, journeys, label }) {
  assert.equal(now.adminCash.length, journeys.length, `${label}: /admin/cash captain count`);
  let totalCommission = 0, totalRemitted = 0;
  for (const row of now.adminCash) {
    const { done: driverDone, confirmed: driverConfirmed, pending: driverPending } =
      now.perDriver.get(row.driverId) ?? { done: 0, confirmed: 0, pending: 0 };
    assert.equal(row.commissionCents, driverDone * owed, `${label}: captain ${row.driverId} commissionCents`);
    assert.equal(row.remittedCents, driverConfirmed * owed, `${label}: captain ${row.driverId} remittedCents`);
    assert.equal(row.pendingCents, driverPending * owed, `${label}: captain ${row.driverId} pendingCents`);
    assert.equal(row.owedCents, row.commissionCents - row.discountsCents + row.adjustmentsCents - row.remittedCents + row.shopCents, `${label}: captain ${row.driverId} owedCents arithmetic`);
    const ledgerRow = now.adminLedger.find(account => account.code === `driver:${row.driverId}:receivable`);
    assert.equal(ledgerRow?.balanceMinor ?? 0, row.owedCents, `${label}: captain ${row.driverId} /admin/cash owedCents disagrees with /admin/ledger`);
    totalCommission += row.commissionCents;
    totalRemitted += row.remittedCents;
  }
  assert.equal(now.adminLedger.find(account => account.code === 'platform:revenue')?.balanceMinor ?? 0, 0 - totalCommission, `${label}: platform:revenue disagrees with /admin/cash`);
  assert.equal(now.adminLedger.find(account => account.code === 'platform:provider_clearing')?.balanceMinor ?? 0, totalRemitted, `${label}: platform:provider_clearing disagrees with /admin/cash`);
}

/** Pure comparison of the snapshot against itself, the pre-cut baseline and the immutable acknowledgements. */
function checkBalances({ now, journeys, before, label }) {
  assertBaselineMonotonic({ now, before, label });
  const { byJournal, byRef, balances } = indexLedgerEntries(now.entries);
  assertBalancedJournals({ byJournal, label });
  for (const account of now.adminLedger) {
    assert.equal(account.balanceMinor, balances.get(account.code) ?? 0, `${label}: /admin/ledger disagrees with ledger_entries for ${account.code}`);
  }
  const completedCount = [...now.perDriver.values()].reduce((sum, driver) => sum + driver.done, 0);
  const confirmedCount = [...now.perDriver.values()].reduce((sum, driver) => sum + driver.confirmed, 0);
  assert.equal(byJournal.size, completedCount + confirmedCount, `${label}: ledger_journals count disagrees with completed orders + confirmed remittances`);
  assert.equal(now.entries.length, 2 * (completedCount + confirmedCount), `${label}: ledger_entries count disagrees with completed orders + confirmed remittances`);
  for (const write of journeys.flatMap(item => item.acknowledged)) {
    assertWriteJournal({ write, byRef, label });
  }
  assertAdminCashParity({ now, journeys, label });
}

function createLoopDisk(cutTool, prefix) {
  const root = join(work, `${prefix}-disk`), file = join(work, `${prefix}.img`), token = randomBytes(32).toString('hex');
  mkdirSync(root);
  sh('truncate', '-s', '1500M', file);
  sh('mkfs.ext4', '-q', '-m', '0', file);
  owner.beginLoopMount({ root, file, token });
  sh('mount', '-o', 'loop', file, root);
  owner.verifyPendingLoopMount({ root, file, token });
  writeFileSync(join(root, '.wind-drill-token'), token, { flag: 'wx', mode: 0o600 });
  mkdirSync(join(root, 'pg'));
  sh('sync', '-f', root);
  const mountRecord = owner.registerLoopMount({ root, file, token });
  const checkEnv = { ...process.env, ...cutEnvironment(work, mountRecord) };
  assert.equal(spawnSync(cutTool, ['--check', mountRecord.root, mountRecord.file, token], { stdio: 'ignore', timeout: 10_000, killSignal: 'SIGKILL', env: checkEnv }).status, 0, 'the disposable disk itself must be allowed');
  assert.equal(spawnSync(cutTool, ['--check', mountRecord.root, mountRecord.file, '0'.repeat(64)], { stdio: 'ignore', timeout: 10_000, killSignal: 'SIGKILL', env: checkEnv }).status, 3, 'a wrong token must be refused');
  assert.equal(spawnSync(cutTool, ['--check', work, mountRecord.file, token], { stdio: 'ignore', timeout: 10_000, killSignal: 'SIGKILL', env: checkEnv }).status, 3, 'a host folder must be refused');
  return { root: mountRecord.root, file: mountRecord.file, token, mountRecord };
}

function cutLoopDisk(cutTool, disk, step) {
  owner.assertRunning();
  owner.verifyLoopMount(disk.mountRecord);
  const receiptFile = join(work, `cut-${step}.receipt`);
  rmSync(receiptFile, { force: true });
  const env = { ...process.env, ...cutEnvironment(work, disk.mountRecord), WIND_CUT_STEP: step };
  const res = spawnSync(cutTool, [disk.root, disk.file, disk.token, receiptFile, owner.runId, step], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', env });
  assert.equal(res.status, 0, `storage-cut failed at ${step} (${res.status}): ${res.stderr || res.stdout}`);
  const text = existsSync(receiptFile) ? readFileSync(receiptFile, 'utf8') : '';
  disk.afterCut = true;
  return verifyCutReceipt(text, { runId: owner.runId, step, ...cutIdentity(disk.mountRecord) });
}

function remountLoopDisk(disk) {
  owner.assertRunning();
  owner.detachLoopMount(disk.mountRecord, { afterCut: true });
  disk.mountRecord = null;
  owner.beginLoopMount(disk);
  sh('mount', '-o', 'loop', disk.file, disk.root);
  disk.mountRecord = owner.registerLoopMount(disk);
  disk.afterCut = false;
}

async function finishPart(api, container, disk) {
  try {
    try { if (api) await owner.stopApi(api); }
    finally { await database?.close(); database = undefined; }
    if (container) owner.removeContainer(container);
    // A failed create may still have attached the disk. Leave that case to owner discovery.
    if (container && disk?.mountRecord) owner.detachLoopMount(disk.mountRecord, { afterCut: disk.afterCut });
  } catch (error) {
    owner.preserveWorkspace(error);
    throw error;
  }
}

async function runWriterLoop({ one, state, onRefusal }) {
  const canWrite = () => !state.done && !owner.stopping && !state.firstError;
  try {
    while (canWrite()) {
      const answer = await one.send();
      if (answer.status !== 200) { onRefusal(answer); return; }
    }
  } catch (error) {
    state.firstError ??= error;
  }
}

// Drain every started request before a failure, signal or cut can release this part's resources.
async function withWriters(journeys, trigger, onRefusal) {
  const state = { done: false, firstError: undefined };
  const running = journeys.map(one => owner.trackWork(() => runWriterLoop({ one, state, onRefusal })));
  const check = () => { owner.assertRunning(); if (state.firstError) throw state.firstError; };
  try {
    await trigger(check);
  } finally {
    state.done = true;
    const results = await Promise.allSettled(running);
    state.firstError ??= results.find(result => result.status === 'rejected')?.reason;
  }
  check();
}

async function bootPostgresFixture({ container, apiDbName, onApi }) {
  await delay(4_000); // the image restarts its server once after creating the database
  fixture = guardFor(container);
  const version = await answering(container);
  assert.equal(version.split('.')[0], major, `this server is PostgreSQL ${version}, not ${major}`);
  database = connect();
  await createOwnedSchema();
  await attestDatabase(database);
  await initializePostgres(database, schema);
  const api = await startApi(apiDbName);
  onApi(api);
  const call = moneyClient(api);
  const { admin, pairs } = await seedPeople(database, 8);
  const journeys = pairs.map(pair => journey({ beforeSend: owner.assertRunning, base: () => api.base, admin, ...pair }));
  return { version, api, call, admin, journeys };
}

function buildDurableDockerArgs({ disk, useLoop }) {
  const dockerArgs = [
    '-e', 'POSTGRES_USER=fastship_test', '-e', 'POSTGRES_DB=fastship_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
    '-p', `127.0.0.1:${port}:5432`,
  ];
  if (useLoop) dockerArgs.push('-e', 'PGDATA=/cut/pg/data', '-v', `${disk.root}:/cut`);
  dockerArgs.push(image, '-c', `cluster_name=${owner.runId}`, '-c', 'checkpoint_timeout=30s', '-c', 'max_wal_size=32MB');
  return dockerArgs;
}

async function restartContainer({ container, disk, shouldRemount }) {
  if (shouldRemount) remountLoopDisk(disk);
  owner.verifyContainer(container);
  sh('docker', 'start', container.id);
  await answering(container);
  database = connect();
  await attestDatabase(database);
}

async function verifyDurableRound({ round, journeys, call, adminToken, moneyBefore, counters }) {
  for (const one of journeys) {
    for (const write of one.acknowledged) {
      assert.ok(await saved(database, write), `round ${round} pre-resend: acknowledged ${write.step} of order ${write.orderId} was lost or altered`);
    }
    if (await saved(database, one.pending)) counters.unseen++;
  }
  await assertMoneyConsistent({ db: database, call, adminToken, journeys, before: moneyBefore, label: `round ${round} pre-resend` });
  for (const one of journeys) {
    const again = await one.send();
    assert.equal(again.status, 200, `round ${round}: resent ${again.step} answered ${again.status} ${JSON.stringify(again.value)}`);
  }
  await assertOneOutcomeEach(database, journeys);
  const nextMoney = await assertMoneyConsistent({ db: database, call, adminToken, journeys, before: moneyBefore, label: `round ${round} post-resend` });
  await database.close(); database = undefined;
  return nextMoney;
}

async function runDurableRound({ round, useLoop, cutTool, disk, container, api, journeys, call, adminToken, moneyBefore, counters }) {
  const power = useLoop && round % 2 === 0;
  const before = totalAcknowledged(journeys);
  await withWriters(journeys, async check => {
    await delay(200 + Math.random() * 1_500);
    check();
    if (power) cutLoopDisk(cutTool, disk, `durable-${round}`);
    owner.killContainer(container, { signal: 'KILL', expectSignalExit: !power });
  }, ({ status, step, value }) => {
    assert.ok(status >= 500, `${step} was answered ${status || 'with silence'} ${JSON.stringify(value ?? '')}\n${api.diagnostics()}`);
    counters.refused++;
  });
  for (const one of journeys) assert.ok((await one.send()).status >= 500, 'a write was acknowledged without a database');
  assert.ok(totalAcknowledged(journeys) > before, 'nothing was under way');
  await restartContainer({ container, disk, shouldRemount: power });
  return verifyDurableRound({ round, journeys, call, adminToken, moneyBefore, counters });
}

async function settleAndVerifyFinalRestart({ cutTool, disk, container, useLoop, journeys, call, adminToken, moneyBefore }) {
  for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
  database = connect();
  await attestDatabase(database);
  await assertOneOutcomeEach(database, journeys);
  const settledBefore = await assertMoneyConsistent({ db: database, call, adminToken, journeys, before: moneyBefore, label: 'settled before final restart' });
  assert.ok(settledBefore.entries.length > 0, 'no ledger entries were produced during the drill');
  for (const row of settledBefore.adminCash) {
    assert.ok(row.commissionCents > 0 && row.remittedCents === row.commissionCents && row.owedCents === 0 && row.pendingCents === 0,
      `captain ${row.driverId} did not settle cleanly: ${JSON.stringify(row)}`);
  }
  assert.equal((await call('/admin/ledger/import', { token: adminToken, body: {} })).journals, 0, 'live ledger missed an order or cash entry');
  await database.close(); database = undefined;
  if (useLoop) cutLoopDisk(cutTool, disk, 'durable-final');
  owner.killContainer(container, { signal: 'KILL', expectSignalExit: !useLoop });
  await restartContainer({ container, disk, shouldRemount: useLoop });
  await assertOneOutcomeEach(database, journeys);
  const settledAfter = await snapshotMoney(database, call, adminToken);
  assert.deepEqual(settledAfter.entries, settledBefore.entries, 'ledger_entries changed across final cut/restart');
  assert.deepEqual(settledAfter.adminCash, settledBefore.adminCash, '/admin/cash figures changed across final cut/restart');
  assert.deepEqual(settledAfter.adminLedger, settledBefore.adminLedger, '/admin/ledger balances changed across final cut/restart');
  await database.close(); database = undefined;
  return settledAfter;
}

async function runDurable(cutTool, useLoop) {
  const containerName = `${owner.runId}-pg`;
  let disk, container, api;
  try {
    if (useLoop) disk = createLoopDisk(cutTool, 'durable');
    container = owner.createContainer(containerName, buildDurableDockerArgs({ disk, useLoop }));
    const { version, call, admin, journeys } = await bootPostgresFixture({
      container,
      apiDbName: 'unused.db',
      onApi: started => { api = started; },
    });
    assert.equal((await database.one('SHOW synchronous_commit')).synchronous_commit, 'on');
    assert.equal((await database.one('SHOW fsync')).fsync, 'on');
    let moneyBefore = await assertMoneyConsistent({ db: database, call, adminToken: admin.token, journeys, before: null, label: 'initial' });
    await database.close(); database = undefined;
    if (useLoop) sh('sync', '-f', disk.root);
    const counters = { unseen: 0, refused: 0 };
    for (let round = 0; round < rounds; round++) {
      moneyBefore = await runDurableRound({ round, useLoop, cutTool, disk, container, api, journeys, call, adminToken: admin.token, moneyBefore, counters });
    }
    const settledAfter = await settleAndVerifyFinalRestart({ cutTool, disk, container, useLoop, journeys, call, adminToken: admin.token, moneyBefore });
    const totalWrites = totalAcknowledged(journeys);
    const modeLabel = useLoop
      ? `unsynced writes dropped (ext4 shutdown) ${Math.ceil(rounds / 2) + 1} times and ${Math.floor(rounds / 2)} killed servers`
      : `${rounds + 1} killed servers (SIGKILL exit 137 verified; no loop mount or ext4 shutdown)`;
    console.log(`PASS PostgreSQL ${version} [run ${owner.runId}]: ${modeLabel} over ${totalWrites} acknowledged writes, none lost or doubled; ${counters.unseen} had committed unseen, ${counters.refused} were refused; ${settledAfter.entries.length} ledger_entries and /admin/cash figures match before and after; the API reconnected by itself each time`);
  } finally {
    await finishPart(api, container, disk);
  }
}

async function seedControlBaseline({ journeys, call, adminToken, disk }) {
  assert.equal((await database.one('SHOW fsync')).fsync, 'off', 'negative control requires fsync=off');
  // Persist a non-empty healthy baseline. Only later acknowledgements count toward the 40-write threshold.
  for (const one of journeys) {
    do { assert.equal((await one.send()).status, 200, 'control baseline journey'); } while (one.next !== 'book');
  }
  await assertOneOutcomeEach(database, journeys);
  const baselineWrites = totalAcknowledged(journeys);
  const controlMoneyBefore = await assertMoneyConsistent({ db: database, call, adminToken, journeys, before: null, label: 'fsync=off healthy baseline' });
  assert.ok(controlMoneyBefore.entries.length > 0, 'missing healthy control ledger baseline');
  await database.close(); database = undefined;
  sh('sync', '-f', disk.root); // persist the settled baseline so only live writes stay unsynced
  return { baselineWrites, controlMoneyBefore };
}

async function executeControlCut({ cutTool, disk, container, journeys, baselineWrites, step }) {
  let cutReceipt, since;
  await withWriters(journeys, async check => {
    const deadline = Date.now() + 15_000;
    while (totalAcknowledged(journeys) - baselineWrites < 40) {
      check();
      if (Date.now() >= deadline) throw new Error('INCONCLUSIVE: fewer than 40 acknowledged writes before cut');
      await delay(50);
    }
    check();
    since = new Date().toISOString();
    cutReceipt = cutLoopDisk(cutTool, disk, step);
    owner.killContainer(container, { signal: 'KILL', expectSignalExit: false });
  }, ({ status }) => {
    if (status < 500) throw new Error(`INCONCLUSIVE: unexpected writer status ${status}`);
  });
  return { cutReceipt, since };
}

async function probeRecoveredData({ acknowledged, journeys, controlMoneyBefore, call, adminToken }) {
  let lostCount = 0;
  let moneyCorrupted = false;
  for (const write of acknowledged) {
    if (!(await saved(database, write))) lostCount++;
  }
  const snapshot = await snapshotMoney(database, call, adminToken);
  try {
    compareMoney({ now: snapshot, journeys, before: controlMoneyBefore, label: 'fsync=off control' });
  } catch (moneyError) {
    if (!(moneyError instanceof MoneyDiscrepancyError)) throw moneyError;
    moneyCorrupted = true;
  }
  return { lostCount, moneyCorrupted };
}

async function inspectControlRecovery({ container, since, acknowledged, journeys, controlMoneyBefore, call, adminToken }) {
  try {
    await answering(container, { maxTries: 40, since });
  } catch (error) {
    const recoveryError = error instanceof RecoveryFailure ? error : null;
    const probeError = recoveryError ? null : error;
    return { recovered: false, recoveryError, probeError, lostCount: 0, moneyCorrupted: false };
  }
  try {
    database = connect();
    await attestDatabase(database);
    const { lostCount, moneyCorrupted } = await probeRecoveredData({ acknowledged, journeys, controlMoneyBefore, call, adminToken });
    return { recovered: true, recoveryError: null, probeError: null, lostCount, moneyCorrupted };
  } catch (error) {
    return { recovered: true, recoveryError: null, probeError: error, lostCount: 0, moneyCorrupted: false };
  } finally {
    await database?.close(); database = undefined;
  }
}

/** Negative control: with fsync=off, a proven ext4 shutdown after >=40 acknowledged writes must lose writes or fail storage recovery. */
async function runControl(cutTool) {
  const containerName = `${owner.runId}-ctl`;
  let disk, container, api;
  try {
    disk = createLoopDisk(cutTool, 'control');
    container = owner.createContainer(containerName, [
      '-e', 'POSTGRES_USER=fastship_test', '-e', 'POSTGRES_DB=fastship_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
      '-e', 'PGDATA=/cut/pg/data', '-v', `${disk.root}:/cut`, '-p', `127.0.0.1:${port}:5432`, image,
      '-c', `cluster_name=${owner.runId}`, '-c', 'fsync=off', '-c', 'synchronous_commit=on', '-c', 'checkpoint_timeout=5min', '-c', 'max_wal_size=256MB',
    ]);
    const { call, admin, journeys } = await bootPostgresFixture({
      container,
      apiDbName: 'unused-control.db',
      onApi: started => { api = started; },
    });
    const { baselineWrites, controlMoneyBefore } = await seedControlBaseline({ journeys, call, adminToken: admin.token, disk });
    const step = 'control-fsync-off', identity = cutIdentity(disk.mountRecord);
    const { cutReceipt, since } = await executeControlCut({ cutTool, disk, container, journeys, baselineWrites, step });
    const acknowledged = journeys.flatMap(one => one.acknowledged);
    remountLoopDisk(disk);
    owner.verifyContainer(container);
    sh('docker', 'start', container.id);
    const outcome = await inspectControlRecovery({ container, since, acknowledged, journeys, controlMoneyBefore, call, adminToken: admin.token });
    const verdict = classifyNegativeControl({
      cutReceipt, ...identity,
      runId: owner.runId,
      step,
      acknowledgedCount: acknowledged.length - baselineWrites,
      minAcknowledged: 40,
      ...outcome,
    });
    const detail = `${verdict.lostCount ? ` lost ${verdict.lostCount}` : ''}${verdict.moneyCorrupted ? ' and broke ledger/cash parity' : ''}`;
    console.log(`PASS negative control (fsync=off) [run ${owner.runId}]: proven cut (${verdict.outcome}) after ${acknowledged.length - baselineWrites} new acknowledged writes${detail}`);
  } finally {
    await finishPart(api, container, disk);
  }
}

let runError = null;
try {
  work = owner.createWorkDir('wind-pgcut-');
  if (needsLoop) {
    verifyDaemon();
    image = sh('docker', 'image', 'inspect', '--format', '{{.Id}}', requestedImage).trim();
    assert.match(image, /^sha256:[0-9a-f]{64}$/, 'Preload and verify the approved PostgreSQL image before mounting disks');
    console.log(`PostgreSQL image ${requestedImage} resolved to ${image} for both parts`);
  }
  const cutTool = join(work, 'cut');
  if (needsLoop) sh('cc', '-O1', '-DCUT_TOOL', '-o', cutTool, fileURLToPath(new URL('./support/storage-cut.c', import.meta.url)));
  if (part === 'kill') {
    await owner.trackWork(() => runDurable(cutTool, false));
  } else {
    if (!part || part === 'durable') await owner.trackWork(() => runDurable(cutTool, true));
    if (!part || part === 'control') await owner.trackWork(() => runControl(cutTool));
  }
} catch (error) {
  runError = error;
  throw error;
} finally {
  try {
    await owner.teardown({ discoverDocker: true });
  } catch (teardownError) {
    if (!runError) throw teardownError;
    console.error(teardownError.message);
  } finally { removeSignals(); }
}
