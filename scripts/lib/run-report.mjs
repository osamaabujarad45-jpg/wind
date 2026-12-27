// The report of one check run. It is replaced the moment the run starts, so a run that dies during setup
// can never leave the previous run's passing report behind.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const startRunReport = (outDir, root) => {
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  // An unpacked archive has no git history: name its commit with QA_REVISION.
  const revision = process.env.QA_REVISION || (git.status === 0 ? git.stdout.trim() : null);
  const run = { id: randomUUID(), startedAt: new Date().toISOString(), revision };
  const save = data => writeFileSync(join(outDir, 'report.json'), JSON.stringify({ run, ...data }, null, 2));
  save({ stoppedBy: 'The run ended before its first screen' });
  return { run, save };
};
