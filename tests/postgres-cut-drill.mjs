// RG-06A on PostgreSQL: the server is killed, or the unsynced writes of its ext4 disk are dropped (ext4 shutdown), while eight parcels move at once and the
// API stays up. Same journeys, checks and limits as tests/power-cut-drill.mjs; the tables live on a disposable loop-mounted disk
// in a throwaway container. A physical power cut stays open. How and when to run it: docs/operations/storage-drills.md.
// Needs Linux, root, Docker and a C compiler, so it is not part of `npm test`.
//   sudo node --disable-warning=ExperimentalWarning tests/postgres-cut-drill.mjs --image=postgis/postgis:18-3.6 --major=18 [--rounds=12] [--port=55492]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Persistence } from '../server/db/persistence.ts';
import { initializePostgres } from '../server/db/postgres-schema.ts';
import { startApiProcess } from './support/api-process.mjs';
import { assertOneOutcomeEach, journey, saved, seedPeople } from './support/durable-journey.mjs';

const option = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const image = option('image'), major = option('major'), rounds = Number(option('rounds', 12)), port = Number(option('port', 55492));
assert.ok(image && /^\d+$/.test(major ?? ''), 'Name the server image and its major version: --image=postgis/postgis:18-3.6 --major=18');
assert.ok(Number.isSafeInteger(rounds) && rounds >= 2, '--rounds takes a whole number from 2: one dropped-writes round and one killed server');
assert.ok(process.platform === 'linux' && process.getuid() === 0, 'This drill mounts disk images: run it as root on Linux');
const work = mkdtempSync(join(tmpdir(), 'wind-pgcut-')), root = join(work, 'disk'), file = join(work, 'disk.img'), cut = join(work, 'cut'), name = `wind-pgcut-${process.pid}`;
const sh = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const delay = ms => new Promise(done => setTimeout(done, ms));
const connectionString = `postgresql://fastship_test@127.0.0.1:${port}/fastship_test`, schema = 'wp03_cut';
let api, database;
const connect = () => new Persistence({ connectionString, poolSize: 2, pool: { options: `-c search_path=${schema},public` }, statementTimeoutMs: 30_000, lockTimeoutMs: 30_000 });
async function answering() {
  for (let i = 0; i < 80; i++) {
    const probe = new Persistence({ connectionString, poolSize: 1 });
    try { return (await probe.one("SELECT current_setting('server_version') AS version")).version; } catch { await delay(250); } finally { await probe.close().catch(() => {}); }
  }
  throw new Error(`PostgreSQL did not come back: ${sh('sh', '-c', `docker logs --tail 25 ${name} 2>&1; ls -la ${root}/pg`)}`);
}
try {
  sh('cc', '-O1', '-DCUT_TOOL', '-o', cut, fileURLToPath(new URL('./support/storage-cut.c', import.meta.url)));
  mkdirSync(root); sh('truncate', '-s', '1500M', file); sh('mkfs.ext4', '-q', '-m', '0', file); sh('mount', '-o', 'loop', file, root); mkdirSync(join(root, 'pg'));
  sh('docker', 'run', '-d', '--name', name, '-e', 'POSTGRES_USER=fastship_test', '-e', 'POSTGRES_DB=fastship_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'PGDATA=/cut/pg/data',
    '-v', `${root}:/cut`, '-p', `127.0.0.1:${port}:5432`, image, '-c', 'checkpoint_timeout=30s', '-c', 'max_wal_size=32MB');
  await delay(4_000); // the image restarts its server once after creating the database
  const version = await answering();
  assert.equal(version.split('.')[0], major, `this server is PostgreSQL ${version}, not ${major}`);
  database = connect();
  await initializePostgres(database, schema);
  api = await startApiProcess({ DB_PATH: join(work, 'unused.db'), WIND_DATABASE_URL: connectionString, WIND_POSTGRES_TEST_ONLY: '1', WIND_POSTGRES_TEST_SCHEMA: schema });
  const { admin, pairs } = await seedPeople(database, 8), journeys = pairs.map(pair => journey({ base: () => api.base, admin, ...pair }));
  assert.equal((await database.one('SHOW synchronous_commit')).synchronous_commit, 'on');
  assert.equal((await database.one('SHOW fsync')).fsync, 'on');
  await database.close();
  sh('sync', '-f', root); // the image's own setup files are written without a sync; only Wind's writes are on trial
  let unseen = 0, refused = 0;
  for (let round = 0; round < rounds; round++) {
    const power = round % 2 === 0, before = journeys.reduce((n, one) => n + one.acknowledged.length, 0);
    const running = Promise.all(journeys.map(async one => { for (;;) { const { status, step, value } = await one.send(); if (status !== 200) { assert.ok(status >= 500, `${step} was answered ${status || `with silence; the API ${api.child.exitCode ?? api.child.signalCode ?? 'is still running'}`} ${JSON.stringify(value ?? '')}\n${api.diagnostics()}`); refused++; return; } } }));
    running.catch(() => {}); // awaited below, after the cut
    await delay(200 + Math.random() * 1_500);
    if (power) sh(cut, root);
    sh('sh', '-c', `docker kill -s KILL ${name} || true`); // PostgreSQL stops by itself when its log cannot be written
    sh('docker', 'wait', name);
    await running;
    for (const one of journeys) assert.ok((await one.send()).status >= 500, 'a write was acknowledged without a database');
    assert.ok(journeys.reduce((n, one) => n + one.acknowledged.length, 0) > before, 'nothing was under way');
    if (power) { sh('umount', root); sh('mount', '-o', 'loop', file, root); }
    sh('docker', 'start', name);
    await answering();
    database = connect();
    for (const one of journeys) {
      for (const write of one.acknowledged) assert.ok(await saved(database, write), `round ${round}: acknowledged ${write.step} was lost`);
      if (await saved(database, one.pending)) unseen++;
      const again = await one.send(); // the API was never restarted
      assert.equal(again.status, 200, `round ${round}: resent ${again.step} answered ${again.status} ${JSON.stringify(again.value)}`);
    }
    await assertOneOutcomeEach(database, journeys);
    await database.close();
  }
  console.log(`PASS PostgreSQL ${version}: unsynced writes dropped (ext4 shutdown) ${Math.ceil(rounds / 2)} times and ${Math.floor(rounds / 2)} killed servers over ${journeys.reduce((n, one) => n + one.acknowledged.length, 0)} acknowledged writes, none lost or doubled; ${unseen} had committed unseen, ${refused} were refused; the API reconnected by itself each time`);
} finally {
  await api?.stop().catch(() => {});
  await database?.close().catch(() => {});
  try { sh('docker', 'rm', '-f', '-v', name); } catch { /* never started */ }
  try { sh('umount', '-l', root); } catch { /* not mounted */ }
  rmSync(work, { recursive: true, force: true });
}
