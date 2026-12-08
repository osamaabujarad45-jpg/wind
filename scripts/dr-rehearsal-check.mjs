import { existsSync } from 'node:fs';
import { runSqliteDrRehearsal } from '../server/domain/dr-rehearsal.ts';

const usage = 'Usage: node scripts/dr-rehearsal-check.mjs --db <path> [--max-ms <positive-ms>] [--json]';
const args = process.argv.slice(2);
let dbPath;
let maxText;
let json = false;
let invalid = false;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--json') {
    if (json) { invalid = true; break; }
    json = true;
  } else if (arg === '--db') {
    const next = args[++i];
    if (dbPath !== undefined || !next || next.startsWith('-')) { invalid = true; break; }
    dbPath = next;
  } else if (arg === '--max-ms') {
    const next = args[++i];
    if (maxText !== undefined || !next || next.startsWith('-')) { invalid = true; break; }
    maxText = next;
  } else {
    invalid = true;
    break;
  }
}

if (invalid || !dbPath) {
  console.error(usage);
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
    const result = await runSqliteDrRehearsal(dbPath, maxRecoveryMs === undefined ? {} : { maxRecoveryMs });
    if (json) console.log(JSON.stringify(result));
    else console.log(`DR rehearsal ${result.stopGo}: ${result.elapsedMs}ms, schema v${result.schemaVersion ?? '?'}, recovery point ${result.recoveryPointAt ?? 'none'}${result.reasons.length ? ` (${result.reasons.join(', ')})` : ''}`);
    process.exitCode = result.stopGo === 'GO' ? 0 : 1;
  }
}
