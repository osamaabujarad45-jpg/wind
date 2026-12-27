import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as merchantOrders from '../src/merchant-orders.ts';

// Execute the actual merchant offline module; only the asynchronous protected-store adapter,
// session revision and clocks are deterministic fakes. No encryption/provider/native/host calls.
const compiled = ts.transpileModule(readFileSync(new URL('../src/merchant-offline.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const plain = value => JSON.parse(JSON.stringify(value));
const row = (id, state='preparing', extras={}) => ({ id, status:'requested', service:'shop', shop:{ state, goodsAgorot:1200, lines:[{removed:false},{removed:true},{removed:false,substituteFor:1}], pickupCode:'0123', ...extras } });
function harness({ blockingWrite=false, blockingRead=false }={}) {
  let now = 1_000_000, revision = 1, maxAge = 60_000;
  let saved = null, readSnapshot = null;
  const writes = [], warnings = [], writeGate = deferred(), readGate = deferred();
  const storage = {
    async write(slot, snapshot, ttl) {
      assert.equal(slot, 'merchant-orders');
      const value = plain(snapshot);
      writes.push({ value, ttl, invokedAt: now });
      if (blockingWrite && writes.length === 1) await writeGate.promise;
      saved = value;
    },
    async read(slot) {
      assert.equal(slot, 'merchant-orders');
      if (blockingRead) return readGate.promise;
      return readSnapshot ?? saved;
    },
  };
  const exports = {};
  runInNewContext(compiled, { exports, require: name => ({
    './api-client': { apiSessionRevision: () => revision, serverOffset: () => 0 },
    './merchant-orders.ts': merchantOrders,
    './recovery-storage': { recoveryStorage: storage },
    './runtime-config': { effectiveRuntime: () => ({ values: { offlineMaxAgeMs: maxAge } }) },
  })[name], Date: { now: () => now }, console: {warn: value => warnings.push(value)} });
  return { api: exports, writes, warnings, writeGate, readGate, get saved(){return saved},
    get now(){return now}, set now(n){now=n}, set revision(n){revision=n}, set maxAge(n){maxAge=n},
    set readSnapshot(v){readSnapshot=v} };
}
test('delayed queued merchant snapshot keeps observation time and only remaining permitted lifetime', async () => {
  const h = harness({ blockingWrite: true });
  const t0=h.now, first=h.api.cacheMerchantOrders(5,12,[row(1)]);
  await tick();assert.equal(h.writes.length,1);
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2,'ready')]);
  h.now=t0+10_000;h.writeGate.resolve();
  await Promise.all([first,second]);
  assert.equal(h.writes.length,2);
  assert.equal(h.writes[1].value.savedAt,t0+1_000);
  assert.equal(h.writes[1].ttl,51_000);
  assert.deepEqual(h.saved.orders,[{id:2,bucket:'ready',lines:2,goodsAgorot:1200,pickupCode:'0123'}]);
  h.now=t0+61_000;assert.equal(await h.api.savedMerchantOrders(5,12),null);
});
test('queued snapshot that expires while older storage blocks is not persisted anew', async () => {
  const h=harness({blockingWrite:true});const t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2,'ready')]);
  h.now=t0+61_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes.length,1,'the expired observation must not overwrite storage as fresh');
  assert.equal(await h.api.savedMerchantOrders(5,12),null);
});
test('offline read completing at the freshness deadline never returns an expired copy',async()=>{
  const h=harness({blockingRead:true}),t0=h.now;
  const snapshot=merchantOrders.merchantSnapshot(5,12,[row(3,'ready')],t0);
  h.now=t0+59_999;const pending=h.api.savedMerchantOrders(5,12);await tick();
  h.now=t0+60_000;h.readGate.resolve(snapshot);
  assert.equal(await pending,null);
});
test('runtime duration increase while queued does not extend its captured lifetime',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const second=h.api.cacheMerchantOrders(5,12,[row(2)]);
  h.now=t0+5_000;h.maxAge=120_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes[1].value.savedAt,t0+1_000);
  assert.equal(h.writes[1].ttl,56_000);
});
test('normal serial snapshot saves only active nonremoved lines and ready code; a superseded revision does not enqueue another write',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1,'preparing'),row(2,'ready'),{...row(3),status:'completed'}]);await tick();
  h.now=t0+1000;const second=h.api.cacheMerchantOrders(5,12,[row(4)]);
  h.revision=2;h.writeGate.resolve();await Promise.all([first,second]);
  assert.equal(h.writes.length,1);
  assert.deepEqual(h.saved.orders,[{id:1,bucket:'preparing',lines:2,goodsAgorot:1200,pickupCode:null},{id:2,bucket:'ready',lines:2,goodsAgorot:1200,pickupCode:'0123'}]);
  assert.equal(h.warnings.length,0);
});
test('a lower captured runtime lifetime survives inner adapter delays and subsequent runtime extension',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const write=h.api.cacheMerchantOrders(5,12,[row(8,'ready')]);await tick();
  h.now=t0+30_000;h.writeGate.resolve();await write;
  h.maxAge=120_000;
  h.now=t0+59_999;const recovered=await h.api.savedMerchantOrders(5,12);
  assert.equal(recovered.orders[0].id,8);
  h.now=t0+60_000;
  assert.equal(await h.api.savedMerchantOrders(5,12),null,'the underlying adapter can still hold a delayed envelope, but its observation lifetime must not increase');
});
test('legacy snapshots still read, optional captured deadline is bounded and expires half-open',()=>{
  const savedAt=1_000_000;
  const old=merchantOrders.merchantSnapshot(5,12,[row(1,'ready')],savedAt);
  assert.deepEqual(merchantOrders.readMerchantSnapshot(old,savedAt+1000,60_000,5,12),old);
  const newCopy={...old,expiresAt:savedAt+20_000};
  assert.deepEqual(merchantOrders.readMerchantSnapshot(newCopy,savedAt+19_999,60_000,5,12),newCopy);
  assert.equal(merchantOrders.readMerchantSnapshot(newCopy,savedAt+20_000,60_000,5,12),null);
  for(const expiresAt of [savedAt, savedAt-1, Infinity, '1020000', savedAt+24*60*60_000+1])
    assert.equal(merchantOrders.readMerchantSnapshot({...old,expiresAt},savedAt+1,60_000,5,12),null);
});
test('queued cache freezes the observed row values before an ordinary caller updates its in-memory draft',async()=>{
  const h=harness({blockingWrite:true}),t0=h.now;
  const first=h.api.cacheMerchantOrders(5,12,[row(1)]);await tick();
  h.now=t0+1_000;const orders=[row(2,'preparing')];const second=h.api.cacheMerchantOrders(5,12,orders);
  orders[0].shop.state='ready';orders[0].shop.goodsAgorot=999;orders[0].shop.lines[0].removed=true;
  h.now=t0+2_000;h.writeGate.resolve();await Promise.all([first,second]);
  assert.deepEqual(h.saved.orders,[{id:2,bucket:'preparing',lines:2,goodsAgorot:1200,pickupCode:null}]);
});
