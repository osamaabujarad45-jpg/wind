// Read-only deployment wiring check. This does not create accounts or orders.
import { readFile } from 'node:fs/promises';

function readOrigin(flag, fallback) {
  const index = process.argv.indexOf(flag);
  if (index < 0 && fallback !== undefined) return fallback;
  let url;
  try { url = new URL(index < 0 ? undefined : process.argv[index + 1]); }
  catch { throw new Error(`Provide ${flag} https://your-public-api-origin`); }
  const localFixture = process.argv.includes('--fixture') && process.env.NODE_ENV === 'test'
    && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((!localFixture && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${flag} must be an HTTPS origin with no credentials, path, query or fragment`);
  }
  return url.origin;
}
const origin = readOrigin('--origin');
const apiOrigin = readOrigin('--api-origin', origin);
// Installed builds keep calling a retired API host forever (scripts/retired-api-hosts.json): never certify one.
const normalizeHost = host => host.toLowerCase().replace(/\.+$/, '');
const retiredHosts = JSON.parse(await readFile(new URL('./retired-api-hosts.json', import.meta.url), 'utf8')).map(normalizeHost);
const retiredHostMatchers = retiredHosts.map(host => ({
  host,
  pattern: new RegExp(`(?:^|[^a-z0-9.-])${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.?(?::\\d+)?(?=$|[^a-z0-9.-])`, 'i'),
}));
const retiredTargets = [['--origin', origin], ['--api-origin', apiOrigin]].filter(([, value]) => retiredHosts.includes(normalizeHost(new URL(value).hostname)));
if (retiredTargets.length) {
  for (const [flag, value] of retiredTargets) console.log(`FAIL retired API host: ${flag} ${value} is listed in scripts/retired-api-hosts.json`);
  console.log('Refused before any request; use the current public API origin.');
  process.exit(1);
}
const checks = [];
const pages = new Map();
const record = (name, ok, detail = '') => checks.push({ name, ok, detail });
async function get(path) {
  const target = new URL(path, origin);
  if (target.origin !== origin) throw new Error('Unexpected cross-origin URL');
  const response = await fetch(target, { signal: AbortSignal.timeout(15_000) });
  if (new URL(response.url).origin !== origin) throw new Error('Unexpected cross-origin redirect');
  const result = { status: response.status, type: response.headers.get('content-type') ?? '', cache: response.headers.get('cache-control'), headers: response.headers, body: await response.text() };
  if (['/', '/privacy', '/map.html', '/map/v1/map.html'].includes(path)) pages.set(path, result);
  return result;
}
async function check(name, fn) {
  try { await fn(); } catch (error) { record(name, false, error instanceof Error ? error.message : 'Request failed'); }
}
function json(response) {
  if (response.status !== 200 || !response.type.includes('application/json')) return null;
  try { return JSON.parse(response.body); } catch { return null; }
}
for (const path of ['/api/health', '/api/ready']) await check(path, async () => {
  const response = await get(path);
  record(path, json(response)?.ok === true, `HTTP ${response.status}`);
});
await check('authentication capabilities', async () => {
  const response = await get('/api/auth/options'), data = json(response);
  record('authentication capabilities', typeof data?.registrationOpen === 'boolean' && typeof data?.emailReset === 'boolean', `HTTP ${response.status}`);
});
await check('unauthenticated tracking access', async () => {
  const response = await get('/api/orders/1/live');
  record('unauthenticated tracking access', response.status === 401, `HTTP ${response.status}`);
});
for (const path of ['/privacy', '/terms', '/account-deletion']) await check(path, async () => {
  const response = await get(path);
  record(path, response.status === 200 && response.type.includes('text/html') && response.body.length > 100, `HTTP ${response.status}`);
});
await check('current map page', async () => {
  const response = await get('/map.html');
  const expected = await readFile(new URL('../public/map.html', import.meta.url), 'utf8');
  const normalize = value => value.replace(/\r\n/g, '\n');
  record('current map page', response.status === 200 && normalize(response.body) === normalize(expected), `HTTP ${response.status}; compare with source`);
});
await check('versioned map page', async () => {
  const response = await get('/map/v1/map.html');
  const expected = await readFile(new URL('../public/map.html', import.meta.url), 'utf8');
  record('versioned map page', response.status === 200 && response.body.replace(/\r\n/g, '\n') === expected.replace(/\r\n/g, '\n')
    && response.cache === 'no-cache', `HTTP ${response.status}; bridge v1 bytes, revalidated on every load`);
});
await check('web bundle API origin', async () => {
  const home = await get('/');
  const scripts = [...home.body.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
    .map(match => match[1]).filter(path => path.includes('/_expo/static/js/web/'));
  if (home.status !== 200 || !scripts.length) return record('web bundle API origin', false, 'Web bundle is missing');
  const bundles = await Promise.all(scripts.map(get));
  const retired = retiredHostMatchers.filter(({ pattern }) => bundles.some(bundle => pattern.test(bundle.body))).map(({ host }) => host);
  record('web bundle API origin', bundles.every(bundle => bundle.status === 200) && bundles.some(bundle => bundle.body.includes(apiOrigin)) && !retired.length,
    retired.length ? `Served bundle names retired API host ${retired.join(', ')}` : `Expected ${apiOrigin} in the served bundle`);
});
await check('security headers', async () => {
  const expectedPages = [
    ['/', 'DENY'],
    ['/privacy', 'DENY'],
    ['/map.html', 'SAMEORIGIN'],
    ['/map/v1/map.html', 'SAMEORIGIN'],
  ];
  const problems = [];
  for (const [path, frameOption] of expectedPages) {
    const page = pages.get(path) ?? await get(path);
    if (page.status !== 200) {
      problems.push(`${path}: HTTP ${page.status}`);
      continue;
    }
    const header = name => (page.headers.get(name) ?? '').trim();
    if (header('x-content-type-options').toLowerCase() !== 'nosniff') problems.push(`${path}: missing or invalid x-content-type-options`);
    if (header('referrer-policy').toLowerCase() !== 'no-referrer') problems.push(`${path}: missing or invalid referrer-policy`);
    if (header('x-frame-options').toUpperCase() !== frameOption) problems.push(`${path}: expected x-frame-options ${frameOption}`);
    if (!header('content-security-policy')) problems.push(`${path}: missing content-security-policy`);
    if (origin.startsWith('https:') && !header('strict-transport-security')) problems.push(`${path}: missing strict-transport-security`);
  }
  record('security headers', problems.length === 0, problems.length ? problems.join('; ') : 'all probed pages match expected headers');
});
for (const result of checks) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.detail ? `: ${result.detail}` : ''}`);
if (checks.some(result => !result.ok)) process.exitCode = 1;
console.log('Deployment wiring only; provider delivery, real journeys, backups and distribution require separate verification.');
