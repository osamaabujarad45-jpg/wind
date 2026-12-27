// The report of one check run. It is replaced the moment the run starts, so a run that dies during setup
// can never leave the previous run's passing report behind.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const startRunReport = (outDir, root, details = {}) => {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  // An unpacked archive has no git history: name its commit with QA_REVISION.
  const revision = process.env.QA_REVISION || (git.status === 0 ? git.stdout.trim() : null);
  const run = { id: randomUUID(), startedAt: new Date().toISOString(), revision, ...details };
  const save = data => writeFileSync(join(outDir, 'report.json'), JSON.stringify({ run, ...data }, null, 2));
  save({ stoppedBy: 'The run ended before its first screen' });
  return { run, save };
};

// Everything the web export is built from. A saved export is reused only when all of it is unchanged.
const exportInputs = ['src', 'public', 'assets', 'modules', 'vendor', 'index.js', 'index.web.js', 'app.json', 'app.config.js',
  'metro.config.js', 'tsconfig.json', 'package.json', 'package-lock.json'];
export const exportDigest = (root, apiUrl) => {
  const hash = createHash('sha256').update(apiUrl);
  const add = path => {
    const full = join(root, path);
    if (!existsSync(full)) return;
    if (statSync(full).isDirectory()) for (const name of readdirSync(full).sort()) add(`${path}/${name}`);
    else hash.update(`\0${path}\0`).update(readFileSync(full));
  };
  exportInputs.forEach(add);
  return hash.digest('hex');
};
const receipt = webDir => join(webDir, '.export-digest');
export const savedExportMatches = (webDir, digest) => existsSync(join(webDir, 'index.html'))
  && existsSync(receipt(webDir)) && readFileSync(receipt(webDir), 'utf8') === digest;
export const forgetExport = webDir => rmSync(receipt(webDir), { force: true });
export const recordExport = (webDir, digest) => writeFileSync(receipt(webDir), digest);
