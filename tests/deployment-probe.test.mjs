import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const map = await readFile(new URL('../public/map.html', import.meta.url), 'utf8');
const script = fileURLToPath(new URL('../scripts/check-deployment.mjs', import.meta.url));
const retiredHosts = JSON.parse(await readFile(new URL('../scripts/retired-api-hosts.json', import.meta.url), 'utf8'));
assert.ok(retiredHosts.length > 0, 'the retired-host list is the source of the refusal');
let requests = 0;
let defect = '';
let origin;
const server = createServer((request, response) => {
  requests++;
  const path = new URL(request.url, origin).pathname;
  const isMap = path === '/map.html' || path === '/map/v1/map.html';
  const isHtmlPage = path === '/' || path === '/privacy' || isMap;
  if (defect !== 'missing-nosniff') response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('x-frame-options', isMap ? (defect === 'wrong-map-frame-options' && path === '/map.html' ? 'DENY' : 'SAMEORIGIN') : 'DENY');
  if (isHtmlPage && !(defect === 'missing-csp' && path === '/')) {
    response.setHeader('content-security-policy', "default-src 'self'");
  }
  if (defect === 'https-ok') response.setHeader('strict-transport-security', 'max-age=31536000');
  const json = value => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(value)); };
  if (path === '/api/health') return json({ ok: true });
  if (path === '/api/ready') {
    if (defect === 'html-ready') { response.setHeader('content-type', 'text/html'); return response.end('<html>unavailable</html>'); }
    return json({ ok: true, schema: 3 });
  }
  if (path === '/api/auth/options') return json(defect === 'old-api' ? { registrationOpen: true } : { registrationOpen: true, emailReset: false });
  if (path === '/api/orders/1/live') { response.statusCode = defect === 'missing-route' ? 404 : 401; return json({ error: 'unauthorized' }); }
  if (path === '/map.html') { response.setHeader('content-type', 'text/html'); return response.end(defect === 'old-map' ? 'old map' : map); }
  if (path === '/map/v1/map.html') {
    response.statusCode = defect === 'missing-versioned-map' ? 404 : 200;
    response.setHeader('content-type', 'text/html');
    response.setHeader('cache-control', defect === 'long-cached-map' ? 'public, max-age=86400' : 'no-cache');
    return response.end(map);
  }
  if (path === '/') {
    response.setHeader('content-type', 'text/html');
    const source = defect === 'external-script' ? 'https://external.example/_expo/static/js/web/index.js' : '/_expo/static/js/web/index.js';
    return response.end(`<script src="${source}"></script>`);
  }
  if (path === '/_expo/static/js/web/index.js') return response.end(`const api = "${defect === 'wrong-origin' ? 'https://old.example' : (defect === 'https-ok' || defect === 'missing-hsts') ? 'https://probe.example' : origin}"`
    + (defect === 'retired-host' ? `; const fallback = "https://${retiredHosts[0].toUpperCase()}:8443/api"` : '')
    + (defect === 'partial-host' ? `; const decoy = "https://${retiredHosts[0]}.evil.example"; const prefix = "https://not-${retiredHosts[0]}"` : ''));
  response.setHeader('content-type', 'text/html'); response.end('<html>' + 'content'.repeat(20) + '</html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;
const probeDir = mkdtempSync(join(tmpdir(), 'wind-probe-'));
const httpsShimPath = join(probeDir, 'https-shim.mjs');
writeFileSync(httpsShimPath, `const realFetch = globalThis.fetch;
const httpsOrigin = 'https://probe.example';
const localOrigin = ${JSON.stringify(origin)};
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== httpsOrigin) return realFetch(input, init);
  const response = await realFetch(new URL(url.pathname + url.search, localOrigin), init);
  return { status: response.status, url: url.href, headers: response.headers, text: () => response.text() };
};
`);
async function runWithNode(nodeArgs, scriptArgs) {
  const child = spawn(process.execPath, [...nodeArgs, script, ...scriptArgs], { env: { ...process.env, NODE_ENV: 'test' }, windowsHide: true });
  let output = ''; child.stdout.on('data', part => { output += part; }); child.stderr.on('data', part => { output += part; });
  const [status] = await once(child, 'exit'); return { status, output };
}
async function run(...options) {
  const target = options[0] === '--origin' ? options.splice(0, 2)[1] : origin;
  return runWithNode([], ['--origin', target, '--fixture', ...options]);
}
try {
  assert.equal((await run()).status, 0, 'healthy deployment passes');
  for (const [name, label] of [['html-ready', '/api/ready'], ['old-api', 'authentication capabilities'],
    ['missing-route', 'unauthenticated tracking access'], ['old-map', 'current map page'], ['wrong-origin', 'web bundle API origin'],
    ['external-script', 'web bundle API origin'], ['missing-versioned-map', 'versioned map page'], ['long-cached-map', 'versioned map page'],
    ['retired-host', 'web bundle API origin'],
    ['missing-nosniff', 'security headers'],
    ['missing-csp', 'security headers'],
    ['wrong-map-frame-options', 'security headers']]) {
    defect = name;
    const result = await run();
    assert.equal(result.status, 1, name);
    assert.ok(result.output.includes(`FAIL ${label}`), result.output);
    if (name === 'external-script') assert.ok(result.output.includes('Unexpected cross-origin URL'));
    if (name === 'retired-host') assert.ok(result.output.includes(`Served bundle names retired API host ${retiredHosts[0]}`), result.output);
    if (name === 'missing-nosniff') assert.ok(result.output.includes('x-content-type-options'), result.output);
    if (name === 'missing-csp') assert.ok(result.output.includes('content-security-policy'), result.output);
    if (name === 'wrong-map-frame-options') assert.ok(result.output.includes('/map.html: expected x-frame-options SAMEORIGIN'), result.output);
  }
  defect = 'https-ok';
  const httpsHealthy = await runWithNode(['--import', pathToFileURL(httpsShimPath).href], ['--origin', 'https://probe.example']);
  assert.equal(httpsHealthy.status, 0, httpsHealthy.output);
  defect = 'missing-hsts';
  const httpsMissingHsts = await runWithNode(['--import', pathToFileURL(httpsShimPath).href], ['--origin', 'https://probe.example']);
  assert.equal(httpsMissingHsts.status, 1, httpsMissingHsts.output);
  assert.ok(httpsMissingHsts.output.includes('FAIL security headers'), httpsMissingHsts.output);
  assert.ok(httpsMissingHsts.output.includes('strict-transport-security'), httpsMissingHsts.output);
  defect = 'wrong-origin';
  assert.equal((await run('--api-origin', 'https://old.example')).status, 0, 'an HTTPS alias may use the existing bundled API origin');
  assert.equal((await run('--api-origin', 'https://old.example/path')).status, 1, 'the alternate API origin has the same validation');
  // A retired public origin or API origin (including trailing-dot FQDN) is refused before any request is made (Q16).
  defect = '';
  for (const host of retiredHosts) for (const flags of [['--origin', `https://${host}`], ['--origin', `https://${host}.`], ['--api-origin', `https://${host.toUpperCase()}`]]) {
    const before = requests, result = await run(...flags);
    assert.equal(result.status, 1, flags.join(' '));
    assert.ok(result.output.includes(`FAIL retired API host: ${flags[0]}`), result.output);
    assert.ok(!result.output.includes('PASS'), result.output);
    if (flags[0] === '--api-origin') assert.equal(requests, before, 'no request reaches a deployment named by a retired API origin');
  }
  defect = 'partial-host';
  assert.equal((await run()).status, 0, 'host-boundary bundle scan ignores partial-host decoys like <retired>.evil.example');
  defect = '';
  assert.equal((await run()).status, 0, 'the clean local fixture origin still passes');
  console.log('Deployment probe: healthy fixture, alias, retired-host refusal, and stale, unsafe or unavailable deployment failures passed');
} finally {
  rmSync(probeDir, { recursive: true, force: true });
  await new Promise(resolve => server.close(resolve));
}
