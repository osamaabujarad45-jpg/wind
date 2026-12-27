// A check that dies during setup must not leave the last run's passing report behind.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportDigest, forgetExport, recordExport, savedExportMatches, startRunReport } from '../scripts/lib/run-report.mjs';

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

  // A saved web export is reused only for the same app files and the same API address.
  const app = join(dir, 'app'), web = join(dir, 'web');
  mkdirSync(join(app, 'src/app'), { recursive: true });
  mkdirSync(web);
  writeFileSync(join(app, 'src/app/index.tsx'), 'one');
  writeFileSync(join(web, 'index.html'), '');
  const api = 'http://127.0.0.1:1', digest = exportDigest(app, api);
  assert.equal(savedExportMatches(web, digest), false, 'an export without a receipt is not trusted');
  recordExport(web, digest);
  assert.equal(savedExportMatches(web, exportDigest(app, api)), true);
  assert.equal(savedExportMatches(web, exportDigest(app, 'http://127.0.0.1:2')), false, 'another API address');
  writeFileSync(join(app, 'tests.txt'), 'not part of the app');
  assert.equal(savedExportMatches(web, exportDigest(app, api)), true);
  writeFileSync(join(app, 'src/app/index.tsx'), 'two');
  assert.equal(savedExportMatches(web, exportDigest(app, api)), false, 'a changed screen needs a new export');
  writeFileSync(join(app, 'src/app/index.tsx'), 'one');
  forgetExport(web);
  assert.equal(savedExportMatches(web, digest), false, 'an export that is being rebuilt is not trusted');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('run report: ok');
