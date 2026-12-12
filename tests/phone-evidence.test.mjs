// No ADB device needed: inject a failing dump, stale XML, a mismatched window and an installed hash.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copy } from '../src/copy.ts';
import { captureRun, ordinarySignIn, snapshot, verifyInstalled } from '../scripts/check-phone-tests.mjs';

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
      await assert.rejects(attempt, /BLOCKED: no fresh/);
      assert.equal(dumps.size, 8);
      assert.equal(reads, scenario === 'exit137' ? 0 : 8, 'a failed dump cannot read old XML');
      assert.equal(screens, scenario === 'other' ? 0 : 1, 'no screenshot of another app');
      assert.equal(existsSync(join(directory, scenario + '.xml')), false);
    }
    assert.deepEqual(removed, dumps);
  }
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
