// CON-07 / Ticket #42: pure subscription scope, expiry, and idempotency helpers shared across SQLite and PostgreSQL.
import { planForRole, type AccountMode, type Plan, type Role, type Service } from '../../src/model.ts';

/** Services whose pricing/commission benefits are covered by each subscription plan (CON-07). */
export const PLAN_COVERED_SERVICES: Record<Plan, readonly Service[]> = {
  plus: ['ride', 'parcel', 'freight'],
  pro: ['ride', 'parcel', 'freight'],
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when `plan` explicitly covers `service` (never cross-applies to shop or unknown services). */
export function planCoversService(plan: Plan | null | undefined, service: Service): boolean {
  if (!plan) return false;
  return PLAN_COVERED_SERVICES[plan]?.includes(service) ?? false;
}

/** Resolves the only plan eligible for a role and active account mode (null for admin/shop). */
export function resolveSubscriptionPlan(role: Role, accountMode?: AccountMode | null): Plan | null {
  if (accountMode === 'shop') return null;
  return planForRole[role] ?? null;
}

/** Returns the effective subscription status at `now`, treating `endsAt <= now` as expired. */
export function subscriptionRowStatus(status: string, endsAt: number | null | undefined, now: number): string {
  return status === 'active' && endsAt != null && Number(endsAt) <= now ? 'expired' : status;
}

/** Validates admin activation eligibility for a pending subscription row. */
export function subscriptionAdminEligibility(
  subPlan: string,
  target: { role: string; status: string },
  accountModes: boolean,
  captainGrant: boolean,
): boolean {
  if (!isActiveAccount(target.status)) return false;
  if (!accountModes) return subPlan === planForRole[target.role as Role];
  if (subPlan === 'plus') return target.role !== 'admin';
  if (subPlan === 'pro') return captainGrant;
  return false;
}

const isCanonicalUuid = (value: string) => UUID_PATTERN.test(value);
const isActiveAccount = (status: string) => status === 'active';

/** Parses an optional UUID idempotency key from request body (`requestId`) or header (`idempotency-key`). */
export function normalizeSubscriptionRequestId(
  bodyValue: unknown,
  headerValue: unknown,
): { ok: true; requestId: string | null } | { ok: false; error: 'invalid_request_id' } {
  const raw = bodyValue === undefined ? headerValue : bodyValue;
  if (raw == null || raw === '') return { ok: true, requestId: null };
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_request_id' };
  const trimmed = raw.trim();
  return isCanonicalUuid(trimmed)
    ? { ok: true, requestId: trimmed.toLowerCase() }
    : { ok: false, error: 'invalid_request_id' };
}

/** Decides whether an existing `(user_id, request_id)` row replays safely or conflicts. */
export function subscriptionIdempotentAction(
  existingPlan: string | null | undefined,
  requestedPlan: Plan,
): 'proceed' | 'replay' | 'conflict' {
  if (!existingPlan) return 'proceed';
  return existingPlan === requestedPlan ? 'replay' : 'conflict';
}

/** Recognizes unique-index violations on both PostgreSQL (`23505`) and SQLite. */
export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: unknown; message?: unknown };
  if (err.code === '23505' || err.code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  return typeof err.message === 'string' && /UNIQUE constraint failed/i.test(err.message);
}
