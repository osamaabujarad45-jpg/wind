// F11: when the phone ends Wind, or the captain opens another app, the customer's map stops and a closed app cannot say so.
// The server notices the silence and asks the captain once to open Wind.
import type { Persistence } from '../db/persistence.ts';

const MINUTE = 60_000;
/** Longer than a tunnel, a dead spot or one phone call. */
export const LOCATION_SILENT_MS = 5 * MINUTE;
/** An older silence is not news: the captain has been told, or is unreachable. */
const GIVE_UP_MS = 60 * MINUTE;
const since = 'MAX(COALESCE(o.assigned_at, 0), COALESCE(l.updated_at, 0))';

/** Runs each minute. The notice itself is the record that this silence was reported, so a restart repeats nothing. */
export async function remindSilentCaptains(db: Persistence, notify: (driverId: number, orderId: number, silentSince: number) => Promise<void>, now = Date.now()) {
  if (db.backend === 'postgres') return 0; // the notices live in the SQLite outbox, as in production
  // Only while the customer has a map to look at; a job booked ahead starts at its time. One notice per captain, however many parcels.
  const silent = await db.all(`SELECT o.driver_id, MIN(o.id) order_id, MAX(${since}) silent_since FROM orders o JOIN users u ON u.id = o.driver_id AND u.status = 'active'
    LEFT JOIN driver_locations l ON l.driver_id = o.driver_id
    WHERE o.status IN ('assigned', 'at_pickup', 'in_transit') AND (o.scheduled_for IS NULL OR o.scheduled_for <= ?)
      AND ${since} <= ? AND ${since} > ?
      AND (EXISTS (SELECT 1 FROM push_subscriptions w WHERE w.user_id = o.driver_id) OR EXISTS (SELECT 1 FROM native_push_tokens n WHERE n.user_id = o.driver_id AND n.disabled_at IS NULL))
      AND NOT EXISTS (SELECT 1 FROM push_outbox p WHERE p.user_id = o.driver_id AND p.kind = 'location_silent' AND p.occurred_at > ${since})
    GROUP BY o.driver_id LIMIT 50`, now, now - LOCATION_SILENT_MS, now - GIVE_UP_MS);
  for (const s of silent) await notify(Number(s.driver_id), Number(s.order_id), Number(s.silent_since));
  return silent.length;
}
