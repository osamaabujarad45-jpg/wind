import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.env.WIND_RUN_TESTS_OBSERVABILITY_CHILD) {
  const sleepMs = Number(process.env.WIND_RUN_TESTS_OBSERVABILITY_SLEEP_MS || 0);
  if (sleepMs > 0) await new Promise(resolve => setTimeout(resolve, sleepMs));
  process.exit(0);
}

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

  const timeoutTimingsPath = join(dir, 'timeout-timings.json');
  const timedOut = run(['--filter=run-tests-observability', '--timeout-ms=100', `--timings=${timeoutTimingsPath}`], {
    WIND_RUN_TESTS_OBSERVABILITY_CHILD: '1',
    WIND_RUN_TESTS_OBSERVABILITY_SLEEP_MS: '5000',
  });
  assert.equal(timedOut.status, 1, 'timed-out suite exits nonzero');
  assert.match(timedOut.stderr, /SUITE TIMED OUT: run-tests-observability\.test\.mjs .*ETIMEDOUT/);
  const timeoutArtifact = JSON.parse(readFileSync(timeoutTimingsPath, 'utf8'));
  assert.equal(timeoutArtifact.failed, 1);
  assert.deepEqual(
    timeoutArtifact.suites.map(({ name, status, error }) => ({ name, status, error })),
    [{ name: 'run-tests-observability.test.mjs', status: 'failed', error: 'ETIMEDOUT' }],
  );
  assert.equal(typeof timeoutArtifact.suites[0].durationMs, 'number');

  const envTimeoutTimingsPath = join(dir, 'env-timeout-timings.json');
  const envTimedOut = run(['--filter=run-tests-observability', `--timings=${envTimeoutTimingsPath}`], {
    WIND_RUN_TESTS_OBSERVABILITY_CHILD: '1',
    WIND_RUN_TESTS_OBSERVABILITY_SLEEP_MS: '5000',
    WIND_SUITE_TIMEOUT_MS: '100',
  });
  assert.equal(envTimedOut.status, 1, 'WIND_SUITE_TIMEOUT_MS exits nonzero on timeout');
  assert.match(envTimedOut.stderr, /SUITE TIMED OUT: run-tests-observability\.test\.mjs .*ETIMEDOUT/);
  const envTimeoutArtifact = JSON.parse(readFileSync(envTimeoutTimingsPath, 'utf8'));
  assert.equal(envTimeoutArtifact.failed, 1);
  assert.equal(envTimeoutArtifact.suites[0].error, 'ETIMEDOUT');

  assert.equal(run(['--list', '--filter=run-tests-observability', '--timeout-ms=0']).status, 0, '0 explicitly disables timeout');
  for (const bad of ['--timeout-ms=', '--timeout-ms=-1', '--timeout-ms=abc', '--timeout-ms=1.5']) {
    assert.notEqual(run(['--list', '--filter=run-tests-observability', bad]).status, 0, `${bad} is rejected`);
  }
  for (const badEnv of ['', 'abc', '-5']) {
    assert.notEqual(run(['--list', '--filter=run-tests-observability'], { WIND_SUITE_TIMEOUT_MS: badEnv }).status, 0, `WIND_SUITE_TIMEOUT_MS=${JSON.stringify(badEnv)} is rejected`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('Test runner observability: deterministic list/shard selection and timing artifact passed');
