// Harmless mocked unit tests for tests/support/drill-owner.mjs: runs without root, Docker or any mount.
// Covers stale/wrong token, replaced workspace/mount path, half-finished setup, failed detach preserving workspace,
// missing/failed cut receipt (INCOMPLETE), connection/query/non-storage error in negative control (INCONCLUSIVE),
// worker pool stop-scheduling + await-all, teardown error failing the run, and PostgreSQL destination verification.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerPostgresTestGuard, runtimePersistence } from '../server/db/runtime.ts';
import { journey, saved } from './support/durable-journey.mjs';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertDedicatedHost,
  classifyNegativeControl,
  operationWitnesses,
  createDrillOwner,
  INCOMPLETE,
  INCONCLUSIVE,
  ownedSchemaHook,
  verifyCutReceipt,
  verifyPostgresDestination,
} from './support/drill-owner.mjs';

const manifestFs = { writeFileSync() {}, renameSync() {} };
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
    let currentRootDev = 2049, currentRootIno = 101;
    let rootIsSymlink = false;
    const mockFs = {
      ...manifestFs,
      existsSync: () => true,
      mkdtempSync: () => scratch,
      realpathSync: p => realpathSync(p),
      readFileSync: (p, enc) => {
        if (p === join(realpathSync(root), '.wind-drill-token')) return currentToken;
        return realRead(p, enc);
      },
      lstatSync: p => {
        const real = realpathSync(p);
        if (real === realpathSync(root)) return { isDirectory: () => !rootIsSymlink, isFile: () => false, isSymbolicLink: () => rootIsSymlink, dev: currentRootDev, ino: currentRootIno };
        if (real === realpathSync(file)) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: 2049, ino: 202 };
        if (p === join(realpathSync(root), '.wind-drill-token')) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, dev: currentRootDev, ino: 303 };
        return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 2049, ino: 404 };
      },
      rmSync: () => {},
    };

    const owner = createDrillOwner({ kind: 'mock', runId: 'run-1', fsApi: mockFs, sysfsBlockRoot: sysfs });
    owner.createWorkDir();
    owner.beginLoopMount({ root, file, token });
    currentRootDev = loopDev;
    owner.verifyPendingLoopMount({ root, file, token });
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
    currentRootIno++;
    assert.throws(() => owner.verifyLoopMount(rec), /identity changed/i);
    currentRootIno--;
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
    ...manifestFs,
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

// --- 3. Half-finished Docker setup: discover only positively label-owned IDs and preserve uncertain identities ---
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
  assert.equal(owner.containers.length, 1, 'a positively labeled orphan is tracked for cleanup after partial creation');
  await owner.teardown({ discoverDocker: true });
  assert.deepEqual(dockerState.removed, ['abc123456789'], 'only label-owned orphan removed');
  assert.ok(dockerState.containers.has('foreign999999'), 'foreign container untouched');
}

// --- 3b. A signal-killed docker run may still create the container later, so ownership stays pending ---
{
  let removed = false;
  const owner = createDrillOwner({ kind: 'mock', runId: 'run-signal', fsApi: {
    ...manifestFs,
    existsSync: () => true,
    mkdtempSync: () => '/tmp/wind-signal-ws',
    realpathSync: p => p,
    lstatSync: () => ({ isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 10, ino: 11 }),
    readFileSync: () => '',
    rmSync: () => { removed = true; },
  }, run: (cmd, args) => args[0] === 'run'
    ? { status: 1, stdout: '', stderr: '', signal: 'SIGINT' }
    : { status: 0, stdout: '', stderr: '' } });
  owner.createWorkDir();
  assert.throws(() => owner.createContainer('c1', ['img']), /docker run failed \(SIGINT\)/);
  await assert.rejects(owner.teardown({ discoverDocker: true }), /ownership or cleanup is uncertain/);
  assert.equal(removed, false, 'the workspace and its manifest survive an uncertain creation');
}
// The real runner reports the signal instead of passing it off as an ordinary exit code.
assert.match(readFileSync(new URL('./support/drill-owner.mjs', import.meta.url), 'utf8'), /function defaultRun[\s\S]{0,400}signal: r\.signal/);
// Installer evidence is split on real newlines: '\\\\n' in plain JavaScript never matches one.
assert.ok(!readFileSync(new URL('./host-release-drill.mjs', import.meta.url), 'utf8').includes("split('\\\\n')"));

// --- 4. Mount setup is pending before token/sync/identity work completes ---
{
  let removed = false;
  const owner = createDrillOwner({ kind: 'mock', runId: 'run-pending-mount', fsApi: {
    ...manifestFs,
    existsSync: () => true,
    mkdtempSync: () => '/tmp/wind-pending-ws',
    realpathSync: p => p,
    lstatSync: p => ({ isDirectory: () => !p.endsWith('.img'), isFile: () => p.endsWith('.img'), isSymbolicLink: () => false, dev: 10, ino: 11 }),
    readFileSync: () => '',
    rmSync: () => { removed = true; },
  } });
  owner.createWorkDir();
  owner.beginLoopMount({ root: '/tmp/wind-pending-ws/mnt', file: '/tmp/wind-pending-ws/disk.img', token: 'a'.repeat(64) });
  await assert.rejects(() => owner.teardown(), /preserved.*uncertain|preserved workspace/i);
  assert.equal(removed, false, 'a partial mount never gets its backing workspace deleted');
}

// --- 5. Failed detach preserves workspace AND fails teardown ---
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
    let rmCalled = false, mounted = false;
    const mockFs = {
      ...manifestFs,
      existsSync: p => p !== '/proc/mounts',
      mkdtempSync: () => scratch,
      realpathSync: p => realpathSync(p),
      readFileSync: (p, enc) => realRead(p, enc),
      lstatSync: p => {
        const real = realpathSync(p);
        if (real === realpathSync(root)) return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: mounted ? loopDev : 2049, ino: 11 };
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
    owner.beginLoopMount({ root, file, token });
    mounted = true;
    owner.registerLoopMount({ root, file, token });
    await assert.rejects(() => owner.teardown(), /Teardown failed.*preserved workspace/is);
    assert.equal(rmCalled, false, 'workspace must never be deleted when detach failed');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// --- 6. Missing, partial, wrong-run or failed cut receipt -> INCOMPLETE ---
{
  assert.throws(() => verifyCutReceipt('', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-OK other-run s1 7:5\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-OK r1 other-step 7:5\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.throws(() => verifyCutReceipt('CUT-FAILED r1 s1 1\n', { runId: 'r1', step: 's1' }), new RegExp(INCOMPLETE));
  assert.equal(verifyCutReceipt('1 write wind.db-wal 4096 r1 s1\nCUT-OK r1 s1 7:5 2049 202 64\n', { runId: 'r1', step: 's1' }), 'CUT-OK r1 s1 7:5 2049 202 64');
}

// --- 7. Negative control strict classification: connection/query/non-storage errors -> INCONCLUSIVE ---
{
  const goodReceipt = 'CUT-OK r1 s1 7:5 2049 202 64';
  const identity = { expectedMountDev: '7:5', expectedBackingDev: 2049, expectedBackingIno: 202, expectedTokenLength: 64 };
  const control = { ...identity, runId: 'r1', step: 's1', acknowledgedCount: 50, recovered: true, lostCount: 5 };
  for (const cutReceipt of [
    'CUT-OK r1 s1 7:5', goodReceipt + '\n' + goodReceipt, goodReceipt + '\nCUT-FAILED r1 s1 5',
    goodReceipt.replace('7:5', '7:6'), goodReceipt.replace('2049', '2048'), goodReceipt.replace('202', '203'),
    goodReceipt.replace('64', '32'), goodReceipt.replace('s1', 's2'), goodReceipt.replace('r1', 'r2'),
  ]) {
    assert.throws(() => verifyCutReceipt(cutReceipt, control), new RegExp(INCOMPLETE));
    assert.throws(() => classifyNegativeControl({ ...control, cutReceipt }), new RegExp(INCONCLUSIVE));
  }
  for (const path of ['/admin/cash', '/admin/ledger']) {
    const probeError = new assert.AssertionError({ message: `${path}: HTTP 503` });
    assert.throws(() => classifyNegativeControl({ ...control, cutReceipt: goodReceipt, probeError, moneyCorrupted: true }), /INCONCLUSIVE.*probe/);
  }
  assert.throws(() => classifyNegativeControl({ ...control, recovered: false, cutReceipt: goodReceipt,
    recoveryError: new Error('PANIC: unrelated infrastructure failure') }), /INCONCLUSIVE/);
  // Missing receipt -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    ...identity, cutReceipt: null, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 5,
  }), new RegExp(INCONCLUSIVE));
  // Too few acknowledged writes -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 5, minAcknowledged: 20, recovered: true, lostCount: 5,
  }), new RegExp(INCONCLUSIVE));
  // Connection/query error during probe -> INCONCLUSIVE (never counted as lost writes!)
  assert.throws(() => classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 0,
    probeError: new Error('ECONNREFUSED 127.0.0.1:55492'),
  }), new RegExp(INCONCLUSIVE));
  // Non-storage restart failure (e.g. auth/port/docker error) -> INCONCLUSIVE
  assert.throws(() => classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: false,
    recoveryError: new Error('password authentication failed for user fastship_test'),
  }), new RegExp(INCONCLUSIVE));
  // Verified storage damage recovery failure -> PASS
  assert.equal(classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: false,
    recoveryError: new Error('PANIC: could not locate a valid checkpoint record'),
  }).outcome, 'storage_recovery_failed');
  // Objectively missing acknowledged writes -> PASS
  assert.equal(classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 4,
  }).outcome, 'writes_lost');
  // Recovered with 0 lost writes and intact money -> FAILED
  assert.throws(() => classifyNegativeControl({
    ...identity, cutReceipt: goodReceipt, runId: 'r1', step: 's1', acknowledgedCount: 50, minAcknowledged: 20, recovered: true, lostCount: 0,
  }), /FAILED/);
}

// --- 8. Worker pool stops scheduling on first error and awaits all started workers before returning ---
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

// --- 9. verifyPostgresDestination rejects inherited PG env, query overrides, wrong DB, wrong major, public IP ---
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

  const address = 'postgresql://fastship_test@127.0.0.1:55499/fastship_test';
  const fake = fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6');
  await assert.rejects(verifyPostgresDestination(fake, address, { expectedCluster: 'run', env: {} }), /cluster_name/);
  await assert.rejects(verifyPostgresDestination(fake, address, { expectedServerAddress: '172.17.0.3', env: {} }), /endpoint/);
  fake.connection.stream.remotePort = 55498;
  await assert.rejects(verifyPostgresDestination(fake, address, { env: {} }), /peer port/);

  const schema = 'wp03_legacy_mock', ownerMarker = 'mock-owner';
  const hook = ownedSchemaHook('postgresql://fastship_test@127.0.0.1:55499/fastship_test', { requiredMajor: 18, schema, ownerMarker });
  const session = (current, marker) => {
    const client = fakeClient('127.0.0.1', 'fastship_test', '172.17.0.2', '18.6');
    const destination = client.query;
    client.query = async (sql, args) => {
      if (sql.includes('server_version')) return destination();
      assert.deepEqual(args, [schema]);
      return { rows: [{ schema: current, marker }] };
    };
    return client;
  };
  await hook(session(schema, ownerMarker));
  await assert.rejects(hook(session('public', ownerMarker)), /not bound/);
  await assert.rejects(hook(session(schema, 'other-owner')), /not bound/);
  await assert.rejects(hook(fakeClient('127.0.0.1', 'other', '172.17.0.2', '18.6')), /not fastship_test/);
}

// --- 10. Signals during startup wait for late API exit and all existing work before cleanup. ---
function mockWorkspace(run) {
  const events = [];
  const owner = createDrillOwner({ runId: 'mock-owned', run, fsApi: {
    ...manifestFs,
    mkdtempSync: () => '/tmp/wind-owner-mock',
    realpathSync: path => path,
    lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false, dev: 1, ino: 2 }),
    existsSync: () => !events.includes('removed'),
    rmSync: () => events.push('removed'),
  } });
  owner.createWorkDir();
  return { owner, events };
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  const { owner, events } = mockWorkspace();
  const processApi = new EventEmitter();
  const finished = Promise.withResolvers(), started = Promise.withResolvers(), worker = Promise.withResolvers();
  processApi.exit = value => { events.push(value); finished.resolve(); };
  const remove = owner.installSignalHandlers({ processApi });
  const active = owner.trackWork(async () => { await worker.promise; events.push('worker'); });
  const startup = owner.trackApiPromise(() => started.promise);
  await Promise.resolve();
  processApi.emit(signal);
  processApi.emit(signal);
  assert.equal(owner.stopping, true);
  await assert.rejects(owner.trackWork(() => events.push('scheduled')), /stopping/);
  await assert.rejects(owner.trackApiPromise(() => events.push('late start')), /stopping/);
  assert.deepEqual(events, []);
  started.resolve({ async stop() { events.push('stopped'); } });
  await assert.rejects(startup, /stopped during API startup/);
  assert.deepEqual(events, ['stopped']);
  worker.resolve();
  await active;
  await finished.promise;
  remove();
  assert.equal(processApi.listenerCount(signal), 0);
  assert.deepEqual(events, ['stopped', 'worker', 'removed', code]);
}
{
  const { owner, events } = mockWorkspace();
  const api = Promise.withResolvers(), stop = Promise.withResolvers();
  const pending = owner.trackApiPromise(api.promise);
  const teardown = owner.teardown();
  api.resolve({ async stop() { await stop.promise; events.push('stopped'); } });
  await Promise.resolve();
  assert.deepEqual(events, []);
  stop.resolve();
  await assert.rejects(pending, /stopped during API startup/);
  await teardown;
  assert.deepEqual(events, ['stopped', 'removed']);
}

// --- 11. Any unconfirmed API, daemon, network or container result retains the workspace. ---
for (const api of [
  { async stop() { throw new Error('failed shutdown'); } },
  { async stop() {}, child: { exitCode: null, signalCode: null } },
]) {
  const { owner, events } = mockWorkspace();
  owner.trackApi(api);
  await assert.rejects(owner.teardown(), /API stop.*preserved workspace/is);
  assert.deepEqual(events, []);
}
for (const failure of ['discovery', 'container', 'network', 'container-inspect', 'network-inspect']) {
  const id = '123456abcdef';
  const { owner, events } = mockWorkspace((command, args) => {
    assert.equal(command, 'docker');
    const ok = stdout => ({ status: 0, stdout, stderr: '' });
    const fail = { status: 1, stdout: '', stderr: 'daemon unavailable' };
    if (args[0] === 'ps') return failure === 'discovery' ? fail : ok(failure.startsWith('container') ? id : '');
    if (args[1] === 'ls') return ok(failure.startsWith('network') ? id : '');
    if (args.includes('inspect')) return args.includes('--format') ? ok(`${id} mock-owned`) : fail;
    if (args.includes('rm')) return failure.endsWith('-inspect') ? ok(id) : fail;
    throw new Error('unexpected Docker call ' + args.join(' '));
  });
  await assert.rejects(owner.teardown({ discoverDocker: true }), /daemon unavailable.*preserved workspace/is);
  assert.deepEqual(events, [], failure);
}
{
  const { owner, events } = mockWorkspace();
  owner.preserveWorkspace(new Error('failed inter-part cleanup'));
  await assert.rejects(owner.teardown(), /failed inter-part cleanup.*preserved workspace/is);
  assert.deepEqual(events, []);
}
assert.throws(() => assertDedicatedHost({ dockerHost: 'tcp://remote:2375' }), /non-local/);
assert.throws(() => assertDedicatedHost({ dockerHost: '', dockerContext: 'other' }), /non-default/);

// --- 12. Count streams are contiguous. Single faults record the requested ordinal, even beyond 1. ---
{
  const plan = { runId: 'r1', turn: 3, n: 17, action: 'powerafter' };
  const hit = '17 synced wind.db-wal 0 r1 3';
  assert.equal(operationWitnesses(hit, plan)[0].index, 17);
  for (const bad of ['', hit + '\n' + hit, hit.replace('17', '18'), hit.replace('synced', 'sync'),
    hit.replace('synced', 'syncfail'), hit.replace('r1', 'r2'), hit.replace(' 3', ' 4'), hit.replace('wind.db-wal', 'foreign')])
    assert.throws(() => operationWitnesses(bad, plan));
  const first = '1 write wind.db-wal 4096 r1 3\n';
  assert.throws(() => operationWitnesses(first + hit, { ...plan, action: 'count' }), /contiguous/);
  assert.equal(operationWitnesses(first + hit.replace('17', '2'), { ...plan, action: 'count' }).length, 2);
  assert.equal(operationWitnesses(hit.replace('synced', 'sync'), { ...plan, action: 'power' }).length, 1);
}

// --- 13. Replay an older acknowledgement against independently corrupted command/action rows. ---
{
  const one = journey({
    base: () => 'http://fixture.invalid', admin: { id: 3 }, customer: { id: 1, phone: 'synthetic' }, captain: { id: 2 },
    fetchImpl: async () => Response.json({ id: 42, price: 20, commission: 3 }),
  });
  for (let i = 0; i < 3; i++) assert.equal((await one.send()).status, 200);
  const [book, , arrive] = one.acknowledged;
  const command = { order_id: 42, customer_id: 1, price: 20, payload_hash: book.requestPayloadHash };
  const action = { payload_hash: arrive.requestPayloadHash, error: null };
  const database = { async one(sql) {
    if (sql.includes('FROM order_commands')) return command;
    if (sql.includes('FROM order_actions')) return action;
    if (sql.includes('FROM orders')) return { customer_id: 1, driver_id: 2, price: 20, commission: 3, status: 'at_pickup' };
    throw new Error(sql);
  } };
  for (const [write, row] of [[book, command], [arrive, action]]) {
    assert.match(write.requestPayloadHash, /^[a-f0-9]{64}$/);
    assert.equal(await saved(database, write), true);
    row.payload_hash = 'corrupted';
    assert.equal(await saved(database, write), false);
    row.payload_hash = write.requestPayloadHash;
  }
  action.error = 'unexpected';
  assert.equal(await saved(database, arrive), false);
}

// --- 14. Inspect the isolated API pool configuration without opening a socket. ---
{
  const connectionString = 'postgresql://fastship_test@127.0.0.1:55499/fastship_test', schema = 'wp03_cut_mock';
  const env = { NODE_ENV: 'test', WIND_DATABASE_URL: connectionString, WIND_POSTGRES_TEST_ONLY: '1',
    WIND_POSTGRES_TEST_SCHEMA: schema, WIND_POSTGRES_TEST_GUARD: 'required' };
  const onConnect = ownedSchemaHook(connectionString, { schema, ownerMarker: 'owned' });
  assert.throws(() => runtimePersistence(undefined, env), /Missing PostgreSQL fixture guard/);
  const previous = { NODE_ENV: process.env.NODE_ENV, WIND_POSTGRES_TEST_ONLY: process.env.WIND_POSTGRES_TEST_ONLY };
  try {
    process.env.NODE_ENV = 'test';
    process.env.WIND_POSTGRES_TEST_ONLY = '1';
    registerPostgresTestGuard({ schema, connectionString, onConnect });
    assert.throws(() => runtimePersistence(undefined, { ...env, WIND_POSTGRES_TEST_SCHEMA: 'wp03_other' }), /another fixture/);
    const api = runtimePersistence(undefined, env);
    try { assert.equal(api.pool.options.onConnect, onConnect); }
    finally { await api.close(); }
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

console.log('PASS drill-owner: ownership, replaced path, partial setup, failed detach, receipts, negative control, worker pool and PG destination checks passed');
