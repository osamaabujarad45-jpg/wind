import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.env.WIND_RUN_TESTS_OBSERVABILITY_CHILD) process.exit(0);

const runner = fileURLToPath(new URL('../scripts/run-tests.mjs', import.meta.url));
const run = (args, env = {}) => spawnSync(process.execPath, [runner, ...args], {
  encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env },
});

const all = run(['--list', '--filter=contracts']);
assert.equal(all.status, 0);
const allSuites = all.stdout.trim().split('\n').filter(Boolean);
assert.ok(allSuites.length > 1, 'the contract filter should expose multiple suites');

const shard = run(['--list', '--filter=contracts', '--shard=2/2']);
assert.equal(shard.status, 0);
const shardSuites = shard.stdout.trim().split('\n').filter(Boolean);
assert.deepEqual(shardSuites, allSuites.filter((_, index) => index % 2 === 1));

const dir = mkdtempSync(join(tmpdir(), 'wind-run-tests-'));
try {
  const timingsPath = join(dir, 'timings.json');
  const timed = run(['--filter=run-tests-observability', `--timings=${timingsPath}`], { WIND_RUN_TESTS_OBSERVABILITY_CHILD: '1' });
  assert.equal(timed.status, 0, timed.stderr);
  assert.match(timed.stdout, /SUITE PASSED: run-tests-observability\.test\.mjs \(\d+ ms\)/);
  const artifact = JSON.parse(readFileSync(timingsPath, 'utf8'));
  assert.deepEqual(artifact.suites.map(({ name, status }) => ({ name, status })), [
    { name: 'run-tests-observability.test.mjs', status: 'passed' },
  ]);
  assert.equal(typeof artifact.suites[0].durationMs, 'number');
  assert.equal(artifact.failed, 0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('Test runner observability: deterministic list/shard selection and timing artifact passed');
