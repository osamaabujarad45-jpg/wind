// Shared ownership, structured lifetime, receipt verification, PostgreSQL destination attestation and negative-control
// classification for Wind's storage and host release drills. No root, Docker or mount is required to unit-test this module.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const INCOMPLETE = 'INCOMPLETE';
export const INCONCLUSIVE = 'INCONCLUSIVE';

const LOOPBACK_PG_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const FORBIDDEN_PG_PARAMS = ['host', 'hostaddr', 'dbname', 'service'];
const SINGLE_WITNESS_ACTIONS = ['kill', 'power', 'killafter', 'powerafter', 'nosync'];
const WITNESS_RE = /^(\d+) (write|change|sync|synced) (wind\.db(?:-wal|-journal|-shm)?) (\d+) (\S+) (\d+)$/;
const SIGNAL_EXIT_CODES = { KILL: 137, TERM: 143 };

export function assertDedicatedHost({
  fixtureHostId = process.env.WIND_DRILL_FIXTURE_HOST_ID,
  dedicatedFile = '/etc/wind-drill-dedicated',
  dockerHost = process.env.DOCKER_HOST,
  dockerContext = process.env.DOCKER_CONTEXT,
} = {}) {
  assert.ok(!dockerHost || dockerHost === 'unix:///var/run/docker.sock', 'Refusing non-local DOCKER_HOST');
  assert.ok(!dockerContext || dockerContext === 'default', 'Refusing non-default DOCKER_CONTEXT');
  assert.ok(fixtureHostId && /^[A-Za-z0-9._:-]{8,128}$/.test(fixtureHostId), 'Dedicated fixture requires WIND_DRILL_FIXTURE_HOST_ID');
  const fd = openSync(dedicatedFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const marker = fstatSync(fd);
    const isPrivateMarker = marker.isFile() && marker.size <= 256 && marker.uid === process.getuid() && !(marker.mode & 0o022);
    assert.ok(isPrivateMarker, 'Dedicated fixture marker must be a private, operator-owned regular file');
    assert.equal(readFileSync(fd, 'utf8').trim(), fixtureHostId, 'Dedicated fixture host identity mismatch');
  } finally { closeSync(fd); }
  return fixtureHostId;
}

// Pin the local socket even when the CLI has a saved non-default context.
export function pinFixtureDocker() {
  const expected = process.env.WIND_DRILL_DOCKER_ID;
  assert.ok(expected, 'Required WIND_DRILL_DOCKER_ID for dedicated Docker host');
  delete process.env.DOCKER_CONTEXT;
  process.env.DOCKER_HOST = 'unix:///var/run/docker.sock';
  const verify = () => {
    const result = defaultRun('docker', ['info', '--format', '{{.ID}}']);
    const matches = !result.error && result.status === 0 && result.stdout.trim() === expected;
    assert.ok(matches, 'Fixture Docker daemon identity mismatch');
  };
  verify();
  return verify;
}

export const isLoopbackIp = value => value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';

const isIpv4Octet = n => Number.isInteger(n) && n >= 0 && n <= 255;

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || !parts.every(isIpv4Octet)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172) return parts[1] >= 16 && parts[1] <= 31;
  return parts[0] === 192 && parts[1] === 168;
}

export const isPrivateOrLoopbackIp = value => {
  if (!value) return false;
  if (isLoopbackIp(value)) return true;
  const ip = value.startsWith('::ffff:') ? value.slice(7) : value;
  if (isPrivateIpv4(ip)) return true;
  return /^(?:fc|fd)[0-9a-f]{2}:/i.test(ip);
};

export const PG_ENV_VARS = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS'];
const STORAGE_CORRUPTION_RE = /\b(?:could not locate a valid checkpoint record|invalid primary checkpoint record|invalid magic number in (?:WAL|log) segment|page verification failed|SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database)\b/i;

function defaultRun(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64e6, timeout: 30_000, killSignal: 'SIGKILL', ...options });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error, signal: r.signal ?? null };
}

function majorMinor(dev) {
  // Linux dev_t encoding (glibc sysmacros): major = ((dev >> 8) & 0xfff) | ((dev >> 32) & ~0xfff), minor = (dev & 0xff) | ((dev >> 12) & ~0xff)
  const big = BigInt(dev);
  const major = Number(((big >> 8n) & 0xfffn) | ((big >> 32n) & ~0xfffn));
  const minor = Number((big & 0xffn) | ((big >> 12n) & ~0xffn));
  return { major, minor };
}

function parseValidatedPostgresUrl({ connectionString, expectedDatabase }) {
  const url = new URL(connectionString);
  const invalidChecks = [
    !LOOPBACK_PG_HOSTS.includes(url.hostname),
    url.pathname !== `/${expectedDatabase}`,
    FORBIDDEN_PG_PARAMS.some(key => url.searchParams.has(key)),
  ];
  if (invalidChecks.some(Boolean)) {
    throw new Error(`Refusing PostgreSQL URL: dedicated loopback ${expectedDatabase} database required`);
  }
  return url;
}

function assertNoInheritedPgEnv(env) {
  const inherited = Object.keys(env).filter(key => /^PG[A-Z_]/.test(key) && env[key]);
  if (inherited.length) {
    throw new Error(`Refusing ambiguous inherited PostgreSQL environment variables: ${inherited.join(', ')}`);
  }
}

function buildPostgresDestination({ info, client }) {
  return {
    clusterName: info.cluster_name,
    peerAddress: client.connection?.stream?.remoteAddress ?? null,
    peerPort: client.connection?.stream?.remotePort ?? null,
    serverAddress: info.server_addr ?? null,
    serverPort: info.server_port == null ? null : Number(info.server_port),
    database: info.database,
    serverVersion: info.version,
  };
}

function assertLoopbackPeer({ destination, url }) {
  if (!isLoopbackIp(destination.peerAddress)) {
    throw new Error(`Connected TCP peer ${destination.peerAddress ?? 'unknown'} is not loopback`);
  }
  if (destination.peerPort !== Number(url.port || 5432)) {
    throw new Error('Connected PostgreSQL peer port differs from the requested port');
  }
}

function assertOwnedServerEndpoint({ destination, expectedCluster, expectedServerAddress }) {
  if (expectedCluster !== undefined && destination.clusterName !== expectedCluster) {
    throw new Error('PostgreSQL cluster_name does not match this drill run');
  }
  if (expectedServerAddress === undefined) return;
  const serverMismatch = destination.serverAddress !== expectedServerAddress || destination.serverPort !== 5432;
  if (serverMismatch) {
    throw new Error('PostgreSQL server endpoint does not match the owned container');
  }
}

function assertPostgresEndpoint({ destination, url, expectedCluster, expectedServerAddress }) {
  assertLoopbackPeer({ destination, url });
  assertOwnedServerEndpoint({ destination, expectedCluster, expectedServerAddress });
}

function assertDatabaseAndAddress({ destination, expectedDatabase }) {
  if (destination.database !== expectedDatabase) {
    throw new Error(`Connected database is ${destination.database}, not ${expectedDatabase}`);
  }
  if (!isPrivateOrLoopbackIp(destination.serverAddress)) {
    throw new Error(`Server address ${destination.serverAddress ?? 'unknown'} is not a local or private container address`);
  }
}

function assertVersionAndAttestation({ destination, requiredMajor, expectedDestination }) {
  if (requiredMajor !== undefined) {
    const actualMajor = String(destination.serverVersion).split('.')[0];
    if (actualMajor !== String(requiredMajor)) {
      throw new Error(`This server is PostgreSQL ${destination.serverVersion}, not ${requiredMajor}`);
    }
  }
  if (!expectedDestination) return;
  if (Object.keys(destination).some(key => destination[key] !== expectedDestination[key])) {
    throw new Error('PostgreSQL session differs from the attested fixture destination');
  }
}

function assertPostgresIdentity({ destination, expectedDatabase, requiredMajor, expectedDestination }) {
  assertDatabaseAndAddress({ destination, expectedDatabase });
  assertVersionAndAttestation({ destination, requiredMajor, expectedDestination });
}

/** Validates a PostgreSQL URL and the live connection's real peer, server address, database name and optional major version. */
export async function verifyPostgresDestination(client, connectionString, { requiredMajor, expectedCluster, expectedServerAddress, expectedDestination, expectedDatabase = 'fastship_test', env = process.env } = {}) {
  const url = parseValidatedPostgresUrl({ connectionString, expectedDatabase });
  assertNoInheritedPgEnv(env);
  const result = await client.query("SELECT current_setting('server_version') AS version, current_setting('cluster_name') AS cluster_name, current_database() AS database, host(inet_server_addr()) AS server_addr, inet_server_port() AS server_port");
  const destination = buildPostgresDestination({ info: result.rows[0], client });
  assertPostgresEndpoint({ destination, url, expectedCluster, expectedServerAddress });
  assertPostgresIdentity({ destination, expectedDatabase, requiredMajor, expectedDestination });
  return destination;
}

// pg-pool awaits onConnect before handing a new physical connection to either
// pool.query (callback acquisition) or pool.connect (promise acquisition).
export function ownedSchemaHook(connectionString, { schema, ownerMarker, ...destination }) {
  if (!schema || !ownerMarker) throw new Error('Missing PostgreSQL fixture identity');
  return async client => {
    await verifyPostgresDestination(client, connectionString, destination);
    const row = (await client.query(
      "SELECT current_schema() AS schema, obj_description(oid, 'pg_namespace') AS marker FROM pg_catalog.pg_namespace WHERE nspname = $1",
      [schema])).rows[0];
    if (row?.schema !== schema || row.marker !== ownerMarker) {
      throw new Error(`PostgreSQL session is not bound to owned fixture schema ${schema}`);
    }
  };
}

export function cutIdentity(record) {
  return {
    expectedMountDev: `${record.loopMajor}:${record.loopMinor}`, expectedBackingDev: record.fileDev,
    expectedBackingIno: record.fileIno, expectedTokenLength: record.token.length,
  };
}

export function cutEnvironment(work, record) {
  return {
    WIND_CUT_WORK: work, WIND_CUT_MOUNT_DEV: String(record.mountDev), WIND_CUT_MOUNT_INO: String(record.mountIno),
    WIND_CUT_BACKING_DEV: String(record.fileDev), WIND_CUT_BACKING_INO: String(record.fileIno),
  };
}

function parseWitnessLine({ line, runId, turn }) {
  const fields = WITNESS_RE.exec(line);
  assert.ok(fields, `Malformed or failed storage operation witness: ${line}`);
  const [, index, kind, name, size, run, turnText] = fields;
  assert.equal(run, runId, 'storage operation witness belongs to another run');
  assert.equal(turnText, String(turn), 'storage operation witness belongs to another turn');
  return { index, kind, name, size, run, turnText };
}

function assertWitnessMatchesAction({ witness, action, n, single, expectedIndex }) {
  if (action === 'count') {
    assert.equal(witness.index, String(expectedIndex), 'storage operation witness indices are not contiguous');
    assert.notEqual(witness.kind, 'sync', 'count requires successful sync');
    return;
  }
  if (single) {
    assert.equal(witness.index, String(n), 'wrong fault ordinal');
    if (action.endsWith('after')) assert.equal(witness.kind, 'synced', 'expected a completed sync');
    else assert.notEqual(witness.kind, 'synced', 'expected a pre-operation fault');
    return;
  }
  if (action !== 'synceio') {
    const validRefusal = Number(witness.index) >= n && ['write', 'change'].includes(witness.kind);
    assert.ok(validRefusal, 'unexpected refusal witness');
  }
}

export function operationWitnesses(text, { runId, turn, action, n }) {
  const hits = [];
  const single = SINGLE_WITNESS_ACTIONS.includes(action);
  const lines = text.split('\n').filter(line => line && !line.startsWith('CUT-'));
  for (const line of lines) {
    const witness = parseWitnessLine({ line, runId, turn });
    assertWitnessMatchesAction({ witness, action, n, single, expectedIndex: hits.length + 1 });
    hits.push({
      index: Number(witness.index), kind: witness.kind, name: witness.name,
      size: Number(witness.size), runId: witness.run, turn: Number(witness.turnText),
    });
  }
  if (single) assert.equal(hits.length, 1, 'expected exactly one storage operation witness');
  return hits;
}

function findSingleCutOkLine({ reportText, runId, step }) {
  const lines = String(reportText ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  const cutLines = lines.filter(line => line.startsWith('CUT-'));
  const failed = cutLines.find(line => line.startsWith(`CUT-FAILED ${runId} ${step} `));
  if (failed) throw new Error(`${INCOMPLETE}: cut failed for run ${runId} step ${step} (${failed})`);
  const okPrefix = `CUT-OK ${runId} ${step} `;
  if (cutLines.some(line => !line.startsWith(okPrefix))) {
    throw new Error(`${INCOMPLETE}: receipt contains a cut for a different run or step`);
  }
  const matching = cutLines.filter(line => line.startsWith(okPrefix));
  if (matching.length !== 1) {
    throw new Error(`${INCOMPLETE}: expected exactly one positive CUT-OK receipt for run ${runId} step ${step}`);
  }
  return matching[0];
}

function isValidCutOkFields(fields) {
  if (fields.length !== 7) return false;
  const tokenLen = Number(fields[6]);
  const validFormat = /^7:\d+$/.test(fields[3]) && /^\d+$/.test(fields[4]) && /^[1-9]\d*$/.test(fields[5]) && /^\d+$/.test(fields[6]);
  return validFormat && tokenLen >= 32 && tokenLen <= 128;
}

function hasFieldMismatch([actual, expected]) {
  return expected !== undefined && actual !== String(expected);
}

function assertCutOkIdentity({ fields, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength }) {
  if (expectedMountDev !== undefined && fields[3] !== expectedMountDev) {
    throw new Error(`${INCOMPLETE}: CUT-OK receipt names ${fields[3]}, expected mount ${expectedMountDev}`);
  }
  const pairs = [
    [fields[4], expectedBackingDev],
    [fields[5], expectedBackingIno],
    [fields[6], expectedTokenLength],
  ];
  if (pairs.some(hasFieldMismatch)) {
    throw new Error(`${INCOMPLETE}: CUT-OK receipt does not match the expected backing identity or token length`);
  }
}

/** Parses the complete receipt written by storage-cut.c (`CUT-OK <runId> <step> <mount-dev> <backing-dev> <backing-ino> <token-length>`). */
export function verifyCutReceipt(reportText, { runId, step, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength } = {}) {
  const receipt = findSingleCutOkLine({ reportText, runId, step });
  const fields = receipt.split(/\s+/);
  if (!isValidCutOkFields(fields)) {
    throw new Error(`${INCOMPLETE}: CUT-OK receipt is incomplete or malformed`);
  }
  assertCutOkIdentity({ fields, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength });
  return receipt;
}

function assertProvenCutReceipt({ cutReceipt, runId, step, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength }) {
  try {
    const missingIdentity = [expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength].some(value => value == null);
    if (missingIdentity) throw new Error('Missing expected cut identity');
    verifyCutReceipt(cutReceipt, { runId, step, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength });
  } catch (error) {
    throw new Error(`${INCONCLUSIVE}: negative control lacks a proven CUT-OK receipt: ${error.message}`, { cause: error });
  }
}

function errorMessageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function assertMinimumAcknowledged({ acknowledgedCount, minAcknowledged }) {
  if (!Number.isSafeInteger(acknowledgedCount) || acknowledgedCount < minAcknowledged) {
    throw new Error(`${INCONCLUSIVE}: negative control had ${acknowledgedCount} acknowledged writes (minimum ${minAcknowledged})`);
  }
}

function classifyFailedRecovery(recoveryError) {
  const text = recoveryError == null ? '' : errorMessageOf(recoveryError);
  if (!STORAGE_CORRUPTION_RE.test(text)) {
    throw new Error(`${INCONCLUSIVE}: database failed to restart for a non-storage reason: ${text || 'unknown error'}`);
  }
  return { outcome: 'storage_recovery_failed', detail: text };
}

/**
 * Classifies a negative control run strictly: passes ONLY after a proven cut receipt and minimum acknowledged writes when
 * an acknowledged record is objectively missing/corrupted or storage-damage recovery failure is confirmed. Any startup,
 * connection, auth, query, or tool error is INCONCLUSIVE (throws, nonzero exit).
 */
export function classifyNegativeControl({
  cutReceipt,
  runId,
  step,
  expectedMountDev,
  expectedBackingDev,
  expectedBackingIno,
  expectedTokenLength,
  acknowledgedCount,
  minAcknowledged = 20,
  recovered,
  lostCount = 0,
  moneyCorrupted = false,
  recoveryError = null,
  probeError = null,
}) {
  assertProvenCutReceipt({ cutReceipt, runId, step, expectedMountDev, expectedBackingDev, expectedBackingIno, expectedTokenLength });
  assertMinimumAcknowledged({ acknowledgedCount, minAcknowledged });
  if (probeError) {
    throw new Error(`${INCONCLUSIVE}: probe/query/connection error during negative control: ${errorMessageOf(probeError)}`);
  }
  if (!recovered) return classifyFailedRecovery(recoveryError);
  if (lostCount > 0 || moneyCorrupted) return { outcome: 'writes_lost', lostCount, moneyCorrupted };
  throw new Error('FAILED: negative control completed without losing acknowledged writes or breaking consistency');
}

function isPlainDirStat(st) {
  return st.isDirectory() && !st.isSymbolicLink();
}

function isPlainFileStat(st) {
  return st.isFile() && !st.isSymbolicLink();
}

function hasExpectedIdentity({ st, dev, ino }) {
  return st.dev === dev && st.ino === ino;
}

function isDefiniteCommandFailure(result) {
  return Boolean(result && !result.error && !result.signal && result.status > 0);
}

/**
 * Per-run resource ownership and structured lifecycle manager.
 * Records every workspace, loop mount, container and network at the first creation boundary, promotes each only after
 * immutable ID/inode verification, and re-verifies ownership before every fill, cut, detach or removal. Teardown errors always fail the run.
 */
export function createDrillOwner({
  kind = 'drill',
  runId = `wind-drill-${kind}-${process.pid}-${randomBytes(4).toString('hex')}`,
  run = defaultRun,
  verifyDaemon,
  fsApi = { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync },
  mountsFile = '/proc/mounts',
  sysfsBlockRoot = '/sys/dev/block',
} = {}) {
  assert.match(runId, /^[A-Za-z0-9._:-]{1,128}$/, 'Invalid drill runId');
  const labelKey = 'wind.drill.run';
  const label = `${labelKey}=${runId}`;
  let workDir = null;
  let pendingWorkDir = null;
  let stopping = false;
  let teardownPromise = null;
  const containers = new Map(); // immutable id -> { id, name }
  const networks = new Map(); // immutable id -> { id, name }
  const mounts = new Map(); // real root -> immutable mount record
  const pendingContainers = new Map();
  const pendingNetworks = new Map();
  const pendingMounts = new Map();
  const pendingApiStarts = new Set();
  const apis = new Set();
  const activeWorkers = new Set();
  const teardownErrors = [];

  const docker = (...args) => {
    verifyDaemon?.();
    return run('docker', args);
  };

  function persistManifest() {
    if (!workDir) return;
    const target = join(verifyWorkDir().path, 'drill-owner-manifest.json');
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    const manifest = {
      runId, label, workDir, containers: [...containers.values()], networks: [...networks.values()],
      pendingContainers: [...pendingContainers.values()], pendingNetworks: [...pendingNetworks.values()],
      mounts: [...mounts.values()], pendingMounts: [...pendingMounts.values()],
    };
    fsApi.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    fsApi.renameSync(tmp, target);
  }

  function preserveWorkspace(error) {
    stopping = true;
    teardownErrors.push(error instanceof Error ? error.message : String(error));
  }

  function assertRunning() {
    if (stopping) throw new Error('Drill is stopping');
  }

  function createWorkDir(prefix = `wind-${kind}-`) {
    assertRunning();
    const created = fsApi.mkdtempSync(join(tmpdir(), prefix));
    pendingWorkDir = { path: created };
    try {
      const real = fsApi.realpathSync(created);
      const st = fsApi.lstatSync(real);
      assert.ok(isPlainDirStat(st), `workspace is not a plain directory: ${real}`);
      workDir = { path: real, dev: st.dev, ino: st.ino };
      persistManifest();
      pendingWorkDir = null;
      return real;
    } catch (error) {
      throw new Error(`Workspace setup could not be positively verified; preserving ${created}`, { cause: error });
    }
  }

  function verifyWorkDir() {
    if (!workDir) throw new Error('Workspace has not been created');
    const st = fsApi.lstatSync(workDir.path);
    if (!isPlainDirStat(st) || !hasExpectedIdentity({ st, dev: workDir.dev, ino: workDir.ino })) {
      throw new Error(`Refusing workspace action: ${workDir.path} identity changed (expected dev=${workDir.dev} ino=${workDir.ino}, got dev=${st.dev} ino=${st.ino})`);
    }
    return workDir;
  }

  function didCommandFail(result) {
    return result.status !== 0 || Boolean(result.error) || Boolean(result.signal);
  }

  function formatCommandDetail(result) {
    return result.stderr || result.stdout || result.error?.message || 'unknown error';
  }

  function runDockerCreate({ resourceKind, args, state }) {
    const command = resourceKind === 'network' ? 'docker network create' : 'docker run';
    const result = docker(...args);
    state.result = result;
    if (didCommandFail(result)) {
      throw new Error(`${command} failed (${result.signal ?? result.status}): ${result.stderr || result.stdout || result.error?.message}`);
    }
    const id = result.stdout.trim();
    assert.match(id, /^[0-9a-f]{12,64}$/i, `unexpected ${resourceKind} id from docker`);
    return id;
  }

  function reconcileCreateFailure({ error, result, pending, name }) {
    try {
      discoverOwnedDocker();
      // A timed-out, signal-killed or malformed response can race creation on the daemon.
      if (isDefiniteCommandFailure(result)) pending.delete(name);
      persistManifest();
    } catch (discoveryError) {
      preserveWorkspace(discoveryError);
      throw new AggregateError([error, discoveryError], `${error.message}; Docker discovery failed: ${discoveryError.message}`);
    }
    throw error;
  }

  function createDockerResource({ resourceKind, name, args, pending, active, verify }) {
    assertRunning();
    const record = { name };
    pending.set(name, record);
    persistManifest();
    const state = { result: undefined };
    try {
      record.id = runDockerCreate({ resourceKind, args, state });
    } catch (error) {
      reconcileCreateFailure({ error, result: state.result, pending, name });
    }
    persistManifest();
    verify(record);
    active.set(record.id, record);
    pending.delete(name);
    persistManifest();
    return record;
  }

  function verifyDockerOwnership({ resourceLabel, inspectArgs, record }) {
    const res = docker(...inspectArgs, record.id);
    if (res.status !== 0) throw new Error(`Cannot verify ${resourceLabel} ${record.id}: ${res.stderr || res.stdout}`);
    const [actualId, actualLabel] = res.stdout.trim().split(/\s+/);
    if (actualId !== record.id || actualLabel !== runId) {
      throw new Error(`Refusing action on ${resourceLabel} ${record.id}: ownership label mismatch (got ${actualLabel ?? 'none'}, expected ${runId})`);
    }
    return true;
  }

  function createNetwork(name, extraArgs = []) {
    return createDockerResource({
      resourceKind: 'network',
      name,
      args: ['network', 'create', '--label', label, ...extraArgs, name],
      pending: pendingNetworks,
      active: networks,
      verify: verifyNetwork,
    });
  }

  function verifyNetwork(record) {
    return verifyDockerOwnership({
      resourceLabel: 'Docker network',
      inspectArgs: ['network', 'inspect', '--format', `{{.Id}} {{index .Labels "${labelKey}"}}`],
      record,
    });
  }

  function createContainer(name, args) {
    return createDockerResource({
      resourceKind: 'container',
      name,
      args: ['run', '-d', '--name', name, '--label', label, ...args],
      pending: pendingContainers,
      active: containers,
      verify: verifyContainer,
    });
  }

  function verifyContainer(record) {
    return verifyDockerOwnership({
      resourceLabel: 'Docker container',
      inspectArgs: ['inspect', '--format', `{{.Id}} {{index .Config.Labels "${labelKey}"}}`],
      record,
    });
  }

  function inspectPidBeforeKill({ record, signal, expectSignalExit }) {
    const pidRes = docker('inspect', '--format', '{{.State.Running}} {{.State.Pid}}', record.id);
    if (pidRes.status !== 0) throw new Error(`Cannot inspect running state of ${record.id}: ${pidRes.stderr}`);
    const [wasRunning, pidText] = pidRes.stdout.trim().split(/\s+/);
    const pidBefore = Number(pidText);
    if (expectSignalExit) {
      assert.equal(wasRunning, 'true', `container ${record.id} was not running before ${signal}`);
      assert.ok(Number.isInteger(pidBefore) && pidBefore > 0, `container ${record.id} had no live PID before ${signal}`);
    }
    return pidBefore;
  }

  function assertContainerExitedBySignal({ record, signal, expectSignalExit }) {
    const stateRes = docker('inspect', '--format', '{{.State.Running}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.State.Pid}}', record.id);
    if (stateRes.status !== 0) throw new Error(`Cannot inspect exited state of ${record.id}: ${stateRes.stderr}`);
    const [running, exitCodeText, oomKilled, pidAfterText] = stateRes.stdout.trim().split(/\s+/);
    const exitCode = Number(exitCodeText);
    const pidAfter = Number(pidAfterText);
    assert.equal(running, 'false', `container ${record.id} is still running after ${signal}`);
    assert.equal(pidAfter, 0, `container ${record.id} still has PID ${pidAfter} after ${signal}`);
    assert.equal(oomKilled, 'false', `container ${record.id} died from OOM instead of ${signal}`);
    const expectedCode = SIGNAL_EXIT_CODES[signal] ?? null;
    if (expectSignalExit && expectedCode !== null) {
      assert.equal(exitCode, expectedCode, `container ${record.id} exited with ${exitCode}, expected ${expectedCode} for SIG${signal}`);
    }
    return exitCode;
  }

  function killContainer(record, { signal = 'KILL', expectSignalExit = true } = {}) {
    assertRunning();
    verifyContainer(record);
    const pidBefore = inspectPidBeforeKill({ record, signal, expectSignalExit });
    const killRes = docker('kill', '-s', signal, record.id);
    if (expectSignalExit && killRes.status !== 0) {
      throw new Error(`docker kill -s ${signal} ${record.id} failed: ${killRes.stderr || killRes.stdout}`);
    }
    const waitRes = docker('wait', record.id);
    if (waitRes.status !== 0) throw new Error(`docker wait ${record.id} failed: ${waitRes.stderr || waitRes.stdout}`);
    const exitCode = assertContainerExitedBySignal({ record, signal, expectSignalExit });
    return { pidBefore, exitCode, signal };
  }

  function assertResourceAbsent({ check, resourceLabel, id, isAbsent }) {
    if (check.status === 0) throw new Error(`${resourceLabel} ${id} still exists after rm`);
    const confirmedAbsent = !check.error && isAbsent(check.stderr || '', id);
    if (!confirmedAbsent) {
      throw new Error(`${resourceLabel} ${id} absence could not be positively confirmed: ${formatCommandDetail(check)}`);
    }
  }

  function removeDockerResource({ record, resourceLabel, rmLabel, verify, rmArgs, inspectArgs, isAbsent, active }) {
    verify(record);
    const rm = docker(...rmArgs, record.id);
    if (rm.status !== 0) throw new Error(`${rmLabel} failed for ${record.id}: ${rm.stderr || rm.stdout}`);
    const check = docker(...inspectArgs, record.id);
    assertResourceAbsent({ check, resourceLabel, id: record.id, isAbsent });
    active.delete(record.id);
    persistManifest();
  }

  function removeContainer(record) {
    removeDockerResource({
      record,
      resourceLabel: 'Docker container',
      rmLabel: 'docker rm',
      verify: verifyContainer,
      rmArgs: ['rm', '-f', '-v'],
      inspectArgs: ['inspect'],
      isAbsent: stderr => /no such (?:object|container)\b/i.test(stderr),
      active: containers,
    });
  }

  function removeNetwork(record) {
    removeDockerResource({
      record,
      resourceLabel: 'Docker network',
      rmLabel: 'docker network rm',
      verify: verifyNetwork,
      rmArgs: ['network', 'rm'],
      inspectArgs: ['network', 'inspect'],
      isAbsent: (stderr, id) => /no such (?:object|network)\b/i.test(stderr) || stderr.includes(`network ${id} not found`),
      active: networks,
    });
  }

  function discoverDockerCollection({ listArgs, pluralLabel, active, verify }) {
    const res = docker(...listArgs, '--filter', `label=${label}`);
    if (res.status !== 0) {
      throw new Error(`Cannot discover owned ${pluralLabel}: ${res.stderr || res.stdout || res.error?.message || res.status}`);
    }
    const ids = res.stdout.split('\n').map(s => s.trim()).filter(Boolean);
    for (const id of ids) {
      if (active.has(id)) continue;
      const record = { id, name: id };
      verify(record);
      active.set(id, record);
      persistManifest();
    }
  }

  function discoverOwnedDocker() {
    // Only ever discovers resources positively labeled with this exact runId (never by unverified name).
    discoverDockerCollection({ listArgs: ['ps', '-aq', '--no-trunc'], pluralLabel: 'Docker containers', active: containers, verify: verifyContainer });
    discoverDockerCollection({ listArgs: ['network', 'ls', '-q', '--no-trunc'], pluralLabel: 'Docker networks', active: networks, verify: verifyNetwork });
  }

  function beginLoopMount({ root, file, token }) {
    assertRunning();
    const work = verifyWorkDir();
    assert.ok(dirname(root) === work.path && dirname(file) === work.path, 'Mount and backing must be direct workspace children');
    assert.match(token, /^[a-f0-9]{64}$/);
    const underlying = fsApi.lstatSync(root);
    assert.ok(isPlainDirStat(underlying) && underlying.dev === work.dev, 'Mountpoint is not a plain workspace directory');
    const key = String(root);
    assert.ok(!mounts.has(key) && !pendingMounts.has(key), 'Loop mount already registered');
    const backing = fsApi.lstatSync(file);
    assert.ok(isPlainFileStat(backing) && fsApi.realpathSync(file) === file, 'Invalid backing image');
    assert.equal(fsApi.realpathSync(root), root, 'Invalid mount path');
    assert.equal(backing.dev, work.dev, 'Backing must be on the workspace filesystem');
    pendingMounts.set(key, {
      root: key, file, token, fileDev: backing.dev, fileIno: backing.ino,
      underlyingDev: underlying.dev, underlyingIno: underlying.ino, pending: true,
    });
    persistManifest();
    return pendingMounts.get(key);
  }

  function pendingLoopRecord({ root, file, token }) {
    const pending = pendingMounts.get(String(root));
    assert.ok(pending, 'Missing pending loop mount');
    assert.ok(pending.file === String(file) && pending.token === token, 'Loop mount differs from pending registration');
    const realRoot = fsApi.realpathSync(root);
    const realFile = fsApi.realpathSync(file);
    const rootStat = fsApi.lstatSync(realRoot);
    const fileStat = fsApi.lstatSync(realFile);
    assert.ok(isPlainDirStat(rootStat), `mount root is not a directory: ${realRoot}`);
    assert.ok(isPlainFileStat(fileStat), `backing image is not a regular file: ${realFile}`);
    const identityMatches = realRoot === root && realFile === file && hasExpectedIdentity({ st: fileStat, dev: pending.fileDev, ino: pending.fileIno });
    assert.ok(identityMatches, 'Loop path or backing identity changed during setup');
    const { major, minor } = majorMinor(rootStat.dev);
    assert.equal(major, 7, `mount ${realRoot} is not on a Linux loop device (major=${major})`);
    return {
      underlyingDev: pending.underlyingDev,
      underlyingIno: pending.underlyingIno,
      root: realRoot,
      file: realFile,
      fileDev: fileStat.dev,
      fileIno: fileStat.ino,
      mountDev: rootStat.dev,
      mountIno: rootStat.ino,
      loopMajor: major,
      loopMinor: minor,
      loopDev: `/dev/loop${minor}`,
      token,
    };
  }

  function verifyPendingLoopMount(disk) {
    return verifyLoopMount(pendingLoopRecord(disk), { checkToken: false });
  }

  function registerLoopMount(disk) {
    const record = pendingLoopRecord(disk);
    verifyLoopMount(record);
    mounts.set(record.root, record);
    pendingMounts.delete(record.root);
    persistManifest();
    return record;
  }

  function assertMountStatsMatch(record) {
    const rootStat = fsApi.lstatSync(record.root);
    if (!isPlainDirStat(rootStat) || !hasExpectedIdentity({ st: rootStat, dev: record.mountDev, ino: record.mountIno })) {
      throw new Error(`Refusing mount action: ${record.root} identity changed (expected ${record.mountDev}/${record.mountIno}, got ${rootStat.dev}/${rootStat.ino})`);
    }
    const fileStat = fsApi.lstatSync(record.file);
    if (!isPlainFileStat(fileStat) || !hasExpectedIdentity({ st: fileStat, dev: record.fileDev, ino: record.fileIno })) {
      throw new Error(`Refusing mount action: backing image ${record.file} identity changed`);
    }
  }

  function assertLoopBackingMatches(record) {
    const sysPath = join(sysfsBlockRoot, `${record.loopMajor}:${record.loopMinor}`, 'loop', 'backing_file');
    const actualBacking = fsApi.readFileSync(sysPath, 'utf8').trim();
    if (actualBacking !== record.file) {
      throw new Error(`Refusing mount action: ${sysPath} points to ${actualBacking}, expected ${record.file}`);
    }
  }

  function assertLoopTokenMatches(record) {
    const tokenPath = join(record.root, '.wind-drill-token');
    const tokenStat = fsApi.lstatSync(tokenPath);
    if (!isPlainFileStat(tokenStat) || tokenStat.dev !== record.mountDev) {
      throw new Error(`Refusing mount action: token file at ${tokenPath} is not a regular file on ${record.root}`);
    }
    if (fsApi.readFileSync(tokenPath, 'utf8') !== record.token) {
      throw new Error(`Refusing mount action: stale or wrong token in ${tokenPath}`);
    }
  }

  function verifyLoopMount(record, { checkToken = true } = {}) {
    verifyWorkDir();
    assertMountStatsMatch(record);
    assertLoopBackingMatches(record);
    if (checkToken) assertLoopTokenMatches(record);
    return true;
  }

  function isMountAttached(record) {
    const st = fsApi.lstatSync(record.root);
    if (!isPlainDirStat(st) || !hasExpectedIdentity({ st, dev: record.underlyingDev, ino: record.underlyingIno })) return true;
    // No positive detach without both the underlying directory and the kernel mount table.
    return fsApi.readFileSync(mountsFile, 'utf8').split('\n').some(line => {
      const [device, path] = line.split(' ');
      return path === record.root || device === record.loopDev;
    });
  }

  function detachLoopMount(record, { afterCut = false } = {}) {
    try {
      assert.equal(mounts.get(record.root), record, 'Mount is not owned by this run');
      verifyLoopMount(record, { checkToken: !afterCut });
      const res = run('umount', [record.root]);
      if (res.status !== 0) {
        throw new Error(`umount failed for ${record.root} (${res.status}): ${res.stderr || res.stdout}`);
      }
      if (isMountAttached(record)) {
        throw new Error(`Detachment of ${record.root} could not be positively confirmed; leaving workspace in place`);
      }
      mounts.delete(record.root);
      pendingMounts.delete(record.root);
      persistManifest();
    } catch (error) {
      preserveWorkspace(error);
      throw error;
    }
  }

  function trackApi(api) {
    if (api) apis.add(api);
    return api;
  }

  function isApiChildAlive(api) {
    return Boolean(api.child && api.child.exitCode === null && api.child.signalCode === null);
  }

  async function stopApi(api) {
    try {
      await api.stop();
      if (isApiChildAlive(api)) throw new Error('API child remained running after stop');
      apis.delete(api);
    } catch (error) {
      preserveWorkspace(new Error(`API stop: ${error.message}`));
      throw error;
    }
  }

  function trackWork(work) {
    const pending = Promise.resolve().then(() => {
      assertRunning();
      return work();
    });
    activeWorkers.add(pending);
    const done = () => activeWorkers.delete(pending);
    pending.then(done, done);
    return pending;
  }

  function trackApiPromise(start) {
    // Pass a factory to avoid forking after a signal. Also drain any already-started promise.
    const pending = (async () => {
      if (typeof start === 'function') assertRunning();
      const api = trackApi(await (typeof start === 'function' ? start() : start));
      if (stopping) {
        await stopApi(api);
        throw new Error('Drill stopped during API startup');
      }
      return api;
    })();
    pendingApiStarts.add(pending);
    const done = () => pendingApiStarts.delete(pending);
    pending.then(done, done);
    return pending;
  }

  function untrackApi(api) {
    apis.delete(api);
  }

  async function runPool(items, concurrency, fn) {
    const queue = [...items];
    let firstError = null;
    const canContinue = () => !stopping && !firstError && queue.length > 0;
    const worker = async () => {
      while (canContinue()) {
        const item = queue.shift();
        try {
          await fn(item);
        } catch (error) {
          firstError ??= error;
          stopping = true;
          return;
        }
      }
    };
    const count = Math.min(Math.max(1, concurrency), Math.max(1, queue.length));
    await Promise.allSettled(Array.from({ length: count }, () => trackWork(worker)));
    if (firstError) throw firstError;
    assertRunning();
  }

  function requestStop() {
    stopping = true;
  }

  function hasPendingResources() {
    return Boolean(pendingWorkDir || pendingContainers.size || pendingNetworks.size || pendingMounts.size || apis.size);
  }

  function removeOwnedCollection({ records, remove, resourceKind }) {
    if (teardownErrors.length) return;
    for (const record of [...records.values()].reverse()) {
      try { remove(record); }
      catch (error) { preserveWorkspace(new Error(`${resourceKind} ${record.id ?? record.root}: ${error.message}`)); }
    }
  }

  function removeWorkDir() {
    if (teardownErrors.length || !workDir) return;
    try {
      verifyWorkDir();
      fsApi.rmSync(workDir.path, { recursive: true, force: true });
      if (fsApi.existsSync(workDir.path)) throw new Error(`workspace still exists after rmSync: ${workDir.path}`);
      workDir = null;
    } catch (error) {
      preserveWorkspace(new Error(`workspace: ${error.message}`));
    }
  }

  async function drainWorkersAndApis() {
    while (activeWorkers.size || pendingApiStarts.size) {
      await Promise.allSettled([...activeWorkers, ...pendingApiStarts]);
    }
    for (const api of [...apis]) {
      try { await stopApi(api); }
      catch { /* stopApi recorded the failure and retained ownership */ }
    }
  }

  function discoverDuringTeardown({ keep, discoverDocker }) {
    if (keep || !discoverDocker) return;
    try { discoverOwnedDocker(); }
    catch (error) { preserveWorkspace(new Error(`Docker discovery: ${error.message}`)); }
  }

  function throwIfTeardownFailed() {
    if (!teardownErrors.length) return;
    const path = workDir?.path ?? pendingWorkDir?.path;
    if (path) teardownErrors.push(`preserved workspace ${path}`);
    throw new Error(`Teardown failed (${teardownErrors.length} error(s)):\n- ${teardownErrors.join('\n- ')}`);
  }

  async function teardown({ keep = false, discoverDocker = false } = {}) {
    stopping = true;
    if (teardownPromise) return teardownPromise;
    teardownPromise = (async () => {
      await drainWorkersAndApis();
      discoverDuringTeardown({ keep, discoverDocker });
      if (hasPendingResources()) {
        preserveWorkspace(new Error('Preserved resources because ownership or cleanup is uncertain'));
      }
      // A container can still be using the mount or network. Never clean up its dependencies on uncertainty.
      if (!keep) {
        removeOwnedCollection({ records: containers, remove: removeContainer, resourceKind: 'container' });
        removeOwnedCollection({ records: networks, remove: removeNetwork, resourceKind: 'network' });
        removeOwnedCollection({ records: mounts, remove: detachLoopMount, resourceKind: 'mount' });
        removeWorkDir();
      }
      throwIfTeardownFailed();
      return { kept: keep, errors: [] };
    })();
    return teardownPromise;
  }

  function installSignalHandlers({ discoverDocker = false, processApi = process } = {}) {
    const handlers = [];
    let interrupted = false;
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
      const fn = () => {
        if (interrupted) return;
        interrupted = true;
        requestStop();
        void teardown({ keep: false, discoverDocker }).then(
          () => processApi.exit(code),
          error => { console.error(error.message); processApi.exit(code); },
        );
      };
      processApi.on(signal, fn);
      handlers.push([signal, fn]);
    }
    return () => { for (const [signal, fn] of handlers) processApi.off(signal, fn); };
  }

  return {
    runId,
    label,
    labelKey,
    get stopping() { return stopping; },
    get workDir() { return workDir?.path ?? null; },
    get containers() { return [...containers.values()]; },
    get networks() { return [...networks.values()]; },
    get mounts() { return [...mounts.values()]; },
    get pendingMounts() { return [...pendingMounts.values()]; },
    createWorkDir,
    verifyWorkDir,
    createNetwork,
    verifyNetwork,
    createContainer,
    verifyContainer,
    killContainer,
    removeContainer,
    removeNetwork,
    discoverOwnedDocker,
    registerLoopMount,
    verifyPendingLoopMount,
    beginLoopMount,
    verifyLoopMount,
    detachLoopMount,
    trackApi,
    trackApiPromise,
    untrackApi,
    stopApi,
    assertRunning,
    trackWork,
    preserveWorkspace,
    runPool,
    requestStop,
    teardown,
    installSignalHandlers,
  };
}
