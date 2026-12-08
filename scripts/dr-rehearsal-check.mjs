import { existsSync } from 'node:fs';
import { runSqliteDrRehearsal } from '../server/domain/dr-rehearsal.ts';

const args = process.argv.slice(2);
const dbIndex = args.indexOf('--db');
const dbPath = dbIndex >= 0 ? args[dbIndex + 1] : undefined;
const maxIndex = args.indexOf('--max-ms');
const maxText = maxIndex >= 0 ? args[maxIndex + 1] : undefined;
const json = args.includes('--json');
const known = new Set(['--db', '--max-ms', '--json']);
const invalid = args.some((arg, index) => (arg === '--db' || arg === '--max-ms') && (!args[index + 1] || args[index + 1].startsWith('-')));
if (!dbPath || invalid || args.some(arg => arg.startsWith('--') && !known.has(arg))) {
  console.error('Usage: node scripts/dr-rehearsal-check.mjs --db <path> [--max-ms <positive-ms>] [--json]');
  process.exitCode = 2;
} else if (!existsSync(dbPath)) {
  console.error(`Database does not exist: ${dbPath}`);
  process.exitCode = 2;
} else {
  const maxRecoveryMs = maxText === undefined ? undefined : Number(maxText);
  if (maxText !== undefined && (!Number.isFinite(maxRecoveryMs) || maxRecoveryMs <= 0)) {
    console.error('--max-ms must be a positive number');
    process.exitCode = 2;
  } else {
    const result = runSqliteDrRehearsal(dbPath, maxRecoveryMs === undefined ? {} : { maxRecoveryMs });
    if (json) console.log(JSON.stringify(result));
    else console.log(`DR rehearsal ${result.stopGo}: ${result.elapsedMs}ms, recovery point ${result.recoveryPointAt ?? 'none'}${result.reasons.length ? ` (${result.reasons.join(', ')})` : ''}`);
    process.exitCode = result.stopGo === 'GO' ? 0 : 1;
  }
}
