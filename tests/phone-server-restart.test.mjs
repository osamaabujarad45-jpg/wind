// The phone test server signs its three roles in again on every start. A restart must hand the driver a captain session,
// with profile switching on or off: CI never ran the script, and a second sign-in once gave the driver a customer's token.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'wind-phone-server-'));

/** Runs the real script in its own copy, so a developer's .expo/phone-qa is never touched. Returns what each role is signed in as. */
async function start(root, switching) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(WIND_|DATABASE_URL|DB_PATH|WEB_ROOT|PORT|HOST)/.test(key))); // a developer's settings must not decide this test
  const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', 'scripts/phone-test-server.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, NODE_ENV: 'test', OSRM_URL: 'http://127.0.0.1:1', WIND_PHONE_SERVER_PORT: '0', WIND_PROFILE_SWITCHING: switching ? '1' : '0' },
  });
  let out = '';
  const exited = new Promise(resolve => child.once('exit', resolve));
  const ready = new Promise(resolve => { for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { out += data; if (out.includes('Phone sandbox ready')) resolve(true); }); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 40_000);
  try {
    assert.ok(await Promise.race([ready, exited.then(() => false)]), `the server did not start: ${out.slice(-1500)}`);
    const { roles, apiUrl } = JSON.parse(readFileSync(join(root, '.expo', 'phone-qa', 'provision.json'), 'utf8'));
    assert.match(apiUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    const port = Number(new URL(apiUrl).port);
    assert.ok(port > 0 && port !== 4191, 'The restart test must bind an ephemeral port');
    const get = async (path, role) => {
      const response = await fetch(`${apiUrl}/api${path}`, { headers: { Authorization: `Bearer ${roles[role].token}` } });
      assert.equal(response.status, 200, path);
      return response.json();
    };
    const signedIn = {};
    assert.deepEqual((await get('/me', 'customer')).capabilities.enabledServices.sort(), ['parcel', 'ride', 'shop']);
    for (const role of Object.keys(roles)) signedIn[role] = (await get('/me', role)).user;
    return { ids: Object.values(signedIn).map(user => user.id), roles: Object.entries(signedIn).map(([role, user]) => [role, user.role]),
      mode: (await get('/me', 'driver')).accountProfile?.mode ?? null, orders: (await get('/orders', 'customer')).map(order => order.id).sort() };
  } finally {
    child.kill('SIGTERM');
    const stuck = setTimeout(() => child.kill('SIGKILL'), 5_000);
    await exited;
    clearTimeout(timer);
    clearTimeout(stuck);
  }
}

try {
  for (const switching of [false, true]) {
    const root = join(dir, switching ? 'profiles' : 'plain');
    mkdirSync(join(root, 'scripts'), { recursive: true });
    for (const path of ['server', 'src', 'package.json', 'scripts/phone-test-server.mjs', 'scripts/phone-test-state.mjs']) cpSync(join(source, path), join(root, path), { recursive: true });
    symlinkSync(realpathSync(join(source, 'node_modules')), join(root, 'node_modules'), 'junction');
    const first = await start(root, switching);
    assert.deepEqual(first.roles, [['customer', 'customer'], ['driver', 'driver'], ['admin', 'admin']]);
    assert.equal(first.mode, switching ? 'captain' : null);
    assert.equal(first.orders.length, switching ? 0 : 3);
    assert.deepEqual(await start(root, switching), first, `a restart signs in the same people in the same roles (profile switching ${switching ? 'on' : 'off'})`);
  }
  console.log('phone test server: first start and restart sign in customer, driver and admin, with profile switching on and off');
} finally { rmSync(dir, { recursive: true, force: true }); }
