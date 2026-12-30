// The driver-side reasons a driver may not take an order. The driver accept and the admin assign both call this, so the
// two cannot drift. It returns the first reason code, or null, and writes nothing: the measured eligibility guard
// (which reserves capacity) is a separate call that each route makes inside its own transaction.
import type { Row } from '../db/persistence.ts';

export type RefusalDeps = {
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  enabledServices: string[];
  servesFor: (vehicle: unknown) => string[];
  canTake: (active: never[], service: never, next?: { shared?: boolean | number | null; option?: string | null }, vehicle?: never) => boolean;
  activeLoad: (driverId: number) => Promise<{ service: string; shared?: unknown; option?: unknown }[]>;
  guardCashCap: (driverId: number, price: number, rate: number, code?: string, orderId?: number, countRefusal?: boolean) => Promise<void>;
  // production self-service accounts also need the permanent approval a driver accept demands
  permanentApprovalRequired: boolean;
  // scheduled orders reach drivers this long before pickup (server/main.ts RELEASE_BEFORE)
  releaseBefore: number;
  modeRefusal?: (order: RefusalOrder, driverId: number) => Promise<string | null>;
  // P63.3: an enrolled captain's lapsed licence or vehicle papers (Eligibility.documentRefusal, read-only); null on SQLite
  documentRefusal?: (driverId: number) => Promise<string | null>;
};

/** The order fields the checks read. The admin passes its row; the driver accept passes its model with the same names. */
export type RefusalOrder = { id: number; service: string; price: number; scheduled_for?: number | null; shared?: boolean | null; option?: string | null };

/** The first reason this driver may not take this order (same codes everywhere), or null. */
export async function driverRefusal(deps: RefusalDeps, order: RefusalOrder, driver: Row, rate: number, advisory = false): Promise<string | null> {
  if (driver.role !== 'driver') return 'not_found';
  if (driver.status !== 'active') return driver.status === 'pending' ? 'pending_approval' : 'blocked';
  if (deps.permanentApprovalRequired && !driver.approved_at) return 'pending_approval';
  const lapsed = await deps.documentRefusal?.(Number(driver.id));
  if (lapsed) return lapsed;
  const modeRefusal = await deps.modeRefusal?.(order, Number(driver.id));
  if (modeRefusal) return modeRefusal;
  if (!deps.enabledServices.includes(order.service)) return 'service_unavailable';
  if (!deps.servesFor(driver.vehicle).includes(order.service)) return 'wrong_vehicle';
  if (order.scheduled_for != null && order.scheduled_for > Date.now() + deps.releaseBefore) return 'not_released_yet';
  if (await deps.one('SELECT 1 FROM order_releases WHERE order_id = ? AND driver_id = ?', order.id, driver.id)) return 'driver_released_order';
  const next = { shared: order.shared, option: order.option };
  const vehicle = (driver.vehicle ?? null) as never;
  if (order.service === 'ride' && !order.shared && !deps.canTake([], order.service as never, next, vehicle)) return 'wrong_vehicle';
  // RIDE-13: a shared ride fits beside parcels and other shared riders while the driver's vehicle has the seats.
  if (!deps.canTake((await deps.activeLoad(Number(driver.id))) as never, order.service as never, next, vehicle)) return 'vehicle_busy';
  try { await deps.guardCashCap(Number(driver.id), Number(order.price), rate, undefined, order.id, !advisory); } // a shop order adds its door cash
  catch (error) { if ((error as { status?: number }).status === 409) return (error as Error).message; throw error; }
  return null;
}
