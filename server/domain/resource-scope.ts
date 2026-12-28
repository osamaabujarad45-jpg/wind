import { createHash } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { openToDriver } from './eligibility.ts';
import { needStaff, staffActor } from './ops.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string; vehicle?: string | null };
type Context = { user: Actor; body: Row; params: string[] };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;

export const DECLARED_ITEM_MAX = 200;
export const DECLARED_DIM_MAX_MM = 100_000;
export const DECLARED_MASS_MAX_GRAMS = 1_000_000_000;
const MAX_TIME = 9_007_199_254_740_991;
const SCOPE_FIELDS = ['itemCount', 'lengthMm', 'widthMm', 'heightMm', 'massGrams', 'volumeCm3', 'declaredValueMinor',
  'equipment', 'crewCount', 'loadingAfter', 'loadingBefore', 'accessConstraints',
  'pickupPromisedAfter', 'pickupPromisedBefore', 'dropoffPromisedBefore', 'sourceRef'];
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value as Row).sort().map(k => [k, canonical((value as Row)[k])])) : value;

export type DeclaredScopeInput = {
  itemCount: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null;
  massGrams: number | null; volumeCm3: number | null; declaredValueMinor: number | null;
  equipment: string[]; crewCount: number | null; loadingAfter: number | null; loadingBefore: number | null;
  accessConstraints: string[]; pickupPromisedAfter: number | null; pickupPromisedBefore: number | null;
  dropoffPromisedBefore: number | null; sourceRef: string | null;
};

export async function scopeAvailable(db: Persistence): Promise<boolean> {
  if (db.backend !== 'postgres') return false;
  // Request-scoped: list endpoints call this once per row, and the answer cannot change mid-request.
  return db.memo('scopeAvailable', async () => {
    const tables = await db.one("SELECT to_regclass('order_declared_scope') AS scope, to_regclass('custody_records') AS custody, to_regclass('schema_migrations') AS migrations");
    return !!(tables?.scope && tables.custody && tables.migrations && await db.one('SELECT version FROM schema_migrations WHERE version=15'));
  });
}

/** The declared row for an order, or null when migration 15 has not run. */
const declaredScopeTablePresent = new WeakMap<Persistence, boolean>();
export async function declaredScopeRow(db: Persistence, orderId: number): Promise<Row | null> {
  if (db.backend !== 'postgres') return null;
  if (!declaredScopeTablePresent.get(db)) {
    if (!(await db.one("SELECT to_regclass('order_declared_scope') AS t"))?.t) return null;
    declaredScopeTablePresent.set(db, true);
  }
  return (await db.one('SELECT * FROM order_declared_scope WHERE order_id=?', orderId)) ?? null;
}

function intField(fail: Fail, value: unknown, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) fail(400, 'invalid_input');
  return value as number;
}
function optInt(fail: Fail, value: unknown, min: number, max: number): number | null {
  return value === undefined || value === null ? null : intField(fail, value, min, max);
}
function tokenList(fail: Fail, value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 30 || value.some(x => typeof x !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(x))) fail(400, 'invalid_input');
  return [...new Set(value as string[])].sort();
}

/**
 * Validate a customer-declared scope. Declared data is a contract, never a
 * measurement: nothing here invents dimensions for an order that has none.
 * Volume is the summed per-piece bounding volume, exactly as WP05 computes
 * measured cm3; a supplied volume that disagrees is rejected, not trusted.
 */
export function validateDeclaredScope(service: string, raw: unknown, fail: Fail): DeclaredScopeInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'invalid_input');
  const body = raw as Row;
  if (Object.keys(body).some(k => !SCOPE_FIELDS.includes(k))) fail(400, 'invalid_input');
  if (service !== 'parcel' && service !== 'freight') fail(400, 'invalid_input');
  const itemCount = optInt(fail, body.itemCount, 1, DECLARED_ITEM_MAX);
  const dims = [body.lengthMm, body.widthMm, body.heightMm];
  const dimsGiven = dims.filter(v => v !== undefined && v !== null).length;
  if (dimsGiven !== 0 && dimsGiven !== 3) fail(400, 'invalid_input');
  const lengthMm = optInt(fail, body.lengthMm, 1, DECLARED_DIM_MAX_MM);
  const widthMm = optInt(fail, body.widthMm, 1, DECLARED_DIM_MAX_MM);
  const heightMm = optInt(fail, body.heightMm, 1, DECLARED_DIM_MAX_MM);
  const massGrams = optInt(fail, body.massGrams, 1, DECLARED_MASS_MAX_GRAMS);
  const declaredValueMinor = optInt(fail, body.declaredValueMinor, 0, MAX_TIME);
  const equipment = tokenList(fail, body.equipment);
  const accessConstraints = tokenList(fail, body.accessConstraints);
  const crewCount = optInt(fail, body.crewCount, 1, 20);
  const loadingAfter = optInt(fail, body.loadingAfter, 0, MAX_TIME);
  const loadingBefore = optInt(fail, body.loadingBefore, 0, MAX_TIME);
  const pickupPromisedAfter = optInt(fail, body.pickupPromisedAfter, 0, MAX_TIME);
  const pickupPromisedBefore = optInt(fail, body.pickupPromisedBefore, 0, MAX_TIME);
  const dropoffPromisedBefore = optInt(fail, body.dropoffPromisedBefore, 0, MAX_TIME);
  if (loadingAfter !== null && loadingBefore !== null && loadingBefore < loadingAfter) fail(400, 'invalid_input');
  if (pickupPromisedAfter !== null && pickupPromisedBefore !== null && pickupPromisedBefore < pickupPromisedAfter) fail(400, 'invalid_input');
  if (pickupPromisedBefore !== null && dropoffPromisedBefore !== null && dropoffPromisedBefore < pickupPromisedBefore) fail(400, 'invalid_input');
  let volumeCm3: number | null = null;
  if (lengthMm !== null && widthMm !== null && heightMm !== null) {
    const perPiece = Math.ceil(lengthMm * widthMm * heightMm / 1000);
    volumeCm3 = perPiece * (itemCount ?? 1);
    if (!Number.isSafeInteger(volumeCm3) || volumeCm3 < 1 || volumeCm3 > DECLARED_MASS_MAX_GRAMS) fail(400, 'invalid_input');
    if (body.volumeCm3 !== undefined && body.volumeCm3 !== null && body.volumeCm3 !== volumeCm3) fail(400, 'invalid_input');
  } else if (body.volumeCm3 !== undefined && body.volumeCm3 !== null) {
    volumeCm3 = intField(fail, body.volumeCm3, 1, DECLARED_MASS_MAX_GRAMS);
  }
  let sourceRef: string | null = null;
  if (body.sourceRef !== undefined && body.sourceRef !== null) {
    if (typeof body.sourceRef !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,159}$/.test(body.sourceRef)) fail(400, 'invalid_input');
    sourceRef = body.sourceRef;
  }
  if (service === 'parcel') {
    if (itemCount === null || lengthMm === null || massGrams === null || declaredValueMinor === null) fail(400, 'invalid_input');
    if (crewCount !== null || loadingAfter !== null || loadingBefore !== null || accessConstraints.length) fail(400, 'invalid_input');
  } else {
    if (crewCount === null || loadingAfter === null || loadingBefore === null) fail(400, 'invalid_input');
  }
  return { itemCount, lengthMm, widthMm, heightMm, massGrams, volumeCm3, declaredValueMinor, equipment,
    crewCount, loadingAfter, loadingBefore, accessConstraints, pickupPromisedAfter, pickupPromisedBefore, dropoffPromisedBefore, sourceRef };
}

export const scopePayloadHash = (input: DeclaredScopeInput) => sha256(JSON.stringify(canonical({ ...input, sourceRef: undefined })));

export function serializeScope(row: Row): Row {
  const list = (value: unknown): string[] => Array.isArray(value) ? value as string[]
    : typeof value === 'string' ? JSON.parse(value) as string[] : [];
  const num = (value: unknown) => value === null || value === undefined ? null : Number(value);
  return { orderId: Number(row.order_id), service: row.service, revision: Number(row.revision),
    itemCount: num(row.item_count), lengthMm: num(row.length_mm), widthMm: num(row.width_mm), heightMm: num(row.height_mm),
    massGrams: num(row.mass_grams), volumeCm3: num(row.volume_cm3), declaredValueMinor: num(row.declared_value_minor),
    equipment: list(row.equipment), crewCount: num(row.crew_count), loadingAfter: num(row.loading_after), loadingBefore: num(row.loading_before),
    accessConstraints: list(row.access_constraints), pickupPromisedAfter: num(row.pickup_promised_after),
    pickupPromisedBefore: num(row.pickup_promised_before), dropoffPromisedBefore: num(row.dropoff_promised_before),
    sourceRef: row.source_ref ?? null, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at) };
}

/** Insert or revise the declared scope inside the caller's transaction. The
 * source_ref unique index is the atomic claim: a concurrent replay that loses
 * the insert race re-reads the winner instead of duplicating the scope. */
export async function saveDeclaredScope(db: Persistence, fail: Fail, orderId: number, service: string, input: DeclaredScopeInput): Promise<Row> {
  const hash = scopePayloadHash(input);
  if (input.sourceRef) {
    const prior = await db.one('SELECT * FROM order_declared_scope WHERE source_ref=?', input.sourceRef);
    if (prior) {
      if (Number(prior.order_id) !== orderId || prior.payload_hash !== hash) fail(409, 'idempotency_conflict');
      return prior;
    }
  }
  const now = Date.now();
  try {
    return await insertDeclaredScope(db, orderId, service, input, hash, now);
  } catch (error) {
    if (input.sourceRef && (error as { code?: string }).code === '23505') {
      const winner = await db.one('SELECT * FROM order_declared_scope WHERE source_ref=?', input.sourceRef);
      if (winner && Number(winner.order_id) === orderId && winner.payload_hash === hash) return winner;
      fail(409, 'idempotency_conflict');
    }
    throw error;
  }
}

async function insertDeclaredScope(db: Persistence, orderId: number, service: string, input: DeclaredScopeInput, hash: string, now: number): Promise<Row> {
  const row = await db.one(`INSERT INTO order_declared_scope(order_id,service,item_count,length_mm,width_mm,height_mm,mass_grams,volume_cm3,
      declared_value_minor,equipment,crew_count,loading_after,loading_before,access_constraints,
      pickup_promised_after,pickup_promised_before,dropoff_promised_before,source_ref,payload_hash,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?::jsonb,?,?,?,?::jsonb,?,?,?,?,?,?,?)
    ON CONFLICT(order_id) DO UPDATE SET service=excluded.service,item_count=excluded.item_count,length_mm=excluded.length_mm,
      width_mm=excluded.width_mm,height_mm=excluded.height_mm,mass_grams=excluded.mass_grams,volume_cm3=excluded.volume_cm3,
      declared_value_minor=excluded.declared_value_minor,equipment=excluded.equipment,crew_count=excluded.crew_count,
      loading_after=excluded.loading_after,loading_before=excluded.loading_before,access_constraints=excluded.access_constraints,
      pickup_promised_after=excluded.pickup_promised_after,pickup_promised_before=excluded.pickup_promised_before,
      dropoff_promised_before=excluded.dropoff_promised_before,source_ref=excluded.source_ref,payload_hash=excluded.payload_hash,
      updated_at=excluded.updated_at,revision=order_declared_scope.revision+1 RETURNING *`,
    orderId, service, input.itemCount, input.lengthMm, input.widthMm, input.heightMm, input.massGrams, input.volumeCm3,
    input.declaredValueMinor, JSON.stringify(input.equipment), input.crewCount, input.loadingAfter, input.loadingBefore,
    JSON.stringify(input.accessConstraints), input.pickupPromisedAfter, input.pickupPromisedBefore, input.dropoffPromisedBefore,
    input.sourceRef, hash, now, now);
  return row!;
}

export async function custodyFor(db: Persistence, orderId: number): Promise<Row[]> {
  if (!(await scopeAvailable(db))) return [];
  const rows = await db.all('SELECT * FROM custody_records WHERE order_id=? ORDER BY id', orderId);
  return rows.map(r => ({ id: Number(r.id), orderId: Number(r.order_id), kind: r.kind, actorId: Number(r.actor_id), actorRole: r.actor_role, createdAt: Number(r.created_at) }));
}

/** What a driver still browsing needs to judge the load: the insured value and the
 *  merchant reference belong to the parties on the order, and custody starts with
 *  the assignment. */
function preassignmentScope(row: Row): Row {
  return { ...serializeScope(row), declaredValueMinor: null, sourceRef: null };
}

type ActualLoad = { itemCount: number; massGrams: number; lengthMm: number; widthMm: number; heightMm: number };
/** A declared certificate as admission reserves it (Eligibility.guard and the wp05 assignment trigger). */
type CertifiedLoad = ActualLoad & { cm3: number; seats: number; equipment: string[]; hasDims: boolean };
const ACTIVE = "('assigned','at_pickup','in_transit','on_hold','returning')";
const tokens = (value: unknown): string[] => Array.isArray(value) ? value as string[]
  : typeof value === 'string' ? JSON.parse(value) as string[] : [];

function certifiedLoad(service: string, input: DeclaredScopeInput): CertifiedLoad {
  return { itemCount: input.itemCount ?? 1, massGrams: input.massGrams ?? 0, lengthMm: input.lengthMm ?? 0,
    widthMm: input.widthMm ?? 0, heightMm: input.heightMm ?? 0, cm3: input.volumeCm3 ?? 0,
    seats: service === 'freight' ? input.crewCount ?? 1 : 0, hasDims: input.lengthMm !== null,
    // Freight access constraints are enforced as equipment needs, exactly as at acceptance.
    equipment: [...new Set([...input.equipment, ...input.accessConstraints])].sort() };
}

export class ResourceScope {
  private db: Persistence;
  private fail: Fail;
  private wakeOrderLive?: (orderId: number) => void;
  constructor(db: Persistence, fail: Fail, wakeOrderLive?: (orderId: number) => void) {
    this.db = db; this.fail = fail; this.wakeOrderLive = wakeOrderLive;
  }
  private async requireAvailable() { if (!(await scopeAvailable(this.db))) this.fail(409, 'scope_unavailable'); }
  async summary(orderId: number, viewer: Actor, order: Row): Promise<Row | null> {
    const row = await declaredScopeRow(this.db, orderId);
    if (!row) return null;
    const party = viewer.role === 'admin' || viewer.id === Number(order.customer_id) || viewer.id === Number(order.driver_id);
    if (party) return serializeScope(row);
    return (await openToDriver(this.db, viewer, order)) ? preassignmentScope(row) : null;
  }
  private async orderFor(orderId: number): Promise<Row> {
    return (await this.db.one('SELECT * FROM orders WHERE id=? FOR UPDATE', orderId)) ?? this.fail(404, 'not_found');
  }
  private participant(order: Row, actor: Actor) {
    if (actor.role !== 'admin' && actor.id !== Number(order.customer_id) && actor.id !== Number(order.driver_id)) this.fail(404, 'not_found');
  }
  private async effective(orderId: number): Promise<{ source: 'measured' | 'declared'; itemCount: number; massGrams: number; lengthMm: number; widthMm: number; heightMm: number } | null> {
    // Precedence: an operator-measured order_requirements row always wins over
    // customer-declared scope; declared data never overwrites a measurement.
    const measured = await this.db.one('SELECT * FROM order_requirements WHERE order_id=?', orderId);
    if (measured) {
      const items = (Array.isArray(measured.items) ? measured.items : []) as Row[];
      return { source: 'measured', itemCount: Number(measured.pieces), massGrams: Number(measured.grams),
        lengthMm: Math.max(0, ...items.map(i => Number(i.lengthMm) || 0)), widthMm: Math.max(0, ...items.map(i => Number(i.widthMm) || 0)),
        heightMm: Math.max(0, ...items.map(i => Number(i.heightMm) || 0)) };
    }
    const declared = await declaredScopeRow(this.db, orderId);
    if (!declared) return null;
    return { source: 'declared', itemCount: Number(declared.item_count ?? 1), massGrams: Number(declared.mass_grams ?? 0),
      lengthMm: Number(declared.length_mm ?? 0), widthMm: Number(declared.width_mm ?? 0), heightMm: Number(declared.height_mm ?? 0) };
  }
  private covers(effective: { itemCount: number; massGrams: number; lengthMm: number; widthMm: number; heightMm: number }, actual: ActualLoad) {
    return actual.itemCount <= effective.itemCount && actual.massGrams <= effective.massGrams
      && actual.lengthMm <= effective.lengthMm && actual.widthMm <= effective.widthMm && actual.heightMm <= effective.heightMm;
  }
  private async resume(order: Row, actor: Actor, action: string) {
    const now = Date.now();
    await this.db.run("UPDATE orders SET status='at_pickup',exception_reason=NULL,updated_at=? WHERE id=?", now, order.id);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'SCOPE_RESOLVED',?,?)",
      actor.id, order.id, JSON.stringify({ action }), now);
    this.wakeOrderLive?.(Number(order.id));
    return { ok: true, orderId: Number(order.id), status: 'at_pickup', resolution: action };
  }

  /**
   * Canonical lock order for every path that changes what a vehicle carries (driver accept, customer offer
   * accept, offer, advance, dispatch, admin assignment, eligibility, a paused scope revision, an inspection):
   *   orders(O) -> users(D) -> vehicles(V) -> vehicle_runs(V) -> order_declared_scope(O)
   *   -> capacity_reservations(O) -> capacity_stops(O) -> driver_run_resources(D).
   * The HTTP envelope and orderFor take the order row. Every assignment and driver transition locks the driver
   * account before the vehicle and run (orders_assignment_guard takes it on each active status write), so this path
   * takes the account before the vehicle too: resume() later writes the order status, whose trigger re-takes the held
   * account and then driver_run_resources, which is only ever locked under that account. An acceptance on this
   * vehicle holds the vehicle and run while its assignment trigger reads this order's certificate, so a scope change
   * takes both before it writes that certificate and never waits for the vehicle while holding a certificate row (no
   * AB-BA). driver_eligibility is read, never locked, here: acceptance locks it after the vehicle. Other orders on the
   * vehicle and their drivers are read, never locked.
   */
  private async lockVehicle(order: Row): Promise<Row> {
    if (order.driver_id == null) this.fail(409, 'vehicle_evidence_missing');
    if (!(await this.db.one('SELECT id FROM users WHERE id=? FOR UPDATE', Number(order.driver_id)))) this.fail(409, 'vehicle_evidence_missing');
    const reservation = await this.db.one('SELECT vehicle_id,driver_id FROM capacity_reservations WHERE order_id=?', Number(order.id));
    const link = await this.db.one('SELECT vehicle_id FROM driver_eligibility WHERE driver_id=?', Number(order.driver_id));
    if (!reservation || !link || Number(reservation.driver_id) !== Number(order.driver_id)
      || Number(link.vehicle_id) !== Number(reservation.vehicle_id)) this.fail(409, 'vehicle_evidence_missing');
    const vehicle = await this.db.one('SELECT * FROM vehicles WHERE id=? FOR UPDATE', Number(reservation!.vehicle_id));
    if (!vehicle || !(await this.db.one('SELECT vehicle_id FROM vehicle_runs WHERE vehicle_id=? FOR UPDATE', Number(vehicle.id))))
      this.fail(409, 'vehicle_evidence_missing');
    return vehicle!;
  }

  /** Admission parity (Eligibility.guard, wp05_assignment_guard) for a load replacing this order's certificate
   * on its locked vehicle, beside every other active load of the vehicle. Read-only: every refusal comes before
   * the first write, because the HTTP envelope commits handled refusals. */
  private async assertVehicleFits(order: Row, vehicle: Row, load: CertifiedLoad) {
    if (await this.db.one(`SELECT o.id FROM orders o JOIN driver_vehicles dv ON dv.driver_id=o.driver_id
        JOIN driver_eligibility selected ON selected.driver_id=dv.driver_id AND selected.vehicle_id=dv.vehicle_id
        LEFT JOIN capacity_reservations r ON r.order_id=o.id AND r.vehicle_id=dv.vehicle_id AND r.driver_id=o.driver_id
        WHERE dv.vehicle_id=? AND o.status IN ${ACTIVE} AND r.order_id IS NULL LIMIT 1`, Number(vehicle.id)))
      this.fail(409, 'legacy_load_inspection_required');
    const others = await this.db.all(`SELECT r.grams,r.cm3,r.pieces,r.seats,q.items reserved_items,
        ds.length_mm declared_length_mm,ds.width_mm declared_width_mm,ds.height_mm declared_height_mm
      FROM capacity_reservations r JOIN orders o ON o.id=r.order_id
      LEFT JOIN order_requirements q ON q.order_id=r.order_id LEFT JOIN order_declared_scope ds ON ds.order_id=r.order_id
      WHERE r.vehicle_id=? AND o.status IN ${ACTIVE} AND o.driver_id=r.driver_id AND o.id<>?`, Number(vehicle.id), Number(order.id));
    const total = (key: string, own: number) => others.reduce((sum, r) => sum + Number(r[key]), own);
    // An inspected load can exceed what a declaration may state (DECLARED_ITEM_MAX pieces, a bounding volume past the
    // declared cap); that is a capacity refusal on this vehicle, never invalid input.
    if (others.length >= 200 || total('pieces', load.itemCount) > Math.min(DECLARED_ITEM_MAX, Number(vehicle.max_pieces))) this.fail(409, 'piece_capacity_exceeded');
    if (!Number.isSafeInteger(load.cm3) || load.cm3 > DECLARED_MASS_MAX_GRAMS
      || total('grams', load.massGrams) > Number(vehicle.usable_grams) || total('cm3', load.cm3) > Number(vehicle.usable_cm3))
      this.fail(409, 'measured_capacity_exceeded');
    if (total('seats', load.seats) > Number(vehicle.seats)) this.fail(409, 'seats_unavailable');
    const fitted = tokens(vehicle.equipment);
    if (load.equipment.some(x => !fitted.includes(x))) this.fail(409, 'equipment_unavailable');
    // fixed_axes_no_stacking: every piece keeps its own longitudinal slice at full width and height.
    const items: { count: number; lengthMm: number; widthMm: number; heightMm: number }[] =
      load.hasDims ? [{ count: load.itemCount, lengthMm: load.lengthMm, widthMm: load.widthMm, heightMm: load.heightMm }] : [];
    for (const l of others) {
      if (Array.isArray(l.reserved_items)) {
        items.push(...(l.reserved_items as Row[]).map(i => ({ count: Number(i.count), lengthMm: Number(i.lengthMm), widthMm: Number(i.widthMm), heightMm: Number(i.heightMm) })));
        continue;
      }
      if (l.declared_length_mm != null) {
        items.push({ count: Number(l.pieces), lengthMm: Number(l.declared_length_mm), widthMm: Number(l.declared_width_mm), heightMm: Number(l.declared_height_mm) });
        continue;
      }
      this.fail(409, 'measured_requirements_missing');
    }
    if (items.some(x => x.lengthMm > Number(vehicle.length_mm) || x.widthMm > Number(vehicle.width_mm) || x.heightMm > Number(vehicle.height_mm))
      || items.reduce((sum, x) => sum + x.count * x.lengthMm, 0) > Number(vehicle.length_mm)) this.fail(409, 'dimensions_unavailable');
  }

  /** A paused revision changes the load, never the accepted schedule. The stops were certified at acceptance from
   * these time terms (Eligibility.guard: the pickup window, then the dropoff deadline), and the re-issue keeps them and
   * planned_end, so the revised terms must derive exactly the accepted stop windows. The migration 48 reservation
   * trigger enforces the same equality. */
  private async assertScheduleKept(orderId: number,
    input: Pick<DeclaredScopeInput, 'pickupPromisedAfter' | 'pickupPromisedBefore' | 'dropoffPromisedBefore' | 'loadingAfter' | 'loadingBefore'>) {
    const stops = await this.db.all('SELECT position,not_before,not_after FROM capacity_stops WHERE order_id=? ORDER BY position', orderId);
    if (stops.length !== 2 || Number(stops[0].position) !== 0 || Number(stops[1].position) !== 1) this.fail(409, 'vehicle_evidence_missing');
    const pickupAfter = input.pickupPromisedAfter ?? input.loadingAfter ?? 0;
    const pickupBefore = input.pickupPromisedBefore ?? input.loadingBefore ?? MAX_TIME;
    const dropoffBefore = input.dropoffPromisedBefore ?? input.pickupPromisedBefore ?? input.loadingBefore ?? MAX_TIME;
    if (Number(stops[0].not_before) !== pickupAfter || Number(stops[0].not_after) !== pickupBefore || Number(stops[1].not_after) !== dropoffBefore)
      this.fail(409, 'stop_window_infeasible');
  }

  /** Migration 48 is the only path allowed to re-issue an active capacity certificate. */
  private async requireReissue() {
    if (!(await this.db.one('SELECT version FROM schema_migrations WHERE version=48'))) this.fail(409, 'scope_unavailable');
  }

  /** The reported actual load of a paused declared order. An accepted measurement is immutable and wins over
   * declared scope, so a paused measured order resolves only through a support exception. */
  private async pausedActual(orderId: number): Promise<ActualLoad> {
    if (await this.db.one('SELECT order_id FROM order_requirements WHERE order_id=?', orderId)) this.fail(409, 'accepted_requirements_immutable');
    const latest = await this.db.one("SELECT * FROM order_scope_checks WHERE order_id=? AND outcome='mismatch' ORDER BY id DESC LIMIT 1", orderId);
    if (!latest) this.fail(409, 'measured_requirements_missing');
    return { itemCount: Number(latest!.actual_item_count), massGrams: Number(latest!.actual_mass_grams),
      lengthMm: Number(latest!.actual_length_mm), widthMm: Number(latest!.actual_width_mm), heightMm: Number(latest!.actual_height_mm) };
  }

  /** After the new revision is written: the active reservation, its stops and the vehicle run move with it in
   * this transaction (wp12_resync_declared_certificate; the reservation guard verifies the result), then the job resumes. */
  private async reissueAndResume(order: Row, actor: Actor, action: string) {
    await this.db.one('SELECT wp12_resync_declared_certificate(?) AS run_revision', Number(order.id));
    return this.resume(order, actor, action);
  }

  async putScope(actor: Actor, orderId: number, body: Row) {
    await this.requireAvailable();
    if (actor.role === 'driver') this.fail(403, 'forbidden');
    const order = await this.orderFor(orderId);
    if (actor.role !== 'admin' && actor.id !== Number(order.customer_id)) this.fail(404, 'not_found');
    const pausedMismatch = order.status === 'on_hold' && order.exception_reason === 'scope_mismatch';
    if (order.status !== 'searching' && !pausedMismatch) this.fail(409, 'order_changed');
    const input = validateDeclaredScope(String(order.service), body?.declaredScope ?? body, this.fail);
    if (body?.declaredScope !== undefined && Object.keys(body).some(k => k !== 'declaredScope')) this.fail(400, 'invalid_input');
    if (!pausedMismatch) return { declaredScope: serializeScope(await saveDeclaredScope(this.db, this.fail, orderId, String(order.service), input)) };
    // Customer-approved scope change on a paused job: the revision becomes the contract only when it covers the
    // reported actual load, keeps the accepted schedule and fits the assigned vehicle beside its other active loads.
    // Any other revision is refused and never stored. The revision, its re-issued certificate and the resume commit together.
    await this.requireReissue();
    const actual = await this.pausedActual(orderId);
    const load = certifiedLoad(String(order.service), input);
    if (!this.covers(load, actual)) this.fail(409, 'scope_mismatch');
    await this.assertScheduleKept(orderId, input);
    await this.assertVehicleFits(order, await this.lockVehicle(order), load);
    await saveDeclaredScope(this.db, this.fail, orderId, String(order.service), input);
    await this.reissueAndResume(order, actor, 'customer_scope_change');
    return { declaredScope: serializeScope((await declaredScopeRow(this.db, orderId))!), resumed: true };
  }

  async getScope(actor: Actor, orderId: number) {
    await this.requireAvailable();
    const order = (await this.db.one('SELECT * FROM orders WHERE id=?', orderId)) ?? this.fail(404, 'not_found');
    const row = await declaredScopeRow(this.db, orderId);
    if (actor.role === 'admin' || actor.id === Number(order!.customer_id) || actor.id === Number(order!.driver_id))
      return { declaredScope: row ? serializeScope(row) : null, custody: await custodyFor(this.db, orderId) };
    // A browsing driver is told what the load is, never its value, merchant reference or custody trail.
    if (!(await openToDriver(this.db, actor, order!))) this.fail(404, 'not_found');
    return { declaredScope: row ? preassignmentScope(row) : null, custody: [] };
  }

  async appendCustody(actor: Actor, orderId: number, body: Row) {
    await this.requireAvailable();
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => k !== 'kind')) this.fail(400, 'invalid_input');
    const kind = body.kind;
    if (kind !== 'collected' && kind !== 'handed' && kind !== 'returned') this.fail(400, 'invalid_input');
    const order = await this.orderFor(orderId);
    this.participant(order, actor);
    const assignedDriver = actor.role === 'driver' && Number(order.driver_id) === actor.id;
    const isAdmin = actor.role === 'admin';
    if (kind === 'collected' && !assignedDriver && !isAdmin) this.fail(403, 'forbidden');
    const allowedStatuses = kind === 'collected' ? ['assigned', 'at_pickup', 'in_transit']
      : kind === 'handed' ? ['assigned', 'at_pickup', 'in_transit', 'completed']
      : ['on_hold', 'returning', 'returned'];
    if (order.driver_id === null || !allowedStatuses.includes(order.status as string))
      this.fail(409, 'custody_unavailable');
    await this.db.run('INSERT INTO custody_records(order_id,kind,actor_id,actor_role,created_at) VALUES(?,?,?,?,?)',
      orderId, kind, actor.id, actor.role, Date.now());
    return { custody: await custodyFor(this.db, orderId) };
  }

  async pickupCheck(actor: Actor, orderId: number, body: Row) {
    await this.requireAvailable();
    if (actor.role !== 'driver') this.fail(403, 'forbidden');
    const raw = body?.actual;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || Object.keys(raw).some(k => !['itemCount', 'massGrams', 'lengthMm', 'widthMm', 'heightMm'].includes(k))) this.fail(400, 'invalid_input');
    const actual: ActualLoad = { itemCount: intField(this.fail, raw.itemCount, 1, 100_000), massGrams: intField(this.fail, raw.massGrams, 1, DECLARED_MASS_MAX_GRAMS),
      lengthMm: intField(this.fail, raw.lengthMm, 1, DECLARED_DIM_MAX_MM), widthMm: intField(this.fail, raw.widthMm, 1, DECLARED_DIM_MAX_MM),
      heightMm: intField(this.fail, raw.heightMm, 1, DECLARED_DIM_MAX_MM) };
    if (Object.keys(body).some(k => k !== 'actual')) this.fail(400, 'invalid_input');
    const order = await this.orderFor(orderId);
    if (Number(order.driver_id) !== actor.id) this.fail(404, 'not_found');
    if (order.service === 'ride') this.fail(409, 'ride_cannot_hold'); // SRS §2.1: a ride never enters on_hold
    if (order.status !== 'at_pickup') this.fail(409, 'cannot_check_pickup');
    if (await this.db.one("SELECT id FROM safety_incidents WHERE order_id=? AND status='open' LIMIT 1", orderId)) this.fail(409, 'safety_hold');
    const effective = await this.effective(orderId);
    // Legacy unknown size keeps the inspection gate: with no measured or
    // declared scope there is nothing to compare against, and no dimensions
    // are invented to fill the gap.
    if (!effective) this.fail(409, 'measured_requirements_missing');
    const matched = this.covers(effective!, actual);
    const now = Date.now();
    await this.db.run(`INSERT INTO order_scope_checks(order_id,reporter_id,actual_item_count,actual_mass_grams,actual_length_mm,actual_width_mm,actual_height_mm,outcome,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`, orderId, actor.id, actual.itemCount, actual.massGrams, actual.lengthMm, actual.widthMm, actual.heightMm, matched ? 'matched' : 'mismatch', now);
    if (matched) return { ok: true, orderId, outcome: 'matched' as const, scopeSource: effective!.source };
    // A pickup mismatch pauses the job on the existing on_hold machinery. The
    // driver cannot add a fee: this path never writes price or cash rows.
    await this.db.run("UPDATE orders SET status='on_hold',exception_reason='scope_mismatch',updated_at=? WHERE id=?", now, orderId);
    await this.db.run("INSERT INTO security_events(actor_id,order_id,action,detail,created_at) VALUES(?,?,'PICKUP_SCOPE_MISMATCH',?,?)",
      actor.id, orderId, JSON.stringify({ scopeSource: effective!.source, actual }), now);
    this.wakeOrderLive?.(orderId);
    return { ok: true, orderId, outcome: 'mismatch' as const, scopeSource: effective!.source, status: 'on_hold' };
  }

  async resolveScope(actor: Actor, orderId: number, body: Row) {
    await this.requireAvailable();
    if (actor.role !== 'admin') this.fail(403, 'forbidden');
    needStaff(await staffActor(this.db, actor, true), this.fail, 'support', 'dispatcher');
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['action', 'reason'].includes(k))) this.fail(400, 'invalid_input');
    if (!['inspect', 'support'].includes(body.action as string)) this.fail(400, 'invalid_input');
    const order = await this.orderFor(orderId);
    if (order.status !== 'on_hold' || order.exception_reason !== 'scope_mismatch') this.fail(409, 'cannot_resolve');
    if (body.action === 'support') {
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 5 || reason.length > 500) this.fail(400, 'reason_required');
      return this.resume(order, actor, 'support_exception');
    }
    // Inspected capacity: support certifies the reported actual load. The declared certificate is revised to
    // cover it (the larger of declared and actual for each count, mass and axis) and must fit the assigned vehicle
    // beside its other active loads, so the reservation, its stops and every later admission see the inspected
    // load, never the smaller declaration it replaces. Money, value, crew, equipment and windows are unchanged.
    await this.requireReissue();
    const actual = await this.pausedActual(orderId);
    const current = await declaredScopeRow(this.db, orderId);
    if (!current) this.fail(409, 'measured_requirements_missing');
    const itemCount = Math.max(Number(current!.item_count ?? 1), actual.itemCount);
    const massGrams = Math.max(Number(current!.mass_grams ?? 0), actual.massGrams);
    const lengthMm = Math.max(Number(current!.length_mm ?? 0), actual.lengthMm);
    const widthMm = Math.max(Number(current!.width_mm ?? 0), actual.widthMm);
    const heightMm = Math.max(Number(current!.height_mm ?? 0), actual.heightMm);
    const kept = serializeScope(current!);
    const covering: DeclaredScopeInput = { ...(Object.fromEntries(SCOPE_FIELDS.map(k => [k, kept[k]])) as DeclaredScopeInput),
      itemCount, massGrams, lengthMm, widthMm, heightMm, volumeCm3: itemCount * Math.ceil(lengthMm * widthMm * heightMm / 1000) };
    // A valid pickup report may exceed what a declaration can state (more than DECLARED_ITEM_MAX pieces, or a bounding
    // volume past the declared cap). Admission runs on the covering load first, so such a load is refused with the
    // vehicle's capacity error after the same evidence gates; only a load that fits is validated and stored.
    await this.assertScheduleKept(orderId, covering);
    await this.assertVehicleFits(order, await this.lockVehicle(order), certifiedLoad(String(order.service), covering));
    const input = validateDeclaredScope(String(order.service), { ...Object.fromEntries(SCOPE_FIELDS
      .filter(k => k !== 'volumeCm3' && kept[k] !== null).map(k => [k, kept[k]])), itemCount, massGrams, lengthMm, widthMm, heightMm }, this.fail);
    // The merchant reference stays on the record: this is the operator's revision of the same contract.
    await insertDeclaredScope(this.db, orderId, String(order.service), input, scopePayloadHash(input), Date.now());
    return this.reissueAndResume(order, actor, 'inspected_capacity');
  }
}

export function registerResourceScopeRoutes(route: Register, service: ResourceScope) {
  route('POST', '/api/orders/:id/scope', ctx => service.putScope(ctx.user, Number(ctx.params[0]), ctx.body));
  route('GET', '/api/orders/:id/scope', ctx => service.getScope(ctx.user, Number(ctx.params[0])));
  route('POST', '/api/orders/:id/custody', ctx => service.appendCustody(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/orders/:id/pickup-check', ctx => service.pickupCheck(ctx.user, Number(ctx.params[0]), ctx.body));
  route('POST', '/api/orders/:id/scope/resolve', ctx => service.resolveScope(ctx.user, Number(ctx.params[0]), ctx.body));
}
