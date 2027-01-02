import assert from 'node:assert/strict';
import { fixture } from './eligibility-support.mjs';
import { NON_LEGACY_TABLES } from '../server/migrate.ts';
import { Ledger } from '../server/domain/ledger.ts';
import { Ops, staffActor } from '../server/domain/ops.ts';
import { Payments, FakePaymentsProvider } from '../server/domain/payments.ts';
const f = await fixture('ops', { WIND_ENABLED_SERVICES: 'parcel,ride,shop', WIND_PROFILE_SWITCHING: '0' });
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
try {
  assert.equal((await f.db.one('SELECT version FROM schema_migrations WHERE version=18')).version,18);
  assert.equal((await f.db.one('SELECT staff_role FROM users WHERE id=?',f.admin.user.id)).staff_role,null);
  for (const table of ['support_cases','support_case_events','staff_actions','financial_approvals']) assert.ok(NON_LEGACY_TABLES.has(table));
  const support=await f.account('admin'), safety=await f.account('admin'), finance=await f.account('admin'), other=await f.account();
  const grant=async (u,role,token=f.admin.token,expect=200)=>f.call(`/admin/staff/${u.user.id}/role`,{token,body:{staffRole:role,purpose:'role assignment'},expect});
  await grant(support,'support'); await grant(safety,'safety'); await grant(finance,'finance');
  await grant(finance,'safety',support.token,403); await grant(other,'support',f.admin.token,400);
  // BE-04 / BE-07: staff duty is checked inside each write, before the target can change.
  const reviewer = await f.account('admin'), dispatcher = await f.account('admin');
  await grant(reviewer, 'driver_reviewer'); await grant(dispatcher, 'dispatcher');
  const denied = async (actor, path, body = {}) => {
    assert.equal((await f.call(path, { token: actor.token, body, expect: 403 })).error, 'forbidden', path);
  };
  const blocked = await f.account('driver'), blockedCustomer = await f.account();
  for (const target of [blocked, blockedCustomer]) {
    await f.db.run("UPDATE users SET status='blocked' WHERE id=?", target.user.id);
    await denied(reviewer, `/admin/users/${target.user.id}/approve`);
  }
  const pending = await f.account('driver');
  await f.db.run("UPDATE users SET status='pending',approved_at=NULL WHERE id=?", pending.user.id);
  assert.equal((await f.call(`/admin/users/${pending.user.id}/approve`, { token: reviewer.token, body: {} })).status, 'active');
  assert.equal((await f.other(`/admin/users/${pending.user.id}/approve`, {
    token: reviewer.token, body: { expectedStatus: 'pending' }, expect: 409,
  })).error, 'user_changed', 'a reviewer submitting the old queue state receives the conflict');
  const held = await f.book();
  await f.db.run("UPDATE orders SET driver_id=?,status='returning',assigned_at=? WHERE id=?", f.d1.user.id, Date.now(), held.id);
  await f.db.run("UPDATE users SET status='blocked' WHERE id=?", f.d1.user.id);
  assert.equal((await f.call(`/admin/users/${f.d1.user.id}/approve`, { token: f.admin.token, body: { recovery: 'return', expectedStatus: 'blocked' }, expect: 409 })).error, 'carrying_parcels');
  assert.equal((await f.db.one('SELECT status FROM users WHERE id=?', f.d1.user.id)).status, 'blocked');
  const cancellable = await f.book(), cancelPath = `/orders/${cancellable.id}/cancel`;
  const reviewPath = `/admin/users/${f.customer.user.id}/shop-review`;
  for (const actor of [finance, reviewer]) {
    await denied(actor, cancelPath);
    for (const action of ['return', 'reattempt']) await denied(actor, `/admin/orders/${held.id}/resolve`, { action, reason: 'Synthetic review' });
    assert.equal((await f.call(reviewPath, { token: actor.token, expect: 403 })).error, 'forbidden');
    await denied(actor, reviewPath, { note: 'Synthetic review' });
    await denied(actor, `/orders/${held.id}/scope/resolve`, { action: 'support', reason: 'Synthetic review' });
    for (const suffix of ['', '/areas', '/routes', `/orders/${held.id}`, `/orders/${held.id}/recovery`])
      await denied(actor, '/admin/eligibility' + suffix, { action: 'hold' });
  }
  for (const suffix of ['/vehicles', '/checks', `/drivers/${pending.user.id}`]) await denied(finance, '/admin/eligibility' + suffix);
  assert.equal((await f.call(cancelPath, { token: dispatcher.token, body: {} })).status, 'cancelled');
  assert.equal((await f.call(reviewPath, { token: support.token, body: { note: 'Synthetic review' } })).ok, true);
  assert.ok((await f.call('/admin/eligibility/vehicles', { token: reviewer.token,
    body: { ...f.vehicleBody, plate: 'SYNTH-REVIEW', ...f.evidence } })).id);
  const order=await f.book();
  await f.call('/support/cases',{token:other.token,body:{orderId:order.id,category:'help',severity:'normal'},expect:403});
  await f.call('/support/cases',{token:f.customer.token,body:{orderId:999999999,category:'help',severity:'normal'},expect:404});
  const normal=await f.call('/support/cases',{token:f.customer.token,body:{category:'help',severity:'normal'}});
  const urgent=await f.call('/support/cases',{token:other.token,body:{category:'urgent',severity:'urgent'}});
  const secure=await f.call('/support/cases',{token:other.token,body:{category:'safety',severity:'safety'}});
  assert.deepEqual((await f.call('/support/cases',{token:f.customer.token})).map(x=>x.id),[normal.id]);
  assert.deepEqual((await f.call('/support/cases',{token:safety.token})).map(x=>x.id),[secure.id]);
  assert.equal((await f.call('/support/cases',{token:support.token})).length,3);
  assert.equal((await f.call(`/support/cases/${normal.id}/assign`,{token:support.token,body:{ownerId:support.user.id},expect:400})).error,'purpose_required');
  await f.call(`/support/cases/${secure.id}/assign`,{token:support.token,body:{ownerId:safety.user.id,purpose:'case assignment'},expect:403});
  await f.call(`/support/cases/${normal.id}/assign`,{token:safety.token,body:{ownerId:safety.user.id,purpose:'case assignment'},expect:403});
  await f.call(`/support/cases/${normal.id}/assign`,{token:support.token,body:{ownerId:support.user.id,purpose:'case assignment'}});
  await f.call(`/support/cases/${normal.id}/escalate`,{token:support.token,body:{reason:'requires review',purpose:'case escalation'}});
  assert.equal((await f.db.one("SELECT count(*) AS n FROM support_case_events WHERE case_id=? AND action='escalate'",normal.id)).n,1);
  assert.equal((await f.db.one("SELECT count(*) AS n FROM staff_actions WHERE target_id=? AND action='escalate'",String(normal.id))).n,1);
  await assert.rejects(f.db.run('DELETE FROM support_case_events WHERE case_id=?',normal.id));
  await assert.rejects(f.db.run('DELETE FROM staff_actions WHERE target_id=?',String(normal.id)));
  await f.call(`/support/cases/${normal.id}/resolve`,{token:support.token,body:{purpose:'case resolution'}});
  await f.call('/admin/approvals',{token:support.token,body:{subjectType:'refund',subjectId:'test',amountMinor:100,reason:'review requested'},expect:403});
  const request = {subjectType:'refund',subjectId:'test',amountMinor:100,reason:'review requested'};
  const ops = new Ops(f.db,fail);
  const before = await f.db.one('SELECT COUNT(*) AS n FROM financial_approvals');
  process.env.WIND_CONTROL_OWNER_ID = String(f.admin.user.id);
  try {
    await assert.rejects(ops.requestApproval(f.admin.user,request), { status:409, message:'second_approver_required' });
    assert.deepEqual(await f.db.one('SELECT COUNT(*) AS n FROM financial_approvals'), before);
  } finally { delete process.env.WIND_CONTROL_OWNER_ID; }
  const approval=await f.call('/admin/approvals',{token:finance.token,body:request});
  assert.equal((await f.call(`/admin/approvals/${approval.id}/decide`,{token:finance.token,body:{decision:'approved',purpose:'review decision'},expect:409})).error,'second_approver_required');
  assert.equal((await f.call(`/admin/approvals/${approval.id}/decide`,{token:f.admin.token,body:{decision:'approved',purpose:'review decision'}})).status,'approved');
  await f.call('/admin/staff-actions',{token:support.token,expect:403});
  assert.ok((await f.call('/admin/staff-actions',{token:f.admin.token})).length>=6);
  const ledger=new Ledger(f.db,fail); await ledger.importLegacy({...f.admin.user,status:'active'});
  await assert.rejects(ledger.importLegacy({...support.user,status:'active'}),e=>e.status===403);
  const payments=new Payments(f.db,fail,new FakePaymentsProvider());
  await assert.rejects(payments.refund({...support.user,status:'active'},'00000000-0000-0000-0000-000000000000',100,'test reason'),e=>e.status===403);
  await assert.rejects(payments.refund({...f.admin.user,status:'active'},'00000000-0000-0000-0000-000000000000',100,'test reason'),e=>e.status===404);
  await grant(support,null);
  assert.ok((await f.call('/admin/staff-actions',{token:support.token})).length>=6, 'role removal restores the legacy platform-admin fallback');
  // T24: two eligible second approvers race one decision — exactly one lands, the loser finds the row
  // no longer pending. The requester is barred by the self-approval guard either way.
  await grant(support, 'finance');
  const race = await f.call('/admin/approvals', { token: finance.token, body: { subjectType: 'cash_adjustment', subjectId: '7', amountMinor: 500, reason: 'Race fixture' } });
  const [approved, rejectedAgain] = await Promise.all([
    f.call(`/admin/approvals/${race.id}/decide`, { token: f.admin.token, body: { decision: 'approved', purpose: 'Race decision' } }).then(() => 'decided', e => e.message),
    f.call(`/admin/approvals/${race.id}/decide`, { token: support.token, body: { decision: 'rejected', purpose: 'Race decision' } }).then(() => 'decided', e => e.message),
  ]);
  assert.equal((approved === 'decided') !== (rejectedAgain === 'decided'), true, `exactly one decision lands: ${approved} / ${rejectedAgain}`);
  assert.ok(approved.includes('approval_decided') || rejectedAgain.includes('approval_decided'), `the loser names the single-outcome code: ${approved.slice(0, 60)} / ${rejectedAgain.slice(0, 60)}`);
  await grant(support, 'support');
  // A blocked account has no staff authority, whatever status the caller still holds, on a read or in a money transaction.
  const suspended = await f.account('admin'), actor = { ...suspended.user, status: 'active' };
  assert.equal((await staffActor(f.db, actor)).role, 'admin');
  await f.db.run("UPDATE users SET status='blocked' WHERE id=?", actor.id);
  assert.equal((await staffActor(f.db, actor)).role, '');
  for (const [name, attempt] of Object.entries({
    caseResolve: () => ops.resolve(actor, secure.id, { purpose: 'case resolution' }),
    grantRole: () => ops.grantRole(actor, support.user.id, { staffRole: 'finance', purpose: 'role assignment' }),
    requestApproval: () => ops.requestApproval(actor, request),
    decideApproval: () => ops.decideApproval(actor, race.id, { decision: 'approved', purpose: 'Race decision' }),
    importLegacy: () => ledger.importLegacy(actor),
    refund: () => payments.refund(actor, '00000000-0000-0000-0000-000000000000', 100, 'test reason'),
    remitCod: () => payments.remitCod(actor, order.id, { payoutRef: 'PO-1' }),
    resolveCod: () => payments.resolveCod(actor, order.id, { decision: 'returned', reason: 'Goods returned' }),
  })) await assert.rejects(attempt(), e => e.status === 403, `${name} refuses a blocked administrator`);
  // Inside the mutation the authority row is held, so a block or a role change waits for the money to settle.
  await assert.rejects(staffActor(f.db, f.admin.user, true), /requires a transaction/);
  const change = () => f.db.detached(() => f.db.one('SELECT id FROM users WHERE id=? FOR NO KEY UPDATE NOWAIT', f.admin.user.id));
  await f.db.scope(async () => {
    await f.db.exec('BEGIN');
    try {
      assert.equal((await staffActor(f.db, f.admin.user, true)).role, 'admin');
      await assert.rejects(change(), e => e.code === '55P03');
    } finally { await f.db.exec('ROLLBACK'); }
  });
  assert.ok(await change(), 'the row is free again after the transaction');
  assert.ok(urgent.id); console.log('WP15 ops: migration, scoping, audit, roles, approvals and finance checks passed');
} finally { await f.close(); }
