// RG-06A on PostgreSQL: the server is killed, or the unsynced writes of its ext4 disk are dropped (ext4 shutdown), while eight parcels move at once and the
// API stays up. Compares ledger_entries, /admin/ledger and /admin/cash figures before and after cuts/restarts, and runs an fsync=off negative control so the
// drill proves it can fail. Same journeys, checks and limits as tests/power-cut-drill.mjs; the tables live on a disposable loop-mounted disk
// in a throwaway container. A physical power cut stays open. How and when to run it: docs/operations/storage-drills.md.
// Needs Linux, root, Docker, `cc` and `mkfs.ext4` (for full durable + control runs), so it is not part of `npm test`.
// `--part=kill` runs only killed-server rounds + ledger/admin-cash checks on a throwaway container (no loop mount or ext4 shutdown).
//   sudo node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18 [--rounds=12] [--port=55492] [--part=durable|control|kill]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Persistence } from '../server/db/persistence.ts';
import { initializePostgres } from '../server/db/postgres-schema.ts';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller } from './support/api.mjs';
import { assertOneOutcomeEach, journey, saved, seedPeople } from './support/durable-journey.mjs';

const option = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const image = option('image'), major = option('major'), part = option('part');
const rounds = Number(option('rounds', part === 'kill' ? 4 : 12)), port = Number(option('port', 55492));
const validParts = ['durable', 'control', 'kill'];
assert.ok(image && /^\d+$/.test(major ?? ''), 'Name the server image and its major version: --image=postgis/postgis:18-3.6 --major=18');
assert.ok(!part || validParts.includes(part), `--part is one of ${validParts.join(', ')}`);
assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, '--port takes a TCP port between 1024 and 65535');
const minRounds = part === 'kill' ? 1 : 2;
assert.ok(Number.isSafeInteger(rounds) && rounds >= minRounds,
  part === 'kill' ? '--rounds takes a whole number from 1' : '--rounds takes a whole number from 2: one dropped-writes round and one killed server');
const needsLoop = part !== 'kill';
if (needsLoop) assert.ok(process.platform === 'linux' && process.getuid() === 0, 'This drill mounts disk images: run it as root on Linux (or pass --part=kill for killed-server rounds only)');

const hasTool = name => spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', '_', name], { stdio: 'ignore' }).status === 0;
const neededTools = needsLoop ? ['docker', 'cc', 'mkfs.ext4', 'mount', 'umount'] : ['docker'];
const missingTools = neededTools.filter(name => !hasTool(name));
assert.equal(missingTools.length, 0, `Missing required tools on PATH: ${missingTools.join(', ')}`);

const sh = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const delay = ms => new Promise(done => setTimeout(done, ms));
const connectionString = `postgresql://fastship_test@127.0.0.1:${port}/fastship_test`, schema = 'wp03_cut';
const owed = 300;
const runTag = `${process.pid}-${randomBytes(2).toString('hex')}`;
const containers = new Set(), mounts = new Set();
let work, api, database, cleaned = false;

function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (api?.child && api.child.exitCode === null && api.child.signalCode === null) {
    try { api.child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  for (const name of [...containers]) spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' });
  for (const mountPoint of [...mounts]) spawnSync('umount', ['-l', mountPoint], { stdio: 'ignore' });
  if (work) rmSync(work, { recursive: true, force: true });
}
for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    cleanup();
    process.exit(exitCode);
  });
}

const connect = () => new Persistence({ connectionString, poolSize: 2, pool: { options: `-c search_path=${schema},public` }, statementTimeoutMs: 30_000, lockTimeoutMs: 30_000 });
async function answering(containerName, maxTries = 80) {
  for (let i = 0; i < maxTries; i++) {
    const probe = new Persistence({ connectionString, poolSize: 1 });
    try { return (await probe.one("SELECT current_setting('server_version') AS version")).version; }
    catch {
      if (i >= 4) {
        const state = spawnSync('docker', ['inspect', '-f', '{{.State.Status}}', containerName], { encoding: 'utf8' });
        if (state.status === 0 && ['exited', 'dead'].includes(state.stdout.trim())) break;
      }
      await delay(250);
    } finally { await probe.close().catch(() => {}); }
  }
  const logs = spawnSync('docker', ['logs', '--tail', '30', containerName], { encoding: 'utf8' });
  throw new Error(`PostgreSQL (${containerName}) did not come back:\n${logs.stdout ?? ''}${logs.stderr ?? ''}`);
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
    id: Number(row.id),
    journalId: String(row.journal_id),
    businessRef: String(row.business_ref),
    kind: String(row.kind),
    orderId: row.order_id == null ? null : Number(row.order_id),
    cashEntryId: row.cash_entry_id == null ? null : Number(row.cash_entry_id),
    accountCode: String(row.account_code),
    accountKind: String(row.account_kind),
    ownerId: row.owner_id == null ? null : Number(row.owner_id),
    debitMinor: Number(row.debit_minor),
    creditMinor: Number(row.credit_minor),
  }));
}

async function readAdminCash(call, adminToken) {
  const rows = await call('/admin/cash', { token: adminToken });
  return rows.map(row => ({
    driverId: Number(row.driverId),
    commissionCents: Number(row.commissionCents),
    discountsCents: Number(row.discountsCents),
    adjustmentsCents: Number(row.adjustmentsCents),
    remittedCents: Number(row.remittedCents),
    pendingCents: Number(row.pendingCents),
    shopCents: Number(row.shopCents),
    owedCents: Number(row.owedCents),
    lastRemittanceAt: row.lastRemittanceAt == null ? null : Number(row.lastRemittanceAt),
  })).sort((a, b) => a.driverId - b.driverId);
}

async function readAdminLedger(call, adminToken) {
  const rows = await call('/admin/ledger', { token: adminToken });
  return rows.map(row => ({
    code: String(row.code),
    kind: String(row.kind),
    ownerId: row.owner_id == null ? null : Number(row.owner_id),
    balanceMinor: Number(row.balance_minor),
  })).sort((a, b) => a.code.localeCompare(b.code));
}

async function snapshotMoney(db, call, adminToken) {
  const [entries, adminCash, adminLedger] = await Promise.all([
    readLedgerEntries(db),
    readAdminCash(call, adminToken),
    readAdminLedger(call, adminToken),
  ]);
  return { entries, adminCash, adminLedger };
}

/** Verifies ledger_entries, /admin/ledger and /admin/cash agree with each other, with committed SQL rows, and with `before`. */
async function assertMoneyConsistent(db, call, adminToken, journeys, before, label) {
  const now = await snapshotMoney(db, call, adminToken);
  if (before) {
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
  // Every journal balances debits = credits > 0, and balances computed from ledger_entries match /admin/ledger.
  const byJournal = new Map(), byRef = new Map(), balances = new Map();
  for (const entry of now.entries) {
    (byJournal.get(entry.journalId) ?? byJournal.set(entry.journalId, []).get(entry.journalId)).push(entry);
    (byRef.get(entry.businessRef) ?? byRef.set(entry.businessRef, []).get(entry.businessRef)).push(entry);
    balances.set(entry.accountCode, (balances.get(entry.accountCode) ?? 0) + entry.debitMinor - entry.creditMinor);
  }
  for (const [journalId, lines] of byJournal) {
    assert.ok(lines.length >= 2, `${label}: journal ${journalId} has fewer than 2 entries`);
    const debits = lines.reduce((sum, line) => sum + line.debitMinor, 0);
    const credits = lines.reduce((sum, line) => sum + line.creditMinor, 0);
    assert.ok(debits > 0 && debits === credits, `${label}: journal ${journalId} is unbalanced (${debits} vs ${credits})`);
  }
  for (const account of now.adminLedger) {
    assert.equal(account.balanceMinor, balances.get(account.code) ?? 0, `${label}: /admin/ledger disagrees with ledger_entries for ${account.code}`);
  }
  const completedCount = Number((await db.one("SELECT COUNT(*) AS n FROM orders WHERE status = 'completed'")).n);
  const confirmedCount = Number((await db.one("SELECT COUNT(*) AS n FROM cash_entries WHERE kind = 'remittance' AND status = 'confirmed'")).n);
  assert.equal(byJournal.size, completedCount + confirmedCount, `${label}: ledger_journals count disagrees with completed orders + confirmed remittances`);
  assert.equal(now.entries.length, 2 * (completedCount + confirmedCount), `${label}: ledger_entries count disagrees with completed orders + confirmed remittances`);
  for (const write of journeys.flatMap(item => item.acknowledged)) {
    if (write.step === 'deliver') {
      const lines = byRef.get(`order:${write.orderId}:commission`);
      assert.ok(lines && lines.length === 2, `${label}: missing commission journal for order ${write.orderId}`);
      const sorted = lines.map(l => [l.accountCode, l.debitMinor, l.creditMinor]).sort((a, b) => a[0].localeCompare(b[0]));
      assert.deepEqual(sorted, [[`driver:${write.captainId}:receivable`, owed, 0], ['platform:revenue', 0, owed]], `${label}: wrong commission entries for order ${write.orderId}`);
    }
    if (write.step === 'confirm') {
      const lines = byRef.get(`cash-entry:${write.entryId}`);
      assert.ok(lines && lines.length === 2, `${label}: missing remittance journal for cash_entry ${write.entryId}`);
      const sorted = lines.map(l => [l.accountCode, l.debitMinor, l.creditMinor]).sort((a, b) => a[0].localeCompare(b[0]));
      assert.deepEqual(sorted, [[`driver:${write.captainId}:receivable`, 0, owed], ['platform:provider_clearing', owed, 0]], `${label}: wrong remittance entries for cash_entry ${write.entryId}`);
    }
  }
  // /admin/cash agrees with /admin/ledger and SQL aggregates per captain and across platform accounts.
  assert.equal(now.adminCash.length, journeys.length, `${label}: /admin/cash captain count`);
  let totalCommission = 0, totalRemitted = 0;
  for (const row of now.adminCash) {
    const driverDone = Number((await db.one("SELECT COUNT(*) AS n FROM orders WHERE driver_id = ? AND status = 'completed'", row.driverId)).n);
    const driverConfirmed = Number((await db.one("SELECT COUNT(*) AS n FROM cash_entries WHERE driver_id = ? AND kind = 'remittance' AND status = 'confirmed'", row.driverId)).n);
    const driverPending = Number((await db.one("SELECT COUNT(*) AS n FROM cash_entries WHERE driver_id = ? AND kind = 'remittance' AND status = 'pending'", row.driverId)).n);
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
  return now;
}

function createLoopDisk(cutTool, prefix) {
  const root = join(work, `${prefix}-disk`), file = join(work, `${prefix}.img`), token = randomBytes(32).toString('hex');
  mkdirSync(root);
  sh('truncate', '-s', '1500M', file);
  sh('mkfs.ext4', '-q', '-m', '0', file);
  sh('mount', '-o', 'loop', file, root);
  mounts.add(root);
  const backing = realpathSync(file);
  writeFileSync(join(root, '.wind-drill-token'), token);
  mkdirSync(join(root, 'pg'));
  sh('sync', '-f', root);
  // Confirm the shutdown guard allows only this exact loop disk + backing file + token.
  assert.equal(spawnSync(cutTool, ['--check', root, backing, token], { stdio: 'ignore' }).status, 0, 'the disposable disk itself must be allowed');
  assert.equal(spawnSync(cutTool, ['--check', root, backing, '0'.repeat(64)], { stdio: 'ignore' }).status, 3, 'a wrong token must be refused');
  assert.equal(spawnSync(cutTool, ['--check', work, backing, token], { stdio: 'ignore' }).status, 3, 'a host folder must be refused');
  return { root, file, backing, token };
}

function stopContainer(containerName) {
  spawnSync('docker', ['rm', '-f', '-v', containerName], { stdio: 'ignore' });
  containers.delete(containerName);
}

function unmountDisk(disk) {
  if (!disk) return;
  spawnSync('umount', ['-l', disk.root], { stdio: 'ignore' });
  mounts.delete(disk.root);
  rmSync(disk.file, { force: true });
}

async function runDurable(cutTool, useLoop) {
  const containerName = `wind-drill-pg-${runTag}`;
  let disk;
  try {
    const dockerArgs = ['run', '-d', '--name', containerName,
      '-e', 'POSTGRES_USER=fastship_test', '-e', 'POSTGRES_DB=fastship_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
      '-p', `127.0.0.1:${port}:5432`];
    if (useLoop) {
      disk = createLoopDisk(cutTool, 'durable');
      dockerArgs.push('-e', 'PGDATA=/cut/pg/data', '-v', `${disk.root}:/cut`);
    }
    dockerArgs.push(image, '-c', 'checkpoint_timeout=30s', '-c', 'max_wal_size=32MB');
    containers.add(containerName);
    sh('docker', ...dockerArgs);
    await delay(4_000); // the image restarts its server once after creating the database
    const version = await answering(containerName);
    assert.equal(version.split('.')[0], major, `this server is PostgreSQL ${version}, not ${major}`);
    database = connect();
    await initializePostgres(database, schema);
    api = await startApiProcess({ DB_PATH: join(work, 'unused.db'), WIND_DATABASE_URL: connectionString, WIND_POSTGRES_TEST_ONLY: '1', WIND_POSTGRES_TEST_SCHEMA: schema });
    const call = apiCaller(() => api.base);
    const { admin, pairs } = await seedPeople(database, 8), journeys = pairs.map(pair => journey({ base: () => api.base, admin, ...pair }));
    assert.equal((await database.one('SHOW synchronous_commit')).synchronous_commit, 'on');
    assert.equal((await database.one('SHOW fsync')).fsync, 'on');
    let moneyBefore = await assertMoneyConsistent(database, call, admin.token, journeys, null, 'initial');
    await database.close(); database = undefined;
    if (useLoop) sh('sync', '-f', disk.root); // the image's own setup files are written without a sync; only Wind's writes are on trial
    let unseen = 0, refused = 0;
    for (let round = 0; round < rounds; round++) {
      const power = useLoop && round % 2 === 0, before = journeys.reduce((n, one) => n + one.acknowledged.length, 0);
      const running = Promise.all(journeys.map(async one => { for (;;) { const { status, step, value } = await one.send(); if (status !== 200) { assert.ok(status >= 500, `${step} was answered ${status || `with silence; the API ${api.child.exitCode ?? api.child.signalCode ?? 'is still running'}`} ${JSON.stringify(value ?? '')}\n${api.diagnostics()}`); refused++; return; } } }));
      running.catch(() => {}); // awaited below, after the cut
      await delay(200 + Math.random() * 1_500);
      if (power) sh(cutTool, disk.root, disk.backing, disk.token);
      sh('sh', '-c', `docker kill -s KILL ${containerName} || true`); // PostgreSQL stops by itself when its log cannot be written
      sh('docker', 'wait', containerName);
      await running;
      for (const one of journeys) assert.ok((await one.send()).status >= 500, 'a write was acknowledged without a database');
      assert.ok(journeys.reduce((n, one) => n + one.acknowledged.length, 0) > before, 'nothing was under way');
      if (power) { sh('umount', disk.root); sh('mount', '-o', 'loop', disk.file, disk.root); }
      sh('docker', 'start', containerName);
      await answering(containerName);
      database = connect();
      for (const one of journeys) {
        for (const write of one.acknowledged) assert.ok(await saved(database, write), `round ${round}: acknowledged ${write.step} was lost`);
        if (await saved(database, one.pending)) unseen++;
        const again = await one.send(); // the API was never restarted
        assert.equal(again.status, 200, `round ${round}: resent ${again.step} answered ${again.status} ${JSON.stringify(again.value)}`);
      }
      await assertOneOutcomeEach(database, journeys);
      moneyBefore = await assertMoneyConsistent(database, call, admin.token, journeys, moneyBefore, `round ${round}`);
      await database.close(); database = undefined;
    }
    // Finish every in-progress parcel so every booked order is delivered, remitted and confirmed, then compare ledger_entries,
    // /admin/ledger and /admin/cash verbatim before and after one final quiescent cut/restart.
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    database = connect();
    await assertOneOutcomeEach(database, journeys);
    const settledBefore = await assertMoneyConsistent(database, call, admin.token, journeys, moneyBefore, 'settled before final restart');
    assert.ok(settledBefore.entries.length > 0, 'no ledger entries were produced during the drill');
    for (const row of settledBefore.adminCash) {
      assert.ok(row.commissionCents > 0 && row.remittedCents === row.commissionCents && row.owedCents === 0 && row.pendingCents === 0,
        `captain ${row.driverId} did not settle cleanly: ${JSON.stringify(row)}`);
    }
    assert.equal((await call('/admin/ledger/import', { token: admin.token, body: {} })).journals, 0, 'live ledger missed an order or cash entry');
    await database.close(); database = undefined;
    if (useLoop) sh(cutTool, disk.root, disk.backing, disk.token);
    sh('sh', '-c', `docker kill -s KILL ${containerName} || true`);
    sh('docker', 'wait', containerName);
    if (useLoop) { sh('umount', disk.root); sh('mount', '-o', 'loop', disk.file, disk.root); }
    sh('docker', 'start', containerName);
    await answering(containerName);
    database = connect();
    const settledAfter = await snapshotMoney(database, call, admin.token);
    assert.deepEqual(settledAfter.entries, settledBefore.entries, 'ledger_entries changed across final cut/restart');
    assert.deepEqual(settledAfter.adminCash, settledBefore.adminCash, '/admin/cash figures changed across final cut/restart');
    assert.deepEqual(settledAfter.adminLedger, settledBefore.adminLedger, '/admin/ledger balances changed across final cut/restart');
    await database.close(); database = undefined;
    const totalWrites = journeys.reduce((n, one) => n + one.acknowledged.length, 0);
    const modeLabel = useLoop
      ? `unsynced writes dropped (ext4 shutdown) ${Math.ceil(rounds / 2) + 1} times and ${Math.floor(rounds / 2)} killed servers`
      : `${rounds + 1} killed servers (no loop mount or ext4 shutdown)`;
    console.log(`PASS PostgreSQL ${version}: ${modeLabel} over ${totalWrites} acknowledged writes, none lost or doubled; ${unseen} had committed unseen, ${refused} were refused; ${settledAfter.entries.length} ledger_entries and /admin/cash figures match before and after; the API reconnected by itself each time`);
  } finally {
    await api?.stop().catch(() => {}); api = undefined;
    await database?.close().catch(() => {}); database = undefined;
    stopContainer(containerName);
    unmountDisk(disk);
  }
}

/** Negative control: with fsync=off, the same ext4 shutdown must lose acknowledged writes or fail recovery. */
async function runControl(cutTool) {
  const containerName = `wind-drill-pg-ctl-${runTag}`;
  let disk;
  try {
    disk = createLoopDisk(cutTool, 'control');
    containers.add(containerName);
    sh('docker', 'run', '-d', '--name', containerName,
      '-e', 'POSTGRES_USER=fastship_test', '-e', 'POSTGRES_DB=fastship_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
      '-e', 'PGDATA=/cut/pg/data', '-v', `${disk.root}:/cut`, '-p', `127.0.0.1:${port}:5432`, image,
      '-c', 'fsync=off', '-c', 'synchronous_commit=on', '-c', 'checkpoint_timeout=5min', '-c', 'max_wal_size=256MB');
    await delay(4_000);
    const version = await answering(containerName);
    assert.equal(version.split('.')[0], major, `this server is PostgreSQL ${version}, not ${major}`);
    database = connect();
    await initializePostgres(database, schema);
    api = await startApiProcess({ DB_PATH: join(work, 'unused-control.db'), WIND_DATABASE_URL: connectionString, WIND_POSTGRES_TEST_ONLY: '1', WIND_POSTGRES_TEST_SCHEMA: schema });
    const { admin, pairs } = await seedPeople(database, 8), journeys = pairs.map(pair => journey({ base: () => api.base, admin, ...pair }));
    assert.equal((await database.one('SHOW fsync')).fsync, 'off', 'negative control requires fsync=off');
    await database.close(); database = undefined;
    sh('sync', '-f', disk.root); // persist the schema and seeded users so only the live writes below stay unsynced
    const running = Promise.all(journeys.map(async one => {
      for (;;) {
        const { status } = await one.send();
        if (status !== 200) return;
      }
    }));
    running.catch(() => {});
    const deadline = Date.now() + 15_000;
    while (journeys.reduce((n, one) => n + one.acknowledged.length, 0) < 40 && Date.now() < deadline) await delay(50);
    assert.ok(journeys.reduce((n, one) => n + one.acknowledged.length, 0) > 0, 'negative control produced no acknowledged writes before cutting');
    sh(cutTool, disk.root, disk.backing, disk.token);
    sh('sh', '-c', `docker kill -s KILL ${containerName} || true`);
    sh('docker', 'wait', containerName);
    await running;
    const acknowledged = journeys.flatMap(one => one.acknowledged);
    sh('umount', disk.root);
    sh('mount', '-o', 'loop', disk.file, disk.root);
    sh('docker', 'start', containerName);
    let recovered = true;
    try { await answering(containerName, 40); } catch { recovered = false; }
    if (!recovered) {
      console.log(`PASS negative control (fsync=off): ext4 shutdown broke PostgreSQL recovery after ${acknowledged.length} acknowledged writes`);
      return;
    }
    database = connect();
    let lost = 0;
    for (const write of acknowledged) {
      const ok = await saved(database, write).catch(() => false);
      if (!ok) lost++;
    }
    let moneyBroken = false;
    try {
      await assertMoneyConsistent(database, apiCaller(() => api.base), admin.token, journeys, null, 'fsync=off control');
    } catch { moneyBroken = true; }
    await database.close(); database = undefined;
    assert.ok(lost > 0 || moneyBroken, 'fsync=off was active and the ext4 shutdown lost nothing: this drill proves nothing');
    console.log(`PASS negative control (fsync=off): ext4 shutdown lost ${lost} of ${acknowledged.length} acknowledged writes${moneyBroken ? ' and broke ledger/cash consistency' : ''}`);
  } finally {
    await api?.stop().catch(() => {}); api = undefined;
    await database?.close().catch(() => {}); database = undefined;
    stopContainer(containerName);
    unmountDisk(disk);
  }
}

try {
  work = mkdtempSync(join(tmpdir(), 'wind-pgcut-'));
  const cutTool = join(work, 'cut');
  if (needsLoop) sh('cc', '-O1', '-DCUT_TOOL', '-o', cutTool, fileURLToPath(new URL('./support/storage-cut.c', import.meta.url)));
  if (part === 'kill') {
    await runDurable(cutTool, false);
  } else {
    if (!part || part === 'durable') await runDurable(cutTool, true);
    if (!part || part === 'control') await runControl(cutTool);
  }
} finally {
  await api?.stop().catch(() => {});
  await database?.close().catch(() => {});
  cleanup();
}
