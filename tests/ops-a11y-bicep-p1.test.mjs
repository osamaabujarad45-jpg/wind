// Phases 6, 7, 16 & 19: Bicep <=15 min P1 availability SLA, systemd TimeoutStopSec=25 graceful drain,
// retired legacy backup-azure.ps1 guard, and TalkBack/VoiceOver non-drag N/S/E/W pin nudge controls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copy } from '../src/copy.ts';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// 1. P1 <=15 min detection SLA in infra/vm-israel/api-availability.bicep.
const avail = read('infra/vm-israel/api-availability.bicep');
assert.match(avail, /Frequency:\s*300\b/, 'availability webtest probes every 5 min (300s)');
assert.match(avail, /evaluationFrequency:\s*'PT5M'/, 'metric alert evaluates every 5 min');
assert.match(avail, /windowSize:\s*'PT10M'/, 'metric alert window is 10 min (<=15 min SLA)');

// 2. Graceful drain window on wind-api.service in infra/vm-israel/provision.sh.
const provision = read('infra/vm-israel/provision.sh');
assert.match(provision, /TimeoutStopSec=25\b/, 'wind-api.service grants 25s graceful shutdown window');

// 3. Retired 15 Nov Docker backup script fails closed unless explicitly overridden.
const legacyBackup = read('scripts/backup-azure.ps1');
assert.match(legacyBackup, /\[switch\]\$AllowLegacyDockerHost/, 'backup-azure.ps1 requires explicit legacy switch');
assert.match(legacyBackup, /if \(-not \$AllowLegacyDockerHost\)/, 'backup-azure.ps1 fails closed by default');

// 4. TalkBack/VoiceOver non-drag N/S/E/W pin nudge in src/pin-sheet.tsx & bilingual copy.
const pinSheet = read('src/pin-sheet.tsx');
assert.match(pinSheet, /AccessibilityInfo\??\.isScreenReaderEnabled/, 'pin-sheet detects screen reader');
assert.match(pinSheet, /const nudgePin = \(dLat: number, dLng: number\)/, 'pin-sheet implements directional nudge');
assert.match(pinSheet, /cameraTarget\.current = Math\.abs\(shown\.current\.latitude - next\.latitude\)/, 'nudgePin registers cameraTarget to fence stale GPS onChange callbacks');
for (const key of ['pinNudgeNorth', 'pinNudgeSouth', 'pinNudgeEast', 'pinNudgeWest']) {
  assert.ok(pinSheet.includes(`c.${key}`), `pin-sheet wires ${key}`);
  assert.ok(copy.ar[key]?.trim().length > 0, `ar.${key} defined`);
  assert.ok(copy.en[key]?.trim().length > 0, `en.${key} defined`);
}

console.log('ops-a11y-bicep-p1: ok');
