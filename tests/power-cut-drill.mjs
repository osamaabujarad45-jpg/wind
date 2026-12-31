// RG-06A drill on the real API and a real ext4 disk image: refused writes, killed processes and dropped unsynced writes, at every write and
// every sync of booking, accepting, driving, delivering for cash and handing the cash over (SQLite, as in production).
// A cut here is ext4's shutdown ioctl without a log flush (what xfstests uses): whatever was not synced never reaches the
// image. It is not a physical power cut, which stays open: a disk that lies about its own cache is outside what this can show.
// How and when to run it: docs/operations/storage-drills.md.
//
// Needs Linux, root (loop mounts), `cc` and `mkfs.ext4`, so it is not part of `npm test`; it fails, never skips, without them.
//   sudo --preserve-env=WIND_DRILL_FIXTURE_HOST_ID node --disable-warning=ExperimentalWarning tests/power-cut-drill.mjs [--part=refuse|full|kill|power|load|control] [--jobs=4]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller, assertShiftMatchesApp } from './support/api.mjs';
import { assertDedicatedHost, classifyNegativeControl, createDrillOwner, cutEnvironment, cutIdentity, operationWitnesses, verifyCutReceipt } from './support/drill-owner.mjs';
import { assertOneOutcomeEach, journey, onFile, saved, seedPeople, steps } from './support/durable-journey.mjs';

const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('part'), jobs = Number(option('jobs') ?? 4);
const parts = ['refuse', 'full', 'kill', 'power', 'load', 'control'];
assert.ok(!only || parts.includes(only), `--part is one of ${parts.join(', ')}`);
assert.ok(Number.isSafeInteger(jobs) && jobs > 0, '--jobs takes a whole number from 1');
assert.ok(process.platform === 'linux' && process.getuid() === 0, 'This drill mounts disk images: run it as root on Linux');

assertDedicatedHost();
const owner = createDrillOwner({ kind: 'sqlite-cut' });
const removeSignals = owner.installSignalHandlers();
const sh = (command, ...args) => execFileSync(command, args, { timeout: 60_000, killSignal: 'SIGKILL', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const copyImage = (from, to) => copyFileSync(from, to, constants.COPYFILE_FICLONE);
const tally = list => Object.entries(list.reduce((all, item) => ({ ...all, [item]: (all[item] ?? 0) + 1 }), {})).map(([key, n]) => `${key} ${n}`).join(', ');
let work, library, tool, disks = 0, turns = 0;

/** One disposable disk with the API on it, owned and tracked by `owner`. */
function disk(image) {
  const name = `d${++disks}`, file = join(work, `${name}.img`), root = join(work, name), arm = join(work, `${name}.arm`), log = join(work, `${name}.log`), token = randomBytes(32).toString('hex');
  mkdirSync(root);
  if (image) copyImage(image, file);
  else { sh('truncate', '-s', '64M', file); sh('mkfs.ext4', '-q', '-m', '0', file); }
  const backing = realpathSync(file);
  let sealed = false;
  const it = {
    root, file, backing, token, db: join(root, 'wind.db'), api: undefined, mountRecord: null, lastTurn: 0,
    mount(...options) {
      owner.beginLoopMount({ root, file, token });
      sh('mount', '-o', ['loop', ...options].join(','), file, root);
      owner.verifyPendingLoopMount({ root, file, token });
      if (!sealed) {
        assert.ok(!options.includes('ro'), 'Cannot seal a new disk read-only');
        // A snapshot carries its source token. Replace it once, never recreate a missing seal on remount.
        const seal = join(root, '.wind-drill-token');
        if (image) unlinkSync(seal);
        writeFileSync(seal, token, { flag: 'wx', mode: 0o600 });
        sh('sync', '-f', root);
        sealed = true;
      }
      it.mountRecord = owner.registerLoopMount({ root, file, token });
    },
    unmount({ afterCut = false } = {}) {
      if (!it.mountRecord) return;
      owner.detachLoopMount(it.mountRecord, { afterCut });
      it.mountRecord = null;
    },
    async start() {
      assert.ok(it.mountRecord, 'disk must be mounted before starting API');
      owner.verifyLoopMount(it.mountRecord, { checkToken: true });
      it.api = await owner.trackApiPromise(() => startApiProcess({
        DB_PATH: it.db,
        LD_PRELOAD: library,
        ...cutEnvironment(work, it.mountRecord),
        WIND_CUT_RUN: owner.runId,
        WIND_CUT_ROOT: it.mountRecord.root,
        WIND_CUT_BACKING: it.mountRecord.file,
        WIND_CUT_TOKEN: token,
        WIND_CUT_ARM: arm,
        WIND_CUT_REPORT: log,
      }));
    },
    base: () => it.api.base,
    arm(n, action) {
      owner.assertRunning();
      it.lastTurn = ++turns;
      it.plan = { runId: owner.runId, turn: it.lastTurn, action, n };
      rmSync(log, { force: true });
      writeFileSync(arm, `${n} ${action} ${it.lastTurn}`);
    },
    disarm() { rmSync(arm, { force: true }); },
    reportText: () => existsSync(log) ? readFileSync(log, 'utf8') : '',
    hits: () => operationWitnesses(it.reportText(), it.plan),
    async stop() {
      if (!it.api) return;
      await owner.stopApi(it.api);
      it.api = undefined;
    },
    async ended({ expectCut = false } = {}) {
      const child = it.api.child;
      const { signal } = await Promise.race([
        new Promise(done => child.exitCode !== null || child.signalCode !== null
          ? done({ signal: child.signalCode }) : child.once('exit', (code, sig) => done({ signal: sig }))),
        new Promise((_, no) => setTimeout(() => no(new Error('the fault never stopped the API')), 20_000).unref()),
      ]);
      owner.untrackApi(it.api);
      it.api = undefined;
      assert.equal(signal, 'SIGKILL', `expected SIGKILL, got ${signal}`);
      if (expectCut) return verifyCutReceipt(it.reportText(), {
        runId: owner.runId, step: String(it.lastTurn),
        ...cutIdentity(it.mountRecord),
      });
      return null;
    },
    async close({ afterCut = false } = {}) {
      it.disarm();
      await it.stop();
      if (it.mountRecord) it.unmount({ afterCut });
      if (!owner.stopping && ![...owner.mounts, ...owner.pendingMounts].some(record => record.file === file)) {
        owner.verifyWorkDir();
        rmSync(file, { force: true });
      }
    },
  };
  return it;
}

/** A saved disk just before each step of one parcel, and how many disk operations that step makes. */
async function snapshots() {
  const it = disk(), taken = [];
  try {
    it.mount(); await it.start();
    const people = await onFile(it.db, database => seedPeople(database, 1));
    await it.stop(); await it.start(); // the step under test starts from an ordinary boot
    const one = journey({ beforeSend: owner.assertRunning, base: it.base, admin: people.admin, ...people.pairs[0] });
    for (const step of steps) {
      await it.stop(); it.unmount();
      const image = join(work, `before-${step}.img`);
      copyImage(it.file, image);
      it.mount(); await it.start();
      it.arm(0, 'count');
      const from = one.copy(), answer = await one.send();
      assert.equal(answer.status, 200, `${step}: ${JSON.stringify(answer.value)}`);
      const operations = it.hits();
      it.disarm();
      assert.ok(operations.some(op => op.kind === 'synced'), `${step} was acknowledged without a completed sync`);
      assert.equal(operations.at(-1).kind, 'synced', `${step} was acknowledged with a write still unsynced`);
      taken.push({ step, image, from, operations, people });
    }
    return taken;
  } finally { await it.close(); }
}

/** The step is stopped at one disk operation; the people then find exactly one outcome and finish the parcel. */
async function stopAt(shot, n, action) {
  const it = disk(shot.image);
  const isPower = action.startsWith('power');
  let cutDone = false;
  try {
    it.mount(); await it.start();
    const one = journey({ beforeSend: owner.assertRunning, base: it.base, admin: shot.people.admin, ...shot.people.pairs[0], from: shot.from });
    it.arm(n, action);
    const answer = await one.send();
    assert.equal(answer.status, 0, `${shot.step} was answered ${answer.status} although operation ${n} was cut`);
    await it.ended({ expectCut: isPower });
    cutDone = isPower;
    const hits = it.hits(), expected = shot.operations[n - 1];
    assert.equal(hits.length, 1, `${shot.step} ${action} ${n}: expected a single operation witness`);
    const [hit] = hits;
    assert.equal(hit.index, n);
    assert.equal(hit.name, expected.name);
    assert.equal(hit.kind, expected.kind === 'synced' && !action.endsWith('after') ? 'sync' : expected.kind);
    if (action.endsWith('after')) assert.equal(hit.kind, 'synced', 'post-sync sample requires a completed sync');
    it.disarm();
    if (isPower) { it.unmount({ afterCut: true }); cutDone = false; it.mount(); }
    await it.start();
    const survived = await onFile(it.db, async database => {
      for (const write of one.acknowledged) assert.ok(await saved(database, write), `${shot.step} ${action} ${n}: acknowledged ${write.step} was lost or altered`);
      return saved(database, one.pending);
    });
    for (let i = steps.indexOf(shot.step); i < steps.length; i++) {
      const again = await one.send();
      assert.equal(again.status, 200, `${shot.step} ${action} ${n}: resent ${again.step} answered ${again.status} ${JSON.stringify(again.value)}`);
    }
    await onFile(it.db, database => assertOneOutcomeEach(database, [one]));
    await it.stop(); await it.start();
    await onFile(it.db, database => assertOneOutcomeEach(database, [one]));
    return { hit, survived };
  } catch (error) { error.message = `${shot.step} ${action} at ${n}: ${error.message}\n${it.api?.diagnostics() ?? ''}`; throw error; }
  finally { await it.close({ afterCut: cutDone }); }
}

async function sweep(kind) {
  const shots = await snapshots(), cases = [], results = [];
  for (const shot of shots) {
    shot.operations.forEach((op, i) => cases.push([shot, i + 1, kind]));
    cases.push([shot, shot.operations.length, `${kind}after`]); // synced, and the reply never sent
  }
  await owner.runPool(cases, jobs, async ([shot, n, action]) => results.push({ step: shot.step, after: action.endsWith('after'), ...await stopAt(shot, n, action) }));
  for (const result of results) if (result.after) assert.ok(result.survived, `${result.step}: a finished commit did not survive`);
  for (const { step } of shots) {
    const mine = results.filter(result => result.step === step);
    assert.ok(mine.some(result => result.survived) && mine.some(result => !result.survived), `${step} never crossed its commit`);
  }
  console.log(`PASS ${kind === 'power' ? 'unsynced writes dropped (ext4 shutdown)' : 'killed process'}: ${results.length} stops, one at each disk operation of ${shots.map(shot => `${shot.step} (${shot.operations.length})`).join(', ')}; `
    + `${results.filter(r => r.survived).length} had committed unseen, ${results.filter(r => !r.survived).length} had not; no acknowledged write lost, every resend gave one outcome [${tally(results.map(r => `${r.hit.kind} ${r.hit.name}`))}]`);
}

/** Whether everything written to the write-ahead log had been synced (syscall returned 0) when the answer was given. */
const synced = log => {
  const lastWrite = log.findLastIndex(entry => entry.kind === 'write' && entry.name === 'wind.db-wal');
  const lastSynced = log.findLastIndex(entry => entry.kind === 'synced' && entry.name === 'wind.db-wal');
  return lastWrite >= 0 && lastSynced > lastWrite;
};

/** Storage that refuses while the API stays up: each step meets a refusal at each of its disk operations, then is resent. */
async function refuse() {
  const it = disk(), refused = [];
  let checkpoints = 0, laterSyncs = 0;
  try {
    it.mount(); await it.start();
    const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 4)), journeys = pairs.map(pair => journey({ beforeSend: owner.assertRunning, base: it.base, admin, ...pair }));
    const assertRefusedClean = async (one, label) => {
      assert.ok(one.pending, `${label}: pending write cleared despite refusal`);
      await onFile(it.db, async database => {
        assert.ok(!(await saved(database, one.pending)), `${label}: refused write landed on disk`);
        for (const write of one.acknowledged) assert.ok(await saved(database, write), `${label}: acknowledged ${write.step} disappeared or changed`);
      });
    };
    const assertCheckpointClean = async (one, label) => {
      assert.equal(one.pending, undefined, `${label}: pending write remained after checkpoint-only acknowledgement`);
      await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    };
    let turn = 0;
    for (const action of ['enospc', 'eio', 'erofs', 'synceio']) for (const step of steps) {
      let landed = true;
      for (let n = 1; landed; n++) {
        const one = journeys[turn++ % journeys.length];
        while (one.next !== step) assert.equal((await one.send()).status, 200);
        it.arm(n, action);
        const answer = await one.send(), log = it.hits(), hits = log.filter(hit => action !== 'synceio' || hit.kind === 'sync');
        landed = hits.length > 0;
        if (!landed) { assert.equal(answer.status, 200, `${step} ${action} ${n}: ${JSON.stringify(answer.value)}`); it.disarm(); break; }
        if (action === 'synceio' ? synced(log) : hits.every(hit => hit.name === 'wind.db')) {
          assert.equal(answer.status, 200, `${step} ${action} ${n}: ${JSON.stringify(answer.value)}`);
          await assertCheckpointClean(one, `${step} ${action} ${n}`);
          it.disarm(); checkpoints++; continue;
        }
        assert.ok(answer.status >= 500, `${step} was answered ${answer.status} although ${action} hit ${hits[0].kind} ${hits[0].name}`);
        await assertRefusedClean(one, `${step} ${action} ${n}`);
        const again = await one.send();
        assert.ok(again.status >= 500, `${step} ${action} ${n}: resent while refusing, answered ${again.status}`);
        await assertRefusedClean(one, `${step} ${action} ${n} resend`);
        it.disarm();
        assert.equal((await one.send()).status, 200, `${step} ${action} ${n}: not accepted after the storage recovered`);
        refused.push(`${action} ${answer.status}`);
      }
    }
    for (let i = 0, wanted = checkpoints + 1; !laterSyncs || checkpoints < wanted; i++) {
      assert.ok(i < 5_000, `5,000 writes met ${laterSyncs} second syncs before a commit and ${checkpoints} checkpoints`);
      const one = journeys[i % journeys.length];
      it.arm(2, 'synceio');
      const answer = await one.send(), log = it.hits(), failed = log.some(hit => hit.kind === 'sync');
      if (failed && !synced(log)) {
        assert.ok(answer.status >= 500, `${answer.step} was answered ${answer.status} with its write unsynced`);
        await assertRefusedClean(one, `${answer.step} second-sync`);
        assert.ok((await one.send()).status >= 500, `${answer.step} succeeded on resend while second sync still failed`);
        await assertRefusedClean(one, `${answer.step} second-sync resend`);
        it.disarm();
        assert.equal((await one.send()).status, 200, `${answer.step}: not accepted after the storage recovered`);
        laterSyncs++;
        continue;
      }
      it.disarm();
      assert.equal(answer.status, 200, `${answer.step}: ${JSON.stringify(answer.value)}`);
      if (failed) {
        await assertCheckpointClean(one, `${answer.step} checkpoint-only`);
        checkpoints++;
        assert.equal((await one.send()).status, 200);
      }
    }
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    await assertShiftMatchesApp(apiCaller(it.base), admin.token, it.db);
    await it.stop(); await it.start();
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    console.log(`PASS refused writes: ${refused.length} refusals (${tally(refused)}), none acknowledged, no restart needed, each resend accepted once; ${laterSyncs} more at a second sync before the commit; ${checkpoints} faults fell on a checkpoint after the commit and lost nothing`);
  } finally { await it.close(); }
}

/** A disk that is really full, and one mounted read-only, without the fault library doing anything. */
async function full() {
  const it = disk(), ballast = join(it.root, 'ballast');
  try {
    it.mount(); await it.start();
    const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 6)), journeys = pairs.map(pair => journey({ beforeSend: owner.assertRunning, base: it.base, admin, ...pair }));
    let refusedWrites = 0, accepted = 0;
    for (const spare of [0, 1, 3, 8, 20]) {
      owner.assertRunning();
      owner.verifyLoopMount(it.mountRecord);
      const free = statfsSync(it.root);
      sh('fallocate', '-l', String(Math.max(1, free.bavail - spare) * free.bsize), ballast);
      const stuck = new Set();
      for (let i = 0; i < 4000 && stuck.size < journeys.length; i++) {
        const one = journeys[i % journeys.length];
        if (stuck.has(one)) continue;
        const { status, value } = await one.send();
        if (status === 200) accepted++; else { assert.ok(status >= 500, JSON.stringify(value)); refusedWrites++; stuck.add(one); }
      }
      assert.equal(stuck.size, journeys.length, 'the full disk never refused every journey');
      owner.verifyLoopMount(it.mountRecord);
      unlinkSync(ballast);
      for (const one of journeys) assert.equal((await one.send()).status, 200, 'not accepted after space came back');
    }
    await it.stop(); it.unmount(); it.mount(); await it.start();
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    await it.stop(); it.unmount(); it.mount('ro');
    assert.throws(() => writeFileSync(join(it.root, 'probe'), ''), { code: 'EROFS' }, 'the disk is not read-only');
    let started = true, startError = null;
    try { await it.start(); } catch (error) { started = false; startError = error; }
    if (started) { for (const one of journeys) assert.ok((await one.send()).status >= 500, 'a read-only disk accepted a write'); await it.stop(); }
    else assert.match(`${startError?.message ?? ''}\n${it.api?.diagnostics?.() ?? ''}`, /read.?only|EROFS|SQLITE_READONLY|errcode: 14\b/i,
      'read-only startup failed for an infrastructure reason rather than a verified storage refusal');
    it.unmount(); it.mount(); await it.start();
    if (!started) await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    for (const one of journeys) assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    console.log(`PASS full disk: ${refusedWrites} writes refused and ${accepted} accepted while it was filling, none lost; read-only disk: the API ${started ? 'started and refused every write' : 'refused to start'}`);
  } finally { await it.close(); }
}

/** Eight parcels at once, cut at a random disk operation again and again on the same disk, across checkpoints. */
async function underLoad(rounds, action = 'power') {
  const it = disk(), cuts = [];
  let unseen = 0, cutDone = false;
  try {
    it.mount(); await it.start();
    const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 8)), journeys = pairs.map(pair => journey({ beforeSend: owner.assertRunning, base: it.base, admin, ...pair }));
    for (let round = 0; round < rounds; round++) {
      const targetOp = action === 'nosync' ? 1500 : 1 + Math.floor(Math.random() * (round % 2 ? 900 : 9000));
      it.arm(targetOp, action);
      let firstError = null;
      const results = await Promise.allSettled(journeys.map(one => owner.trackWork(async () => {
        try {
          for (;;) {
            if (owner.stopping || firstError) return;
            const { status, step, value } = await one.send();
            if (!status) return;
            assert.equal(status, 200, `${step}: ${JSON.stringify(value)}`);
          }
        } catch (error) { firstError ??= error; }
      })));
      if (firstError) throw firstError;
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected) throw rejected.reason;
      owner.assertRunning();
      const identity = cutIdentity(it.mountRecord);
      const receipt = await it.ended({ expectCut: true });
      cutDone = true;
      const [hit] = it.hits();
      assert.ok(hit, `round ${round}: missing operation witness`);
      cuts.push(`${hit.kind} ${hit.name}`);
      it.disarm(); it.unmount({ afterCut: true }); cutDone = false; it.mount();
      if (action === 'nosync') {
        const told = journeys.flatMap(one => one.acknowledged);
        let recovered = true, lostCount = 0, recoveryError = null, probeError = null;
        try {
          await onFile(it.db, async database => {
            const integrity = (await database.one('PRAGMA integrity_check')).integrity_check;
            if (typeof integrity !== 'string' || !integrity.trim()) throw new Error('Empty SQLite integrity probe result');
            if (integrity !== 'ok') { recovered = false; recoveryError = new Error(`SQLITE_CORRUPT: PRAGMA integrity_check=${integrity}`); return; }
            for (const write of told) {
              if (!(await saved(database, write))) lostCount++;
            }
          });
        } catch (error) {
          if (/SQLITE_CORRUPT|SQLITE_NOTADB|malformed|not a database/i.test(error.message)) {
            recovered = false; recoveryError = error;
          } else {
            probeError = error;
          }
        }
        return { receipt, identity, step: String(it.lastTurn), acknowledgedCount: told.length, recovered, lostCount, recoveryError, probeError };
      }
      await it.start();
      // Full acknowledged witness check across every journey before any resend (not a trailing subset).
      await onFile(it.db, async database => {
        for (const one of journeys) {
          for (const write of one.acknowledged) assert.ok(await saved(database, write), `round ${round}: acknowledged ${write.step} of order ${write.orderId} was lost or altered`);
          if (one.pending && await saved(database, one.pending)) unseen++;
        }
      });
      for (const one of journeys) if (one.pending) assert.equal((await one.send()).status, 200);
      await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    }
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    await assertShiftMatchesApp(apiCaller(it.base), admin.token, it.db);
    await it.stop(); await it.start();
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    return { cuts, unseen, writes: journeys.reduce((n, one) => n + one.acknowledged.length, 0) };
  } finally { await it.close({ afterCut: cutDone }); }
}

async function load() {
  const runs = [];
  await owner.runPool(Array.from({ length: Math.min(jobs, 4) }), Math.min(jobs, 4), async () => runs.push(await underLoad(12)));
  // Cut points are random and few fall inside a checkpoint, so run on until one does, up to ten times.
  for (let i = 0; i < 10 && !runs.some(run => run.cuts.some(cut => cut.endsWith('wind.db'))); i++) {
    await owner.runPool(Array.from({ length: Math.min(jobs, 4) }), Math.min(jobs, 4), async () => runs.push(await underLoad(12)));
  }
  const cuts = runs.flatMap(run => run.cuts);
  assert.ok(cuts.some(cut => cut.endsWith('wind.db')), 'no cut fell inside a checkpoint');
  console.log(`PASS unsynced writes dropped (ext4 shutdown) under load: ${cuts.length} cuts over ${runs.reduce((n, run) => n + run.writes, 0)} acknowledged writes, full witness checked before and after each resend, none lost or doubled; ${runs.reduce((n, run) => n + run.unseen, 0)} had committed unseen; shift report and captain balances agree [${tally(cuts)}]`);
}

/** The shutdown must refuse every folder that is not this run's own disposable disk (backing file + inode + token). `--check` only asks. */
async function guard() {
  const it = disk(), other = join(work, 'other.img');
  let removedSeal = false;
  writeFileSync(other, '');
  try {
    it.mount(); mkdirSync(join(it.root, 'inside'));
    const env = { ...process.env, ...cutEnvironment(work, it.mountRecord), WIND_CUT_BACKING: '', WIND_CUT_TOKEN: '' };
    const answer = (...args) => spawnSync(tool, ['--check', ...args], {
      timeout: 10_000, killSignal: 'SIGKILL', stdio: 'ignore', env,
    }).status;
    assert.equal(answer(it.root, it.backing, it.token), 0, 'the disposable disk itself is allowed');
    assert.equal(answer(it.root, it.backing, '0'.repeat(64)), 3, 'a wrong run token must be refused');
    assert.equal(answer(it.root, other, it.token), 3, 'a wrong backing file must be refused');
    assert.equal(answer(it.root), 3, 'missing backing file and token must be refused');
    for (const path of ['/', tmpdir(), work, join(it.root, 'inside'), '/dev/shm', join(work, 'missing')]) assert.equal(answer(path, it.backing, it.token), 3, `${path} must be refused`);
    unlinkSync(join(it.root, '.wind-drill-token'));
    removedSeal = true;
    assert.equal(answer(it.root, it.backing, it.token), 3, 'a disk without this run token file must be refused');
    it.unmount({ afterCut: true });
    assert.equal(answer(it.root, it.backing, it.token), 3, 'an unmounted folder must be refused');
    console.log('PASS guard: the ext4 shutdown is refused unless the opened descriptor matches this run\'s loop backing file, inode and token');
  } finally {
    rmSync(other, { force: true });
    await it.close({ afterCut: removedSeal });
  }
}

/** The drill must be able to fail: with syncs that lie, acknowledged writes disappear or storage recovery fails after a proven cut. */
async function control() {
  const result = await underLoad(1, 'nosync');
  const verdict = classifyNegativeControl({
    cutReceipt: result.receipt,
    ...result.identity,
    runId: owner.runId,
    step: result.step,
    acknowledgedCount: result.acknowledgedCount,
    minAcknowledged: 20,
    recovered: result.recovered,
    lostCount: result.lostCount,
    recoveryError: result.recoveryError,
    probeError: result.probeError,
  });
  console.log(`PASS negative control: with syncs that lie, proven cut (${verdict.outcome}) after ${result.acknowledgedCount} acknowledged writes${verdict.lostCount ? ` lost ${verdict.lostCount}` : ''}`);
}

let runError = null;
try {
  work = owner.createWorkDir('wind-cut-');
  library = join(work, 'cut.so');
  tool = join(work, 'cut');
  const source = fileURLToPath(new URL('./support/storage-cut.c', import.meta.url));
  sh('cc', '-O1', '-shared', '-fPIC', '-o', library, source);
  sh('cc', '-O1', '-DCUT_TOOL', '-o', tool, source);
  await owner.trackWork(guard);
  const runPart = { refuse, full, kill: () => sweep('kill'), power: () => sweep('power'), load, control };
  for (const part of parts) if (!only || only === part) await owner.trackWork(runPart[part]);
} catch (error) {
  runError = error;
  throw error;
} finally {
  try {
    await owner.teardown();
  } catch (teardownError) {
    if (!runError) throw teardownError;
    console.error(teardownError.message);
  } finally { removeSignals(); }
}
