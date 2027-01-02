// A check that dies during setup must not leave the last run's passing report behind.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportSources, forgetExport, savedExportMatches, startRunReport } from '../scripts/lib/run-report.mjs';
import { recordWebExport } from '../scripts/phone-test-server.mjs';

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

  // A saved web export is reused only for the same app files, build settings and API address, with its own files intact.
  const app = join(dir, 'app'), web = join(dir, 'web'), screen = join(app, 'src/app/index.tsx');
  mkdirSync(join(app, 'src/app'), { recursive: true });
  mkdirSync(web);
  writeFileSync(screen, 'one');
  writeFileSync(join(web, 'index.html'), 'page');
  const api = 'http://127.0.0.1:1', env = { EXPO_PUBLIC_MAP: 'a', HOME: '/one' };
  const reusable = (settings = env, base = api) => savedExportMatches(web, exportSources(app, settings), base);
  assert.equal(reusable(), false, 'an export without a receipt is not trusted');
  recordWebExport(web, exportSources(app, env), api);
  assert.equal(reusable(), true);
  assert.equal(reusable({ ...env, HOME: '/two' }), true, 'settings the build does not read are ignored');
  assert.equal(reusable({ EXPO_PUBLIC_MAP: 'b' }), false, 'another build setting');
  // Every setting the app's build files read must count.
  for (const file of ['app.config.js', 'metro.config.js']) {
    const read = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').matchAll(/process\.env\.([A-Z_]+)/g);
    for (const [, name] of read) assert.equal(reusable({ ...env, [name]: 'changed' }), false, `${file} reads ${name}`);
  }
  assert.equal(reusable(env, 'http://127.0.0.1:2'), false, 'another API address');
  writeFileSync(join(app, 'notes.txt'), 'not part of the app');
  writeFileSync(join(app, '.env.example'), 'EXPO_PUBLIC_MAP=');
  assert.equal(reusable(), true);
  writeFileSync(join(app, '.env.local'), 'EXPO_PUBLIC_MAP=c');
  assert.equal(reusable(), false, 'a local .env file changes the build');
  rmSync(join(app, '.env.local'));
  writeFileSync(screen, 'two');
  assert.equal(reusable(), false, 'a changed screen needs a new export');
  writeFileSync(screen, 'one');
  writeFileSync(join(web, 'index.html'), 'another build');
  assert.equal(reusable(), false, 'the saved files were replaced');
  writeFileSync(join(web, 'index.html'), 'page');
  recordWebExport(web, 'c'.repeat(40), api);
  assert.equal(reusable(), false, "the phone check's receipt names a commit, not these files");
  recordWebExport(web, exportSources(app, env), api);
  forgetExport(web);
  assert.equal(reusable(), false, 'an export that is being rebuilt is not trusted');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('run report: ok');
