// ADB evidence helper for the four isolated APKs. Screenshots are original device captures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { copy } from '../src/copy.ts';

if (process.platform === 'win32') {
  process.env.PATH = (process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\Android\\Sdk\\platform-tools;` : '') + process.env.PATH;
}

const output = resolve('.expo/phone-qa/device');
const adbCommand = process.env.ADB_PATH || 'adb';
const invokeAdb = (...args) => execFileSync(adbCommand, args, { timeout: 30_000, maxBuffer: 24 * 1024 * 1024 });
export function selectPhone(run = invokeAdb, env = process.env, supplementalApi) {
  const devices = run('devices').toString().split(/\r?\n/)
    .filter(line => line.endsWith('\tdevice') && !/^(?:emulator-|localhost:|127(?:\.\d+){3}:|\[?::1\]?:)/i.test(line))
    .map(line => line.split('\t')[0]);
  const serial = env.WIND_PHONE_SERIAL?.trim() || env.ANDROID_SERIAL?.trim() || (devices.length === 1 ? devices[0] : undefined);
  assert.ok(serial && devices.includes(serial), 'Select the connected physical OPPO with WIND_PHONE_SERIAL or ANDROID_SERIAL');
  const prop = name => run('-s', serial, 'shell', 'getprop', name).toString().trim();
  assert.notEqual(prop('ro.kernel.qemu'), '1', 'Physical phone required');
  const model = prop('ro.product.model');
  assert.notEqual(prop('ro.boot.qemu'), '1', 'Physical phone required');
  assert.doesNotMatch(prop('ro.hardware'), /goldfish|ranchu|vbox86|cutf|cuttlefish/i, 'Physical phone required');
  assert.doesNotMatch(prop('ro.build.characteristics'), /emulator/i, 'Physical phone required');
  assert.doesNotMatch(model, /emulator|^sdk(?:_| |$)/i, 'Physical phone required');
  const api = Number(prop('ro.build.version.sdk'));
  const android = prop('ro.build.version.release');
  if (supplementalApi === undefined) {
    assert.equal(model, 'CPH2127', 'Physical OPPO CPH2127 required');
  } else {
    assert.ok([24, 25].includes(supplementalApi) && env.WIND_PHONE_SERIAL?.trim(), 'Select an API 24 or 25 phone explicitly');
    assert.equal(api, supplementalApi, 'Wrong API for supplemental check');
  }
  assert.ok(model && android && Number.isInteger(api) && api >= 24, 'Missing or unsupported Android device identity');
  return { serial, model, android, api };
}
let selectedPhone;
export const phone = () => selectedPhone ??= selectPhone();
export const adb = (...args) => invokeAdb('-s', phone().serial, ...args);
const expandedUrl = 'http://127.0.0.1:4188/?expandedPhone=qa';
// Run on the USB host. Only the dedicated Chrome target id and non-identifying device facts go to the SSH worker.
export async function expandedPhoneTarget(run = invokeAdb, env = process.env, request = fetch) {
  const { serial, model, android, api } = selectPhone(run, env);
  const forwards = run('forward', '--list').toString().trim().split(/\r?\n/);
  assert.ok(forwards.some(line => {
    const [owner, local, remote] = line.trim().split(/\s+/);
    return owner === serial && local === 'tcp:9228' && remote === 'localabstract:chrome_devtools_remote';
  }), 'Forward port 9228 from the selected OPPO Chrome socket');
  const response = await request('http://127.0.0.1:9228/json/list', { signal: AbortSignal.timeout(5000), redirect: 'error' });
  assert.ok(response.ok, 'Cannot list the selected phone’s Chrome tabs');
  const tabs = (await response.json()).filter(tab => tab.type === 'page' && tab.url === expandedUrl);
  assert.equal(tabs.length, 1, 'Open exactly one expandedPhone tab on the selected OPPO');
  assert.match(tabs[0].id, /^[a-f0-9]{32}$/i, 'Expected an Android Chrome target ID');
  return { model, android, api, targetId: tabs[0].id };
}
// On the SSH worker, identify the same page again before assigning it to the test or its cleanup.
export async function expandedPhonePage(pages, targetId) {
  const matches = pages.filter(p => p.url() === expandedUrl);
  assert.ok(matches.length <= 1, 'Expected only one expandedPhone tab');
  const [candidate] = matches;
  if (!candidate) return null;
  const session = await candidate.context().newCDPSession(candidate);
  try {
    const { targetInfo } = await session.send('Target.getTargetInfo');
    assert.equal(targetInfo.targetId, targetId, 'Chrome target does not match the tab verified on the USB host');
    assert.equal(targetInfo.url, expandedUrl, 'The dedicated tab navigated away');
  } finally { await session.detach(); }
  assert.equal(candidate.url(), expandedUrl, 'The dedicated tab navigated away');
  return candidate;
}
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const decode = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export function nodes(xml) {
  const result = [], parents = [];
  for (const [tag, attrs] of xml.matchAll(/<node\s+([^>]+)>|<\/node>/g)) {
    if (!attrs) { parents.pop(); continue; }
    const node = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decode(value)]));
    node.parentIndex = parents.at(-1);
    result.push(node);
    if (!tag.endsWith('/>')) parents.push(result.length - 1);
  }
  return result;
}
const packages = Object.fromEntries(['customer', 'driver', 'admin', 'ordinary'].map(role => [role, 'ps.wind.app.test' + role]));
export function foregroundTestRole(run) {
  const pkg = focusedPackage(run);
  const role = Object.keys(packages).find(key => packages[key] === pkg);
  assert.ok(role, 'Bring the isolated Wind QA app to the foreground before auditing');
  return role;
}

export function auditTouchTargets(ui, role, { width, height, density }) {
  assert.ok(Object.hasOwn(packages, role) && ui.length && ui.every(node => node.package === packages[role]),
    'Expected a hierarchy from only the selected Wind QA app');
  assert.ok([width, height, density].every(value => Number.isSafeInteger(value) && value > 0),
    'Missing physical display metrics');
  const minTouchPx = Math.ceil(48 * density / 160);
  const targets = ui.flatMap((node, index) => {
    if (node.clickable !== 'true') return [];
    const bounds = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(node.bounds);
    assert.ok(bounds, 'Clickable control has invalid bounds');
    const [, left, top, right, bottom] = bounds.map(Number);
    return [{ index, left, top, right, bottom, disabled: node.enabled === 'false' }];
  });
  assert.ok(targets.length, 'No clickable controls in QA capture');
  const overlaps = [], undersized = [], clipped = [], disabled = [];
  for (const [i, a] of targets.entries()) {
    if (a.disabled) disabled.push(a);
    if (a.right - a.left < minTouchPx || a.bottom - a.top < minTouchPx) undersized.push(a);
    if (a.left < 0 || a.top < 0 || a.right > width || a.bottom > height) clipped.push(a);
    for (const b of targets.slice(i + 1)) {
      if (ui[a.index].parentIndex !== ui[b.index].parentIndex) continue;
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 6 && y > 6) overlaps.push({ a, b, x, y });
    }
  }
  return { screen: { width, height, density, minTouchPx }, clickableCount: targets.length, overlaps, undersized, clipped, disabled };
}
const signerDigestPattern = /^[0-9a-f]{64}$/i;
const maxAndroidVersionCode = 2_100_000_000;
const validAndroidVersionCode = value => {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value : '';
  return /^[1-9][0-9]{0,9}$/.test(text) && Number(text) <= maxAndroidVersionCode;
};
const normalizeSignerDigest = value => typeof value === 'string' ? value.replaceAll(':', '').trim().toLowerCase() : value;
const expectedSignerFromEnvironment = () => normalizeSignerDigest(process.env.WIND_EXPECTED_QA_SIGNER_SHA256);
const namesPackage = (line, pkg) => line.split(/\s+/).some(part => part.startsWith(pkg + '/'));
// Android 16 no longer prints mCurrentFocus in `dumpsys window windows`. `dumpsys window displays` prints it once per
// display, and a mirroring virtual display (the device panel adds one) can come first with mCurrentFocus=null. Read
// physical display 0, the one screencap captures. Returns null when the report has no per-display focus.
function displayFocusLine(report, display = '0') {
  let current = null;
  for (const line of report.split('\n')) {
    const id = line.match(/^\s*Display: mDisplayId=(\d+)/);
    if (id) current = id[1];
    else if (current === display && line.includes('mCurrentFocus=')) return line;
  }
  return null;
}
export function displayFocus(report, pkg, display = '0') {
  const line = displayFocusLine(report, display);
  return line === null ? null : namesPackage(line, pkg);
}
// Names the app holding the screen when a snapshot is blocked, e.g. Android's permission prompt. Package name only.
function focusedPackage(run) {
  try {
    const line = displayFocusLine(run('shell', 'dumpsys', 'window', 'displays').toString())
      ?? run('shell', 'dumpsys', 'window', 'windows').toString().split('\n').find(entry => entry.includes('mCurrentFocus='));
    return line?.match(/\su\d+\s+([\w.]+)\//)?.[1] ?? 'none';
  } catch { return 'unknown'; }
}
// Do not keep a picture of a different app, lock screen or notification shade as test evidence.
function foreground(run, pkg) {
  try {
    const byDisplay = displayFocus(run('shell', 'dumpsys', 'window', 'displays').toString(), pkg);
    if (byDisplay !== null) return byDisplay;
    // Older Android: one focus line in the window list.
    const focus = run('shell', 'dumpsys', 'window', 'windows').toString().split('\n').find(line => line.includes('mCurrentFocus='));
    return focus ? namesPackage(focus, pkg) : false;
  } catch { return false; }
}
// Waits between hierarchy attempts: short first, so a transient UIAutomation hiccup recovers quickly, then longer, so a
// competing accessibility or mirroring session has time to let go. One more attempt than waits.
export const SNAPSHOT_RETRY_DELAYS_MS = Object.freeze([500, 1000, 1500, 2000, 2500, 3000, 3500]);
const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
// Why one `uiautomator dump` attempt produced no evidence. On Android 16 a dump killed by the system (UIAutomation
// already bound by another client) comes back as exit 137 through ADB's shell protocol.
export function dumpFailure(error) {
  const output = [error?.stderr, error?.stdout].map(part => part?.toString() ?? '').join('\n');
  const reported = output.split('\n').find(line => /error:/i.test(line));
  const killed = error?.status === 137 || /\bexit(?:ed)?(?: with)?(?: code| status)? 137\b/i.test(`${error?.message ?? ''}\n${output}`);
  const detail = killed ? 'exit 137' : error?.status != null ? `exit ${error.status}` : error?.signal ? `signal ${error.signal}` : 'failed';
  return { killed, summary: reported ? `${detail} (${oneLine(reported)})` : detail };
}
export async function snapshot(name, role, { run = adb, wait = pause, directory = output } = {}) {
  assert.match(name, /^[a-z0-9_-]+$/i);
  assert.ok(Object.hasOwn(packages, role), 'Name the expected test role');
  const pkg = packages[role], nonce = randomUUID(), attempts = SNAPSHOT_RETRY_DELAYS_MS.length + 1;
  mkdirSync(directory, { recursive: true });
  // Clear prior captures for this name up front so a failed rerun can never leave stale evidence on disk.
  const xmlFile = join(directory, `${name}.xml`), pngFile = join(directory, `${name}.png`), blockedFile = join(directory, `${name}-blocked.png`);
  for (const stale of [xmlFile, pngFile, blockedFile]) rmSync(stale, { force: true });
  let last = 'no attempt', killed = false;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const path = `/sdcard/wind-${nonce}-${attempt}.xml`;
    let xml;
    try {
      let report;
      try { report = run('shell', 'uiautomator', 'dump', '--compressed', path).toString(); }
      catch (error) { const failure = dumpFailure(error); killed ||= failure.killed; last = `dump ${failure.summary}`; }
      // A dump that reports an error may leave nothing or an old file behind: never read it as evidence.
      if (report !== undefined && /error:/i.test(report)) last = `dump ${oneLine(report.split('\n').find(line => /error:/i.test(line)))}`;
      else if (report !== undefined) {
        try { xml = run('shell', 'cat', path).toString(); } catch { last = 'hierarchy file unreadable'; }
      }
    } finally { try { run('shell', 'rm', '-f', path); } catch { /* only this attempt's temporary file */ } }
    const ui = xml?.includes('</hierarchy>') ? nodes(xml) : [];
    if (xml !== undefined && !ui.length) last = 'incomplete hierarchy';
    else if (ui.length && ui[0].package !== pkg) last = `hierarchy belongs to ${ui[0].package ?? 'unknown'}`;
    else if (ui.length) {
      // One focus check before the capture keeps another app off disk; the check after it proves the picture is ours.
      if (!foreground(run, pkg)) last = 'not foreground before capture';
      else {
        let image;
        try { image = run('exec-out', 'screencap', '-p'); } catch { last = 'capture failed'; }
        if (image !== undefined) {
          if (foreground(run, pkg)) {
            const xmlTmp = join(directory, `${name}.xml.${nonce}.tmp`), pngTmp = join(directory, `${name}.png.${nonce}.tmp`);
            try {
              writeFileSync(xmlTmp, xml);
              writeFileSync(pngTmp, image);
              renameSync(xmlTmp, xmlFile);
              renameSync(pngTmp, pngFile);
            } catch (error) {
              for (const partial of [xmlTmp, pngTmp, xmlFile, pngFile]) rmSync(partial, { force: true });
              throw error;
            }
            return ui;
          }
          last = 'focus changed during capture';
        }
      }
    }
    if (attempt < SNAPSHOT_RETRY_DELAYS_MS.length) await wait(SNAPSHOT_RETRY_DELAYS_MS[attempt]);
  }
  let captured = false;
  try {
    if (foreground(run, pkg)) {
      const image = run('exec-out', 'screencap', '-p');
      if (foreground(run, pkg)) {
        const blockedTmp = join(directory, `${name}-blocked.png.${nonce}.tmp`);
        try {
          writeFileSync(blockedTmp, image);
          renameSync(blockedTmp, blockedFile);
          captured = true;
        } finally { rmSync(blockedTmp, { force: true }); }
      }
    }
  } catch { /* The blocked result is more useful than a second ADB error. */ }
  const holder = focusedPackage(run);
  const prompt = /permissioncontroller/.test(holder) ? ' (answer the Android permission prompt on the phone)' : '';
  const hint = killed ? '; uiautomator exited 137 — close any competing accessibility/mirroring session or unlock/retry' : '';
  throw new Error(`BLOCKED: no fresh ${pkg} hierarchy after ${attempts} attempts; last attempt: ${last}; diagnostic screenshot: ${captured ? 'saved' : 'unavailable'}; foreground: ${holder}${prompt}${hint}`);
}
function sdkTool(name, extension = process.platform === 'win32' ? '.bat' : '') {
  const explicit = process.env[name === 'aapt' ? 'AAPT_COMMAND' : 'APKSIGNER_COMMAND']?.trim();
  if (explicit) return explicit;
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error(`Missing Android SDK for ${name} verification`);
  const buildTools = join(sdk, 'build-tools');
  // The phone gate pins 36.0.0. Keeping the fallback here makes local evidence fail closed if that SDK is absent.
  const tool = join(buildTools, '36.0.0', `${name}${extension}`);
  if (!existsSync(tool)) throw new Error(`Missing Android SDK ${name} at ${tool}`);
  return tool;
}
function inspectInstalledApk(run, path) {
  const temp = join(tmpdir(), `wind-installed-${randomUUID()}.apk`);
  try {
    run('pull', path, temp);
    const aapt = execFileSync(sdkTool('aapt', process.platform === 'win32' ? '.exe' : ''), ['dump', 'badging', temp], { encoding: 'utf8', shell: process.platform === 'win32' });
    const packageMatch = aapt.match(/package: name='([^']+)' versionCode='([^']+)' versionName='([^']*)'/);
    assert.ok(packageMatch, 'Installed APK has no readable package/version metadata');
    const signer = execFileSync(sdkTool('apksigner'), ['verify', '--print-certs', temp], { encoding: 'utf8', shell: process.platform === 'win32' });
    const signerMatch = signer.match(/Signer #1 certificate SHA-256 digest:\s*([0-9A-Fa-f:]+)/);
    assert.ok(signerMatch, 'Installed APK has no readable signer certificate digest');
    assert.ok(validAndroidVersionCode(packageMatch[2]), 'Installed APK has an invalid positive version code');
    const versionCode = Number(packageMatch[2]);
    return { package: packageMatch[1], versionCode, versionName: packageMatch[3], signerSha256: normalizeSignerDigest(signerMatch[1]) };
  } finally { rmSync(temp, { force: true }); }
}
export function verifyInstalled(entries, role, revision, run = adb, inspect = inspectInstalledApk, expectedSignerSha256 = expectedSignerFromEnvironment()) {
  const pkg = packages[role];
  assert.ok(Object.hasOwn(packages, role) && Array.isArray(entries), 'Invalid role or APK manifest');
  const matches = entries.filter(entry => entry.role === role);
  assert.equal(matches.length, 1, 'Expected exactly one artifact for ' + role);
  const entry = matches[0];
  assert.equal(entry.package, pkg);
  assert.equal(entry.revision, revision, 'Artifact is not from the candidate revision');
  assert.equal(entry.variant, role === 'ordinary' ? 'Ordinary' : 'Scripted');
  assert.ok(validAndroidVersionCode(entry.versionCode), 'Missing APK version code');
  assert.equal(typeof entry.versionName, 'string', 'Missing APK version name');
  const entrySignerSha256 = normalizeSignerDigest(entry.signerSha256);
  const trustedSignerSha256 = normalizeSignerDigest(expectedSignerSha256);
  assert.match(entrySignerSha256 ?? '', signerDigestPattern, 'Missing APK signer certificate digest');
  assert.match(trustedSignerSha256 ?? '', signerDigestPattern, 'Missing trusted QA signer certificate digest');
  assert.match(entry.sha256, /^[0-9a-f]{64}$/i);
  assert.ok(entry.runId, 'Missing build run');
  const path = run('shell', 'pm', 'path', pkg).toString().trim().replace(/^package:/, '');
  assert.match(path, /^\/data\/app\/[a-zA-Z0-9_+=./~-]+\/base\.apk$/, 'Expected one installed base APK');
  const digest = run('shell', 'sha256sum', path).toString().trim().split(/\s+/)[0];
  assert.equal(digest.toLowerCase(), entry.sha256.toLowerCase(), 'Installed APK hash differs for ' + role);
  const installed = inspect(run, path);
  assert.equal(installed.package, pkg, 'Installed APK package differs for ' + role);
  assert.equal(installed.versionCode, entry.versionCode, 'Installed APK version code differs for ' + role);
  assert.equal(installed.versionName, entry.versionName, 'Installed APK version name differs for ' + role);
  assert.equal(normalizeSignerDigest(installed.signerSha256), entrySignerSha256, 'Installed APK signer differs for ' + role);
  assert.equal(normalizeSignerDigest(installed.signerSha256), trustedSignerSha256, 'Installed APK signer is not the trusted QA signer for ' + role);
  return { revision, sha256: digest, runId: entry.runId, variant: entry.variant, versionCode: entry.versionCode, versionName: entry.versionName, signerSha256: entrySignerSha256 };
}
export function sandboxActivity({ env = process.env, run = execFileSync } = {}) {
  const { PHONE_QA_SSH: host, PHONE_QA_WORKSPACE: workspace } = env;
  const evidence = '.expo/phone-qa/request-evidence.json';
  if (host === undefined && workspace === undefined) return JSON.parse(readFileSync(resolve(evidence), 'utf8'));
  assert.ok(host && /^[\w@.-]+$/.test(host) && !host.startsWith('-') && /^wind-[\w-]+$/.test(workspace),
    'Set PHONE_QA_SSH and PHONE_QA_WORKSPACE to the active phone sandbox');
  // Read on each observation. A cached copy cannot establish a fresh login on this run.
  return JSON.parse(run('ssh', ['-T', '-o', 'BatchMode=yes', host, `cat /home/agent/workspace/${workspace}/${evidence}`],
    { encoding: 'utf8', timeout: 10_000, maxBuffer: 4096 }));
}
function verifyActivity(before, role) {
  const after = sandboxActivity();
  assert.ok(after.run === before.run && after[role] > before[role],
    'BLOCKED: no fresh successful Android request to the same local test backend');
}
export function checkBuildSet(artifacts, version) {
  const entries = Object.values(artifacts);
  assert.equal(new Set(entries.map(info => info.runId)).size, 1, 'Mixed APK build runs');
  assert.ok(entries.every(info => info.versionName === version), 'QA version differs from app.json');
  assert.equal(new Set(entries.map(info => info.versionCode)).size, 1, 'Mixed APK version codes');
}
export function verifyCandidate(roles) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const manifest = process.env.WIND_PHONE_MANIFEST || resolve('.expo/phone-qa/apks/artifacts.json');
  const entries = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
  const verified = Object.fromEntries(roles.map(role => [role, verifyInstalled(entries, role, revision)]));
  checkBuildSet(verified, JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.version);
  return verified;
}
async function preflight(roles) {
  const verified = verifyCandidate(roles);
  const { run } = sandboxActivity();
  const ready = await fetch('http://127.0.0.1:4191/api/ready', { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.ok(ready.ok && run && ready.headers.get('X-Wind-QA-Run') === run, 'Start phone:server in this checkout before smoke');
  await ready.body?.cancel();
  // Never steal the port from another local test environment.
  const mappings = adb('reverse', '--list').toString().trim().split('\n').map(line => line.trim().split(/\s+/));
  const reverse = mappings.find(parts => parts.at(-2) === 'tcp:4191');
  if (reverse) assert.equal(reverse.at(-1), 'tcp:4191', 'Another backend owns this mapping');
  else adb('reverse', '--no-rebind', 'tcp:4191', 'tcp:4191');
  return verified;
}
export function tap(node) {
  assert.ok(node, 'Expected device control was not present');
  const bounds = node.bounds.match(/\d+/g).map(Number);
  adb('shell', 'input', 'tap', String(Math.round((bounds[0] + bounds[2]) / 2)), String(Math.round((bounds[1] + bounds[3]) / 2)));
}
export function open(role, path = '') {
  assert.ok(['customer', 'driver', 'admin'].includes(role));
  const pkg = `ps.wind.app.test${role}`;
  assert.ok(!/[\s'"\\]/.test(path), 'Expected a simple app test route');
  return adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `'wind-test-${role}://${path}'`, pkg).toString();
}
// Invalidate a previous pass before even inspecting ADB or the local QA backend.
export async function captureRun(mode, check, directory = output) {
  assert.ok(mode === 'ordinary' || mode === 'smoke');
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${mode}-results.json`);
  const save = (status, detail = {}) => writeFileSync(file, JSON.stringify({
    at: new Date().toISOString(), ...detail, status, passed: status === 'passed',
  }, null, 2));
  save('running');
  try { save('passed', await check()); }
  catch (error) { save('blocked'); throw error; }
}
export function captureSmoke(directory = output, check = smoke, options = {}) {
  const read = (name, role) => snapshot(name, role, { ...options, directory });
  return captureRun('smoke', () => check(read), directory);
}
async function smoke(read) {
  const roles = ['customer', 'driver', 'admin'];
  const artifacts = await preflight(roles);
  const results = [];
  for (const role of roles) {
    const pkg = `ps.wind.app.test${role}`;
    adb('shell', 'am', 'force-stop', pkg);
    const before = sandboxActivity();
    adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);
    await pause(5_000);
    const ui = await read(`${role}-home`, role);
    const text = ui.map(n => n.text || n['content-desc']).filter(Boolean);
    assert.ok(ui.some(n => n.package === pkg), `${role} is foreground`);
    assert.ok(!text.includes('تسجيل الدخول') && !text.includes('Sign in'), `${role} opens without authentication`);
    assert.ok(!text.some(t => /Unable to load script|Could not connect|Uncaught Error|Render Error/.test(t)), `${role} has no runtime error screen`);
    // Role-specific identity must be visible on its account/dashboard screen.
    open(role, role === 'customer' ? 'account' : role === 'driver' ? 'driver/account' : 'admin');
    await pause(2_000);
    const account = await read(`${role}-identity`, role);
    const accountText = account.map(n => n.text || n['content-desc']).filter(Boolean);
    assert.ok(roleIdentityShown(role, accountText), `${role} shows its provisioned role identity`);
    verifyActivity(before, role);
    results.push({ role, package: pkg, ...artifacts[role], passed: true });
    console.log(`PASS ${role}: cold launch, no sign-in or Metro, correct role identity`);
  }
  const { model, android, api } = phone();
  return { model, android, api, results };
}
// Customer and driver accounts show the provisioned name. Wind Control no longer prints the operator's name, so the
// admin app must show the admin-only dashboard title and Pending/Approvals tab. verifyActivity then requires a fresh
// login by that same provisioned user on the backend.
export function roleIdentityShown(role, text) {
  if (role === 'admin') return [copy.ar, copy.en].some(c => text.includes(c.dashboard) && text.includes(c.approvalsTab));
  const expected = { customer: 'عميل تجريبي', driver: 'سائق تجريبي' }[role];
  return !!expected && text.some(t => t.includes(expected));
}
// Ordinary sign-in variant (build-phone-tests.ps1 -SignIn Ordinary): no bundled credentials, so it must show sign-in.
export async function ordinarySignIn({ read = snapshot, run = adb, press = tap, wait = pause } = {}) {
  const pkg = packages.ordinary;
  const label = n => n.text || n['content-desc'];
  const target = async name => {
    const ui = await read(name, 'ordinary');
    assert.ok(ui[0]?.package === pkg && foreground(run, pkg), 'BLOCKED: ordinary app lost focus');
    return ui.filter(n => n.package === pkg);
  };
  let ui = await target('ordinary-home');
  const welcome = [copy.ar, copy.en].find(c => ui.some(n => label(n) === c.welcomeTitle));
  if (welcome) {
    const start = ui.filter(n => label(n) === welcome.welcomeStart && n.enabled === 'true' && n.clickable === 'true');
    assert.equal(start.length, 1, 'BLOCKED: ambiguous Welcome action');
    assert.match(start[0].bounds, /^\[\d+,\d+\]\[\d+,\d+\]$/);
    assert.ok(foreground(run, pkg), 'BLOCKED: lost focus before Welcome');
    press(start[0]);
    await wait(2000);
    ui = await target('ordinary-auth');
  }
  // Do not log out or clear a previously signed-in user to manufacture evidence.
  assert.ok(ui.some(n => [copy.ar.signIn, copy.en.signIn].includes(label(n))),
    'BLOCKED: ordinary variant must show sign-in; existing sessions are left untouched');
}
async function ordinary() {
  const pkg = 'ps.wind.app.testordinary';
  const { ordinary: artifact } = await preflight(['ordinary']);
  adb('shell', 'am', 'force-stop', pkg);
  const before = sandboxActivity();
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);
  await pause(5_000);
  await ordinarySignIn();
  verifyActivity(before, 'ordinary');
  console.log('PASS ordinary: no bundled credentials, normal sign-in shown');
  const { model, android, api } = phone();
  return { model, android, api, ...artifact };
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv[2] === 'identity') {
    assert.ok(process.argv[3]?.trim(), 'Select a physical phone by serial');
    selectPhone(invokeAdb, { WIND_PHONE_SERIAL: process.argv[3] });
  } else if (process.argv[2] === 'expanded-target') {
    console.log(JSON.stringify(await expandedPhoneTarget()));
  } else if (process.argv[2] === 'smoke') await captureSmoke();
  else if (['api24', 'api25'].includes(process.argv[2])) {
    const target = process.argv[2], directory = join(output, target);
    await captureSmoke(directory, async read => {
      selectedPhone = selectPhone(invokeAdb, process.env, Number(target.slice(3)));
      return smoke(read);
    });
  } else if (process.argv[2] === 'ordinary') await captureRun('ordinary', ordinary);
  else if (process.argv[2] === 'snapshot') console.log((await snapshot(process.argv[3] || 'current', process.argv[4])).filter(n => n.text || n['content-desc']).map(n => ({ text: n.text, description: n['content-desc'], bounds: n.bounds, clickable: n.clickable })));
  else throw new Error('Use identity <serial>, expanded-target, smoke, api24, api25, ordinary or snapshot <name> <role>');
}
