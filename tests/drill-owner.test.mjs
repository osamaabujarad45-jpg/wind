// Harmless mocked unit tests for tests/support/drill-owner.mjs: runs without root, Docker or any mount.
// Covers stale/wrong token, replaced workspace/mount path, half-finished setup, failed detach preserving workspace,
// missing/failed cut receipt (INCOMPLETE), connection/query/non-storage error in negative control (INCONCLUSIVE),
// worker pool stop-scheduling + await-all, teardown error failing the run, and PostgreSQL destination verification.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classifyNegativeControl,
  createDrillOwner,
  INCOMPLETE,
  INCONCLUSIVE,
  verifyCutReceipt,
  verifyPostgresDestination,
} from './support/drill-owner.mjs';

const makeLoopDev = (minor = 5) => Number((7n << 8n) | BigInt(minor));

// --- 1. Stale token and replaced path refused before action ---
{
  const scratch = mkdtempSync(join(tmpdir(), 'wind-owner-mock-'));
  try {
    const root = join(scratch, 'mnt'), file = join(scratch, 'disk.img'), sysfs = join(scratch, 'sysfs');
    mkdirSync(root);
    writeFileSync(file, 'fake-image');
    const token = 'a'.repeat(64);
    writeFileSync(join(root, '.wind-drill-token'), token);
    const loopDev = makeLoopDev(5);
    mkdirSync(join(sysfs, '7:5', 'loop'), { recursive: true });
    writeFileSync(join(sysfs, '7:5', 'loop', 'backing_file'), `${realpathSync(file)}\n`);

    const { readFileSync: realRead } = await import('node:fs');
    let currentToken = token;
    let currentRootDev = loopDev;
    let rootIsSymlink = false;
    const mockFs = {
      existsSync: () => true,
      mkdtempSync: () => scratch,
      realpathSync: p => realpathSync(p),
      readFileSync: (p, enc) => {
        if (p === join(realpathSync(root), '.wind-drill-token')) return currentToken;
        return realRead(p, enc);
      },
      lstatSync: p => {
        const real = realpathSync(p);
        if (real === realpathSync(root)) return { isDirectory: () => !rootIsSymlink, isFile: () => false, isSymbolicLink: () => rootIsSymlink, dev: currentRootDev, ino: 101 };
        if (real === realpathSync(file)) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: 2049, ino: 202 };
        if (p === join(realpathSync(root), '.wind-drill-token')) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: currentRootDev, ino: 303 };
        return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 2049, ino: 404 };
      },
      rmSync: () => {},
    };

    const owner = createDrillOwner({ kind: 'mock', runId: 'run-1', fsApi: mockFs, sysfsBlockRoot: sysfs });
    const rec = owner.registerLoopMount({ root, file, token });
    assert.equal(owner.verifyLoopMount(rec), true);

    // Stale token refused
    currentToken = 'b'.repeat(64);
    assert.throws(() => owner.verifyLoopMount(rec), /stale or wrong token/i);
    currentToken = token;

    // Replaced path (symlink or different device) refused
    rootIsSymlink = true;
    assert.throws(() => owner.verifyLoopMount(rec), /identity changed/i);
    rootIsSymlink = false;
    currentRootDev = makeLoopDev(6);
    assert.throws(() => owner.verifyLoopMount(rec), /identity changed/i);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// --- 2. Replaced workspace path refused on verifyWorkDir & teardown ---
{
  let ino = 111;
  let removed = false;
  const mockFs = {
    existsSync: () => !removed,
    mkdtempSync: () => '/tmp/wind-mock-ws',
    realpathSync: p => p,
    lstatSync: () => ({ isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 10, ino }),
    readFileSync: () => '',
    rmSync: () => { removed = true; },
  };
  const owner = createDrillOwner({ kind: 'mock', runId: 'run-ws', fsApi: mockFs });
  owner.createWorkDir('wind-mock-');
  assert.equal(owner.verifyWorkDir().ino, 111);
  ino = 999; // replaced directory
  assert.throws(() => owner.verifyWorkDir(), /identity changed/i);
  await assert.rejects(() => owner.teardown(), /Teardown failed.*identity changed/is);
  assert.equal(removed, false, 'replaced workspace must never be deleted');
}

// --- 3. Half-finished Docker setup: never record uncreated name, discover only label-owned IDs ---
{
  const dockerState = {
    containers: new Map([
      ['foreign999999', { id: 'foreign999999', label: 'other-run', running: true }],
    ]),
    networks: new Map(),
    removed: [],
  };
  let createCalls = 0;
  const mockRun = (cmd, args) => {
    assert.equal(cmd, 'docker');
    if (args[0] === 'run') {
      createCalls++;
      // Simulate partial creation: docker created a labeled container then failed to start it (nonzero exit).
      if (createCalls === 1) {
        dockerState.containers.set('abc123456789', { id: 'abc123456789', label: 'run-half', running: false });
        return { status: 125, stdout: '', stderr: 'port already allocated' };
      }
      dockerState.containers.set('def123456789', { id: 'def123456789', label: 'run-half', running: true });
      return { status: 0, stdout: 'def123456789\n', stderr: '' };
    }
    if (args[0] === 'ps') {
      const filter = args[args.indexOf('--filter') + 1];
      const want = filter.split('=')[2];
      const ids = [...dockerState.containers.values()].filter(c => c.label === want).map(c => c.id);
      return { status: 0, stdout: ids.join('\n'), stderr: '' };
    }
    if (args[0] === 'network' && args[1] === 'ls') return { status: 0, stdout: '', stderr: '' };
    if (args[0] === 'inspect') {
      const id = args.at(-1);
      const c = dockerState.containers.get(id);
      if (!c) return { status: 1, stdout: '', stderr: 'No such object' };
      return { status: 0, stdout: `${c.id} ${c.label}\n`, stderr: '' };
    }
    if (args[0] === 'rm') {
      const id = args.at(-1);
      dockerState.containers.delete(id);
      dockerState.removed.push(id);
      return { status: 0, stdout: id, stderr: '' };
    }
    return { status: 1, stdout: '', stderr: `unexpected docker args: ${args.join(' ')}` };
  };
  const owner = createDrillOwner({ kind: 'mock', runId: 'run-half', run: mockRun });
  assert.throws(() => owner.createContainer('c1', ['img']), /docker run failed/i);
  assert.equal(owner.containers.length, 0, 'failed creation must not record an unverified container');
  await owner.teardown({ discoverDocker: true });
  assert.deepEqual(dockerState.removed, ['abc123456789'], 'only label-owned orphan removed');
  assert.ok(dockerState.containers.has('foreign999999'), 'foreign container untouched');
}

// --- 4. Failed detach preserves workspace AND fails teardown ---
{
  const scratch = mkdtempSync(join(tmpdir(), 'wind-detach-mock-'));
  try {
    const root = join(scratch, 'mnt'), file = join(scratch, 'disk.img'), sysfs = join(scratch, 'sysfs');
    mkdirSync(root);
    writeFileSync(file, 'img');
    const token = 'c'.repeat(64);
    writeFileSync(join(root, '.wind-drill-token'), token);
    const loopDev = makeLoopDev(7);
    mkdirSync(join(sysfs, '7:7', 'loop'), { recursive: true });
    writeFileSync(join(sysfs, '7:7', 'loop', 'backing_file'), `${realpathSync(file)}\n`);
    const { readFileSync: realRead } = await import('node:fs');
    let rmCalled = false;
    const mockFs = {
      existsSync: p => p !== '/proc/mounts',
      mkdtempSync: () => scratch,
      realpathSync: p => realpathSync(p),
      readFileSync: (p, enc) => realRead(p, enc),
      lstatSync: p => {
        const real = realpathSync(p);
        if (real === realpathSync(root)) return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: loopDev, ino: 11 };
        if (real === realpathSync(file)) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: 2049, ino: 22 };
        if (p === join(realpathSync(root), '.wind-drill-token')) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: loopDev, ino: 33 };
        return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 2049, ino: 44 };
      },
      rmSync: () => { rmCalled = true; },
    };
    const mockRun = cmd => {
      assert.equal(cmd, 'umount');
      return { status: 32, stdout: '', stderr: 'target is busy' };
    };
    const owner = createDrillOwner({ kind: 'mock', runId: 'run-detach', run: mockRun, fsApi: mockFs, sysfsBlockRoot: sysfs });
    owner.createWorkDir('wind-detach-');
    owner.registerLoopMount({ root, file, token });
    await assert.rejects(() => owner.teardown(), /Teardown failed.*preserved workspace/is);
    assert.equal(rmCalled, false, 'workspace must never be deleted when detach failed');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// --- 5. Missing, partial, wrong-run or failed cut receipt -> INCOMPLETE ---
{
  assert.throws(() => verifyCutReceipt('', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-OK other-run s1 7:5\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-OK r1 other-step 7:5\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-FAILED r1 s1 1\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.equal(verifyCutReceipt('1 write wind.db-wal 4096 r1 s1\nCUT-OK r1 s1 7:5\n', { runId: 'r1', step: 's1' }), 'CUT-OK r1 s1 7:5');
}

// --- 6. Negative control strict classification: connection/query/non-storage errors -> INCONCLUSIVE ---
{
  const goodReceipt = 'CUT-OK r1 s1 7:5';
  // Missing receipt -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    cutReceipt: null, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 5,
  }), new RegExp(INCONCLUSIVE));
  // Too few acknowledged writes -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 5, minAcknowledged: 20, recovered: true, lostCount: 5,
  }), new RegExp(INCONCLUSIVE));
  // Connection/query error during probe -> INCONCLUSIVE (never counted as lost writes!)
  assert.throws(() => classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 0,
    probeError: new Error('ECONNREFUSED 127.0.0.1:55492'),
  }), new RegExp(INCONCLUSIVE));
  // Non-storage restart failure (e.g. auth/port/docker error) -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: false,
    recoveryError: new Error('password authentication failed for user fastship_test'),
  }), new RegExp(INCONCLUSIVE));
  // Verified storage damage recovery failure -> PASS
  assert.equal(classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: false,
    recoveryError: new Error('PANIC: could not locate a valid checkpoint record'),
  }).outcome, 'storage_recovery_failed');
  // Objectively missing acknowledged writes -> PASS
  assert.equal(classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 4,
  }).outcome, 'writes_lost');
  // Recovered with 0 lost writes and intact money -> FAILED
  assert.throws(() => classifyNegativeControl({
    cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 0,
  }), /FAILED/);
}

// --- 7. Worker pool stops scheduling on first error and awaits all started workers before returning ---
{
  const owner = createDrillOwner({ kind: 'mock', runId: 'run-pool' });
  const started = [], finished = [];
  await assert.rejects(() => owner.runPool([1, 2, 3, 4, 5], 2, async item => {
    started.push(item);
    if (item === 1) { await new Promise(r => setTimeout(r, 15)); throw new Error('boom'); }
    await new Promise(r => setTimeout(r, 40));
    finished.push(item);
  }), /boom/);
  assert.deepEqual(started.sort((a, b) => a - b), [1, 2], 'pool stopped scheduling after worker 1 failed');
  assert.deepEqual(finished, [2], 'pool awaited sibling worker 2 before returning');
}

// --- 8. verifyPostgresDestination rejects inherited PG env, query overrides, wrong DB, wrong major, public IP ---
{
  const fakeClient = (peer, db, serverAddr, version) => ({
    connection: { stream: { remoteAddress: peer, remotePort: 55499 } },
    query: async () => ({ rows: [{ version, database: db, server_addr: serverAddr, server_port: 5432 }] }),
  });
  await assert.rejects(() => verifyPostgresDestination(fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test?dbname=prod', { env: {} }), /Refusing PostgreSQL URL/);
  await assert.rejects(() => verifyPostgresDestination(fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { env: { PGHOST: 'remote.db' } }), /ambiguous inherited/);
  await assert.rejects(() => verifyPostgresDestination(fakeClient('10.0.0.5', 'fastship_test', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { env: {} }), /not loopback/);
  await assert.rejects(() => verifyPostgresDestination(fakeClient('127.0.0.1', 'postgres', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { env: {} }), /not fastship_test/);
  await assert.rejects(() => verifyPostgresDestination(fakeClient('127.0.0.1', 'fastship_test', '8.8.8.8', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { env: {} }), /not a local or private/);
  await assert.rejects(() => verifyPostgresDestination(fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { requiredMajor: 16, env: {} }), /not 16/);
  const ok = await verifyPostgresDestination(fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6'),
    'postgresql://fastship_test@127.0.0.1:55499/fastship_test', { requiredMajor: 18, env: {} });
  assert.equal(ok.database, 'fastship_test');
  assert.equal(ok.serverAddress, '172.17.0.2');
}

console.log('PASS drill-owner: ownership, replaced path, partial setup, failed detach, receipts, negative control, worker pool and PG destination checks passed');
