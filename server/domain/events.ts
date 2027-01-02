import { createHash } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { nativeSuppression } from './native-push.ts';
import { SESSION_DAY_MS, SESSION_DAYS, SESSION_IDLE_DAYS } from './session-policy.ts';

export const subscriptionKey = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');
export const expoDestination = (userId: number, tokenHash: string) => `expon:${userId}:${tokenHash.slice(0, 16)}`;
async function collectNativeDestinations(db: Persistence, people: never, kind: string, destinations: Set<string>) {
  const nativeReady = Boolean((await db.one("SELECT to_regclass('native_push_tokens') AS tokens"))?.tokens);
  if (!nativeReady) return;
  const rows = await db.all('SELECT user_id,token_hash,prefs_json,disabled_at FROM native_push_tokens WHERE user_id = ANY(?::bigint[]) AND disabled_at IS NULL', people);
  for (const t of rows) {
    if (!nativeSuppression(t.prefs_json, kind, t.disabled_at)) {
      destinations.add(expoDestination(Number(t.user_id), t.token_hash as string));
    }
  }
}

type PushMeta = string | { path?: string; offerId?: string };
const pushMeta = (meta?: PushMeta) => (typeof meta === 'string' ? { path: meta || undefined } : meta);

/** Called before the enclosing PG commit; SQLite deliberately retains its legacy adapter. */
export async function enqueuePush(db: Persistence, ids: number[], kind: string, order: number, meta?: PushMeta): Promise<number> {
  if (!db.inTransaction) throw new Error('Durable push requires the mutation transaction');
  const current = order ? await db.one('SELECT status,version,assignment_epoch FROM orders WHERE id=?', order) : undefined;
  const event = await db.one('SELECT append_domain_event(?, ?, ?::jsonb) AS id', order || null, 'notification.requested',
    JSON.stringify({ kind, order, ...pushMeta(meta), aggregateVersion: current?.version,
      assignmentEpoch: current?.assignment_epoch, status: current?.status }));
  // One read per channel and one write, however many people: this runs inside the booking transaction.
  const people = [...new Set(ids)] as never; // pg takes the array as one parameter
  const destinations = new Set<string>();
  await collectNativeDestinations(db, people, kind, destinations);
  const now = Date.now();
  const createdFloor = now - SESSION_DAYS * SESSION_DAY_MS;
  const idleFloor = now - SESSION_IDLE_DAYS * SESSION_DAY_MS;
  for (const s of await db.all(
    `SELECT p.user_id,p.endpoint FROM push_subscriptions p WHERE p.user_id = ANY(?::bigint[])
      AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=p.user_id
        AND (p.auth_session_hash IS NULL OR s.token_hash=p.auth_session_hash)
        AND s.created_at>? AND COALESCE(s.last_seen_at,s.created_at)>?)`,
    people, createdFloor, idleFloor,
  ))
    destinations.add(`webpush:${Number(s.user_id)}:${subscriptionKey(s.endpoint)}`);
  if (destinations.size) await db.run('INSERT INTO outbox(event_id,destination) SELECT ?::uuid, d FROM unnest(?::text[]) AS d ON CONFLICT DO NOTHING',
    event!.id, [...destinations] as never);
  return destinations.size;
}
export function publicEvent(event: Row) {
  return { eventId: event.id, aggregateId: event.order_id, sequence: event.sequence,
    aggregateVersion: event.payload.aggregateVersion, assignmentEpoch: event.payload.assignmentEpoch,
    type: event.type, occurredAt: event.occurred_at, correlationId: event.correlation_id, schemaVersion: event.schema_version, payload: event.payload };
}

/** Capability claims must reflect the installed migration, including older isolated WP02 fixtures. */
export async function durableProtocolAvailable(db: Persistence) {
  if (db.backend !== 'postgres') return false;
  const tables = await db.one("SELECT to_regclass('schema_migrations') AS migrations, to_regclass('domain_events') AS events, to_regclass('outbox') AS outbox");
  return !!(tables?.migrations && tables.events && tables.outbox && await db.one('SELECT version FROM schema_migrations WHERE version=4'));
}
