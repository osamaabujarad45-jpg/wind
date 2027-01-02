import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { copyRuntimeSources } from '../scripts/runtime-sources.mjs';
import { privateControlProxy } from './support/control-proxy.mjs';

// New native entry points and local dependencies must survive both Railway upload and Docker's build context.
{
  const root = new URL('../', import.meta.url), read = rel => readFileSync(new URL(rel, root), 'utf8');
  const pkg = JSON.parse(read('package.json')), docker = read('Dockerfile');
  const node = JSON.parse(read('eas.json')).build.production.node;
  const stages = [...docker.matchAll(/^FROM (\S+)/gm)].map(match => match[1]);
  assert.deepEqual(stages, Array(2).fill(`node:${node}-slim`), 'EAS and both image stages use one Node patch');
  const build = docker.split(/^FROM /m)[1];
  assert.match(build, /^ARG EXPO_PUBLIC_API_URL$/m, 'Release origin must be supplied by the deployment');
  assert.match(build, /ENV EXPO_PUBLIC_API_URL=\$\{EXPO_PUBLIC_API_URL\}/);
  assert.doesNotMatch(build, /EXPO_PUBLIC_API_URL=https?:/, 'Docker cannot silently select an old deployment');
  assert.doesNotMatch(build, /^COPY .*\bexpo-env\.d\.ts\b/m, 'Docker must build from a clean checkout without generated Expo types');
  for (const file of [pkg.main, 'scripts/retired-api-hosts.json', 'scripts/runtime-sources.mjs', 'scripts/runtime-dependencies.mjs', ...Object.values(pkg.dependencies).filter(value => value.startsWith('file:')).map(value => value.slice(5).replace(/^\.\//, ''))]) {
    const isDirectory = !/\.(?:js|mjs|json)$/.test(file);
    for (const ignore of ['.dockerignore', '.railwayignore']) {
      const rules = read(ignore).split(/\r?\n/);
      assert.ok(rules.lastIndexOf('**/node_modules') > rules.lastIndexOf('!vendor/**'), `${ignore} excludes generated dependencies after including vendored packages`);
      const parent = file.split('/')[0];
      assert.ok(rules.includes(`!${file}${isDirectory ? '/' : ''}`) || (isDirectory && rules.includes(`!${parent}/`) && rules.includes(`!${parent}/**`)), `${ignore} must upload ${file}`);
    }
    if (isDirectory) {
      const parent = file.split('/')[0];
      for (const ignore of ['.dockerignore', '.railwayignore']) assert.ok(read(ignore).includes(`!${parent}/**`), `${ignore} must include local dependency files`);
      const copiedAt = build.indexOf(`COPY ${parent} ./${parent}`);
      assert.ok(copiedAt >= 0 && copiedAt < build.indexOf('RUN npm ci'), 'Local dependencies must be copied before the frozen install');
    } else assert.ok(build.split(/\r?\n/).some(line => line.startsWith('COPY ') && line.split(/\s+/).includes(file)), `Docker build must copy ${file}`);
  }
}

// The image packages the computed transitive source closure, rather than a brittle list of COPY lines.
{
  const root = new URL('../', import.meta.url), read = rel => readFileSync(new URL(rel, root), 'utf8');
  const runtime = read('Dockerfile').split(/^FROM /m).at(-1);
  assert.match(read('Dockerfile'), /node scripts\/runtime-dependencies\.mjs/);
  assert.match(runtime, /COPY --from=[\w-]+ \/app\/api-runtime\/src \.\/src/);
  const output = mkdtempSync(join(tmpdir(), 'wind-source-closure-'));
  try {
    const needed = copyRuntimeSources(fileURLToPath(root), output);
    assert.ok(needed.some(file => file.replaceAll('\\', '/') === 'src/model.ts'));
    for (const file of needed) assert.equal(readFileSync(join(output, file), 'utf8'), read(file.replaceAll('\\', '/')));
    // Independent of the packager: every src module the server imports at runtime (transitively) must be in the closure.
    const copied = new Set(needed.map(file => file.replaceAll('\\', '/'))), scanned = new Set();
    const queue = readdirSync(new URL('server/', root), { recursive: true }).filter(f => f.endsWith('.ts')).map(f => `server/${f.replaceAll('\\', '/')}`);
    while (queue.length) {
      const file = queue.pop(), base = file.slice(0, file.lastIndexOf('/') + 1);
      for (const [, spec] of read(file).matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from '(\.{1,2}\/[^']+\.ts)'/gm)) {
        const target = new URL(spec, new URL(base, root)).pathname.slice(new URL(root).pathname.length);
        if (target.startsWith('src/') && !scanned.has(target)) { scanned.add(target); queue.push(target); }
      }
    }
    assert.ok(scanned.has('src/model.ts'));
    for (const file of scanned) assert.ok(copied.has(file), `runtime source closure must include ${file}`);
  } finally { rmSync(output, { recursive: true, force: true }); }
}

const dir = mkdtempSync(join(tmpdir(), 'wind-deploy-'));
const path = join(dir, 'test.db'), web = join(dir, 'web'), main = fileURLToPath(new URL('../server/main.ts', import.meta.url));
mkdirSync(web);
writeFileSync(join(web, 'index.html'), '<!doctype html><title>Wind web</title><div id="root"></div>');
writeFileSync(join(web, 'manifest.webmanifest'), '{"name":"Wind"}');
const moduleUrl = new URL('../server/main.ts', import.meta.url).href;
const env = { ...process.env, NODE_ENV: 'production', DB_PATH: path, SUPPORT_CONTACT: 'Synthetic support +970599001234',
  WIND_FIREBASE_API_KEY: '', WIND_FIREBASE_SERVICE_ACCOUNT: '', WIND_IDENTITY_MODE: 'operator-verified', WIND_PUSH_SUBJECT: 'mailto:wind-deployment-suite@example.invalid', WIND_TRUST_PROXY: '1', HOST: '127.0.0.1', PORT: '0', WEB_ROOT: web };
const flags = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning'];
const cli = (args, extra = {}, input) => spawnSync(process.execPath, [...flags, main, ...args], { env: { ...env, ...extra }, input, encoding: 'utf8', timeout: 10_000 });
const code = source => [...flags, '--input-type=module', '-e', source];
let service, control;
async function start() {
  const child = spawn(process.execPath, code(`const {server,shutdown}=await import(${JSON.stringify(moduleUrl)});
    server.listen(0,'127.0.0.1',()=>console.log(server.address().port));
    process.on('message',m=>{if(m==='shutdown')shutdown().then(()=>process.exit(0))});`), { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let errors = ''; child.stderr.on('data', chunk => { errors += chunk; });
  const first = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error(errors); })]);
  return { child, base: `http://127.0.0.1:${Number(String(first[0]).trim())}/api` };
}
async function call(path, token, body, expected = 200, base = service.base) {
  const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json(); assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`); return data;
}
try {
  for (const [extra, message] of [[{ DB_PATH: 'relative.db' }, 'absolute DB_PATH'], [{ SUPPORT_CONTACT: '' }, 'SUPPORT_CONTACT'],
    [{ SUPPORT_CONTACT: '+970599000000' }, 'not an example'], [{ SUPPORT_CONTACT: 'help@example.com' }, 'not an example'], [{ SUPPORT_CONTACT: '<actual support contact>' }, 'not an example'],
    [{ WIND_PUSH_SUBJECT: '' }, 'WIND_PUSH_SUBJECT'], [{ WIND_PUSH_SUBJECT: 'wind-api' }, 'WIND_PUSH_SUBJECT'], [{ WIND_TRUST_PROXY: '' }, 'WIND_TRUST_PROXY'],
    [{ WIND_IDENTITY_MODE: '' }, 'WIND_IDENTITY_MODE']]) {
    const rejected = cli([], extra); assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, new RegExp(message));
  }
  const password = 'Synthetic_Strong_12345';
  const missingAttestation = cli(['enroll', '0599010090', 'admin', 'Synthetic admin'], {}, password);
  assert.notEqual(missingAttestation.status, 0);
  assert.match(missingAttestation.stderr, /Verify phone ownership|OPERATOR_PHONE_PROOF_REQUIRED/);
  let inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare('SELECT COUNT(*) count FROM users').get().count, 0); inspect.close(); // startup never seeds demo accounts
  const enrolled = cli(['enroll', '0599010090', 'admin', 'Synthetic admin', '--phone-verified'], {}, password);
  assert.equal(enrolled.status, 0, enrolled.stderr);
  assert.equal(cli(['enroll', '0599010091', 'driver', 'Synthetic driver', '--phone-verified', 'truck'], {}, password).status, 0);
  inspect = new DatabaseSync(path);
  const admin = inspect.prepare("SELECT * FROM users WHERE role='admin'").get();
  env.WIND_CONTROL_OWNER_ID = String(admin.id);
  assert.ok(admin.phone_verified_at); assert.notEqual(admin.password, password);
  const driver = inspect.prepare("SELECT * FROM users WHERE role='driver'").get();
  assert.equal(driver.status, 'pending'); assert.equal(driver.vehicle, 'truck');
  inspect.prepare("INSERT INTO users (phone,name,password,role,status,vehicle,created_at) VALUES (?, 'Legacy', ?, 'customer','active',NULL,?)")
    .run('0599010092', admin.password, Date.now());
  const legacyId = inspect.prepare('SELECT id FROM users WHERE phone=?').get('0599010092').id;
  const legacyToken = randomBytes(32).toString('hex');
  inspect.prepare('INSERT INTO sessions (token_hash,user_id,created_at) VALUES (?,?,?)').run(createHash('sha256').update(legacyToken).digest('hex'), legacyId, Date.now());
  inspect.close();
  service = await start();
  await call('/ready');
  const webBase = service.base.replace(/\/api$/, '');
  const webHome = await fetch(`${webBase}/`, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(webHome.status, 200); assert.match(webHome.headers.get('content-type'), /text\/html/);
  assert.equal(webHome.headers.get('x-frame-options'), 'DENY');
  const csp = webHome.headers.get('content-security-policy') ?? '';
  for (const rule of ["script-src 'self'", "object-src 'none'", "frame-ancestors 'none'"]) assert.ok(csp.includes(rule), `CSP has ${rule}`);
  assert.equal(csp.includes('tiles.openfreemap.org'), false, 'CSP has no third-party tile host');
  // A made-up tracking token is a 404 and leaves no throttle row behind (unauthenticated storage growth).
  for (let i = 0; i < 5; i++) await call(`/track/${randomBytes(32).toString('hex')}/eta`, undefined, undefined, 404);
  inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare("SELECT COUNT(*) count FROM request_limits WHERE key LIKE 'track-eta:%'").get().count, 0);
  inspect.close();
  assert.equal(webHome.headers.get('content-encoding'), 'br'); assert.equal(webHome.headers.get('vary'), 'Accept-Encoding');
  assert.match(await webHome.text(), /Wind web/);
  const again = await fetch(`${webBase}/`, { headers: { 'Accept-Encoding': 'br' } }); // served from the compressed-once cache
  assert.equal(again.headers.get('content-encoding'), 'br'); assert.match(await again.text(), /Wind web/);
  const webManifest = await fetch(`${webBase}/manifest.webmanifest`);
  assert.equal(webManifest.status, 200); assert.match(webManifest.headers.get('content-type'), /application\/manifest\+json/);
  const webRoute = await fetch(`${webBase}/driver/jobs`);
  assert.equal(webRoute.status, 200); assert.match(await webRoute.text(), /Wind web/);
  assert.equal((await fetch(`${webBase}/%2e%2e%2fserver%2fmain.ts`)).status, 404);
  // A %-escape that is not UTF-8 is a miss, not a server fault.
  for (const bad of ['/driver/%C3%28', '/api/orders/%C3%28']) assert.equal((await fetch(webBase + bad)).status, 404, bad);
  assert.deepEqual(await call('/auth/options'), { registrationOpen: false, emailReset: false });
  await call('/auth/register', null, { phone: '0599010093', password, name: 'Public signup' }, 403);
  await call('/auth/login', null, { phone: '0599010092', password }, 403);
  await call('/me', legacyToken, undefined, 401);
  for (let failure = 0; failure < 5; failure++) await call('/auth/login', null, { phone: '0599999985', password: 'wrong' }, 401);
  await call('/auth/login', null, { phone: '0599999985', password: 'wrong' }, 429);
  let exited = once(service.child, 'exit'); service.child.kill('SIGKILL'); await exited;
  service = await start();
  await call('/auth/login', null, { phone: '0599999985', password: 'wrong' }, 429); // budget survives actual process replacement
  await call('/auth/login', null, { phone: '0599010090', password }, 401);
  control = await privateControlProxy(Number(new URL(service.base).port));
  const signedIn = await call('/auth/login', null, { phone: '0599010090', password }, 200, control.origin + '/api');
  await call('/me', signedIn.token, undefined, 401);
  const child = spawn(process.execPath, code(`import {DatabaseSync} from 'node:sqlite';
    const db=new DatabaseSync(process.env.DB_PATH); db.exec('BEGIN IMMEDIATE');
    db.prepare("INSERT INTO settings (key,value) VALUES ('crash-marker',123)").run(); console.log('uncommitted'); setInterval(()=>{},1000);`),
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await once(child.stdout, 'data'); exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
  inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare("SELECT value FROM settings WHERE key='crash-marker'").get(), undefined);
  assert.equal(inspect.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(inspect.prepare('PRAGMA foreign_key_check').all().length, 0); inspect.close();

  let finish;
  const acknowledged = new Promise((resolve, reject) => {
    const pending = request(control.origin + '/api/me', { method: 'POST', headers: { Authorization: `Bearer ${signedIn.token}`, 'Content-Type': 'application/json' } }, response => {
      let raw = ''; response.on('data', chunk => { raw += chunk; }); response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(raw) }));
    });
    pending.on('error', reject); pending.write('{"name":'); finish = () => pending.end('"Drained safely"}');
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  exited = once(service.child, 'exit'); service.child.send('shutdown');
  await new Promise(resolve => setTimeout(resolve, 30)); finish();
  assert.equal((await acknowledged).status, 200); await exited; service = null;
  inspect = new DatabaseSync(path);
  assert.equal(inspect.prepare("SELECT name FROM users WHERE role='admin'").get().name, 'Drained safely'); inspect.close();
  const unverifiedDeletion = cli(['delete-account', '0599010092']);
  assert.notEqual(unverifiedDeletion.status, 0); assert.match(unverifiedDeletion.stderr, /Verify request ownership/);
  const adminDeletion = cli(['delete-account', '0599010090', '--phone-verified']);
  assert.notEqual(adminDeletion.status, 0); assert.match(adminDeletion.stderr, /cannot_change_self/);
  const deleted = cli(['delete-account', '0599010092', '--phone-verified']);
  assert.equal(deleted.status, 0, deleted.stderr);
  inspect = new DatabaseSync(path);
  const deletedAccount = inspect.prepare('SELECT * FROM users WHERE id=?').get(legacyId);
  assert.equal(deletedAccount.phone, `deleted-${legacyId}`); assert.equal(deletedAccount.name, '—');
  assert.equal(deletedAccount.password, ''); assert.equal(deletedAccount.status, 'blocked');
  assert.equal(inspect.prepare('SELECT COUNT(*) count FROM sessions WHERE user_id=?').get(legacyId).count, 0); inspect.close();
  console.log('Deployment checks passed: production gates, verified operator bootstrap/deletion, closed signup/legacy sessions, durable throttle restart, crash rollback/integrity and graceful acknowledged drain');
} finally {
  control?.close();
  if (service && service.child.exitCode === null && service.child.signalCode === null) { const exit = once(service.child, 'exit'); service.child.kill('SIGKILL'); await exit; }
  assert.ok(resolve(dir).startsWith(resolve(tmpdir()) + sep + 'wind-deploy-')); // checked absolute temp target before recursive cleanup
  rmSync(dir, { recursive: true, force: true });
}
