// RG-06A drill on the real API and a real ext4 disk image: refused writes, killed processes and dropped unsynced writes, at every write and
// every sync of booking, accepting, driving, delivering for cash and handing the cash over (SQLite, as in production).
// A cut here is ext4's shutdown ioctl without a log flush (what xfstests uses): whatever was not synced never reaches the
// image. It is not a physical power cut, which stays open: a disk that lies about its own cache is outside what this can show.
// How and when to run it: docs/operations/storage-drills.md.
//
// Needs Linux, root (loop mounts) and a C compiler, so it is not part of `npm test`; it fails, never skips, without them.
//   sudo node --disable-warning=ExperimentalWarning tests/power-cut-drill.mjs [--part=refuse|full|kill|power|load|control] [--jobs=4]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiProcess } from './support/api-process.mjs';
import { apiCaller, assertShiftMatchesApp } from './support/api.mjs';
import { assertOneOutcomeEach, journey, onFile, saved, seedPeople, steps } from './support/durable-journey.mjs';

const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('part'), jobs = Number(option('jobs') ?? 4);
const parts = ['refuse', 'full', 'kill', 'power', 'load', 'control'];
assert.ok(!only || parts.includes(only), `--part is one of ${parts.join(', ')}`);
assert.ok(Number.isSafeInteger(jobs) && jobs > 0, '--jobs takes a whole number from 1');
assert.ok(process.platform === 'linux' && process.getuid() === 0, 'This drill mounts disk images: run it as root on Linux');

const work = mkdtempSync(join(tmpdir(), 'wind-cut-')), library = join(work, 'cut.so'), tool = join(work, 'cut'), source = fileURLToPath(new URL('./support/storage-cut.c', import.meta.url));
const sh = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
sh('cc', '-O1', '-shared', '-fPIC', '-o', library, source); sh('cc', '-O1', '-DCUT_TOOL', '-o', tool, source);
const copyImage = (from, to) => copyFileSync(from, to, constants.COPYFILE_FICLONE);
let disks = 0, turns = 0;

/** One disposable disk with the API on it. */
function disk(image) {
  const name = `d${++disks}`, file = join(work, `${name}.img`), root = join(work, name), arm = join(work, `${name}.arm`), log = join(work, `${name}.log`), token = randomBytes(32).toString('hex');
  mkdirSync(root);
  if (image) copyImage(image, file);
  else { sh('truncate', '-s', '64M', file); sh('mkfs.ext4', '-q', '-m', '0', file); }
  const backing = realpathSync(file);
  const it = { root, file, backing, token, db: join(root, 'wind.db'), api: undefined, mounted: false,
    mount(...options) { sh('mount', '-o', ['loop', ...options].join(','), file, root); it.mounted = true; },
    stamp() { writeFileSync(join(root, '.wind-drill-token'), token); sh('sync', '-f', root); },
    unmount() { if (it.mounted) sh('umount', root); it.mounted = false; },
    async start() { it.api = await startApiProcess({ DB_PATH: it.db, LD_PRELOAD: library, WIND_CUT_ROOT: root, WIND_CUT_BACKING: backing, WIND_CUT_TOKEN: token, WIND_CUT_ARM: arm, WIND_CUT_REPORT: log }); },
    base: () => it.api.base,
    arm(n, action) { rmSync(log, { force: true }); writeFileSync(arm, `${n} ${action} ${++turns}`); },
    disarm() { rmSync(arm, { force: true }); },
    hits: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => { const [index, kind, name] = line.split(' '); return { index: Number(index), kind, name }; }) : [],
    async stop() { await it.api?.stop(); it.api = undefined; },
    async ended() { // the fault killed the process
      const { signal } = await Promise.race([new Promise(done => it.api.child.exitCode !== null || it.api.child.signalCode !== null
        ? done({ signal: it.api.child.signalCode }) : it.api.child.once('exit', (code, signal) => done({ signal }))),
        new Promise((_, no) => setTimeout(() => no(new Error('the fault never stopped the API')), 20_000).unref())]);
      assert.equal(signal, 'SIGKILL');
      it.api = undefined;
      assert.ok(!it.hits().some(hit => hit.kind === 'CUT-FAILED'), 'the file system refused the shutdown ioctl');
    },
    async close() { it.disarm(); await it.stop(); it.unmount(); rmSync(file, { force: true }); } };
  return it;
}
async function pool(items, run) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => { while (queue.length) await run(queue.shift()); }));
}
const tally = list => Object.entries(list.reduce((all, item) => ({ ...all, [item]: (all[item] ?? 0) + 1 }), {})).map(([key, n]) => `${key} ${n}`).join(', ');

/** A saved disk just before each step of one parcel, and how many disk operations that step makes. */
async function snapshots() {
  const it = disk(), taken = [];
  it.mount(); it.stamp(); await it.start();
  const people = await onFile(it.db, database => seedPeople(database, 1));
  await it.stop(); await it.start(); // the step under test starts from an ordinary boot
  const one = journey({ base: it.base, admin: people.admin, ...people.pairs[0] });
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
    assert.ok(operations.some(op => op.kind === 'sync'), `${step} was acknowledged without a sync`);
    assert.equal(operations.at(-1).kind, 'sync', `${step} was acknowledged with a write still unsynced`);
    taken.push({ step, image, from, operations, people });
  }
  await it.close();
  return taken;
}

/** The step is stopped at one disk operation; the people then find exactly one outcome and finish the parcel. */
async function stopAt(shot, n, action) {
  const it = disk(shot.image);
  try {
    it.mount(); it.stamp(); await it.start();
    const one = journey({ base: it.base, admin: shot.people.admin, ...shot.people.pairs[0], from: shot.from });
    it.arm(n, action);
    const answer = await one.send();
    assert.equal(answer.status, 0, `${shot.step} was answered ${answer.status} although operation ${n} was cut`);
    await it.ended();
    const [hit] = it.hits();
    it.disarm();
    if (action.startsWith('power')) { it.unmount(); it.mount(); }
    await it.start();
    const survived = await onFile(it.db, async database => {
      for (const write of one.acknowledged) assert.ok(await saved(database, write), `${shot.step} ${action} ${n}: acknowledged ${write.step} was lost`);
      return saved(database, one.pending);
    });
    for (let i = steps.indexOf(shot.step); i < steps.length; i++) {
      const again = await one.send();
      assert.equal(again.status, 200, `${shot.step} ${action} ${n}: resent ${again.step} answered ${again.status} ${JSON.stringify(again.value)}`);
    }
    await onFile(it.db, database => assertOneOutcomeEach(database, [one]));
    return { hit, survived };
  } catch (error) { error.message = `${shot.step} ${action} at ${n}: ${error.message}\n${it.api?.diagnostics() ?? ''}`; throw error; }
  finally { await it.close(); }
}
async function sweep(kind) {
  const shots = await snapshots(), cases = [], results = [];
  for (const shot of shots) {
    shot.operations.forEach((op, i) => cases.push([shot, i + 1, kind]));
    cases.push([shot, shot.operations.length, `${kind}after`]); // synced, and the reply never sent
  }
  await pool(cases, async ([shot, n, action]) => results.push({ step: shot.step, after: action.endsWith('after'), ...await stopAt(shot, n, action) }));
  for (const result of results) if (result.after) assert.ok(result.survived, `${result.step}: a finished commit did not survive`);
  // Each step must have been seen on both sides of its commit, or the sweep never crossed the moment that matters.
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
  return lastWrite >= 0 && lastSynced > lastWrite && !log.some((entry, i) => i > lastWrite && (entry.kind === 'sync' || entry.kind === 'syncfail') && entry.name === 'wind.db-wal');
};

/** Storage that refuses while the API stays up: each step meets a refusal at each of its disk operations, then is resent. */
async function refuse() {
  const it = disk(), refused = [];
  let checkpoints = 0, laterSyncs = 0;
  it.mount(); it.stamp(); await it.start();
  const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 4)), journeys = pairs.map(pair => journey({ base: it.base, admin, ...pair }));
  const assertRefusedClean = async (one, label) => {
    assert.ok(one.pending, `${label}: pending write cleared despite refusal`);
    await onFile(it.db, async database => {
      assert.ok(!(await saved(database, one.pending)), `${label}: refused write landed on disk`);
      for (const write of one.acknowledged.slice(-7)) assert.ok(await saved(database, write), `${label}: acknowledged ${write.step} disappeared`);
    });
  };
  const assertCheckpointClean = async (one, label) => {
    assert.equal(one.pending, undefined, `${label}: pending write remained after checkpoint-only acknowledgement`);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
  };
  try {
    let turn = 0;
    for (const action of ['enospc', 'eio', 'erofs', 'synceio']) for (const step of steps) {
      let landed = true;
      for (let n = 1; landed; n++) {
        const one = journeys[turn++ % journeys.length];
        while (one.next !== step) assert.equal((await one.send()).status, 200);
        it.arm(n, action);
        const answer = await one.send(), log = it.hits(), hits = log.filter(hit => action !== 'synceio' || hit.kind === 'sync');
        landed = hits.length > 0;
        if (!landed) { assert.equal(answer.status, 200, `${step} ${action} ${n}: ${JSON.stringify(answer.value)}`); it.disarm(); break; } // the step makes fewer operations (or syncs) than n
        // A checkpoint after the commit: the write is already synced in the WAL, so failing there loses nothing.
        if (action === 'synceio' ? synced(log) : hits.every(hit => hit.name === 'wind.db')) {
          assert.equal(answer.status, 200, `${step} ${action} ${n}: ${JSON.stringify(answer.value)}`);
          await assertCheckpointClean(one, `${step} ${action} ${n}`);
          it.disarm(); checkpoints++; continue;
        }
        assert.ok(answer.status >= 500, `${step} was answered ${answer.status} although ${action} hit ${hits[0].kind} ${hits[0].name}`);
        await assertRefusedClean(one, `${step} ${action} ${n}`);
        const again = await one.send(); // still refusing: the same answer, never a success read back from memory
        assert.ok(again.status >= 500, `${step} ${action} ${n}: resent while refusing, answered ${again.status}`);
        await assertRefusedClean(one, `${step} ${action} ${n} resend`);
        it.disarm();
        assert.equal((await one.send()).status, 200, `${step} ${action} ${n}: not accepted after the storage recovered`);
        refused.push(`${action} ${answer.status}`);
      }
    }
    // An ordinary step syncs once before its answer. The first write after a finished checkpoint starts the log again and syncs its new
    // header first, so there the second sync is still before the commit; inside a checkpoint it is after. Go on until both have failed.
    for (let i = 0, wanted = checkpoints + 1; !laterSyncs || checkpoints < wanted; i++) {
      assert.ok(i < 5_000, `5,000 writes met ${laterSyncs} second syncs before a commit and ${checkpoints} checkpoints`);
      const one = journeys[i % journeys.length];
      it.arm(2, 'synceio');
      const answer = await one.send(), log = it.hits(), failed = log.some(hit => hit.kind === 'sync');
      if (failed && !synced(log)) { // never a success while a sync before the commit fails, at the first try or the next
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
        assert.equal((await one.send()).status, 200); // the storage is well again: this write's checkpoint finishes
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
  it.mount(); await it.start();
  const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 6)), journeys = pairs.map(pair => journey({ base: it.base, admin, ...pair }));
  try {
    let refusedWrites = 0, accepted = 0;
    for (const spare of [0, 1, 3, 8, 20]) {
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
      unlinkSync(ballast);
      for (const one of journeys) assert.equal((await one.send()).status, 200, 'not accepted after space came back');
    }
    await it.stop(); it.unmount(); it.mount(); await it.start();
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    await it.stop(); it.unmount(); it.mount('ro');
    let started = true;
    try { await it.start(); } catch { started = false; }
    if (started) { for (const one of journeys) assert.ok((await one.send()).status >= 500, 'a read-only disk accepted a write'); await it.stop(); }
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
  let lost = 0, unseen = 0;
  it.mount(); it.stamp(); await it.start();
  const { admin, pairs } = await onFile(it.db, database => seedPeople(database, 8)), journeys = pairs.map(pair => journey({ base: it.base, admin, ...pair }));
  try {
    for (let round = 0; round < rounds; round++) {
      it.arm(1 + Math.floor(Math.random() * (round % 2 ? 900 : 9000)), action);
      await Promise.all(journeys.map(async one => { for (;;) { const { status, step, value } = await one.send(); if (!status) return; assert.equal(status, 200, `${step}: ${JSON.stringify(value)}`); } }));
      await it.ended();
      cuts.push(it.hits().map(hit => `${hit.kind} ${hit.name}`)[0]);
      it.disarm(); it.unmount(); it.mount();
      if (action === 'nosync') {
        const told = journeys.flatMap(one => one.acknowledged);
        return told.length - await onFile(it.db, async database => (await Promise.all(told.map(write => saved(database, write).catch(() => false)))).filter(Boolean).length);
      }
      await it.start();
      await onFile(it.db, async database => { for (const one of journeys) {
        for (const write of one.acknowledged.slice(-12)) if (!await saved(database, write)) lost++;
        if (one.pending && await saved(database, one.pending)) unseen++;
      } });
      assert.equal(lost, 0, `round ${round}: ${lost} acknowledged writes lost`);
      for (const one of journeys) if (one.pending) assert.equal((await one.send()).status, 200);
      await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    }
    for (const one of journeys) while (one.next !== 'book') assert.equal((await one.send()).status, 200);
    await onFile(it.db, database => assertOneOutcomeEach(database, journeys));
    await assertShiftMatchesApp(apiCaller(it.base), admin.token, it.db);
    return { cuts, unseen, writes: journeys.reduce((n, one) => n + one.acknowledged.length, 0) };
  } finally { await it.close(); }
}
async function load() {
  const runs = [];
  await pool(Array.from({ length: Math.min(jobs, 4) }), async () => runs.push(await underLoad(12)));
  const cuts = runs.flatMap(run => run.cuts);
  assert.ok(cuts.some(cut => cut.endsWith('wind.db')), 'no cut fell inside a checkpoint');
  console.log(`PASS unsynced writes dropped (ext4 shutdown) under load: ${cuts.length} times over ${runs.reduce((n, run) => n + run.writes, 0)} acknowledged writes, none lost or doubled; ${runs.reduce((n, run) => n + run.unseen, 0)} had committed unseen; shift report and captain balances agree [${tally(cuts)}]`);
}
/** The shutdown must refuse every folder that is not this run's own disposable disk (backing file + token). `--check` only asks. */
function guard() {
  const it = disk(), other = join(work, 'other.img');
  writeFileSync(other, '');
  it.mount(); it.stamp(); mkdirSync(join(it.root, 'inside'));
  const answer = (...args) => spawnSync(tool, ['--check', ...args], { stdio: 'ignore' }).status;
  assert.equal(answer(it.root, it.backing, it.token), 0, 'the disposable disk itself is allowed');
  assert.equal(answer(it.root, it.backing, '0'.repeat(64)), 3, 'a wrong run token must be refused');
  assert.equal(answer(it.root, other, it.token), 3, 'a wrong backing file must be refused');
  assert.equal(answer(it.root), 3, 'missing backing file and token must be refused');
  for (const path of ['/', tmpdir(), work, join(it.root, 'inside'), '/dev/shm', join(work, 'missing')]) assert.equal(answer(path, it.backing, it.token), 3, `${path} must be refused`);
  unlinkSync(join(it.root, '.wind-drill-token'));
  assert.equal(answer(it.root, it.backing, it.token), 3, 'a disk without this run token file must be refused');
  it.unmount(); assert.equal(answer(it.root, it.backing, it.token), 3, 'an unmounted folder must be refused');
  rmSync(it.file); rmSync(other);
  console.log('PASS guard: the ext4 shutdown is refused unless the opened descriptor matches this run\'s loop backing file and token');
}
/** The drill must be able to fail: with syncs that lie, acknowledged writes disappear. */
async function control() {
  const lost = await underLoad(1, 'nosync');
  assert.ok(lost > 0, 'syncs were disabled and nothing was lost: this drill proves nothing');
  console.log(`PASS negative control: with syncs that lie, the same ext4 shutdown lost ${lost} acknowledged writes`);
}

try {
  guard();
  const run = { refuse, full, kill: () => sweep('kill'), power: () => sweep('power'), load, control };
  for (const part of parts) if (!only || only === part) await run[part]();
} finally {
  try { sh('sh', '-c', `grep -o '${work}/[^ ]*' /proc/mounts | xargs -r -n1 umount -l`); } catch { /* nothing left mounted */ }
  rmSync(work, { recursive: true, force: true });
}
