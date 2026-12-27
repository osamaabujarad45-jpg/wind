// A check that dies during setup must not leave the last run's passing report behind.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRunReport } from '../scripts/lib/run-report.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wind-run-report-'));
const read = () => JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
try {
  process.env.QA_REVISION = 'a'.repeat(40);
  const first = startRunReport(dir, dir);
  first.save({ totalStages: 258, totalFindings: 0 });
  assert.equal(read().totalStages, 258);
  assert.equal(read().stoppedBy, undefined, 'a finished run is not marked as stopped');

  process.env.QA_REVISION = 'b'.repeat(40);
  const second = startRunReport(dir, dir); // and then setup fails: nothing else is written
  assert.ok(read().stoppedBy, 'the new run starts as unfinished');
  assert.equal(read().totalStages, undefined, 'the earlier passing result is gone');
  assert.equal(read().run.id, second.run.id);
  assert.notEqual(second.run.id, first.run.id);
  assert.equal(read().run.revision, 'b'.repeat(40));

  // The screen check starts its report before anything that can fail.
  const source = readFileSync(new URL('../scripts/check-real-user-ui.mjs', import.meta.url), 'utf8');
  const started = source.indexOf('= startRunReport(');
  assert.ok(started > 0);
  for (const step of ['spawnSync(process.execPath', 'screens-routes.json', 'chromium.launch(']) {
    assert.ok(source.indexOf(step) > started, `${step} runs before the report starts`);
  }
  assert.equal(source.split('report.json\'').length, 1, 'every write goes through the run report');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('run report: ok');
