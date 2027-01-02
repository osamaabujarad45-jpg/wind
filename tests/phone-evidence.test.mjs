// No ADB device needed: inject a failing dump, stale XML, a mismatched window and an installed hash.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';
import { auditTouchTargets, captureRun, captureSmoke, checkBuildSet, displayFocus, dumpFailure, expandedPhonePage, expandedPhoneTarget, foregroundTestRole, nodes, ordinarySignIn, roleIdentityShown, sandboxActivity, selectPhone, snapshot, SNAPSHOT_RETRY_DELAYS_MS, verifyInstalled } from '../scripts/check-phone-tests.mjs';

const directory = mkdtempSync(join(tmpdir(), 'wind-phone-evidence-'));
const pkg = 'ps.wind.app.testcustomer', other = 'ps.wind.app.testdriver';
{
  const device = (model, qemu = '0', api = '31', props = {}) => (...args) => {
    if (args[0] === 'devices') return 'List of devices attached\r\na\tdevice\r\nb\tdevice\r\nemulator-5554\tdevice\r\n';
    assert.deepEqual(args.slice(0, 4), ['-s', 'b', 'shell', 'getprop']);
    return { 'ro.kernel.qemu': qemu, 'ro.product.model': model, 'ro.build.version.sdk': api, 'ro.build.version.release': api === '31' ? '12' : '7', ...props }[args.at(-1)] ?? '';
  };
  assert.throws(() => selectPhone(device('CPH2127'), {}), /Select/);
  assert.throws(() => selectPhone(device('CPH2127'), { ANDROID_SERIAL: 'emulator-5554' }), /Select/);
  assert.throws(() => selectPhone(device('CPH2127', '1'), { ANDROID_SERIAL: 'b' }), /Physical/);
  assert.throws(() => selectPhone(device('other'), { WIND_PHONE_SERIAL: 'b' }), /CPH2127/);
  assert.equal(selectPhone(device('CPH2127'), { ANDROID_SERIAL: 'b' }).serial, 'b');
  assert.equal(selectPhone(device('CPH2127'), { WIND_PHONE_SERIAL: 'b', ANDROID_SERIAL: 'a' }).serial, 'b');
  const envPhone = { WIND_PHONE_SERIAL: 'b' };
  for (const serial of ['localhost:5555', '127.0.0.1:5555', '[::1]:5555']) {
    assert.throws(() => selectPhone(() => `${serial}\tdevice\n`, { ANDROID_SERIAL: serial }), /Select/);
  }
  const usb = owner => (...args) => args[0] === 'forward'
    ? `${owner} tcp:9228 localabstract:chrome_devtools_remote\n` : device('CPH2127')(...args);
  const tab = { type: 'page', id: 'B'.repeat(32), url: 'http://127.0.0.1:4188/?expandedPhone=qa' };
  const list = (...tabs) => async () => ({ ok: true, json: async () => tabs });
  assert.deepEqual(await expandedPhoneTarget(usb('b'), envPhone, list(tab)), { model: 'CPH2127', android: '12', api: 31, targetId: tab.id });
  await assert.rejects(expandedPhoneTarget(usb('a'), envPhone, list(tab)), /selected OPPO/);
  await assert.rejects(expandedPhoneTarget(usb('b'), envPhone, list(tab, tab)), /exactly one/);
  await assert.rejects(expandedPhoneTarget(usb('b'), envPhone, list({ ...tab, url: tab.url.replace('4188', '41880') })), /exactly one/);
  const other = tab.url.replace('=qa', '=unrelated');
  await assert.rejects(expandedPhoneTarget(usb('b'), envPhone, list({ ...tab, url: other })), /exactly one/);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../scripts/check-expanded-services.mjs', import.meta.url))]);
  let detached = 0;
  const page = (targetId, url = tab.url) => ({
    url: () => tab.url,
    context: () => ({ newCDPSession: async () => ({
      send: async method => { assert.equal(method, 'Target.getTargetInfo'); return { targetInfo: { targetId, url } }; },
      detach: async () => { detached++; },
    }) }),
  });
  const exact = page(tab.id);
  assert.equal(await expandedPhonePage([{ url: () => other }], tab.id), null);
  assert.equal(await expandedPhonePage([exact], tab.id), exact);
  await assert.rejects(expandedPhonePage([exact, exact], tab.id), /only one/);
  await assert.rejects(expandedPhonePage([page('A'.repeat(32))], tab.id), /does not match/);
  await assert.rejects(expandedPhonePage([page(tab.id, other)], tab.id), /navigated away/);
  assert.equal(detached, 3);
  assert.deepEqual(selectPhone(device('CPH2127'), envPhone), { serial: 'b', model: 'CPH2127', android: '12', api: 31 });
  for (const api of [24, 25]) {
    const legacy = device('physical', '0', String(api));
    for (const props of [{ 'ro.boot.qemu': '1' }, { 'ro.hardware': 'ranchu' }, { 'ro.hardware': 'goldfish' },
      { 'ro.hardware': 'vbox86' }, { 'ro.hardware': 'cutf_cvm' }, { 'ro.build.characteristics': 'emulator' },
      { 'ro.product.model': 'sdk_gphone' }]) {
      assert.throws(() => selectPhone(device('other', '', String(api), props), envPhone, api), /Physical/);
    }
    assert.equal(selectPhone(legacy, envPhone, api).api, api);
    assert.throws(() => selectPhone(legacy, envPhone), /CPH2127/);
    assert.throws(() => selectPhone(legacy, { ANDROID_SERIAL: 'b' }, api), /explicitly/);
    assert.throws(() => selectPhone(device('physical', '1', String(api)), envPhone, api), /Physical/);
    assert.throws(() => selectPhone(device('CPH2127'), envPhone, api), /Wrong API/);
  }
  assert.throws(() => selectPhone(device('other'), envPhone, 31), /24 or 25/);
  const focus = name => () => `Display: mDisplayId=0\n mCurrentFocus=Window{1 u0 ${name}/.MainActivity}`;
  assert.equal(foregroundTestRole(focus(pkg)), 'customer');
  assert.throws(() => foregroundTestRole(focus('ps.wind.app')), /isolated Wind/);
  const bounds = (value, app = pkg) => ({ package: app, clickable: 'true', bounds: value });
  const audit = (...ui) => auditTouchTargets(ui, 'customer', { width: 720, height: 1600, density: 320 });
  const control = bounds('[0,0][96,96]');
  const clean = audit(control, bounds('[96,0][192,96]'));
  assert.equal(clean.overlaps.length + clean.undersized.length + clean.clipped.length, 0);
  assert.equal(audit(control, bounds('[90,0][186,96]')).overlaps.length, 0);
  assert.equal(audit(control, bounds('[89,0][185,96]')).overlaps.length, 1);
  assert.equal(audit(control, control).overlaps.length, 1);
  const attrs = `package="${pkg}" clickable="true" bounds="[0,0][96,96]"`;
  assert.equal(audit(...nodes(`<node ${attrs}><node ${attrs}/></node>`)).overlaps.length, 0);
  assert.equal(audit(...nodes(`<node ${attrs}><node ${attrs}/><node ${attrs}></node></node>`)).overlaps.length, 1);
  assert.equal(audit(bounds('[-1,0][95,96]')).clipped.length, 1);
  assert.equal(audit(bounds('[0,0][96,95]')).undersized.length, 1);
  assert.equal(audit(bounds('[0,0][0,0]')).undersized.length, 1);
  assert.throws(() => audit(), /hierarchy/);
  assert.throws(() => audit(control, bounds(control.bounds, other)), /hierarchy/);
  assert.throws(() => audit(bounds('bad')), /invalid bounds/);
  assert.throws(() => audit({ ...control, clickable: 'false' }), /No clickable/);
  const env = { PHONE_QA_SSH: 'sbx@sbx_cloud', PHONE_QA_WORKSPACE: 'wind-one' };
  let count = 0;
  const run = (command, args) => {
    assert.equal(command, 'ssh');
    assert.equal(args.at(-1), 'cat /home/agent/workspace/wind-one/.expo/phone-qa/request-evidence.json');
    return JSON.stringify({ run: 'one', customer: ++count });
  };
  assert.equal(sandboxActivity({ env, run }).customer, 1);
  assert.equal(sandboxActivity({ env, run }).customer, 2);
  assert.throws(() => sandboxActivity({ env: { ...env, PHONE_QA_WORKSPACE: 'wind-../wrong' }, run }), /active phone sandbox/);
  assert.throws(() => sandboxActivity({ env: { PHONE_QA_WORKSPACE: 'wind-one' }, run }), /active phone sandbox/);
}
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
  for (const api of ['api24', 'api25']) {
    const folder = join(directory, api);
    const run = (...args) => {
      if (args.includes('cat')) return `<hierarchy><node package="${pkg}" /></hierarchy>`;
      if (args.includes('dumpsys')) return `mCurrentFocus=Window{1 u0 ${pkg}/.MainActivity}`;
      if (args.includes('screencap')) return Buffer.from(api);
      return '';
    };
    for (const suffix of ['home', 'identity']) writeFileSync(join(directory, `customer-${suffix}.png`), 'primary');
    await captureSmoke(folder, async read => {
      await read('customer-home', 'customer');
      await read('customer-identity', 'customer');
      return {};
    }, { run });
    for (const suffix of ['home', 'identity']) {
      assert.equal(readFileSync(join(directory, `customer-${suffix}.png`), 'utf8'), 'primary');
      assert.equal(readFileSync(join(folder, `customer-${suffix}.png`), 'utf8'), api);
      assert.ok(existsSync(join(folder, `customer-${suffix}.xml`)));
    }
    assert.ok(existsSync(join(folder, 'smoke-results.json')));
  }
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
  const pair = change => ({ customer: record, driver: { ...record, ...change } });
  checkBuildSet(pair({}), record.versionName);
  assert.throws(() => checkBuildSet(pair({ runId: 'two' }), record.versionName), /build runs/);
  assert.throws(() => checkBuildSet(pair({ versionCode: 8 }), record.versionName), /version codes/);
  assert.throws(() => checkBuildSet(pair({ versionName: '1.1.21' }), record.versionName), /app.json/);
  assert.throws(() => checkBuildSet(pair({}), '1.1.22'), /app.json/);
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

// This source-order check does not invoke the real-user runner or any device/host.
const realUser = readFileSync(new URL('../scripts/check-phone-real-user.mjs', import.meta.url), 'utf8');
const localRun = realUser.slice(realUser.indexOf("if (process.argv.includes('--serve-fixtures'))"));
const ordered = (...needles) => { let at = -1; for (const needle of needles) { const next = localRun.indexOf(needle, at + 1); assert.ok(next > at, `Missing or misordered preflight: ${needle}`); at = next; } };
ordered("writePhoneReceipt(latest, { status: 'incomplete'", 'candidateRevision(root)', 'const tunnel = spawn(', 'verifyFixtureStart(seed', 'phone()', "adb(['reverse'");
assert.match(realUser, /verifyWebExport\(webDir, revision, base\)/, 'reused exports must be verified, not assumed current');
assert.match(realUser, /recordWebExport\(webDir, revision, base\)/, 'fresh export must produce a revision/digest receipt');
const remoteEnd = realUser.slice(realUser.indexOf('process.stdin.resume();'), realUser.indexOf("if (process.argv.includes('--serve-fixtures'))"));
let endAt = -1;
for (const needle of ['await shutdown()', 'candidateRevision(root, revision)', 'verifyWebExport(webDir, revision, base)', 'WIND_FIXTURES_DONE']) {
  const next = remoteEnd.indexOf(needle, endAt + 1);
  assert.ok(next > endAt, 'Missing or misordered final fixture evidence: ' + needle);
  endAt = next;
}
assert.match(localRun, /PHONE_REAL_USER_QA_START/);
assert.match(localRun, /finishPhoneReceipt\(latest, \{/);

const { candidateRevision, recordWebExport, verifyWebExport, verifyWebEvidence, verifyFixtureStart, collectFixtureProof, finishPhoneReceipt, writePhoneReceipt } = await import('../scripts/phone-test-server.mjs');
const proofDir = mkdtempSync(join(tmpdir(), 'wind-web-proof-'));
try {
  const revision = 'a'.repeat(40), base = 'http://localhost:4194';
  const readGit = (_cmd, args) => args[0] === 'rev-parse' ? `${revision}\n` : '';
  assert.equal(candidateRevision(proofDir, revision, readGit), revision);
  assert.throws(() => candidateRevision(proofDir, 'b'.repeat(40), readGit), /revision/);
  assert.throws(() => candidateRevision(proofDir, revision, (_cmd, args) => args[0] === 'rev-parse' ? revision : ' M src/file.ts\n'), /clean/);
  const { mkdirSync } = await import('node:fs');
  const web = join(proofDir, 'web'); mkdirSync(web); mkdirSync(join(web, 'assets'));
  writeFileSync(join(web, 'index.html'), '<title>fictional export</title>');
  writeFileSync(join(web, 'assets', 'script.js'), 'const fictional = 1;');
  assert.throws(() => verifyWebExport(web, revision, base), /receipt/);
  const saved = recordWebExport(web, revision, base);
  assert.match(saved.sha256, /^[a-f0-9]{64}$/); assert.deepEqual(verifyWebExport(web, revision, base), saved);
  assert.deepEqual(verifyWebEvidence(saved, revision, base), saved);
  assert.throws(() => verifyWebExport(web, 'b'.repeat(40), base), /revision/);
  assert.throws(() => verifyWebExport(web, revision, 'http://localhost:4195'), /base/);
  writeFileSync(join(web, 'assets', 'script.js'), 'const fictional = 2;');
  assert.throws(() => verifyWebExport(web, revision, base), /digest/);
  writeFileSync(join(web, 'assets', 'script.js'), 'const fictional = 1;');
  assert.deepEqual(verifyWebExport(web, revision, base), saved);
  const latest = join(proofDir, 'result.json');
  writePhoneReceipt(latest, { status: 'passed', revision });
  writePhoneReceipt(latest, { status: 'incomplete', passed: false });
  assert.deepEqual(JSON.parse(readFileSync(latest, 'utf8')), { status: 'incomplete', passed: false });
  console.log('Phone web proof: revision, complete export bytes, reuse and incomplete receipt checks passed.');
  // Ordinary invocation lifecycle, entirely local and mocked. Same run/revision,
  // final real export recheck and required owned cleanup before a completed receipt.
  const runId = '11111111-1111-4111-8111-111111111111';
  const fixtureRunId = '22222222-2222-4222-8222-222222222222';
  const start = { fixtureRunId, webEvidence: saved };
  const initial = verifyFixtureStart(start, revision, base);
  async function* frames(...values) { for (const line of values) yield line; }
  const proof = collectFixtureProof(frames('ordinary diagnostic', 'WIND_FIXTURES ' + JSON.stringify(start),
    'ordinary diagnostic', 'WIND_FIXTURES_DONE ' + JSON.stringify(start)));
  assert.deepEqual(await proof.ready, start);
  const complete = { exit: { code: 0, signal: null, failed: false }, proof: await proof.finished };
  assert.deepEqual(complete.proof, { ok: true, final: start });
  const missing = collectFixtureProof(frames('WIND_FIXTURES ' + JSON.stringify(start)));
  assert.deepEqual(await missing.ready, start);
  assert.deepEqual(await missing.finished, { ok: false, final: null });
  const noStart = collectFixtureProof(frames('ordinary startup ended'));
  assert.equal(await noStart.ready, null);
  assert.equal((await noStart.finished).ok, false);

  const incomplete = { status: 'incomplete', passed: false, runId };
  const summary = { status: 'passed', passed: true, totalStages: 1 };
  const current = () => JSON.parse(readFileSync(latest, 'utf8'));
  const reset = () => writePhoneReceipt(latest, incomplete);
  const assertIncomplete = () => assert.deepEqual(current(), incomplete);
  let steps = [];
  const config = (overrides = {}) => ({
    runId, summary, initial,
    cleanup: [() => { assertIncomplete(); steps.push('cleanup-a'); }, async () => { assertIncomplete(); steps.push('cleanup-b'); }],
    completion: async () => { assertIncomplete(); steps.push('fixture-complete'); return complete; },
    checkRevision: () => { assertIncomplete(); steps.push('revision'); },
    ...overrides,
  });
  reset();
  const finished = await finishPhoneReceipt(latest, config());
  assert.deepEqual(steps, ['cleanup-a', 'cleanup-b', 'fixture-complete', 'revision']);
  assert.deepEqual(current(), finished);
  assert.deepEqual(finished, { ...summary, ...initial, runId });

  reset(); steps = [];
  await assert.rejects(finishPhoneReceipt(latest, config({ cleanup: [
    () => { steps.push('failed-cleanup'); throw new Error('ordinary cleanup failed'); },
    () => { assertIncomplete(); steps.push('remaining-cleanup'); },
  ] })), /ordinary cleanup failed/);
  assert.deepEqual(steps, ['failed-cleanup', 'remaining-cleanup', 'fixture-complete']);
  assertIncomplete();

  reset();
  await assert.rejects(finishPhoneReceipt(latest, config({ completion: async () => ({ ...complete, exit: { code: 1, signal: null } }) })), /exit cleanly/);
  assertIncomplete();
  await assert.rejects(finishPhoneReceipt(latest, config({ completion: async () => ({ ...complete, proof: { ok: false, final: null } }) })), /final fixture proof/);
  assertIncomplete();

  // A legitimate new export made during a run is not the initial artifact.
  writeFileSync(join(web, 'assets', 'script.js'), 'const fictional = 3;');
  recordWebExport(web, revision, base);
  const changed = { fixtureRunId, webEvidence: verifyWebExport(web, revision, base) };
  assert.notEqual(changed.webEvidence.sha256, saved.sha256);
  await assert.rejects(finishPhoneReceipt(latest, config({ completion: async () => ({ ...complete, proof: { ok: true, final: changed } }) })), /digest changed/);
  assertIncomplete();
  writeFileSync(join(web, 'assets', 'script.js'), 'const fictional = 1;');
  assert.deepEqual(recordWebExport(web, revision, base), saved);

  // An ordinary restart produces a new fixture run; it cannot complete the old one.
  const restarted = { fixtureRunId: '33333333-3333-4333-8333-333333333333', webEvidence: saved };
  await assert.rejects(finishPhoneReceipt(latest, config({ completion: async () => ({ ...complete, proof: { ok: true, final: restarted } }) })), /run changed/);
  assertIncomplete();
  await assert.rejects(finishPhoneReceipt(latest, config({ checkRevision: () => { throw new Error('candidate revision changed'); } })), /revision changed/);
  assertIncomplete();
  assert.equal(await finishPhoneReceipt(latest, config({ summary: null, initial: null })), null);
  assertIncomplete();
  const failedSummary = { status: 'failed', passed: false, totalStages: 1 };
  assert.deepEqual(await finishPhoneReceipt(latest, config({ summary: failedSummary })), { ...failedSummary, ...initial, runId });
  console.log('Phone final proof: matching invocation, final digest and revision, required cleanup, clean fixture exit, missing/restarted/failed setup and failed checks passed.');

} finally { rmSync(proofDir, { recursive: true, force: true }); }
