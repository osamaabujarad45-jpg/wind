import { randomUUID } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { privateAdminEnabled } from './owner-control.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string; staff_role?: string | null };
type Context = { user: Actor; body: Row; params: string[] };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;
const roles = ['dispatcher', 'driver_reviewer', 'support', 'safety', 'finance', 'platform_admin'];
const staffCaseQueries = new Map<string, string>([
  ['platform_admin', 'SELECT * FROM support_cases ORDER BY id DESC LIMIT 200'],
  ['support', 'SELECT * FROM support_cases ORDER BY id DESC LIMIT 200'],
  ['safety', "SELECT * FROM support_cases WHERE severity='safety' ORDER BY id DESC LIMIT 200"],
]);
export const staffRoleOf = (actor: Actor) => actor.staff_role ?? (actor.role === 'admin' ? 'platform_admin' : null);
export function needStaff(actor: Actor, fail: Fail, ...scopes: string[]) {
  const role = staffRoleOf(actor);
  if (actor.role !== 'admin' || (role !== 'platform_admin' && !scopes.includes(role ?? ''))) fail(403, 'forbidden');
}
/** Any live administrator, whatever their scope. */
export function needAdmin(actor: Actor, fail: Fail) { if (actor.role !== 'admin') fail(403, 'forbidden'); }
export async function opsAvailable(db: Persistence) {
  if (db.backend !== 'postgres') return false;
  const tables = await db.one("SELECT to_regclass('support_cases') AS cases, to_regclass('schema_migrations') AS migrations");
  return !!(tables?.cases && tables.migrations && await db.one('SELECT version FROM schema_migrations WHERE version=18'));
}
// The public user projection deliberately does not expose staff roles. Read current authority on each action. A blocked account
// has none, locked or not. A mutation passes `lock` inside its transaction, before it locks its target rows.
export async function staffActor(db: Persistence, actor: Actor, lock = false): Promise<Actor> {
  if (lock && !db.inTransaction) throw new Error('Locking staff authority requires a transaction');
  const none = { ...actor, role: '', staff_role: null };
  // Read the grant independently of the optional operations tables. PostgreSQL revisions before
  // staff roles have no such field and retain their legacy platform-admin grant.
  const scope = db.backend === 'postgres' ? ",to_jsonb(users)->>'staff_role' AS staff_role" : '';
  // Freeze the role through the write while allowing audit foreign keys to reference this staff row.
  const row = await db.one(`SELECT role,status${scope} FROM users WHERE id=?${lock && db.backend === 'postgres' ? ' FOR SHARE' : ''}`, actor.id);
  return row && row.status === 'active'
    ? { ...actor, role: row.role, status: row.status, staff_role: row.staff_role }
    : none;
}
/** PostgreSQL: pins an administrator's own row before an order row locks. The handler still decides what they may do. */
export const lockStaffRow = (db: Persistence, id: number) => db.one("SELECT id FROM users WHERE id=? AND role='admin' FOR SHARE", id);

type StaffRead = { user: Actor; fail: Fail; duties: string[] | null; snapshot?: boolean };

export async function withLockedStaffRead<T>(db: Persistence, { user, fail, duties, snapshot }: StaffRead, read: () => Promise<T>) {
  const lock = db.backend === 'postgres';
  const authorized = async () => {
    const actor = await staffActor(db, user, lock);
    if (duties === null) needAdmin(actor, fail);
    else needStaff(actor, fail, ...duties);
    return read();
  };
  if (db.inTransaction) return authorized();
  return db.transaction(async () => {
    // PostgreSQL rejects SELECT ... FOR SHARE inside READ ONLY transactions (SQLSTATE 25006),
    // so snapshot staff reads keep REPEATABLE READ without READ ONLY and retry on 40001.
    if (lock && snapshot) await db.run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    return authorized();
  }, { commandId: randomUUID(), replaySafe: lock && snapshot });
}

export class Ops {
  private db: Persistence;
  private fail: Fail;
  constructor(db: Persistence, fail: Fail) { this.db = db; this.fail = fail; }
  private async gate() { if (!(await opsAvailable(this.db))) this.fail(409, 'ops_unavailable'); }
  private async tx<T>(work: () => Promise<T>): Promise<T> { return this.db.scope(async () => { if (this.db.inTransaction) return work(); await this.db.exec('BEGIN'); try { const value = await work(); await this.db.exec('COMMIT'); return value; } catch (e) { if (this.db.inTransaction) await this.db.exec('ROLLBACK'); throw e; } }); }
  private purpose(value: unknown) { if (typeof value !== 'string' || value.trim().length < 3) this.fail(400, 'purpose_required'); return (value as string).trim(); }
  private id(value: unknown) { const id = Number(value); if (!Number.isSafeInteger(id) || id < 1) this.fail(400, 'invalid_input'); return id; }
  private async audit(actor: Actor, action: string, type: string, id: number, purpose: string) { await this.db.run('INSERT INTO staff_actions(actor_id,action,target_type,target_id,purpose,created_at) VALUES(?,?,?,?,?,?)', actor.id, action, type, String(id), purpose, Date.now()); }
  private async event(id: number, action: string, actor: Actor, note: string | null) { await this.db.run('INSERT INTO support_case_events(case_id,action,actor_id,note,created_at) VALUES(?,?,?,?,?)', id, action, actor.id, note, Date.now()); }
  async createCase(actor: Actor, body: Row) {
    await this.gate();
    if (typeof body.category !== 'string' || !body.category.trim() || !['normal','urgent','safety'].includes(body.severity)) this.fail(400, 'invalid_input');
    return this.tx(async () => {
      let orderId = null;
      if (body.orderId != null) { orderId = this.id(body.orderId); const order = await this.db.one('SELECT customer_id,driver_id FROM orders WHERE id=?', orderId) ?? this.fail(404, 'not_found'); if (actor.role !== 'admin' && actor.id !== order.customer_id && actor.id !== order.driver_id) this.fail(403, 'forbidden'); }
      const now = Date.now(); const row = (await this.db.one("INSERT INTO support_cases(order_id,reporter_id,category,severity,status,created_at,updated_at) VALUES(?,?,?,?,'open',?,?) RETURNING *", orderId, actor.id, body.category.trim(), body.severity, now, now))!;
      await this.event(row.id, 'created', actor, null); return row;
    });
  }
  private readTx<T>(read: () => Promise<T>): Promise<T> {
    return this.db.inTransaction ? read() : this.db.transaction(read, { commandId: randomUUID() });
  }
  private readCaseActor(id: number) {
    const lock = this.db.backend === 'postgres';
    const scope = lock ? ",to_jsonb(users)->>'staff_role' AS staff_role" : '';
    return this.db.one(`SELECT role,status${scope} FROM users WHERE id=?${lock ? ' FOR SHARE' : ''}`, id);
  }
  async listCases(actor: Actor) {
    return this.readTx(async () => {
      await this.gate();
      const row = await this.readCaseActor(actor.id);
      if (!row || row.status === 'blocked') this.fail(403, 'forbidden');
      if (row.role !== 'admin') return this.db.all('SELECT * FROM support_cases WHERE reporter_id=? ORDER BY id DESC LIMIT 200', actor.id);
      if (row.status !== 'active') this.fail(403, 'forbidden');
      const sql = staffCaseQueries.get(staffRoleOf({ ...actor, role: row.role, status: row.status, staff_role: row.staff_role }) ?? '');
      return sql ? this.db.all(sql) : this.fail(403, 'forbidden');
    });
  }
  private async mutate(actor: Actor, caseId: number, body: Row, action: 'assign' | 'escalate' | 'resolve') {
    await this.gate(); actor = await staffActor(this.db, actor); needStaff(actor, this.fail, 'support', 'safety'); const purpose = this.purpose(body.purpose); caseId = this.id(caseId);
    return this.tx(async () => {
      actor = await staffActor(this.db, actor, true); needStaff(actor, this.fail, 'support', 'safety');
      const row = await this.db.one('SELECT * FROM support_cases WHERE id=? FOR UPDATE', caseId) ?? this.fail(404, 'not_found');
      if (row.severity === 'safety' && !['safety','platform_admin'].includes(staffRoleOf(actor) ?? '')) this.fail(403, 'forbidden');
      if (staffRoleOf(actor) === 'safety' && row.severity !== 'safety') this.fail(403, 'forbidden');
      if (['resolved','closed'].includes(row.status)) this.fail(409, 'case_closed');
      const now = Date.now(); let note: string | null = null;
      if (action === 'assign') { const owner = this.id(body.ownerId); const target = await this.db.one('SELECT role,staff_role FROM users WHERE id=?', owner) ?? this.fail(404, 'not_found'); if (target.role !== 'admin' || !['support','safety','platform_admin'].includes(staffRoleOf(target as Actor) ?? '') || (row.severity === 'safety' && !['safety','platform_admin'].includes(staffRoleOf(target as Actor) ?? ''))) this.fail(400, 'invalid_owner'); await this.db.run("UPDATE support_cases SET owner_id=?,status='assigned',updated_at=? WHERE id=?", owner, now, caseId); }
      if (action === 'escalate') { if (typeof body.reason !== 'string' || body.reason.trim().length < 5) this.fail(400, 'invalid_reason'); note = body.reason.trim(); await this.db.run("UPDATE support_cases SET escalation_reason=?,status='escalated',updated_at=? WHERE id=?", note, now, caseId); }
      if (action === 'resolve') await this.db.run("UPDATE support_cases SET status='resolved',resolved_at=?,updated_at=? WHERE id=?", now, now, caseId);
      await this.event(caseId, action, actor, note); await this.audit(actor, action, 'support_case', caseId, purpose); return (await this.db.one('SELECT * FROM support_cases WHERE id=?', caseId))!;
    });
  }
  assign(actor: Actor, id: number, body: Row) { return this.mutate(actor, id, body, 'assign'); }
  escalate(actor: Actor, id: number, body: Row) { return this.mutate(actor, id, body, 'escalate'); }
  resolve(actor: Actor, id: number, body: Row) { return this.mutate(actor, id, body, 'resolve'); }
  async grantRole(actor: Actor, targetId: number, body: Row) {
    await this.gate(); actor = await staffActor(this.db, actor); needStaff(actor, this.fail); const purpose = this.purpose(body.purpose); targetId = this.id(targetId);
    if (body.staffRole !== null && !roles.includes(body.staffRole)) this.fail(400, 'invalid_input');
    return this.tx(async () => {
      // Lock the shared set first, in one order: target-first locks deadlock on mutual demotions. NO KEY: a role is not a key,
      // so a support reply holding its staff row may still pin (KEY SHARE) a conversation owner this grant already locked.
      const admins = await this.db.all("SELECT id FROM users WHERE role='admin' AND status='active' AND COALESCE(staff_role,'platform_admin')='platform_admin' ORDER BY id FOR NO KEY UPDATE");
      actor = await staffActor(this.db, actor, true); needStaff(actor, this.fail);
      const target = await this.db.one('SELECT id,role,staff_role,status FROM users WHERE id=? FOR NO KEY UPDATE', targetId) ?? this.fail(404, 'not_found');
      if (target.role !== 'admin') this.fail(400, 'invalid_target');
      const hasOtherAdmin = admins.some(admin => admin.id !== targetId);
      if (!hasOtherAdmin && removesActivePlatformAdmin(target as Actor, body.staffRole)) this.fail(409, 'last_platform_admin');
      await this.db.run('UPDATE users SET staff_role=? WHERE id=?', body.staffRole, targetId); await this.audit(actor, 'grant_role', 'user', targetId, purpose); return { id: targetId, staffRole: body.staffRole };
    });
  }
  async requestApproval(actor: Actor, body: Row) {
    await this.gate(); actor = await staffActor(this.db, actor); needStaff(actor, this.fail, 'finance');
    if (privateAdminEnabled()) this.fail(409, 'second_approver_required');
    if (typeof body.subjectType !== 'string' || !body.subjectType.trim() || typeof body.subjectId !== 'string' || !body.subjectId.trim() || !Number.isSafeInteger(body.amountMinor) || body.amountMinor <= 0 || typeof body.reason !== 'string' || body.reason.trim().length < 3) this.fail(400, 'invalid_input');
    return this.tx(async () => { actor = await staffActor(this.db, actor, true); needStaff(actor, this.fail, 'finance'); const row = (await this.db.one("INSERT INTO financial_approvals(subject_type,subject_id,amount_minor,requested_by,status,reason,created_at) VALUES(?,?,?,?,'pending',?,?) RETURNING *", body.subjectType.trim(), body.subjectId.trim(), body.amountMinor, actor.id, body.reason.trim(), Date.now()))!; await this.audit(actor, 'request_approval', 'financial_approval', row.id, body.reason.trim()); return row; });
  }
  async decideApproval(actor: Actor, id: number, body: Row) {
    await this.gate(); actor = await staffActor(this.db, actor); needStaff(actor, this.fail, 'finance'); const purpose = this.purpose(body.purpose); id = this.id(id);
    if (!['approved','rejected'].includes(body.decision)) this.fail(400, 'invalid_input');
    return this.tx(async () => { actor = await staffActor(this.db, actor, true); needStaff(actor, this.fail, 'finance'); const row = await this.db.one('SELECT * FROM financial_approvals WHERE id=? FOR UPDATE', id) ?? this.fail(404, 'not_found'); if (row.requested_by === actor.id) this.fail(409, 'second_approver_required'); if (row.status !== 'pending') this.fail(409, 'approval_decided'); const updated = (await this.db.one('UPDATE financial_approvals SET status=?,decided_by=?,decided_at=? WHERE id=? RETURNING *', body.decision, actor.id, Date.now(), id))!; await this.audit(actor, 'decide_approval', 'financial_approval', id, purpose); return updated; });
  }
  async listStaffActions(actor: Actor) {
    return this.readTx(async () => {
      await this.gate();
      actor = await staffActor(this.db, actor, this.db.backend === 'postgres');
      needStaff(actor, this.fail);
      return this.db.all('SELECT * FROM staff_actions ORDER BY id DESC LIMIT 200');
    });
  }
}
function removesActivePlatformAdmin(target: Actor, role: string | null) {
  if ([null, 'platform_admin'].includes(role)) return false;
  return target.status === 'active' && staffRoleOf(target) === 'platform_admin';
}

export function registerOpsRoutes(route: Register, service: Ops) {
  route('POST', '/api/support/cases', ctx => service.createCase(ctx.user, ctx.body));
  route('GET', '/api/support/cases', ctx => service.listCases(ctx.user));
  route('POST', '/api/support/cases/:id/assign', ctx => service.assign(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/support/cases/:id/escalate', ctx => service.escalate(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/support/cases/:id/resolve', ctx => service.resolve(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/admin/staff/:id/role', ctx => service.grantRole(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/admin/approvals', ctx => service.requestApproval(ctx.user, ctx.body));
  route('POST', '/api/admin/approvals/:id/decide', ctx => service.decideApproval(ctx.user, Number(ctx.params[0]), ctx.body));
  route('GET', '/api/admin/staff-actions', ctx => service.listStaffActions(ctx.user));
}
