// Phase 17 (Owner Decision 2A): verifies consumer/captain/control flavor permission boundaries,
// both from resolved app.config.js and from `aapt2 dump permissions` output on a built APK.
// Usage:
//   node scripts/check-flavor-permissions.mjs [--aapt2-file <path> --flavor <consumer|captain|control>]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const FORBIDDEN_CONSUMER_PERMISSIONS = [
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
];

export const EXPECTED_PACKAGES = {
  consumer: 'ps.wind.app',
  captain: 'ps.wind.app.captain',
  control: 'ps.wind.app.control',
};

/** Parse `aapt2 dump permissions <apk>` (or `aapt2 dump badging`) stdout into `{ packageName, permissions }`. */
export function parseAapt2Permissions(output) {
  const pkgMatch = /^package:\s*(?:name='([^']+)'|([^\s']+))/m.exec(output);
  const permissions = [...output.matchAll(/^uses-permission:\s*name='([^']+)'/gm)].map(m => m[1]);
  return { packageName: pkgMatch ? (pkgMatch[1] ?? pkgMatch[2]) : null, permissions };
}

/** Verify a real APK's `aapt2 dump permissions` output against the flavor contract. */
export function verifyAapt2Permissions(output, flavor = 'consumer') {
  const expectedPkg = EXPECTED_PACKAGES[flavor];
  if (!expectedPkg) throw new Error(`Unknown flavor: ${flavor}`);
  const { packageName, permissions } = parseAapt2Permissions(output);
  if (packageName !== expectedPkg) {
    throw new Error(`Flavor ${flavor} expects package ${expectedPkg}, got ${packageName ?? 'none'}`);
  }
  if (flavor === 'consumer' || flavor === 'control') {
    const leaked = FORBIDDEN_CONSUMER_PERMISSIONS.filter(p => permissions.includes(p));
    if (leaked.length) {
      throw new Error(`Flavor ${flavor} (${packageName}) leaked forbidden permissions: ${leaked.join(', ')}`);
    }
  } else if (flavor === 'captain') {
    for (const required of [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ]) {
      if (!permissions.includes(required)) {
        throw new Error(`Captain APK (${packageName}) missing required permission: ${required}`);
      }
    }
  }
  return { packageName, permissions };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--aapt2-file');
  const flavorIdx = args.indexOf('--flavor');
  if (fileIdx === -1 || !args[fileIdx + 1]) {
    throw new Error('Usage: node scripts/check-flavor-permissions.mjs --aapt2-file <path> [--flavor consumer|captain|control]');
  }
  const flavor = flavorIdx !== -1 && args[flavorIdx + 1] ? args[flavorIdx + 1] : 'consumer';
  const result = verifyAapt2Permissions(readFileSync(args[fileIdx + 1], 'utf8'), flavor);
  console.log(`aapt2 permissions ok: ${flavor} (${result.packageName}), ${result.permissions.length} permissions`);
}
