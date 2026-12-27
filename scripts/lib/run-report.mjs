// The report of one check run. It is replaced the moment the run starts, so a run that dies during setup
// can never leave the previous run's passing report behind.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyWebExport } from '../phone-test-server.mjs';

export const startRunReport = (outDir, root, details = {}) => {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  // An unpacked archive has no git history: name its commit with QA_REVISION.
  const revision = process.env.QA_REVISION || (git.status === 0 ? git.stdout.trim() : null);
  const run = { id: randomUUID(), startedAt: new Date().toISOString(), revision, ...details };
  const save = data => writeFileSync(join(outDir, 'report.json'), JSON.stringify({ run, ...data }, null, 2));
  save({ stoppedBy: 'The run ended before its first screen' });
  return { run, save };
};

// Everything the web export is built from: files, local .env files and the build settings in the environment.
// A saved export is reused only when all of it is unchanged.
const exportInputs = ['src', 'public', 'assets', 'modules', 'vendor', 'plugins', 'scripts/retired-api-hosts.json', 'index.js',
  'index.web.js', 'app.json', 'app.config.js', 'metro.config.js', 'tsconfig.json', 'package.json', 'package-lock.json'];
const buildSetting = /^(?:EXPO_|GOOGLE_|WIND_(?:APP_FLAVOR|LOCAL_TEST|OWNER_APP|RELEASE|TEST_)|NODE_ENV$|EAS_BUILD$)/;
export const exportSources = (root, env = process.env) => {
  const hash = createHash('sha256');
  const add = path => {
    const full = join(root, path);
    if (!existsSync(full)) return;
    if (statSync(full).isDirectory()) for (const name of readdirSync(full).sort()) add(`${path}/${name}`);
    else hash.update(`\0${path}\0`).update(readFileSync(full));
  };
  [...exportInputs, ...readdirSync(root).filter(name => /^\.env(?!\.example$)/.test(name)).sort()].forEach(add);
  for (const name of Object.keys(env).filter(key => buildSetting.test(key)).sort()) hash.update(`\0${name}=${env[name]}`);
  return hash.digest('hex');
};
// The receipt is the phone check's own (beside the folder, with a digest of the built files), so the two checks
// can share a folder and neither accepts the other's build.
export const savedExportMatches = (webDir, sources, base) => {
  try { verifyWebExport(webDir, sources, base); return true; } catch { return false; }
};
export const forgetExport = webDir => rmSync(webDir + '.receipt.json', { force: true });
