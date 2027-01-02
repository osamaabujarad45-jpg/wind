import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url), summaryLogic = require('../src/offline-summary.ts');
const code = ts.transpileModule(readFileSync(new URL('../src/offline-recovery.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

// Actual recovery/allowlist code. The store models credential-scoped records across fresh module instances,
// not real devices, crypto or HTTP. Other tests exercise the production protected store and session provider.
function device() {
  let revision = 0, token = 'fixture-A', nextRead, fault = null, now = Date.now(), cap = 60_000;
  const records = new Map();
  function launch() {
    const modules = {
      './api-client': { apiSessionRevision: () => revision, invalidateApiSessionActions: () => { revision++; }, serverOffset: () => 0, restoreServerOffset() {} },
      './storage': { storage: { get: async () => null, set: async () => {} } },
      './runtime-config': { effectiveRuntime: () => ({ values: { offlineMaxAgeMs: cap } }) },
      './offline-summary': summaryLogic,
      './recovery-storage': { recoveryStorage: {
        async read(slot) {
          const value = records.get(token + ':' + slot) ?? null;
          if (nextRead) { const gate = nextRead; nextRead = null; gate.start(); await gate.finished; }
          return value;
        },
        async write(slot, value) {
          assert.equal(slot, 'summary');
          const operation = value === null ? 'delete' : value.invalidated ? 'replace' : 'orders';
          if (fault === 'both' || fault === operation) throw new Error('private synthetic marker: must not be logged');
          if (fault !== 'no-op') records.set(token + ':' + slot, value);
        },
      } },
    };
    const ctx = { exports: {}, require: name => { assert.ok(name in modules, name); return modules[name]; }, Date: class extends Date { static now() { return now; } }, console };
    runInNewContext(code, ctx); return ctx.exports;
  }
  return {
    launch,
    replace(next) { token = next; revision++; },
    fault(kind) { fault = kind; },
    clock(ms, limit) { now += ms; cap = limit; },
    holdRead() {
      let start, finish;
      const started = new Promise(resolve => { start = resolve; });
      const finished = new Promise(resolve => { finish = resolve; });
      nextRead = { start, finished }; return { started, finish };
    },
  };
}
const actor = (id, role, status = 'active') => ({ id, role, status });
const personal = actor(17, 'customer'), captain = actor(17, 'driver'), blocked = actor(17, 'customer', 'blocked');
const parcel = { id: 31, customerId: 17, driverId: 17, service: 'parcel', status: 'assigned', pickupCity: 'ramallah', dropoffCity: 'nablus' };
const readIds = async api => Array.from((await api.savedOfflineSummary())?.orders ?? [], order => order.id);
const cases = [
  ['same Personal', personal, 'personal', personal, 'personal', [31]],
  ['same Captain', captain, 'captain', captain, 'captain', [31]],
  ['Personal to Captain', personal, 'personal', captain, 'captain', []],
  ['formerly assigned Captain to Personal', captain, 'captain', personal, 'personal', []],
  ['Personal to Shop with unchanged customer role', personal, 'personal', personal, 'shop', []],
  ['customer to blocked', personal, 'personal', blocked, 'personal', []],
  ['customer to staff', personal, 'personal', actor(19, 'admin'), undefined, []],
  ['different customer ID under same credential', personal, 'personal', actor(99, 'customer'), 'personal', []],
];
for (const [label, from, fromMode, to, toMode, expected] of cases) {
  const d = device(), live = d.launch();
  await live.configureRecoveryActor(from, fromMode);
  // Agents never drive their own parcel. Keep each realistic fixture associated with only its initial role.
  const order = { ...parcel, customerId: from.role === 'customer' ? from.id : 65, driverId: from.role === 'driver' ? from.id : 93 };
  await live.cacheOrderSummaries([order], true);
  assert.deepEqual(await readIds(d.launch()), [31], label + ': initial valid offline row');
  await live.configureRecoveryActor(to, toMode); // Authenticated server result; no new list before connection loss.
  assert.deepEqual(await readIds(d.launch()), expected, label + ': cold read with /me unreachable');
  if (toMode === 'shop' || to.status !== 'active' || to.role === 'admin') {
    await live.cacheOrderSummaries([order], true);
    assert.deepEqual(await readIds(d.launch()), [], label + ': forbidden context cannot repopulate the old order');
  }
}
// Replacing A must preserve B's valid protected cache, including when an old read finishes late.
{
  const d = device(), live = d.launch(), b = actor(21, 'customer');
  await live.configureRecoveryActor(personal, 'personal');
  await live.cacheOrderSummaries([{ ...parcel, driverId: 93 }], true);
  live.configureRecoveryActor(null); d.replace('fixture-B');
  await live.configureRecoveryActor(b, 'personal');
  await live.cacheOrderSummaries([{ ...parcel, id: 45, customerId: 21, driverId: 93 }], true);
  assert.deepEqual(await readIds(d.launch()), [45]);
  live.configureRecoveryActor(null); d.replace('fixture-A');
  const held = d.holdRead(), lateA = live.savedOfflineSummary(); await held.started;
  d.replace('fixture-B'); const confirmed = live.configureRecoveryActor(b, 'personal');
  held.finish(); await confirmed;
  assert.equal(await lateA, null, 'a delayed A read cannot supply a replacement credential');
  assert.deepEqual(await readIds(d.launch()), [45], 'a stale A completion must leave B’s usable row intact');
}
// Age-hidden is not missing: a cold boot can restore the wider display limit while the original
// protected envelope is still valid. Use the raw protected scope for reconciliation and verification.
for (const [toMode, expected] of [['personal', [31]], ['shop', []]]) {
  const d = device(), api = d.launch();
  d.clock(0, 6 * 60 * 60_000);
  await api.configureRecoveryActor(personal, 'personal');
  await api.cacheOrderSummaries([{ ...parcel, driverId: 93 }], true);
  d.clock(120_000, 60_000);
  assert.deepEqual(await readIds(api), [], 'new display cap temporarily hides the row');
  // Fresh module also forces a positive match check in the same-role control.
  await d.launch().configureRecoveryActor(personal, toMode);
  d.clock(0, 6 * 60 * 60_000);
  assert.deepEqual(await readIds(d.launch()), expected, 'wider cold cap cannot resurrect an incompatible raw row');
}
// Successful write return is insufficient: positive read-back must establish that the incompatible slot is gone.
for (const failure of ['replace', 'delete', 'both', 'no-op']) {
  const d = device(), api = d.launch();
  await api.configureRecoveryActor(personal, 'personal');
  await api.cacheOrderSummaries([{ ...parcel, driverId: 93 }], true);
  d.fault(failure);
  const transition = api.configureRecoveryActor(personal, 'shop');
  if (failure === 'replace' || failure === 'delete') {
    await transition;
    assert.deepEqual(await readIds(d.launch()), [], failure + ': remaining storage operation durably stops cold restore');
  } else {
    await assert.rejects(transition, /offline_scope_not_saved/);
    assert.deepEqual(await readIds(api), [], failure + ': running app stays fenced');
    // When the device refuses ANY durable change, the old persisted bytes cannot claim the new scope.
    // An abrupt kill before storage recovers is not guaranteed. A successful retry must establish it.
    d.fault(null); await api.configureRecoveryActor(personal, 'shop');
    assert.deepEqual(await readIds(d.launch()), [], failure + ': Retry establishes durable invalidation');
  }
}
// DriverWork is mounted outside Routes. Exercise its actual actor selection without duplicating the
// separate foreground watcher suite or making an OS location request.
{
  const driver = ts.createSourceFile('driver-work.tsx', readFileSync(new URL('../src/driver-work.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const provider = driver.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'DriverWorkProvider');
  const first = provider.body.statements.findIndex(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(driver) === 'actor'));
  assert.ok(first >= 0);
  const actorSelection = provider.body.statements.slice(0, first + 1).map(n => n.getText(driver)).join('\n') + '\nactor;';
  for (const recoveryGate of [null, 'checking', 'blocked']) {
    const me = { user: actor(17, 'driver'), accountProfile: { mode: 'captain' } };
    assert.equal(runInNewContext(actorSelection, { useSession: () => ({ me, ready: true, recoveryGate }) }), recoveryGate ? null : 17);
  }
}
console.log('Offline profile cold restore: eight confirmed scope transitions plus delayed replacement, current-account and four storage-failure controls passed');
