// Safety incident escalation, ownership, takeover, and reopen lifecycle (TRK-05, DRV-16, SUP-02).
// Additive module: keeps the frozen main.ts route inventory intact and stores the full incident
// timeline in security_events so no schema migration is required on SQLite or PostgreSQL.
import type { SQLInputValue } from 'node:sqlite';
import type { User } from '../../src/model.ts';
import type { Persistence, Row, WriteResult } from '../db/persistence.ts';

export const SAFETY_ACTIONS = [
  'SAFETY_REPORTED',
  'SAFETY_ACKNOWLEDGED',
  'SAFETY_TAKEOVER',
  'SAFETY_ESCALATED',
  'SAFETY_RESOLVED',
  'SAFETY_REOPENED',
] as const;

export type SafetyAction = (typeof SAFETY_ACTIONS)[number];
type Fail = (status: number, message: string) => never;
type Ctx = { user: User; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: Ctx) => Promise<unknown>) => unknown;

export type SafetyTimelineEntry = {
  action: SafetyAction;
  actorId: number | null;
  actorName: string | null;
  at: number;
  system?: true;
  reason?: string;
  channel?: string;
  previousOwnerId?: number | null;
  previousResolution?: string | null;
  fallbackIds?: number[];
};

export type SafetyIncidentState = {
  ownerId: number | null;
  ownerName: string | null;
  acknowledgedAt: number | null;
  escalatedAt: number | null;
  escalationCount: number;
  reopenedAt: number | null;
  reopenCount: number;
  timeline: SafetyTimelineEntry[];
};

type SafetyEventRow = {
  id: number;
  actor_id: number;
  actor_name?: string | null;
  order_id: number;
  action: string;
  detail: string;
  created_at: number;
};

export type SafetyDeps = {
  db: Persistence;
  one: (sql: string, ...args: SQLInputValue[]) => Promise<Row | undefined>;
  all: (sql: string, ...args: SQLInputValue[]) => Promise<Row[]>;
  run: (sql: string, ...args: SQLInputValue[]) => Promise<WriteResult>;
  fail: Fail;
  text: (value: unknown, max: number, required?: boolean) => string;
  needSupport: (user: User, lock?: boolean) => Promise<void>;
  adminIds: () => Promise<number[]>;
  staffIds: () => Promise<number[]>;
  alertUserId: () => Promise<number | null>;
  limitReminder: () => Promise<boolean>;
  invalidateProof: (order: Row) => Promise<void>;
  queuePush: (ids: number[], kind: 'safety', order: number, path?: string) => Promise<unknown>;
  wakeOrderLive: (orderId: number) => void;
  tx: <T>(work: () => Promise<T>) => Promise<T>;
};

const DAY = 24 * 3_600_000;
const REMIND_AFTER = 15 * 60_000;
const ACTION_LIST_SQL = SAFETY_ACTIONS.map(a => `'${a}'`).join(',');

const isPositiveInt = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

const positiveId = (value: unknown): number | null => {
  const id = Number(value);
  return isPositiveInt(id) ? id : null;
};

export function parseSafetyDetail(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function escalationTargets(adminIds: number[], staffIds: number[], alertUserId: number | null = null): number[] {
  return [...new Set([...adminIds, ...staffIds, alertUserId].filter(isPositiveInt))];
}

function emptyState(): SafetyIncidentState {
  return {
    ownerId: null,
    ownerName: null,
    acknowledgedAt: null,
    escalatedAt: null,
    escalationCount: 0,
    reopenedAt: null,
    reopenCount: 0,
    timeline: [],
  };
}

const nonEmptyText = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

const nullableId = (value: unknown): number | null | undefined =>
  value === null || Number.isSafeInteger(value) ? value as number | null : undefined;

const nullableText = (value: unknown): string | null | undefined =>
  value === null || typeof value === 'string' ? value : undefined;

const idList = (value: unknown): number[] | undefined =>
  Array.isArray(value) ? value.filter(isPositiveInt) : undefined;

function actorFields(row: SafetyEventRow, detail: Record<string, unknown>) {
  if (detail.system === true) return { actorId: null, actorName: null, system: true as const };
  return { actorId: Number(row.actor_id), actorName: row.actor_name ?? null };
}

function timelineEntry(row: SafetyEventRow, detail: Record<string, unknown>): SafetyTimelineEntry {
  const reason = nonEmptyText(detail.reason);
  const channel = nonEmptyText(detail.channel);
  const previousOwnerId = nullableId(detail.previousOwnerId);
  const previousResolution = nullableText(detail.previousResolution);
  const fallbackIds = idList(detail.fallbackIds);
  return {
    action: row.action as SafetyAction,
    ...actorFields(row, detail),
    at: Number(row.created_at),
    ...(reason !== undefined && { reason }),
    ...(channel !== undefined && { channel }),
    ...(previousOwnerId !== undefined && { previousOwnerId }),
    ...(previousResolution !== undefined && { previousResolution }),
    ...(fallbackIds !== undefined && { fallbackIds }),
  };
}

function applyStateEvent(state: SafetyIncidentState, row: SafetyEventRow, detail: Record<string, unknown>) {
  const at = Number(row.created_at);
  const actorId = Number(row.actor_id);
  const actorName = row.actor_name ?? null;
  if (row.action === 'SAFETY_ACKNOWLEDGED' || row.action === 'SAFETY_TAKEOVER') {
    state.ownerId = actorId;
    state.ownerName = actorName;
    state.acknowledgedAt = at;
  } else if (row.action === 'SAFETY_ESCALATED') {
    state.escalatedAt = at;
    state.escalationCount += 1;
  } else if (row.action === 'SAFETY_REOPENED') {
    state.reopenedAt = at;
    state.reopenCount += 1;
    state.ownerId = actorId;
    state.ownerName = actorName;
    state.acknowledgedAt = at;
  }
  state.timeline.push(timelineEntry(row, detail));
}

export function foldIncidentState(events: SafetyEventRow[], incidentId: number): SafetyIncidentState {
  const state = emptyState();
  for (const row of events) {
    const detail = parseSafetyDetail(row.detail);
    if (Number(detail.incident) !== incidentId) continue;
    applyStateEvent(state, row, detail);
  }
  return state;
}

export async function loadIncidentStates(
  all: SafetyDeps['all'],
  incidents: Array<{ id: number; orderId: number }>,
): Promise<Map<number, SafetyIncidentState>> {
  const result = new Map<number, SafetyIncidentState>();
  if (!incidents.length) return result;
  const orderIds = [...new Set(incidents.map(i => Number(i.orderId)))];
  const placeholders = orderIds.map(() => '?').join(',');
  const rows = await all(
    `SELECT se.id, se.actor_id, u.name actor_name, se.order_id, se.action, se.detail, se.created_at
     FROM security_events se JOIN users u ON u.id = se.actor_id
     WHERE se.order_id IN (${placeholders}) AND se.action IN (${ACTION_LIST_SQL})
     ORDER BY se.id ASC`,
    ...orderIds,
  ) as unknown as SafetyEventRow[];
  const byOrder = new Map<number, SafetyEventRow[]>();
  for (const row of rows) {
    const list = byOrder.get(Number(row.order_id)) ?? [];
    list.push(row);
    byOrder.set(Number(row.order_id), list);
  }
  for (const incident of incidents) {
    result.set(Number(incident.id), foldIncidentState(byOrder.get(Number(incident.orderId)) ?? [], Number(incident.id)));
  }
  return result;
}

export async function incidentOwner(all: SafetyDeps['all'], incident: { id: number; order_id: number }) {
  const states = await loadIncidentStates(all, [{ id: Number(incident.id), orderId: Number(incident.order_id) }]);
  const state = states.get(Number(incident.id)) ?? emptyState();
  return { ownerId: state.ownerId, ownerName: state.ownerName, acknowledgedAt: state.acknowledgedAt };
}

type EventPayload = { actorId: number; orderId: number; action: SafetyAction; detail: Record<string, unknown>; now: number };
export function recordSafetyEvent(run: SafetyDeps['run'], event: EventPayload) {
  return run(
    'INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    event.actorId, event.orderId, event.action, JSON.stringify(event.detail), event.now,
  );
}

const uniqueViolation = (error: unknown) => {
  const e = error as { code?: unknown; message?: unknown };
  return e?.code === '23505' || e?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(String(e.message));
};

type EscalateDeps = Pick<SafetyDeps, 'one' | 'all' | 'run' | 'adminIds' | 'staffIds' | 'alertUserId' | 'limitReminder' | 'queuePush' | 'tx'>;
function isEpisodeDue(createdAt: number, reopenedAt: number | null, now: number): boolean {
  const age = now - Math.max(createdAt, reopenedAt ?? 0);
  return age >= REMIND_AFTER && age <= DAY;
}

async function dueOpenIncidents(all: SafetyDeps['all'], now: number) {
  const open = await all(
    `SELECT id, order_id, reporter_id, created_at FROM safety_incidents WHERE status = 'open' ORDER BY id ASC`,
  );
  if (!open.length) return [];
  const states = await loadIncidentStates(all, open.map(r => ({ id: Number(r.id), orderId: Number(r.order_id) })));
  return open.filter(r => isEpisodeDue(Number(r.created_at), states.get(Number(r.id))?.reopenedAt ?? null, now));
}

export async function escalateOpenIncidents(deps: EscalateDeps, now = Date.now()): Promise<boolean> {
  if (!(await dueOpenIncidents(deps.all, now)).length) return false;
  return deps.tx(async () => {
    const due = await dueOpenIncidents(deps.all, now);
    if (!due.length || !await deps.limitReminder()) return false;
    const admins = await deps.adminIds();
    const staff = await deps.staffIds();
    const alertId = await deps.alertUserId();
    const fallbackIds = escalationTargets(admins, staff);
    for (const row of due) {
      // security_events.actor_id is NOT NULL FK to users(id); detail.system=true marks timer escalations as non-human.
      const actorId = admins[0] ?? staff[0] ?? Number(row.reporter_id);
      await recordSafetyEvent(deps.run, {
        actorId,
        orderId: Number(row.order_id),
        action: 'SAFETY_ESCALATED',
        detail: { incident: Number(row.id), system: true, reason: 'unanswered_timeout', channel: alertId ? 'push_and_alert' : 'fallback_operators', fallbackIds, escalatedAt: now },
        now,
      });
    }
    await deps.queuePush(fallbackIds, 'safety', 0, '/admin/orders');
    return true;
  });
}

async function lockOrder(deps: Pick<SafetyDeps, 'db' | 'one'>, orderId: number) {
  const suffix = deps.db.backend === 'postgres' ? ' FOR UPDATE' : '';
  return (await deps.one(`SELECT id, service, status, customer_id, driver_id FROM orders WHERE id = ?${suffix}`, orderId))!;
}

async function requireIncident(deps: Pick<SafetyDeps, 'one' | 'fail'>, rawId: string | undefined): Promise<Row> {
  const id = positiveId(rawId) ?? deps.fail(404, 'not_found');
  return (await deps.one('SELECT * FROM safety_incidents WHERE id = ?', id)) ?? deps.fail(404, 'not_found');
}

async function stateOf(deps: Pick<SafetyDeps, 'all'>, incident: Row): Promise<SafetyIncidentState> {
  const map = await loadIncidentStates(deps.all, [{ id: Number(incident.id), orderId: Number(incident.order_id) }]);
  return map.get(Number(incident.id)) ?? emptyState();
}

function parseTakeoverInput(deps: Pick<SafetyDeps, 'text' | 'fail'>, body: Row) {
  const reason = deps.text(body.reason, 500);
  if (reason.length < 5) deps.fail(400, 'invalid_input');
  const expectedOwnerId = body.expectedOwnerId === null ? null : positiveId(body.expectedOwnerId) ?? deps.fail(400, 'invalid_input');
  return { reason, expectedOwnerId };
}

function parseReopenReason(deps: Pick<SafetyDeps, 'text' | 'fail'>, body: Row): string {
  const reason = deps.text(body.reason, 500);
  if (reason.length < 5) deps.fail(400, 'invalid_input');
  return reason;
}

async function lockOpenIncident(deps: SafetyDeps, user: User, rawId: string | undefined, errCode: string) {
  await deps.needSupport(user, true);
  const initial = await requireIncident(deps, rawId);
  await lockOrder(deps, Number(initial.order_id));
  const fresh = await requireIncident(deps, rawId);
  if (fresh.status !== 'open') deps.fail(409, errCode);
  return fresh;
}

async function handleIncidentTimeline(deps: SafetyDeps, ctx: Ctx) {
  await deps.needSupport(ctx.user);
  const incident = await requireIncident(deps, ctx.params[0]);
  return { incidentId: Number(incident.id), orderId: Number(incident.order_id), status: incident.status, ...(await stateOf(deps, incident)) };
}

async function handleAcknowledgeIncident(deps: SafetyDeps, ctx: Ctx) {
  await deps.needSupport(ctx.user);
  await requireIncident(deps, ctx.params[0]);
  return deps.tx(async () => {
    const fresh = await lockOpenIncident(deps, ctx.user, ctx.params[0], 'cannot_acknowledge');
    const state = await stateOf(deps, fresh);
    if (state.ownerId === ctx.user.id) return { ok: true, incidentId: Number(fresh.id), ...state };
    if (state.ownerId !== null) deps.fail(409, 'incident_owned');
    const now = Date.now();
    await recordSafetyEvent(deps.run, {
      actorId: ctx.user.id,
      orderId: Number(fresh.order_id),
      action: 'SAFETY_ACKNOWLEDGED',
      detail: { incident: Number(fresh.id), acknowledgedAt: now },
      now,
    });
    return { ok: true, incidentId: Number(fresh.id), ...(await stateOf(deps, fresh)) };
  });
}

async function handleTakeoverIncident(deps: SafetyDeps, ctx: Ctx) {
  await deps.needSupport(ctx.user);
  const { reason, expectedOwnerId } = parseTakeoverInput(deps, ctx.body);
  await requireIncident(deps, ctx.params[0]);
  return deps.tx(async () => {
    const fresh = await lockOpenIncident(deps, ctx.user, ctx.params[0], 'cannot_takeover');
    const state = await stateOf(deps, fresh);
    if (state.ownerId !== expectedOwnerId) deps.fail(409, 'incident_owned');
    const now = Date.now();
    await recordSafetyEvent(deps.run, {
      actorId: ctx.user.id,
      orderId: Number(fresh.order_id),
      action: 'SAFETY_TAKEOVER',
      detail: { incident: Number(fresh.id), previousOwnerId: state.ownerId, reason, takenOverAt: now },
      now,
    });
    return { ok: true, incidentId: Number(fresh.id), ...(await stateOf(deps, fresh)) };
  });
}

async function handleEscalateIncident(deps: SafetyDeps, ctx: Ctx) {
  await deps.needSupport(ctx.user);
  const reason = deps.text(ctx.body.reason, 500, false) || 'operator_escalated';
  const channel = deps.text(ctx.body.channel, 64, false) || 'fallback_operators';
  await requireIncident(deps, ctx.params[0]);
  return deps.tx(async () => {
    const fresh = await lockOpenIncident(deps, ctx.user, ctx.params[0], 'cannot_escalate');
    const fallbackIds = escalationTargets(await deps.adminIds(), await deps.staffIds());
    const now = Date.now();
    await recordSafetyEvent(deps.run, {
      actorId: ctx.user.id,
      orderId: Number(fresh.order_id),
      action: 'SAFETY_ESCALATED',
      detail: { incident: Number(fresh.id), reason, channel, fallbackIds, escalatedAt: now },
      now,
    });
    await deps.queuePush(fallbackIds, 'safety', 0, '/admin/orders');
    return { ok: true, incidentId: Number(fresh.id), fallbackIds, escalatedAt: now, ...(await stateOf(deps, fresh)) };
  });
}

async function executeReopen(deps: SafetyDeps, ctx: Ctx, reason: string) {
  await deps.needSupport(ctx.user, true);
  const initial = await requireIncident(deps, ctx.params[0]);
  const order = await lockOrder(deps, Number(initial.order_id));
  const fresh = await requireIncident(deps, ctx.params[0]);
  if (fresh.status !== 'resolved') deps.fail(409, 'cannot_reopen');
  const competing = await deps.one(
    "SELECT id FROM safety_incidents WHERE order_id = ? AND reporter_id = ? AND status = 'open' AND id <> ?",
    fresh.order_id, fresh.reporter_id, fresh.id,
  );
  if (competing) deps.fail(409, 'already_open');
  const changed = await deps.run(
    "UPDATE safety_incidents SET status = 'open', resolution = NULL, resolved_by = NULL, resolved_at = NULL WHERE id = ? AND status = 'resolved'",
    fresh.id,
  );
  if (!changed.changes) deps.fail(409, 'cannot_reopen');
  await deps.invalidateProof(order);
  const now = Date.now();
  await recordSafetyEvent(deps.run, {
    actorId: ctx.user.id,
    orderId: Number(fresh.order_id),
    action: 'SAFETY_REOPENED',
    detail: { incident: Number(fresh.id), previousResolvedBy: fresh.resolved_by ?? null, previousResolution: fresh.resolution ?? null, reason, reopenedAt: now },
    now,
  });
  deps.wakeOrderLive(Number(fresh.order_id));
  await deps.queuePush(escalationTargets(await deps.adminIds(), await deps.staffIds()), 'safety', Number(fresh.order_id), '/admin/orders');
  return { ok: true, incidentId: Number(fresh.id), status: 'open', ...(await stateOf(deps, fresh)) };
}

async function handleReopenIncident(deps: SafetyDeps, ctx: Ctx) {
  await deps.needSupport(ctx.user);
  const reason = parseReopenReason(deps, ctx.body);
  await requireIncident(deps, ctx.params[0]);
  try {
    return await deps.tx(() => executeReopen(deps, ctx, reason));
  } catch (error) {
    if (uniqueViolation(error)) deps.fail(409, 'already_open');
    throw error;
  }
}

export function registerSafetyRoutes(route: Register, deps: SafetyDeps) {
  route('GET', '/api/admin/incidents/:id/timeline', ctx => handleIncidentTimeline(deps, ctx));
  route('POST', '/api/admin/incidents/:id/acknowledge', ctx => handleAcknowledgeIncident(deps, ctx));
  route('POST', '/api/admin/incidents/:id/takeover', ctx => handleTakeoverIncident(deps, ctx));
  route('POST', '/api/admin/incidents/:id/escalate', ctx => handleEscalateIncident(deps, ctx));
  route('POST', '/api/admin/incidents/:id/reopen', ctx => handleReopenIncident(deps, ctx));
}
