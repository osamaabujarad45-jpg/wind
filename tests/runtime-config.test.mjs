import assert from 'node:assert/strict';
import { configureRuntime, effectiveRuntime, mapReadyMs, resetRuntime, runtimeValues } from '../src/runtime-config.ts';
import { readFileSync } from 'node:fs';
import { CLIENT_BUILD } from '../src/api-client.ts';
import { capabilityMigrations, capabilityState, clientConfiguration, cashClientFenced, clientUpdateExempt, clientUpdateRequired, schemaMigrations } from '../server/domain/runtime-readiness.ts';
const now = Date.now(), config = clientConfiguration({}, now);
assert.equal(configureRuntime(config, now).values.orderRefreshMs, 4000);
assert.throws(() => runtimeValues({ enabledServices: ['ride'] }), /invalid_runtime_configuration/);
for (const value of [0, 999, 30001, '4000', NaN]) assert.throws(() => runtimeValues({ orderRefreshMs: value }));
assert.throws(() => configureRuntime({ ...config, schemaVersion: 2 }, now));
assert.throws(() => configureRuntime({ ...config, expiresAt: now }, now));
assert.throws(() => configureRuntime({ ...config, issuedAt: now + 6000 }, now));
assert.throws(() => configureRuntime({ ...config, mapProviders: { ...config.mapProviders, initialMapProvider: 'invented' } }, now));
assert.equal(effectiveRuntime(config.expiresAt).revision, 'defaults');
configureRuntime(config, now); resetRuntime(); assert.equal(effectiveRuntime(now).revision, 'defaults');
const full = Array.from({ length: 26 }, (_, i) => i + 3).filter(v => v !== 24);
assert.equal(capabilityState(full).freightCrew.schemaCompatible, true);
assert.equal(capabilityState(full.filter(v => v !== 28)).freightCrew.state, 'unavailable');
assert.equal(capabilityState(full.filter(v => v !== 15)).freightCrew.state, 'unavailable');
assert.equal(capabilityState(full).dispatch.state, 'disabled');
assert.equal(capabilityState(full).boarding.state, 'disabled');
assert.equal(capabilityState(full, {}, false).durableCommands.state, 'unavailable');
assert.equal(capabilityState(full).payments.operationalEvidence, 'not_checked');
// Q16: the readiness ledger is exactly what the PostgreSQL runner records, so no capability can skip a gap below it.
const schemaSource = readFileSync(new URL('../server/db/postgres-schema.ts', import.meta.url), 'utf8');
const recorded = [...schemaSource.matchAll(/INSERT INTO schema_migrations\(version,applied_at\) VALUES\((\d+),\?\)/g)].map(m => Number(m[1])).sort((a, b) => a - b);
assert.deepEqual([...schemaMigrations], recorded, 'add each new PostgreSQL migration to schemaMigrations in runtime-readiness.ts');
assert.equal(schemaMigrations.at(-1), Number(/POSTGRES_SCHEMA_VERSION = (\d+);/.exec(schemaSource)[1]));
assert.equal(schemaMigrations.includes(24), false, 'migration 24 was never issued');
for (const [name, version] of Object.entries(capabilityMigrations)) assert.ok(schemaMigrations.includes(version), `${name} names a recorded migration`);
for (const [name, detail] of Object.entries(capabilityState(schemaMigrations))) assert.deepEqual([detail.schemaCompatible, detail.missingMigrations], [true, []], `${name} is complete on the current schema`);
assert.deepEqual(capabilityState(schemaMigrations.filter(v => v !== 17)).payments.missingMigrations, [17], 'payments readiness needs its tables (17) as well as their repairs (25)');
assert.deepEqual(capabilityState(schemaMigrations.filter(v => v !== 25)).payments.missingMigrations, [25]);
assert.deepEqual(capabilityState(schemaMigrations.filter(v => v !== 23)).operations.missingMigrations, [23]);
assert.equal(clientConfiguration({}, now).revision, clientConfiguration({}, now + 1000).revision);
const [major, minor, patch] = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo.version.split('.').map(Number);
assert.equal(CLIENT_BUILD, major * 10000 + minor * 100 + patch, 'bump CLIENT_BUILD with the app.json version');
assert.equal(clientUpdateRequired(String(CLIENT_BUILD), {}), false, 'no minimum configured: nobody is gated');
assert.equal(clientUpdateRequired(undefined, { WIND_MIN_CLIENT_BUILD: '99999' }), false, 'legacy installs without the header pass');
assert.equal(clientUpdateRequired('10013', { WIND_MIN_CLIENT_BUILD: '10014' }), true);
assert.equal(clientUpdateRequired('10014', { WIND_MIN_CLIENT_BUILD: '10014' }), false);
for (const [sent, min] of [['junk', '10014'], ['1', 'junk'], ['1', '-5']]) assert.equal(clientUpdateRequired(sent, { WIND_MIN_CLIENT_BUILD: min }), false);
for (const sent of ['', '0']) assert.equal(clientUpdateRequired(sent, { WIND_MIN_CLIENT_BUILD: '10014' }), true, 'an empty or zero build is gated');
assert.equal(clientUpdateRequired('10012, 10014', { WIND_MIN_CLIENT_BUILD: '10014' }), true, 'a repeated header cannot slip past with a later value');
assert.equal(clientUpdateExempt('GET', '/api/health'), true, 'liveness probe remains reachable during forced upgrade');
assert.equal(clientUpdateExempt('GET', '/api/health', new URLSearchParams('protocol=1')), true);
assert.equal(clientUpdateExempt('GET', '/api/health', new URLSearchParams('clientCheck=1')), false, 'client build probe stays gated by WIND_MIN_CLIENT_BUILD');
assert.equal(clientUpdateExempt('GET', '/api/health', new URLSearchParams('clientCheck=0')), false);
assert.equal(clientUpdateExempt('GET', '/api/auth/options'), true, 'public support contact stays reachable during forced upgrade');
assert.equal(clientUpdateExempt('GET', '/api/support/thread'), true, 'authenticated read-only support thread stays reachable');
for (const [method, path] of [
  ['POST', '/api/health'],
  ['POST', '/api/orders'],
  ['POST', '/api/jobs/1/accept'],
  ['POST', '/api/orders/1/advance'],
  ['POST', '/api/support/messages'],
  ['PATCH', '/api/me/places/1'],
  ['DELETE', '/api/me/places/1'],
  ['GET', '/api/orders'],
  ['GET', '/api/me'],
]) assert.equal(clientUpdateExempt(method, path), false, `${method} ${path} remains gated during forced upgrade`);
// Cashier protocol (Sol R10-H2, Haiku r9 M2): older or header-less cashier bundles cannot write cash in production.
assert.equal(cashClientFenced('10104', false), true);
assert.equal(cashClientFenced(String(CLIENT_BUILD), true), false, 'this build writes');
assert.equal(cashClientFenced(undefined, true), true, 'production: a build from before the forced-upgrade gate sends no build');
assert.equal(cashClientFenced(undefined, false), false, 'outside production: scripts and tests');
assert.equal(cashClientFenced('10104, 10105', true), true, 'a repeated header cannot slip past with a later value');
assert.equal(cashClientFenced('junk', true), true);
assert.equal(cashClientFenced('0x2791', true), true, 'digits only (Haiku r10 N2)');
assert.equal(cashClientFenced('1e5', true), true);
// Every map renderer reads its ready deadline from the setting, and the WebView page gets it through its config fragment.
resetRuntime(); assert.equal(mapReadyMs(), 20_000);
configureRuntime({ ...clientConfiguration({}, Date.now()), values: { ...clientConfiguration({}, Date.now()).values, mapReadyTimeoutMs: 9_000 } });
assert.equal(mapReadyMs(), 9_000, 'a configured map deadline reaches the renderers'); resetRuntime();
for (const file of ['map-bridge.ts', 'route-map.native.tsx', 'google-map.native.tsx', 'google-map.web.tsx'])
  assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), /setTimeout\([^;]*2[05]_000\)/, `${file} reads mapReadyMs instead of a literal deadline`);
assert.match(readFileSync(new URL('../public/map.html', import.meta.url), 'utf8'), /const readyTimeout = Number\.isSafeInteger\(config\.readyMs\) && config\.readyMs >= 5000 && config\.readyMs <= 30000 \? config\.readyMs : 20000;/);
console.log('Runtime configuration bounds, expiry, authority separation, capability migration gaps and client build gate passed');
