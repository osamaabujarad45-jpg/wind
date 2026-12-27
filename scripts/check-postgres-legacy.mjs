// Reuse unchanged HTTP assertions; only adapt async fixture access/imports in an ignored generated copy.
// Unsupported SQLite-specific assertions fail explicitly instead of being reported as PostgreSQL passes.
import ts from 'typescript';
import pg from 'pg';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..'), output = join(root, '.expo/pg-legacy');
const startedAt = new Date().toISOString();
const runId = `${startedAt.replace(/[:.]/g, '-')}-${process.pid}-${randomBytes(3).toString('hex')}`;
const runDir = join(output, 'runs', runId);
mkdirSync(runDir, { recursive: true });
// Clear stale top-level logs and evidence up front so an early refusal can never leave an older green run looking current.
for (const entry of readdirSync(output)) {
  if (entry === 'results.json' || entry.endsWith('.log')) rmSync(join(output, entry), { force: true });
}
const writeEvidence = payload => {
  const body = `${JSON.stringify({ runId, startedAt, finishedAt: new Date().toISOString(), runDir, ...payload }, null, 2)}\n`;
  writeFileSync(join(runDir, 'results.json'), body);
  writeFileSync(join(output, 'results.json'), body);
};
const isLoopbackIp = value => value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
const isPrivateOrLoopbackIp = value => {
  if (!value) return false;
  if (isLoopbackIp(value)) return true;
  const ip = value.startsWith('::ffff:') ? value.slice(7) : value;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
  }
  return /^(?:fc|fd)[0-9a-f]{2}:/i.test(ip);
};
// Cash, offers, customer ratings, email and the frozen API corpus have explicit pg-* counterparts.
const suites = ['chat', 'pickup', 'safety', 'places', 'recipient', 'driver-scope',
  'driver-destination', 'promo', 'courier-block', 'exceptions', 'share', 'schedule',
  'roads', 'route', 'booking-auth', 'driver-signup-alert', 'push-server', 'credit', 'referral', 'parcels', 'map', 'change-destination'];
const filter = process.argv.find(value => value.startsWith('--filter='))?.slice('--filter='.length);
const selected = suites.filter(name => !filter || name === filter);
const fixtureUrl = pathToFileURL(join(root, 'tests/support/pg-test-server.mjs')).href;
const adaptations = new Map();
function transform(name) {
  const original = join(root, `tests/${name}.test.mjs`);
  let text = readFileSync(original, 'utf8');
  const notes = [];
  const replaceFixture = (before, after, note) => {
    if (!text.includes(before)) throw new Error(`${name}: reviewed fixture adaptation no longer matches the source`);
    text = text.replace(before, after);
    notes.push(note);
  };
  if (['driver-scope', 'driver-destination', 'driver-signup-alert', 'push-server', 'parcels'].includes(name)) {
    replaceFixture('const settle = () => new Promise(resolve => setTimeout(resolve, 50));',
      'const settle = drainOutbox;', 'Push assertions drain the real durable worker on the same schema, using the existing local encrypted provider double.');
    replaceFixture("const call = apiCaller(() => base, realFetch);",
      "const rawCall = apiCaller(() => base, realFetch);\nconst call = async (...args) => { const result = await rawCall(...args); await drainOutbox(); return result; };",
      'Each HTTP call drains committed notifications before the next fixture action, preserving the existing delivery assertions without timing assumptions.');
    // The original destructuring differs per suite; add only the shared fixture capability.
    text = text.replace(/const \{ ([^\n]+) \} = await import\('\.\.\/server\/main\.ts'\);/,
      'const { $1, drainOutbox } = await import(\'../server/main.ts\');');
  }
  if (name === 'push-server') {
    replaceFixture("db.prepare('UPDATE orders SET scheduled_for = ? WHERE id = ?').run(later - 20 * 60_000, past.id);",
      "db.prepare('UPDATE orders SET scheduled_for = ? WHERE id = ?').run(Date.now() + 10 * 60_000, past.id);",
      'Scheduled release is due relative to actual producer/worker time; the worker still enforces its live release window.');
    text = text.replaceAll('await alertReleasedJobs(later - 10 * 60_000);', 'await alertReleasedJobs();');
    replaceFixture("assert.equal(sent[0].headers.TTL, '600');",
      "assert.ok(Number(sent[0].headers.TTL) > 0 && Number(sent[0].headers.TTL) <= 600);",
      'Durable delivery uses the remaining original offer lifetime, bounded by 600 seconds; retries cannot renew it.');
  }
  if (name === 'map') replaceFixture(
    `const columns = table => db.prepare(\`PRAGMA table_info(\${table})\`).all().map(r => r.name);
  assert.ok(['heading', 'accuracy'].every(c => columns('driver_locations').includes(c)), 'legacy driver_locations upgraded');
  assert.ok(['dropoff_lat', 'dropoff_lng'].every(c => columns('orders').includes(c)));`.replaceAll('\n', text.includes('\r\n') ? '\r\n' : '\n'),
    `const columns = async table => (await db.prepare('SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?').all(table)).map(r => r.name);
  const driverColumns = await columns('driver_locations'), orderColumns = await columns('orders');
  assert.ok(['heading', 'accuracy'].every(c => driverColumns.includes(c)), 'PostgreSQL driver location columns exist');
  assert.ok(['dropoff_lat', 'dropoff_lng'].every(c => orderColumns.includes(c)));`,
    'Column assertions inspect real PostgreSQL catalogs; SQLite legacy-rebuild evidence remains in the original SQLite suite. All HTTP tracking/map assertions remain unchanged.');
  if (name === 'change-destination') {
    text = text.replace("const { db, shutdown, server, promote } = await import('../server/main.ts');",
      "const { db, shutdown, server, promote, drainOutbox } = await import('../server/main.ts');");
    replaceFixture('const call = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, realFetch);',
      "const rawCall = apiCaller(() => `http://127.0.0.1:${server.address().port}/api`, realFetch);\nconst call = async (...args) => { const result = await rawCall(...args); await drainOutbox(); return result; };",
      'Destination requests notify through the durable outbox on PostgreSQL; each HTTP call drains committed notifications before the next fixture action, preserving the existing delivery assertions.');
    // Both ends must occur once, in order, and the cut block must be the reviewed one: any edit inside it fails here until
    // the PostgreSQL coverage in tests/pg-contracts.mjs is checked again and this fingerprint is updated.
    const first = "  db.prepare('CREATE TABLE payment_intents", last = '  await call(`/orders/${receipt.id}/cancel`, { token: customer.token, body: {} });';
    const start = text.indexOf(first), end = text.indexOf(last) + last.length;
    const block = text.slice(start, end).replace(/\r\n/g, '\n');
    if (text.split(first).length !== 2 || text.split(last).length !== 2 || start < 0 || end <= start
      || createHash('sha256').update(block).digest('hex') !== '2d7cb3e66f036a4d4ab1d549f397c58c349a91a243e52bda1469837b9896baf5')
      throw new Error(`${name}: reviewed fixture adaptation no longer matches the source`);
    text = text.slice(0, start) + text.slice(end);
    notes.push('The payment-in-flight block creates simplified payment and cash receipt tables, which PostgreSQL already has with their full schema; tests/pg-contracts.mjs runs the same customer and captain refusals against the real tables.');
  }
  if (name === 'referral') replaceFixture(
    `db.prepare("UPDATE orders SET status = 'completed', completed_at = ? WHERE id = ?").run(Date.now(), o.id);`,
    `const assigned = await call('/jobs/' + o.id + '/accept', { token: driver.token, body: {} });
    const collected = await advance(driver.token, await advance(driver.token, assigned));
    await advance(driver.token, collected, { code: o.handoverCode });`,
    'Referral reward fixtures complete through real custody/proof HTTP commands instead of creating completed orders without a driver.');
  if (name === 'parcels') {
    replaceFixture(`UPDATE orders SET status = 'completed' WHERE driver_id = ? AND id <> ? AND status = 'assigned'`,
      `UPDATE orders SET status = 'completed', completed_at = updated_at WHERE driver_id = ? AND id <> ? AND status = 'assigned'`,
      'Bulk historical fixture completion supplies the required completed_at timestamp; HTTP assertions are unchanged.');
    replaceFixture(`const done = \`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, driver_id, created_at, updated_at)`,
      `const done = \`INSERT INTO orders (customer_id, service, shared, pickup_city, dropoff_city, pickup_note, dropoff_note, contact, pickup_contact, detail, option, loading_help, price, status, driver_id, created_at, updated_at, completed_at)`,
      'Historical inserts supply completed_at rather than violate the new database invariant.');
    replaceFixture(`'completed', ?, 1, 1)\`;`, `'completed', ?, 1, 1, 1)\`;`, 'The synthetic history timestamp is the same fixed instant as created_at/updated_at.');
  }
  adaptations.set(name, notes);
  const source = ts.createSourceFile(original, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const statements = new Set(), edits = [];
  const isPrepare = node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && node.expression.expression.getText(source) === 'db' && node.expression.name.text === 'prepare';
  function discover(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isPrepare(node.initializer)) statements.add(node.name.text);
    ts.forEachChild(node, discover);
  }
  discover(source);
  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.')) {
      edits.push({ start: node.moduleSpecifier.getStart(source), end: node.moduleSpecifier.end,
        text: JSON.stringify(pathToFileURL(resolve(dirname(original), node.moduleSpecifier.text)).href) });
    }
    if (ts.isMetaProperty(node) && node.getText(source) === 'import.meta') {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'url') {
        edits.push({ start: parent.getStart(source), end: parent.end, text: JSON.stringify(pathToFileURL(original).href) });
        return;
      }
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) {
        const path = node.arguments[0].text;
        if (path.endsWith('/server/main.ts')) {
          edits.push({ start: node.getStart(source), end: node.end, text: 'openLegacyPgServer()' });
          return;
        }
        if (path.startsWith('.')) edits.push({ start: node.arguments[0].getStart(source), end: node.arguments[0].end,
          text: JSON.stringify(pathToFileURL(resolve(dirname(original), path)).href) });
      }
      const method = node.expression;
      if (ts.isPropertyAccessExpression(method) && ['get', 'all', 'run', 'exec', 'close'].includes(method.name.text)
        && (isPrepare(method.expression) || statements.has(method.expression.getText(source))
          || (method.expression.getText(source) === 'db' && ['exec', 'close'].includes(method.name.text)))
        && !ts.isAwaitExpression(node.parent)) {
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (ts.isFunctionLike(parent)) {
            if (!parent.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword))
              throw new Error(`${name}: fixture query inside a synchronous function needs explicit adaptation`);
            break;
          }
        }
        edits.push({ start: node.getStart(source), end: node.getStart(source), text: '(await ' },
          { start: node.end, end: node.end, text: ')' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  let generated = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) generated = generated.slice(0, edit.start) + edit.text + generated.slice(edit.end);
  generated = `import { openLegacyPgServer } from ${JSON.stringify(fixtureUrl)};\n${generated}`;
  const target = join(output, `${name}.test.mjs`);
  writeFileSync(target, generated);
  return target;
}
// A run is evidence for the version and real destination of the server that answered it, never for the one somebody meant to start.
// --require-major=16 refuses any other server before a suite runs, and any early refusal writes a refused evidence record for this run.
const required = process.argv.find(value => value.startsWith('--require-major='))?.slice('--require-major='.length);
let serverVersion = null, destination = null;
const results = [];
try {
  if (!selected.length) throw new Error('No PostgreSQL legacy suite matches the filter');
  if (required !== undefined && !/^\d+$/.test(required)) throw new Error('--require-major takes a PostgreSQL major version, for example 16');
  if (!process.argv.includes('--generate-only')) {
    const connectionString = process.env.WIND_TEST_DATABASE_URL ?? 'postgresql://fastship_test@127.0.0.1:55473/fastship_test', url = new URL(connectionString);
    // The same guard as tests/support/pg-test-server.mjs before connecting, plus refusing URL query overrides.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/fastship_test'
      || ['host', 'hostaddr', 'dbname', 'service'].some(key => url.searchParams.has(key)))
      throw new Error('Legacy parity requires the dedicated loopback fastship_test database');
    const probe = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
    await probe.connect();
    try {
      const peerAddress = probe.connection?.stream?.remoteAddress ?? null;
      const peerPort = probe.connection?.stream?.remotePort ?? null;
      const info = (await probe.query("SELECT current_setting('server_version') AS version, current_database() AS database, host(inet_server_addr()) AS server_addr, inet_server_port() AS server_port")).rows[0];
      serverVersion = info.version;
      destination = { peerAddress, peerPort, serverAddress: info.server_addr, serverPort: info.server_port == null ? null : Number(info.server_port), database: info.database };
      if (!isLoopbackIp(peerAddress)) throw new Error(`Connected TCP peer ${peerAddress ?? 'unknown'} is not loopback`);
      if (info.database !== 'fastship_test') throw new Error(`Connected database is ${info.database}, not fastship_test`);
      if (!isPrivateOrLoopbackIp(info.server_addr)) throw new Error(`Server address ${info.server_addr ?? 'unknown'} is not a local or private container address`);
    } finally { await probe.end(); }
    if (required !== undefined && serverVersion.split('.')[0] !== required) throw new Error(`This server is PostgreSQL ${serverVersion}, not ${required}`);
    console.log(`PostgreSQL server ${serverVersion} (${destination.database} via ${destination.peerAddress}:${destination.peerPort}, server ${destination.serverAddress}:${destination.serverPort}) [run ${runId}]`);
  }
  for (const name of selected) {
    try {
      const generated = transform(name);
      if (process.argv.includes('--generate-only')) { results.push({ suite: name, status: 'generated-only' }); continue; }
      const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--disable-warning=ExperimentalWarning', generated],
        { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 90_000 });
      const logPath = join(runDir, `${name}.log`);
      writeFileSync(logPath, `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
      const passed = result.status === 0 && !result.error;
      results.push({ suite: name, status: passed ? 'passed' : 'failed', exitCode: result.status, error: result.error?.message,
        logPath, fixtureAdaptations: adaptations.get(name) });
      console.log(`${passed ? 'PASS' : 'FAIL'} PostgreSQL ${serverVersion} legacy ${name}; ${result.stdout?.trim().split('\n').at(-1) ?? result.error?.message ?? ''}`);
      if (!passed) console.error(result.stderr?.slice(-3000));
    } catch (error) { results.push({ suite: name, status: 'unsupported', error: error.message }); console.error(error.message); }
  }
  const failed = results.some(result => ['failed', 'unsupported'].includes(result.status));
  writeEvidence({ status: failed ? 'failed' : 'passed', requiredMajor: required ?? null, destination, serverVersion, results });
  if (failed) process.exitCode = 1;
} catch (error) {
  writeEvidence({ status: 'refused', error: error.message, requiredMajor: required ?? null, destination, serverVersion, results });
  console.error(`REFUSED [run ${runId}]: ${error.message}`);
  process.exitCode = 1;
}
