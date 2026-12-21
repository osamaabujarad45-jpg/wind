// One driver statement, one read snapshot, with ordinary synthetic cashier actions.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { initializeSqlite } from '../server/db/sqlite-schema.ts';
import { registerCashOpsRoutes } from '../server/domain/cash-ops.ts';
import { readDriverCashStatement } from '../server/domain/cash-statement.ts';
import { cashLines } from '../src/cash-lines.ts';
import { copy } from '../src/copy.ts';

const driver = { id: 2, role: 'driver' }, cashier = { id: 1, role: 'admin' };
const sum = predicate => `COALESCE((SELECT SUM(amount_cents) FROM cash_entries e WHERE e.driver_id=u.id AND ${predicate}),0)`;
const columns = (shop = 0, shopHold = 0) => `1200 commission, 200 discounts, 400 active, ${shopHold} shop_hold, ${shop} shop_due,
  ${sum("kind='adjustment'")} adjustments, ${sum("kind='remittance' AND status='confirmed'")} remitted,
  ${sum("kind='remittance' AND status='pending'")} pending`;
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close()); initializeSqlite(db);
  const run = (sql, ...values) => db.prepare(sql).run(...values);
  const one = (sql, ...values) => db.prepare(sql).get(...values);
  for (const [id, role] of [[cashier.id, cashier.role], [driver.id, driver.role], [3, 'driver']]) {
    run("INSERT INTO users(id,phone,name,password,role,status,created_at) VALUES(?,?,?,'',?,'active',0)", id, 'cash-fixture-' + id, 'Actor ' + id, role);
  }
  let afterStatement;
  const reads = [];
  const all = async (sql, ...values) => {
    const rows = db.prepare(sql).all(...values);
    reads.push(sql);
    if (afterStatement) { const hook = afterStatement; afterStatement = undefined; await hook(); }
    return rows;
  };
  const entryView = e => ({ id: e.id, amountCents: e.amount_cents, status: e.status, note: e.note, decidedAt: e.decided_at });
  const routes = new Map();
  const settled = [];
  const noop = async () => {};
  registerCashOpsRoutes((method,path,fn) => routes.set(method + ' ' + path, fn), {
    all, one, run, cashEntry: entryView, need: (user,role) => assert.equal(user.role,role), needCashFinance: noop,
    fail: (status,message) => assert.fail(status + ' ' + message), text: (value,max) => String(value).slice(0,max), lockCashDriver: noop,
    queuePush: noop, postCashJournal: async id => { settled.push(id); },
    settle: async work => {
      db.exec('BEGIN IMMEDIATE');
      try { const result = await work(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  });
  return {
    run, one, reads, settled,
    afterNextStatement: next => { afterStatement = next; },
    report: (options = {}) => readDriverCashStatement({ all }, driver.id, columns(options.shop, options.shopHold), options.versioned ?? false, entryView),
    officeConfirm: id => routes.get('POST /api/admin/cash/:id/resolve')({
      user: cashier, params: [String(id)], body: { decision: 'confirm', reason: 'Office counted the received cash' },
    }),
    entry(amount, { driverId = driver.id, kind = 'remittance', status = 'pending', note = 'Fixture' } = {}) {
      return Number(run("INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at) VALUES(?,?,?,?,?,1,0)", driverId,kind,amount,note,status).lastInsertRowid);
    },
  };
}

test('office confirmation during a driver refresh does not combine amounts and receipts from different snapshots', async t => {
  const f = fixture(t), id = f.entry(300);
  f.afterNextStatement(async () => { assert.equal((await f.officeConfirm(id)).status, 'confirmed'); });
  const old = await f.report();
  assert.equal(f.reads.length, 1);
  assert.deepEqual([old.totals.owedCents, old.totals.pendingCents, old.totals.remittedCents, old.exposureCents, old.entries[0].status],
    [1000,300,0,1400,'pending']);
  assert.deepEqual(f.settled,[id]);
  const current = await f.report();
  assert.deepEqual([current.totals.owedCents,current.totals.pendingCents,current.totals.remittedCents,current.exposureCents,current.entries[0].status],
    [700,0,300,1100,'confirmed']);
  assert.equal(cashLines(copy.en,current.totals).reduce((sum,[,part])=>sum+part,0),700);
});

test('a driver without receipt rows still has a single statement, including current exposure', async t => {
  const f = fixture(t);
  f.entry(300, { driverId: 3 });
  const result = await f.report();
  assert.equal(f.reads.length,1);
  assert.deepEqual(result, { totals: { owedCents:1000,pendingCents:0,commissionCents:1200,discountsCents:200,remittedCents:0,adjustmentsCents:0 },
    exposureCents:1400,entries:[],pendingVersions:[] });
});

test('keep the latest 50 plus an older pending receipt, ordered once and scoped to the driver', async t => {
  const f = fixture(t), earlier = f.entry(90);
  for (let i=0; i<51; i++) f.entry(2,{kind:'adjustment',status:'confirmed'});
  f.entry(210,{driverId:3}); const latest = f.entry(15);
  const result = await f.report();
  assert.equal(result.entries.length,51);
  assert.equal(result.entries[0].id,latest); assert.equal(result.entries.at(-1).id,earlier);
  const ordered = result.entries.map(row=>row.id);
  assert.ok(ordered.every((id,i)=>i===0||id<ordered[i-1]));
  assert.equal(result.totals.pendingCents,105); assert.equal(result.totals.adjustmentsCents,102);
});

test('pending protocol projections preserve ascending IDs and the 100 entry limit (the versioned row shape, not a PostgreSQL run)', async t => {
  const f = fixture(t); f.run('ALTER TABLE cash_entries ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
  const ids = [];
  for (let i=0; i<105; i++) ids.push(Number(f.run(
    "INSERT INTO cash_entries(driver_id,kind,amount_cents,note,status,recorded_by,created_at,version) VALUES(2,'remittance',1,'Fixture','pending',1,0,?)",i+7).lastInsertRowid));
  const report = await f.report({versioned:true});
  assert.equal(report.totals.pendingCents,105); assert.equal(report.entries.length,105); assert.equal(report.pendingVersions.length,100);
  assert.deepEqual(report.pendingVersions.map(row=>row.id),ids.slice(0,100));
  assert.deepEqual(report.pendingVersions[99],{id:ids[99],version:106,amountCents:1});
});

test('reported shop money and active shop hold remain separate from remittances and adjustments', async t => {
  const f = fixture(t);
  f.entry(300,{status:'confirmed'});
  f.entry(200,{kind:'adjustment',status:'confirmed'});
  f.entry(90,{status:'disputed'});
  const report=await f.report({shop:170,shopHold:320});
  assert.deepEqual([report.totals.owedCents,report.totals.shopCents, report.totals.pendingCents,report.exposureCents],[1070,170,0,1790]);
  assert.deepEqual(cashLines(copy.ar,report.totals).map(([,n])=>n),[1200,170,-200,200,-300]);
});

test('the statement preserves the lead’s safe-integer boundary for both owed and in-hand exposure', async t => {
  const f = fixture(t), max = Number.MAX_SAFE_INTEGER;
  const limit = await f.report({shop:max - 1400});
  assert.deepEqual([limit.totals.owedCents, limit.exposureCents], [max - 400, max]);
  // Each fixture term is a valid integer; only the combined owed or exposure is too large.
  await assert.rejects(f.report({shop:max - 999}), RangeError);
  await assert.rejects(f.report({shop:max - 1399}), RangeError);
});
