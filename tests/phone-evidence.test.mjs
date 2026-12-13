// No ADB device needed: inject a failing dump, stale XML, a mismatched window and an installed hash.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';
import { captureRun, displayFocus, dumpFailure, ordinarySignIn, roleIdentityShown, snapshot, SNAPSHOT_RETRY_DELAYS_MS, verifyInstalled } from '../scripts/check-phone-tests.mjs';

const directory = mkdtempSync(join(tmpdir(), 'wind-phone-evidence-'));
const pkg = 'ps.wind.app.testcustomer', other = 'ps.wind.app.testdriver';
try {
  for (const scenario of ['exit137', 'missing', 'other', 'recover']) {
    const dumps = new Set(), removed = new Set();
    let reads = 0, screens = 0;
    const run = (...args) => {
      const path = args.at(-1);
      if (args.includes('uiautomator')) {
        dumps.add(path);
        if (scenario === 'exit137' || (scenario === 'recover' && dumps.size === 1)) throw new Error('exit 137');
        return Buffer.from('success');
      }
      if (args.includes('rm')) { removed.add(path); return; }
      if (args.includes('cat')) {
        reads++;
        if (scenario === 'missing') throw new Error('no XML');
        return Buffer.from(`<hierarchy><node package="${scenario === 'other' ? other : pkg}" text="fixture" /></hierarchy>`);
      }
      if (args.includes('dumpsys')) return Buffer.from(`mCurrentFocus=Window{abc u0 ${scenario === 'other' ? other : pkg}/.MainActivity}`);
      if (args.includes('screencap')) { screens++; return Buffer.from('test image'); }
      throw new Error('Unexpected ADB operation');
    };
    const attempt = snapshot(scenario, 'customer', { directory, run, wait: async () => {} });
    if (scenario === 'recover') {
      assert.equal((await attempt)[0].package, pkg);
      assert.equal(dumps.size, 2);
      assert.equal(reads, 1);
      assert.equal(screens, 1);
    } else {
      await assert.rejects(attempt, scenario === 'other' ? /BLOCKED: no fresh.*foreground: ps\.wind\.app\.testdriver$/ : /BLOCKED: no fresh/);
      assert.equal(dumps.size, 8);
      assert.equal(reads, scenario === 'exit137' ? 0 : 8, 'a failed dump cannot read old XML');
      assert.equal(screens, scenario === 'other' ? 0 : 1, 'no screenshot of another app');
      assert.equal(existsSync(join(directory, scenario + '.xml')), false);
    }
    assert.deepEqual(removed, dumps);
  }
  // Android 16 exit 137: the reason reaches the BLOCKED message, retries back off progressively, and a matching
  // foreground never turns a failed dump (or an error report next to a stale file) into evidence.
  for (const failure of ['killed', 'reported']) {
    const waits = [];
    let reads = 0, dumps = 0;
    const run = (...args) => {
      if (args.includes('uiautomator')) {
        dumps++;
        if (failure === 'reported') return Buffer.from('ERROR: could not get idle state.\n');
        throw Object.assign(new Error('Command failed: adb shell uiautomator dump'), { status: 137, signal: null, stderr: Buffer.from(''), stdout: Buffer.from('') });
      }
      if (args.includes('rm')) return;
      if (args.includes('cat')) { reads++; return Buffer.from(`<hierarchy><node package="${pkg}" text="stale" /></hierarchy>`); }
      if (args.includes('dumpsys')) return Buffer.from(`mCurrentFocus=Window{abc u0 ${pkg}/.MainActivity}`);
      if (args.includes('screencap')) return Buffer.from('test image');
      throw new Error('Unexpected ADB operation');
    };
    const attempt = snapshot(`dump-${failure}`, 'customer', { directory, run, wait: async ms => { waits.push(ms); } });
    await assert.rejects(attempt, failure === 'killed'
      ? /after 8 attempts; last attempt: dump exit 137;.*uiautomator exited 137 — close any competing accessibility\/mirroring session or unlock\/retry$/
      : /last attempt: dump ERROR: could not get idle state\.;(?!.*exited 137)/);
    assert.equal(dumps, 8);
    assert.equal(reads, 0, 'a failed dump never reads XML, even when the app holds the screen');
    assert.deepEqual(waits, [...SNAPSHOT_RETRY_DELAYS_MS]);
    assert.deepEqual(waits, [500, 1000, 1500, 2000, 2500, 3000, 3500], 'bounded progressive backoff');
    assert.equal(existsSync(join(directory, `dump-${failure}.xml`)), false);
    assert.equal(existsSync(join(directory, `dump-${failure}.png`)), false, 'no evidence image without a fresh hierarchy');
    assert.equal(existsSync(join(directory, `dump-${failure}-blocked.png`)), true, 'only the labelled diagnostic capture');
  }
  assert.deepEqual(dumpFailure(Object.assign(new Error('Command failed'), { status: 137 })), { killed: true, summary: 'exit 137' });
  assert.deepEqual(dumpFailure(Object.assign(new Error('Command failed'), { status: 1, stderr: Buffer.from('ERROR: null root node returned by UiTestAutomationBridge.\n') })),
    { killed: false, summary: 'exit 1 (ERROR: null root node returned by UiTestAutomationBridge.)' });
  assert.deepEqual(dumpFailure(Object.assign(new Error('spawnSync adb ETIMEDOUT'), { status: null, signal: 'SIGTERM' })), { killed: false, summary: 'signal SIGTERM' });
  // Stale prior evidence for the same snapshot name must be cleared before a rerun, and a transient screencap error
  // retries cleanly instead of throwing raw out of snapshot().
  const staleXml = join(directory, 'stale-rerun.xml'), stalePng = join(directory, 'stale-rerun.png');
  writeFileSync(staleXml, '<hierarchy><node package="ps.wind.app.testcustomer" text="old" /></hierarchy>');
  writeFileSync(stalePng, 'old-png');
  const blockedRerun = snapshot('stale-rerun', 'customer', {
    directory,
    wait: async () => {},
    run: (...args) => {
      if (args.includes('uiautomator')) throw Object.assign(new Error('exit 137'), { status: 137 });
      if (args.includes('rm')) return;
      if (args.includes('dumpsys')) return Buffer.from(`mCurrentFocus=Window{abc u0 ${other}/.MainActivity}`);
      throw new Error('Unexpected ADB operation');
    },
  });
  await assert.rejects(blockedRerun, /BLOCKED: no fresh.*last attempt: dump exit 137/);
  assert.equal(existsSync(staleXml), false, 'failed rerun removes prior .xml evidence');
  assert.equal(existsSync(stalePng), false, 'failed rerun removes prior .png evidence');
  let capTries = 0;
  const capRecover = await snapshot('cap-recover', 'customer', {
    directory,
    wait: async () => {},
    run: (...args) => {
      if (args.includes('uiautomator')) return Buffer.from('success');
      if (args.includes('rm')) return;
      if (args.includes('cat')) return Buffer.from(`<hierarchy><node package="${pkg}" text="fresh" /></hierarchy>`);
      if (args.includes('dumpsys')) return Buffer.from(`mCurrentFocus=Window{abc u0 ${pkg}/.MainActivity}`);
      if (args.includes('screencap')) {
        capTries++;
        if (capTries === 1) throw new Error('screencap transient error');
        return Buffer.from('recovered image');
      }
      throw new Error('Unexpected ADB operation');
    },
  });
  assert.equal(capRecover[0].text, 'fresh');
  assert.equal(capTries, 2, 'transient screencap error retried cleanly');
  assert.equal(readFileSync(join(directory, 'cap-recover.png'), 'utf8'), 'recovered image');
  // Android 16 (SM-A5360): no focus line in `dumpsys window windows`; per-display focus, mirror display first.
  const displays = (mirror, physical) => [
    '  Display: mDisplayId=218', `  mCurrentFocus=${mirror ? `Window{9 u0 ${mirror}/.MainActivity}` : 'null'}`,
    '  Display: mDisplayId=0 (organized)', `  mCurrentFocus=${physical ? `Window{4 u0 ${physical}/${physical}.MainActivity}` : 'null'}`,
  ].join('\n');
  assert.equal(displayFocus(displays(null, pkg), pkg), true, 'the physical display decides, not the mirror listed first');
  assert.equal(displayFocus(displays(pkg, other), pkg), false, 'another app on the physical display is not this app');
  assert.equal(displayFocus(displays(null, null), pkg), false, 'no focused window is not foreground');
  assert.equal(displayFocus(`mCurrentFocus=Window{abc u0 ${pkg}/.MainActivity}`, pkg), null, 'older reports fall back');
  for (const physical of [pkg, other]) {
    let screens = 0;
    const android16 = (...args) => {
      if (args.includes('uiautomator')) return Buffer.from('success');
      if (args.includes('rm')) return;
      if (args.includes('cat')) return Buffer.from(`<hierarchy><node package="${pkg}" text="fixture" /></hierarchy>`);
      if (args.includes('displays')) return Buffer.from(displays(null, physical));
      if (args.includes('windows')) return Buffer.from('  mTopFocusedDisplayId=0');
      if (args.includes('screencap')) { screens++; return Buffer.from('test image'); }
      throw new Error('Unexpected ADB operation');
    };
    const attempt = snapshot(`android16-${physical === pkg ? 'own' : 'other'}`, 'customer', { directory, run: android16, wait: async () => {} });
    if (physical === pkg) { assert.equal((await attempt)[0].package, pkg); assert.equal(screens, 1); }
    else { await assert.rejects(attempt, /BLOCKED: no fresh/); assert.equal(screens, 0, 'no screenshot of another app'); }
  }
  // A first launch can open Android's permission prompt over the app: the block names it.
  const prompted = (...args) => {
    if (args.includes('uiautomator')) return Buffer.from('success');
    if (args.includes('rm')) return;
    if (args.includes('cat')) return Buffer.from('<hierarchy><node package="com.google.android.permissioncontroller" text="Allow" /></hierarchy>');
    if (args.includes('displays')) return Buffer.from(displays(null, 'com.google.android.permissioncontroller'));
    throw new Error('Unexpected ADB operation');
  };
  await assert.rejects(snapshot('prompted', 'customer', { directory, run: prompted, wait: async () => {} }),
    /foreground: com\.google\.android\.permissioncontroller \(answer the Android permission prompt on the phone\)/);
  // Role identity on the account/dashboard screen (the Wind Control dashboard no longer prints the operator's name).
  assert.equal(roleIdentityShown('admin', [copy.ar.dashboard, '3 ₪', copy.ar.approvalsTab]), true, 'Arabic admin dashboard with its admin-only tab');
  assert.equal(roleIdentityShown('admin', [copy.en.dashboard, copy.en.approvalsTab]), true, 'English admin dashboard');
  assert.equal(roleIdentityShown('admin', [copy.ar.dashboard, copy.en.approvalsTab]), false, 'one screen speaks one language');
  assert.equal(roleIdentityShown('admin', [copy.ar.dashboard, 'عميل تجريبي']), false, 'a dashboard title without the admin-only tab is not admin');
  assert.equal(roleIdentityShown('customer', ['حسابي', 'عميل تجريبي · 0599000101']), true);
  assert.equal(roleIdentityShown('driver', ['عميل تجريبي']), false, 'another role\'s name is not this role');
  const ordinary = 'ps.wind.app.testordinary';
  const windowOf = name => () => Buffer.from(`mCurrentFocus=Window{abc u0 ${name}/.MainActivity}`);
  const ui = (text, extra = {}) => ({ package: ordinary, text, ...extra });
  for (const c of [copy.en, copy.ar]) {
    for (const fresh of [true, false]) {
      let presses = 0;
      const reads = [];
      await ordinarySignIn({
        run: windowOf(ordinary), wait: async () => {},
        press: n => { assert.equal(n.text, c.welcomeStart); presses++; },
        read: async (name, role) => {
          assert.equal(role, 'ordinary');
          reads.push(name);
          return fresh && name === 'ordinary-home'
            ? [ui(c.welcomeTitle), ui(c.welcomeStart, { clickable: 'true', enabled: 'true', bounds: '[1,2][3,4]' })]
            : [ui(c.signIn)];
        },
      });
      assert.equal(presses, fresh ? 1 : 0);
      assert.deepEqual(reads, fresh ? ['ordinary-home', 'ordinary-auth'] : ['ordinary-home']);
    }
  }
  for (const [focus, page] of [[other, [ui(copy.en.signIn)]], [ordinary, [ui('Account')]], [ordinary, [ui(copy.en.welcomeTitle)]]])
    await assert.rejects(ordinarySignIn({ run: windowOf(focus), read: async () => page, press: () => assert.fail('unexpected tap') }), /BLOCKED/);
  for (const mode of ['ordinary', 'smoke']) {
    const result = () => JSON.parse(readFileSync(join(directory, mode + '-results.json'), 'utf8'));
    await captureRun(mode, async () => ({ results: [{ passed: true }] }), directory);
    assert.equal(result().passed, true);
    await assert.rejects(captureRun(mode, async () => {
      assert.equal(result().passed, false);
      throw new Error('no device');
    }, directory), /no device/);
    assert.equal(result().status, 'blocked');
    assert.equal(result().passed, false);
    assert.equal(result().results, undefined);
  }
  const revision = 'a'.repeat(40), sha256 = 'b'.repeat(64), signerSha256 = 'ab'.repeat(32);
  const record = { role: 'customer', package: pkg, sha256, revision, variant: 'Scripted', runId: 'one', versionCode: 7, versionName: '1.1.14', signerSha256 };
  const installed = (...args) => Buffer.from(args.includes('path') ? 'package:/data/app/abc-1/base.apk' : sha256);
  const inspect = () => ({ package: pkg, versionCode: 7, versionName: '1.1.14', signerSha256 });
  const check = row => verifyInstalled([row], 'customer', revision, installed, inspect, signerSha256);
  assert.equal(check(record).sha256, sha256);
  for (const edit of [{ role: 'admin' }, { package: other }, { sha256: 'c'.repeat(64) }, { revision: 'old' }, { variant: 'Ordinary' }, { versionCode: 8 }, { versionName: '9.9.9' }, { signerSha256: 'cd'.repeat(32) }])
    assert.throws(() => check({ ...record, ...edit }));
  assert.throws(() => check({ ...record, versionCode: undefined }), /version code/);
  assert.throws(() => check({ ...record, signerSha256: undefined }), /signer/);
  assert.throws(() => verifyInstalled([record], 'customer', revision, installed, inspect, 'cd'.repeat(32)), /trusted QA signer/);
  assert.equal(verifyInstalled([record], 'customer', revision, installed, inspect, 'ab:'.repeat(31) + 'ab').signerSha256, signerSha256);
  assert.throws(() => verifyInstalled([record], 'customer', revision, installed, inspect), /trusted QA signer/);
  console.log('Phone evidence: precise role, bounded retry, recovery, diagnostic privacy and installed APK match passed.');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
