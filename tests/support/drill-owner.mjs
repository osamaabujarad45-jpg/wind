// Shared ownership, structured lifetime, receipt verification, PostgreSQL destination attestation and negative-control
// classification for Wind's storage and host release drills. No root, Docker or mount is required to unit-test this module.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const INCOMPLETE = 'INCOMPLETE';
export const INCONCLUSIVE = 'INCONCLUSIVE';

export const isLoopbackIp = value => value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
export const isPrivateOrLoopbackIp = value => {
  if (!value) return false;
  if (isLoopbackIp(value)) return true;
  const ip = value.startsWith('::ffff:') ? value.slice(7) : value;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
  }
  return /^(?:fc|fd)[0-9a-f]{2}:/i.test(ip);
};

export const PG_ENV_VARS = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS'];
const STORAGE_CORRUPTION_RE = /\b(?:PANIC|corrupt(?:ed|ion)?|invalid primary checkpoint|invalid record length|could not locate a valid checkpoint|page verification failed|unexpected pageaddr|could not open file "global\/pg_control"|not a valid data directory|invalid magic number|zero-length|SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database)\b/i;

function defaultRun(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64e6, ...options });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

function majorMinor(dev) {
  // Linux dev_t encoding (glibc sysmacros): major = ((dev >> 8) & 0xfff) | ((dev >> 32) & ~0xfff), minor = (dev & 0xff) | ((dev >> 12) & ~0xff)
  const big = BigInt(dev);
  const major = Number(((big >> 8n) & 0xfffn) | ((big >> 32n) & ~0xfffn));
  const minor = Number((big & 0xffn) | ((big >> 12n) & ~0xffn));
  return { major, minor };
}

/** Validates a PostgreSQL URL and the live connection's real peer, server address, database name and optional major version. */
export async function verifyPostgresDestination(client, connectionString, { requiredMajor, expectedDatabase = 'fastship_test', env = process.env } = {}) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== `/${expectedDatabase}`
    || ['host', 'hostaddr', 'dbname', 'service'].some(key => url.searchParams.has(key))) {
    throw new Error(`Refusing PostgreSQL URL: dedicated loopback ${expectedDatabase} database required`);
  }
  const inherited = PG_ENV_VARS.filter(key => env[key]);
  if (inherited.length) throw new Error(`Refusing ambiguous inherited PostgreSQL environment variables: ${inherited.join(', ')}`);
  const peerAddress = client.connection?.stream?.remoteAddress ?? null;
  const peerPort = client.connection?.stream?.remotePort ?? null;
  const result = await client.query("SELECT current_setting('server_version') AS version, current_database() AS database, host(inet_server_addr()) AS server_addr, inet_server_port() AS server_port");
  const info = result.rows[0];
  const destination = {
    peerAddress,
    peerPort,
    serverAddress: info.server_addr ?? null,
    serverPort: info.server_port == null ? null : Number(info.server_port),
    database: info.database,
    serverVersion: info.version,
  };
  if (!isLoopbackIp(peerAddress)) throw new Error(`Connected TCP peer ${peerAddress ?? 'unknown'} is not loopback`);
  if (info.database !== expectedDatabase) throw new Error(`Connected database is ${info.database}, not ${expectedDatabase}`);
  if (!isPrivateOrLoopbackIp(info.server_addr)) throw new Error(`Server address ${info.server_addr ?? 'unknown'} is not a local or private container address`);
  if (requiredMajor !== undefined && String(info.version).split('.')[0] !== String(requiredMajor)) {
    throw new Error(`This server is PostgreSQL ${info.version}, not ${requiredMajor}`);
  }
  return destination;
}

/** Parses receipt lines written by storage-cut.c (`CUT-OK <runId> <step> <dev>` or `<index> <kind> <file> <size> <runId> <step>`). */
export function verifyCutReceipt(reportText, { runId, step }) {
  const lines = String(reportText ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  const failed = lines.find(line => line.startsWith(`CUT-FAILED ${runId} ${step} `));
  if (failed) throw new Error(`${INCOMPLETE}: cut failed for run ${runId} step ${step} (${failed})`);
  const ok = lines.find(line => line.startsWith(`CUT-OK ${runId} ${step} `));
  if (!ok) throw new Error(`${INCOMPLETE}: missing positive CUT-OK receipt for run ${runId} step ${step}`);
  return ok;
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
  acknowledgedCount,
  minAcknowledged = 20,
  recovered,
  lostCount = 0,
  moneyCorrupted = false,
  recoveryError = null,
  probeError = null,
}) {
  if (!cutReceipt || !String(cutReceipt).startsWith(`CUT-OK ${runId} ${step} `)) {
    throw new Error(`${INCONCLUSIVE}: negative control lacks a proven CUT-OK receipt for ${runId}/${step}`);
  }
  if (!Number.isSafeInteger(acknowledgedCount) || acknowledgedCount < minAcknowledged) {
    throw new Error(`${INCONCLUSIVE}: negative control had ${acknowledgedCount} acknowledged writes (minimum ${minAcknowledged})`);
  }
  if (probeError) {
    throw new Error(`${INCONCLUSIVE}: probe/query/connection error during negative control: ${probeError instanceof Error ? probeError.message : String(probeError)}`);
  }
  if (!recovered) {
    const text = recoveryError instanceof Error ? recoveryError.message : String(recoveryError ?? '');
    if (!STORAGE_CORRUPTION_RE.test(text)) {
      throw new Error(`${INCONCLUSIVE}: database failed to restart for a non-storage reason: ${text || 'unknown error'}`);
    }
    return { outcome: 'storage_recovery_failed', detail: text };
  }
  if (lostCount > 0 || moneyCorrupted) {
    return { outcome: 'writes_lost', lostCount, moneyCorrupted };
  }
  throw new Error('FAILED: negative control completed without losing acknowledged writes or breaking consistency');
}

/**
 * Per-run resource ownership and structured lifecycle manager.
 * Records every workspace, loop mount, container and network ONLY AFTER creation, by immutable ID/inode, and re-verifies
 * ownership before every fill, cut, detach or removal. Teardown errors always fail the run.
 */
export function createDrillOwner({
  kind = 'drill',
  runId = `wind-drill-${kind}-${process.pid}-${randomBytes(4).toString('hex')}`,
  run = defaultRun,
  fsApi = { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync },
  mountsFile = '/proc/mounts',
  sysfsBlockRoot = '/sys/dev/block',
} = {}) {
  const labelKey = 'wind.drill.run';
  const label = `${labelKey}=${runId}`;
  let workDir = null;
  let stopping = false;
  let teardownPromise = null;
  const containers = new Map(); // immutable id -> { id, name }
  const networks = new Map(); // immutable id -> { id, name }
  const mounts = new Map(); // real root -> immutable mount record
  const apis = new Set();
  const activeWorkers = new Set();
  const teardownErrors = [];

  const docker = (...args) => run('docker', args);

  function createWorkDir(prefix = `wind-${kind}-`) {
    const created = fsApi.mkdtempSync(join(tmpdir(), prefix));
    const real = fsApi.realpathSync(created);
    const st = fsApi.lstatSync(real);
    assert.ok(st.isDirectory() && !st.isSymbolicLink(), `workspace is not a plain directory: ${real}`);
    workDir = { path: real, dev: st.dev, ino: st.ino };
    return real;
  }

  function verifyWorkDir() {
    if (!workDir) throw new Error('Workspace has not been created');
    const st = fsApi.lstatSync(workDir.path);
    if (st.isSymbolicLink() || !st.isDirectory() || st.dev !== workDir.dev || st.ino !== workDir.ino) {
      throw new Error(`Refusing workspace action: ${workDir.path} identity changed (expected dev=${workDir.dev} ino=${workDir.ino}, got dev=${st.dev} ino=${st.ino})`);
    }
    return workDir;
  }

  function createNetwork(name, extraArgs = []) {
    const res = docker('network', 'create', '--label', label, ...extraArgs, name);
    if (res.status !== 0) throw new Error(`docker network create failed (${res.status}): ${res.stderr || res.stdout}`);
    const id = res.stdout.trim().split('\n')[0].trim();
    assert.ok(/^[0-9a-f]{12,64}$/i.test(id), `unexpected network id from docker: ${id}`);
    const record = { id, name };
    verifyNetwork(record);
    networks.set(id, record);
    return record;
  }

  function verifyNetwork(record) {
    const res = docker('network', 'inspect', '--format', `{{.Id}} {{index .Labels "${labelKey}"}}`, record.id);
    if (res.status !== 0) throw new Error(`Cannot verify Docker network ${record.id}: ${res.stderr || res.stdout}`);
    const [actualId, actualLabel] = res.stdout.trim().split(/\s+/);
    if (actualId !== record.id || actualLabel !== runId) {
      throw new Error(`Refusing action on Docker network ${record.id}: ownership label mismatch (got ${actualLabel ?? 'none'}, expected ${runId})`);
    }
    return true;
  }

  function createContainer(name, args) {
    const res = docker('run', '-d', '--name', name, '--label', label, ...args);
    if (res.status !== 0) throw new Error(`docker run failed (${res.status}): ${res.stderr || res.stdout}`);
    const id = res.stdout.trim().split('\n')[0].trim();
    assert.ok(/^[0-9a-f]{12,64}$/i.test(id), `unexpected container id from docker: ${id}`);
    const record = { id, name };
    verifyContainer(record);
    containers.set(id, record);
    return record;
  }

  function verifyContainer(record) {
    const res = docker('inspect', '--format', `{{.Id}} {{index .Config.Labels "${labelKey}"}}`, record.id);
    if (res.status !== 0) throw new Error(`Cannot verify Docker container ${record.id}: ${res.stderr || res.stdout}`);
    const [actualId, actualLabel] = res.stdout.trim().split(/\s+/);
    if (actualId !== record.id || actualLabel !== runId) {
      throw new Error(`Refusing action on Docker container ${record.id}: ownership label mismatch (got ${actualLabel ?? 'none'}, expected ${runId})`);
    }
    return true;
  }

  function killContainer(record, { signal = 'KILL', expectSignalExit = true } = {}) {
    verifyContainer(record);
    const pidRes = docker('inspect', '--format', '{{.State.Running}} {{.State.Pid}}', record.id);
    if (pidRes.status !== 0) throw new Error(`Cannot inspect running state of ${record.id}: ${pidRes.stderr}`);
    const [wasRunning, pidText] = pidRes.stdout.trim().split(/\s+/);
    const pidBefore = Number(pidText);
    if (expectSignalExit) {
      assert.equal(wasRunning, 'true', `container ${record.id} was not running before ${signal}`);
      assert.ok(Number.isInteger(pidBefore) && pidBefore > 0, `container ${record.id} had no live PID before ${signal}`);
    }
    const killRes = docker('kill', '-s', signal, record.id);
    if (expectSignalExit && killRes.status !== 0) throw new Error(`docker kill -s ${signal} ${record.id} failed: ${killRes.stderr || killRes.stdout}`);
    const waitRes = docker('wait', record.id);
    if (waitRes.status !== 0) throw new Error(`docker wait ${record.id} failed: ${waitRes.stderr || waitRes.stdout}`);
    const stateRes = docker('inspect', '--format', '{{.State.Running}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.State.Pid}}', record.id);
    if (stateRes.status !== 0) throw new Error(`Cannot inspect exited state of ${record.id}: ${stateRes.stderr}`);
    const [running, exitCodeText, oomKilled, pidAfterText] = stateRes.stdout.trim().split(/\s+/);
    const exitCode = Number(exitCodeText);
    const pidAfter = Number(pidAfterText);
    assert.equal(running, 'false', `container ${record.id} is still running after ${signal}`);
    assert.equal(pidAfter, 0, `container ${record.id} still has PID ${pidAfter} after ${signal}`);
    assert.equal(oomKilled, 'false', `container ${record.id} died from OOM instead of ${signal}`);
    const expectedCode = signal === 'KILL' ? 137 : signal === 'TERM' ? 143 : null;
    if (expectSignalExit && expectedCode !== null) {
      assert.equal(exitCode, expectedCode, `container ${record.id} exited with ${exitCode}, expected ${expectedCode} for SIG${signal}`);
    }
    return { pidBefore, exitCode, signal };
  }

  function removeContainer(record) {
    verifyContainer(record);
    const rm = docker('rm', '-f', '-v', record.id);
    if (rm.status !== 0) throw new Error(`docker rm failed for ${record.id}: ${rm.stderr || rm.stdout}`);
    const check = docker('inspect', record.id);
    if (check.status === 0) throw new Error(`Docker container ${record.id} still exists after rm`);
    containers.delete(record.id);
  }

  function removeNetwork(record) {
    verifyNetwork(record);
    const rm = docker('network', 'rm', record.id);
    if (rm.status !== 0) throw new Error(`docker network rm failed for ${record.id}: ${rm.stderr || rm.stdout}`);
    const check = docker('network', 'inspect', record.id);
    if (check.status === 0) throw new Error(`Docker network ${record.id} still exists after rm`);
    networks.delete(record.id);
  }

  function discoverOwnedDocker() {
    // Only ever discovers resources positively labeled with this exact runId (never by unverified name).
    const cRes = docker('ps', '-aq', '--no-trunc', '--filter', `label=${label}`);
    if (cRes.status === 0) {
      for (const id of cRes.stdout.split('\n').map(s => s.trim()).filter(Boolean)) {
        if (!containers.has(id)) containers.set(id, { id, name: id });
      }
    }
    const nRes = docker('network', 'ls', '-q', '--no-trunc', '--filter', `label=${label}`);
    if (nRes.status === 0) {
      for (const id of nRes.stdout.split('\n').map(s => s.trim()).filter(Boolean)) {
        if (!networks.has(id)) networks.set(id, { id, name: id });
      }
    }
  }

  function registerLoopMount({ root, file, token }) {
    const realRoot = fsApi.realpathSync(root);
    const realFile = fsApi.realpathSync(file);
    const rootStat = fsApi.lstatSync(realRoot);
    const fileStat = fsApi.lstatSync(realFile);
    assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), `mount root is not a directory: ${realRoot}`);
    assert.ok(fileStat.isFile() && !fileStat.isSymbolicLink(), `backing image is not a regular file: ${realFile}`);
    const { major, minor } = majorMinor(rootStat.dev);
    assert.equal(major, 7, `mount ${realRoot} is not on a Linux loop device (major=${major})`);
    const record = {
      root: realRoot,
      file: realFile,
      fileDev: fileStat.dev,
      fileIno: fileStat.ino,
      mountDev: rootStat.dev,
      loopMajor: major,
      loopMinor: minor,
      loopDev: `/dev/loop${minor}`,
      token,
    };
    verifyLoopMount(record, { checkToken: Boolean(token) });
    mounts.set(realRoot, record);
    return record;
  }

  function verifyLoopMount(record, { checkToken = true } = {}) {
    const rootStat = fsApi.lstatSync(record.root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || rootStat.dev !== record.mountDev) {
      throw new Error(`Refusing mount action: ${record.root} device identity changed (expected ${record.mountDev}, got ${rootStat.dev})`);
    }
    const fileStat = fsApi.lstatSync(record.file);
    if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.dev !== record.fileDev || fileStat.ino !== record.fileIno) {
      throw new Error(`Refusing mount action: backing image ${record.file} identity changed`);
    }
    const sysPath = join(sysfsBlockRoot, `${record.loopMajor}:${record.loopMinor}`, 'loop', 'backing_file');
    const actualBacking = fsApi.readFileSync(sysPath, 'utf8').trim();
    if (actualBacking !== record.file) {
      throw new Error(`Refusing mount action: ${sysPath} points to ${actualBacking}, expected ${record.file}`);
    }
    if (checkToken) {
      const tokenPath = join(record.root, '.wind-drill-token');
      const tokenStat = fsApi.lstatSync(tokenPath);
      if (tokenStat.isSymbolicLink() || !tokenStat.isFile() || tokenStat.dev !== record.mountDev) {
        throw new Error(`Refusing mount action: token file at ${tokenPath} is not a regular file on ${record.root}`);
      }
      const actualToken = fsApi.readFileSync(tokenPath, 'utf8').trim();
      if (actualToken !== record.token) {
        throw new Error(`Refusing mount action: stale or wrong token in ${tokenPath}`);
      }
    }
    return true;
  }

  function isMountAttached(record) {
    try {
      const st = fsApi.lstatSync(record.root);
      if (st.dev === record.mountDev) return true;
    } catch { /* fall through to /proc/mounts check */ }
    if (fsApi.existsSync(mountsFile)) {
      const text = fsApi.readFileSync(mountsFile, 'utf8');
      return text.split('\n').some(line => {
        const fields = line.split(' ');
        return fields[1] === record.root;
      });
    }
    return false;
  }

  function detachLoopMount(record, { afterCut = false } = {}) {
    verifyLoopMount(record, { checkToken: !afterCut && Boolean(record.token) });
    const res = run('umount', [record.root]);
    if (res.status !== 0) {
      throw new Error(`umount failed for ${record.root} (${res.status}): ${res.stderr || res.stdout}`);
    }
    if (isMountAttached(record)) {
      throw new Error(`Detachment of ${record.root} could not be positively confirmed; leaving workspace in place`);
    }
    mounts.delete(record.root);
  }

  function trackApi(api) {
    if (api) apis.add(api);
    return api;
  }

  function untrackApi(api) {
    apis.delete(api);
  }

  async function runPool(items, concurrency, fn) {
    const queue = [...items];
    let firstError = null;
    const worker = async () => {
      while (!stopping && !firstError && queue.length) {
        const item = queue.shift();
        try {
          await fn(item);
        } catch (error) {
          if (!firstError) firstError = error;
          stopping = true;
          return;
        }
      }
    };
    const count = Math.min(Math.max(1, concurrency), Math.max(1, queue.length));
    const promises = Array.from({ length: count }, () => {
      const p = worker();
      activeWorkers.add(p);
      p.finally(() => activeWorkers.delete(p));
      return p;
    });
    await Promise.allSettled(promises);
    if (firstError) throw firstError;
  }

  function requestStop() {
    stopping = true;
  }

  async function teardown({ keep = false, discoverDocker = false } = {}) {
    stopping = true;
    if (teardownPromise) return teardownPromise;
    teardownPromise = (async () => {
      if (activeWorkers.size) await Promise.allSettled([...activeWorkers]);
      for (const api of [...apis]) {
        try { await api.stop(); }
        catch (error) { teardownErrors.push(`api stop: ${error.message}`); }
        finally { apis.delete(api); }
      }
      if (keep) return { kept: true, errors: [...teardownErrors] };
      if (discoverDocker) discoverOwnedDocker();
      for (const record of [...containers.values()].reverse()) {
        try { removeContainer(record); }
        catch (error) { teardownErrors.push(`container ${record.id}: ${error.message}`); }
      }
      for (const record of [...networks.values()].reverse()) {
        try { removeNetwork(record); }
        catch (error) { teardownErrors.push(`network ${record.id}: ${error.message}`); }
      }
      let mountDetachFailed = false;
      for (const record of [...mounts.values()].reverse()) {
        try { detachLoopMount(record, { afterCut: true }); }
        catch (error) {
          mountDetachFailed = true;
          teardownErrors.push(`mount ${record.root}: ${error.message}`);
        }
      }
      if (workDir) {
        if (mountDetachFailed || mounts.size > 0) {
          teardownErrors.push(`preserved workspace ${workDir.path} because mount detachment was not positively confirmed`);
        } else {
          try {
            verifyWorkDir();
            fsApi.rmSync(workDir.path, { recursive: true, force: true });
            if (fsApi.existsSync(workDir.path)) throw new Error(`workspace still exists after rmSync: ${workDir.path}`);
            workDir = null;
          } catch (error) {
            teardownErrors.push(`workspace: ${error.message}`);
          }
        }
      }
      if (teardownErrors.length) {
        throw new Error(`Teardown failed (${teardownErrors.length} error(s)):\n- ${teardownErrors.join('\n- ')}`);
      }
      return { kept: false, errors: [] };
    })();
    return teardownPromise;
  }

  function installSignalHandlers({ discoverDocker = false } = {}) {
    const handlers = [];
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
      const fn = () => {
        stopping = true;
        void teardown({ keep: false, discoverDocker }).then(
          () => process.exit(code),
          error => { console.error(error.message); process.exit(code); },
        );
      };
      process.on(signal, fn);
      handlers.push([signal, fn]);
    }
    return () => { for (const [signal, fn] of handlers) process.off(signal, fn); };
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
    verifyLoopMount,
    detachLoopMount,
    trackApi,
    untrackApi,
    runPool,
    requestStop,
    teardown,
    installSignalHandlers,
  };
}
