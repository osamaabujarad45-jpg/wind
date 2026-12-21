// P0-E (E49): 1-click runtime booking intake pause & safe resume without restarting the API or interrupting active custody.
// Reuses existing settings ('intakePaused') and security_events ('INTAKE_PAUSED' / 'INTAKE_RESUMED') — zero schema migration.
import type { Persistence, Row } from '../db/persistence.ts';
import { holdsPhoneNumber } from './phone-identity.ts';
import { needStaff, staffActor, staffRoleOf } from './ops.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;

export const INTAKE_SETTING_KEY = 'intakePaused';

export type IntakeState = {
  paused: boolean;
  changedAt: number | null;
  changedBy: number | null;
  reason: string | null;
  openSearching: number;
  activeCustody: number;
  openIncidents: number;
  canResume?: boolean;
};

type ControllerDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  run: (sql: string, ...args: any[]) => Promise<any>;
};

export class IntakeController {
  private readonly db: Persistence;
  private readonly one: ControllerDeps['one'];
  private readonly run: ControllerDeps['run'];
  private sqliteVersion: number | null = null;
  private sqlitePaused: boolean | null = null;

  constructor(deps: ControllerDeps) {
    this.db = deps.db;
    this.one = deps.one;
    this.run = deps.run;
  }

  invalidate() {
    this.sqliteVersion = null;
    this.sqlitePaused = null;
  }

  async isPaused(): Promise<boolean> {
    if (this.db.backend === 'sqlite') {
      const dv = Number((await this.one('PRAGMA data_version'))?.data_version ?? -1);
      if (this.sqlitePaused !== null && dv >= 0 && dv === this.sqliteVersion) return this.sqlitePaused;
      const row = await this.one('SELECT value FROM settings WHERE key = ?', INTAKE_SETTING_KEY);
      const paused = Number(row?.value ?? 0) === 1;
      this.sqliteVersion = dv;
      this.sqlitePaused = paused;
      return paused;
    }
    const row = await this.one('SELECT value FROM settings WHERE key = ?', INTAKE_SETTING_KEY);
    return Number(row?.value ?? 0) === 1;
  }

  async state(): Promise<IntakeState> {
    const paused = await this.isPaused();
    const last = await this.one(
      `SELECT actor_id, detail, created_at FROM security_events
        WHERE action IN ('INTAKE_PAUSED', 'INTAKE_RESUMED') ORDER BY id DESC LIMIT 1`,
    );
    let reason: string | null = null;
    if (last?.detail) {
      try {
        const parsed = typeof last.detail === 'string' ? JSON.parse(last.detail) : last.detail;
        if (parsed && typeof parsed.reason === 'string') reason = parsed.reason;
      } catch { /* ignore malformed historical detail */ }
    }
    const searching = await this.one("SELECT COUNT(*) AS n FROM orders WHERE status = 'searching'");
    const custody = await this.one(
      "SELECT COUNT(*) AS n FROM orders WHERE status IN ('assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning')",
    );
    const incidents = await this.one("SELECT COUNT(*) AS n FROM safety_incidents WHERE status = 'open'");
    return {
      paused,
      changedAt: last ? Number(last.created_at) : null,
      changedBy: last?.actor_id != null ? Number(last.actor_id) : null,
      reason,
      openSearching: Number(searching?.n ?? 0),
      activeCustody: Number(custody?.n ?? 0),
      openIncidents: Number(incidents?.n ?? 0),
    };
  }

  async setPaused(
    actor: Actor,
    action: 'pause' | 'resume',
    expectedPaused: boolean,
    reason: string,
    fail: Fail,
  ): Promise<IntakeState> {
    const nextPaused = action === 'pause';
    const now = Date.now();
    let canResume = false;
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.db.backend === 'postgres') await this.one("SELECT pg_advisory_xact_lock(hashtextextended('wind:intake',0))");
      const currentActor = await staffActor(this.db, actor, true);
      if (action === 'pause') needStaff(currentActor, fail, 'support', 'safety');
      else needStaff(currentActor, fail); // Resume requires platform_admin (owner) only.
      canResume = staffRoleOf(currentActor) === 'platform_admin';

      const row = await this.one('SELECT value FROM settings WHERE key = ?', INTAKE_SETTING_KEY);
      const currentPaused = Number(row?.value ?? 0) === 1;
      if (currentPaused !== expectedPaused || currentPaused === nextPaused) fail(409, 'intake_changed');

      await this.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        INTAKE_SETTING_KEY,
        nextPaused ? 1 : 0,
      );
      await this.run(
        `INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, ?, ?, ?)`,
        actor.id,
        nextPaused ? 'INTAKE_PAUSED' : 'INTAKE_RESUMED',
        JSON.stringify({ reason, previous: currentPaused, next: nextPaused }),
        now,
      );
      await this.db.exec('COMMIT');
    } catch (error) {
      await this.db.exec('ROLLBACK');
      throw error;
    }
    this.invalidate();
    return { ...(await this.state()), canResume };
  }
}

export function registerIntakeRoutes(
  route: Register,
  deps: { db: Persistence; intake: IntakeController; fail: Fail; need: (user: any, ...roles: any[]) => void },
): void {
  const { db, intake, fail, need } = deps;

  route('GET', '/api/admin/intake', async ({ user }) => {
    need(user, 'admin');
    const actor = await staffActor(db, user);
    needStaff(actor, fail, 'support', 'safety');
    return { ...(await intake.state()), canResume: staffRoleOf(actor) === 'platform_admin' };
  });

  route('POST', '/api/admin/intake', async ({ user, body }) => {
    need(user, 'admin');
    const action = body.action === 'pause' || body.action === 'resume' ? body.action : fail(400, 'invalid_input');
    if (typeof body.expectedPaused !== 'boolean') fail(400, 'invalid_input');
    if (typeof body.reason !== 'string') fail(400, 'reason_required');
    if (/[\x00-\x1f]/.test(body.reason)) fail(400, 'invalid_input');
    const reason = body.reason.trim();
    if (reason.length < 5 || reason.length > 300) fail(400, 'reason_required');
    if (holdsPhoneNumber(reason)) fail(400, 'invalid_input');
    return intake.setPaused(user, action, body.expectedPaused, reason, fail);
  });
}
