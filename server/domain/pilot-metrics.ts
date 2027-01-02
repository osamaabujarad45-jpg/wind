import type { Persistence, Row } from '../db/persistence.ts';
import { summarizeEtaCalibration, type EtaSample } from './eta-calibration.ts';

type MetricsOptions = { from: number; to: number; now?: number; routingCounters?: Record<string, number>; cashCapRefusalsSession?: number; diagnostics?: unknown };
type Register = (method: string, path: string, handler: (ctx: any) => Promise<unknown>) => unknown;

const services = ['ride', 'parcel', 'freight', 'shop'] as const;
const HEBRON_TZ = 'Asia/Hebron';
const HEBRON_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: HEBRON_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hebronDateKey = (ms: number): string => HEBRON_DATE.format(new Date(ms));

const n = (value: unknown) => Number(value ?? 0) || 0;
const finiteSorted = (values: number[]) => values.filter(Number.isFinite).sort((a, b) => a - b);
const percentileOrNull = (values: number[], fraction: number): number | null => {
  const sorted = finiteSorted(values);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))] ?? null;
};
const latency = (values: number[]) => {
  const valid = finiteSorted(values).filter(value => value >= 0);
  return { samples: valid.length, p50: percentileOrNull(valid, 0.5), p95: percentileOrNull(valid, 0.95) };
};
const pct = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? Math.round((numerator / denominator) * 10000) / 100 : null;
const minOrNull = (values: number[]): number | null => {
  let result = Infinity;
  for (const value of values) if (Number.isFinite(value) && value < result) result = value;
  return Number.isFinite(result) ? result : null;
};
const maxOrNull = (values: number[]): number | null => {
  let result = -Infinity;
  for (const value of values) if (Number.isFinite(value) && value > result) result = value;
  return Number.isFinite(result) ? result : null;
};
const avgOrNull = (values: number[]): number | null => {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};

const RELEASE_BEFORE_MS = 30 * 60_000;
const visibleAt = (row: Row, dispatchAt?: unknown) =>
  row.service === 'shop'
    ? n(dispatchAt ?? row.job_alerted_at ?? row.created_at)
    : row.scheduled_for != null
      ? Math.max(n(row.created_at), n(row.scheduled_for) - RELEASE_BEFORE_MS)
      : n(row.created_at);

const safeJson = (value: unknown): Record<string, any> => {
  try {
    const parsed = JSON.parse(String(value ?? '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** Keep earliest event per non-null order_id so retries/duplicates cannot inflate counts or improve rates. */
function dedupeByOrderId(rows: Row[]): Row[] {
  const byOrder = new Map<string, Row>();
  const unlinked: Row[] = [];
  for (const row of rows) {
    if (row.order_id == null) { unlinked.push(row); continue; }
    const key = String(row.order_id);
    const prev = byOrder.get(key);
    if (!prev || n(row.created_at) < n(prev.created_at)) byOrder.set(key, row);
  }
  return [...byOrder.values(), ...unlinked];
}

function dedupeReleases(rows: Row[]): Row[] {
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const row of rows) {
    const key = row.order_id == null ? `unlinked:${n(row.created_at)}` : `${String(row.order_id)}:${n(row.created_at)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

const CITY_GOVERNORATE: Record<string, string> = {
  bireh: 'ramallah', ramallah: 'ramallah', nablus: 'nablus', hebron: 'hebron', bethlehem: 'bethlehem',
  jenin: 'jenin', tulkarm: 'tulkarm', qalqilya: 'qalqilya', jericho: 'jericho', salfit: 'salfit',
  tubas: 'tubas', jerusalem: 'jerusalem',
};

async function tableExists(db: Persistence, name: string) {
  try {
    const row = db.backend === 'sqlite'
      ? await db.one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name)
      : await db.one("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ?", name);
    return !!row;
  } catch {
    return false;
  }
}

async function read(db: Persistence, sql: string, ...params: any[]): Promise<Row[]> {
  return db.all(sql, ...params);
}

const groupCount = (rows: Row[], key: string) => {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const value = String(row[key] ?? 'unknown');
    out[value] = (out[value] ?? 0) + (row.count == null ? 1 : n(row.count));
  }
  return out;
};

function computeFirstResponse(messages: Row[]): number[] {
  const byThread = new Map<string, Row[]>();
  for (const message of messages) {
    const key = String(message.thread_id);
    const list = byThread.get(key) ?? [];
    list.push(message);
    byThread.set(key, list);
  }
  const responses: number[] = [];
  for (const list of byThread.values()) {
    list.sort((a, b) => n(a.created_at) - n(b.created_at));
    let waitingSince: number | null = null;
    for (const message of list) {
      const fromStaff = n(message.from_staff);
      if (fromStaff === 0 && waitingSince == null) waitingSince = n(message.created_at);
      else if (fromStaff === 1 && waitingSince != null) {
        responses.push(n(message.created_at) - waitingSince);
        waitingSince = null;
      }
    }
  }
  return responses;
}

function computeRepeatRetention(orders: Row[]) {
  const windowCustomers = new Map<number, number[]>();
  for (const row of orders) {
    const id = n(row.customer_id);
    if (!id) continue;
    windowCustomers.set(id, [...(windowCustomers.get(id) ?? []), n(row.created_at)]);
  }
  let repeatD7 = 0;
  let repeatD30 = 0;
  for (const dates of windowCustomers.values()) {
    dates.sort((a, b) => a - b);
    let has7 = false;
    let has30 = false;
    for (let i = 0; i + 1 < dates.length; i++) {
      const delta = dates[i + 1]! - dates[i]!;
      if (delta <= 7 * 86_400_000) has7 = true;
      if (delta <= 30 * 86_400_000) has30 = true;
    }
    if (has7) repeatD7++;
    if (has30) repeatD30++;
  }
  return {
    windowCustomers: windowCustomers.size,
    repeatD7,
    repeatD7Pct: pct(repeatD7, windowCustomers.size),
    repeatD30,
    repeatD30Pct: pct(repeatD30, windowCustomers.size),
  };
}

function emptyMapReadySummary() {
  return { count: 0, p50: null, p95: null };
}

function isInCohort(row: Row, cohortIds: Set<string>): boolean {
  return row.order_id != null && cohortIds.has(String(row.order_id));
}

function buildByService(orders: Row[], releasedOrderIds: Set<number>) {
  const byService: Record<string, any> = {};
  for (const service of services) {
    const placed = orders.filter(row => row.service === service);
    const accepted = placed.filter(row => row.driver_id != null);
    const everAssigned = placed.filter(row => row.driver_id != null || releasedOrderIds.has(Number(row.id))).length;
    const acceptTimes = accepted
      .filter(row => row.assigned_at != null)
      .map(row => n(row.assigned_at) - visibleAt(row))
      .filter(value => value >= 0);
    byService[service] = {
      placed: placed.length,
      everAssigned,
      accepted: accepted.length,
      acceptRatePct: pct(accepted.length, placed.length),
      timeToAcceptMs: latency(acceptTimes),
    };
  }
  return byService;
}

function buildPrepAccuracy(prepRows: Row[]) {
  const deltas = prepRows.map(row => n(row.ready_at) - n(row.accepted_at) - n(row.prep_minutes) * 60_000 - n(row.paused_ms));
  const onTime = deltas.filter(delta => delta <= 0).length;
  return {
    readyOrders: prepRows.length,
    onTime,
    onTimePct: pct(onTime, prepRows.length),
    meanDeltaMs: avgOrNull(deltas),
    lateReadyEvents: deltas.filter(delta => delta > 0).length,
  };
}

export async function collectPilotMetrics(db: Persistence, opts: MetricsOptions) {
  const { from, to } = opts;
  const now = opts.now ?? Date.now();
  const observedTo = Math.min(to, now);
  const orders = await read(db, `SELECT id, customer_id, driver_id, service, status, created_at, updated_at, assigned_at, completed_at, scheduled_for, job_alerted_at,
      rating, customer_rating, collected_cents, door_expected_cents, variance_reason, cash_payer, quote_id
      FROM orders WHERE created_at >= ? AND created_at < ?`, from, observedTo);
  const cohortIds = new Set(orders.map(row => String(row.id)));
  const securityAvailable = await tableExists(db, 'security_events');
  const events = securityAvailable
    ? await read(db, 'SELECT order_id, action, detail, created_at FROM security_events WHERE created_at >= ? AND created_at < ?', from, observedTo)
    : [];
  const event = (action: string) => events.filter(row => row.action === action);
  const assigned = orders.filter(row => row.driver_id != null);

  const orderReleasesAvailable = await tableExists(db, 'order_releases');
  const releasedOrderIds = new Set<number>();
  if (orderReleasesAvailable) {
    for (const row of await read(db, 'SELECT DISTINCT r.order_id FROM order_releases r JOIN orders o ON o.id = r.order_id WHERE o.created_at >= ? AND o.created_at < ?', from, observedTo)) {
      releasedOrderIds.add(Number(row.order_id));
    }
  }
  const byService = buildByService(orders, releasedOrderIds);

  const shopOrdersTable = await tableExists(db, 'shop_orders');
  const searchingRows = await read(db, shopOrdersTable
    ? "SELECT o.id, o.service, o.created_at, o.scheduled_for, o.job_alerted_at, s.dispatch_at FROM orders o LEFT JOIN shop_orders s ON s.order_id = o.id WHERE o.status = 'searching'"
    : "SELECT id, service, created_at, scheduled_for, job_alerted_at FROM orders WHERE status = 'searching'");
  const stuckSearchingOver10m = searchingRows.filter(row => {
    const visible = visibleAt(row, row.dispatch_at);
    return visible > 0 && visible <= now - 600_000;
  }).length;

  const customerCancels = dedupeByOrderId(event('ORDER_CANCELLED_BY_CUSTOMER')).filter(row => isInCohort(row, cohortIds));
  const expiredEvents = dedupeByOrderId(event('ORDER_EXPIRED'));
  const releases = dedupeReleases(event('ORDER_RELEASED_BY_DRIVER'));
  const orderReleasesCount = orderReleasesAvailable
    ? n((await read(db, 'SELECT COUNT(*) AS count FROM order_releases WHERE released_at >= ? AND released_at < ?', from, observedTo))[0]?.count)
    : 0;
  const releasesObserved = securityAvailable || orderReleasesAvailable;
  const driverReleases = releasesObserved ? Math.max(releases.length, orderReleasesCount) : null;

  const locationsAvailable = await tableExists(db, 'driver_locations');
  const online = locationsAvailable
    ? await read(db, 'SELECT COUNT(*) AS count FROM driver_locations WHERE updated_at >= ? AND updated_at <= ?', now - 5 * 60_000, now)
    : [];
  const onlineNow = locationsAvailable ? n(online[0]?.count) : null;
  const busyLive = await read(db, `SELECT COUNT(DISTINCT driver_id) AS count FROM orders
    WHERE driver_id IS NOT NULL AND status IN ('assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning')`);
  const busyNow = n(busyLive[0]?.count);
  const d11 = {
    byService,
    stuckSearchingOver10m,
    expiredCount: securityAvailable ? expiredEvents.length : null,
    captainSnapshot: {
      onlineNow,
      busyNow,
      ratio: onlineNow != null && onlineNow > 0 ? busyNow / onlineNow : null,
    },
    customerCancels: securityAvailable ? customerCancels.length : null,
    customerCancelRatePct: securityAvailable ? pct(customerCancels.length, orders.length) : null,
    driverReleases,
    driverReleaseRatePct: driverReleases != null ? pct(driverReleases, assigned.length) : null,
  };

  const quoteAvailable = await tableExists(db, 'quotes');
  const etaSamples: EtaSample[] = [];
  if (quoteAvailable) {
    for (const row of await read(db, `SELECT q.eta_min_seconds, q.eta_max_seconds, q.pickup_city, o.picked_up_at, o.completed_at
      FROM quotes q JOIN orders o ON o.quote_id = q.id WHERE o.status = 'completed' AND o.shared = 0
      AND o.created_at >= ? AND o.created_at < ? AND o.picked_up_at IS NOT NULL AND o.completed_at IS NOT NULL
      AND o.completed_at >= o.picked_up_at AND o.dropoff_city = q.dropoff_city
      AND ((o.dropoff_lat IS NULL AND q.dropoff_lat IS NULL) OR (ABS(o.dropoff_lat - q.dropoff_lat) < 0.002 AND ABS(o.dropoff_lng - q.dropoff_lng) < 0.002))`, from, observedTo)) {
      const predicted = (n(row.eta_min_seconds) + n(row.eta_max_seconds)) / 2;
      const actual = (n(row.completed_at) - n(row.picked_up_at)) / 1000;
      if (predicted >= 0 && actual >= 0) {
        etaSamples.push({
          predictedSeconds: predicted,
          actualSeconds: actual,
          lowMin: n(row.eta_min_seconds) / 60,
          highMin: n(row.eta_max_seconds) / 60,
          governorate: CITY_GOVERNORATE[String(row.pickup_city ?? '').toLowerCase()],
        });
      }
    }
  }
  const distanceValues = dedupeByOrderId(event('RIDE_ARRIVED'))
    .map(row => safeJson(row.detail).distanceMeters)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  const within300 = distanceValues.filter(value => value <= 300).length;
  const diagnostics = typeof opts.diagnostics === 'function' ? (opts.diagnostics as () => unknown)() : opts.diagnostics;
  const diagnosticSummary = diagnostics && typeof diagnostics === 'object' ? diagnostics as Record<string, any> : {};
  const d12 = {
    quotesAvailable: quoteAvailable,
    etaCalibration: summarizeEtaCalibration(etaSamples, 'field'),
    arrivalDistanceMeters: {
      samples: distanceValues.length,
      min: minOrNull(distanceValues),
      avg: avgOrNull(distanceValues),
      max: maxOrNull(distanceValues),
      within300mPct: pct(within300, distanceValues.length),
    },
    routingCounters: { ...(opts.routingCounters ?? {}) },
    mapReadyMs: diagnosticSummary.mapReadyMs ?? emptyMapReadySummary(),
  };

  const shopAvailable = (await Promise.all(['shop_orders', 'shop_lines', 'shop_changes', 'shop_handover_checks', 'shop_seals', 'shop_faults'].map(name => tableExists(db, name)))).every(Boolean);
  const shopOrders = shopAvailable ? await read(db, `SELECT s.*, o.created_at order_created_at, o.completed_at order_completed_at, o.status order_status, o.driver_id
    FROM shop_orders s JOIN orders o ON o.id = s.order_id WHERE o.created_at >= ? AND o.created_at < ?`, from, observedTo) : [];
  const shopLines = shopAvailable ? await read(db, `SELECT l.* FROM shop_lines l JOIN orders o ON o.id = l.order_id WHERE o.created_at >= ? AND o.created_at < ?`, from, observedTo) : [];
  const handovers = shopAvailable ? await read(db, `SELECT h.* FROM shop_handover_checks h JOIN orders o ON o.id = h.order_id WHERE h.created_at >= ? AND h.created_at < ?`, from, observedTo) : [];
  const seals = shopAvailable ? await read(db, `SELECT s.* FROM shop_seals s JOIN orders o ON o.id = s.order_id WHERE s.created_at >= ? AND s.created_at < ?`, from, observedTo) : [];
  const faults = shopAvailable ? await read(db, `SELECT f.* FROM shop_faults f JOIN orders o ON o.id = f.order_id WHERE o.created_at >= ? AND o.created_at < ?`, from, observedTo) : [];
  const changes = shopAvailable ? await read(db, `SELECT c.* FROM shop_changes c JOIN orders o ON o.id = c.order_id WHERE c.created_at >= ? AND c.created_at < ?`, from, observedTo) : [];
  const acceptedShopOrders = shopOrders.filter(row => row.accepted_at != null);
  if (shopAvailable) {
    byService.shop.accepted = acceptedShopOrders.length;
    byService.shop.acceptRatePct = pct(acceptedShopOrders.length, byService.shop.placed);
    byService.shop.timeToAcceptMs = latency(acceptedShopOrders.map(row => n(row.accepted_at) - n(row.order_created_at)).filter(value => value >= 0));
  }
  const prepRows = shopOrders.filter(row => row.ready_at != null && row.accepted_at != null && row.prep_minutes != null);
  const prep = buildPrepAccuracy(prepRows);
  const overdueFaults = shopAvailable
    ? n((await read(db, `SELECT COUNT(*) AS count FROM orders o JOIN shop_orders s ON s.order_id = o.id
      WHERE o.status IN ('returned', 'on_hold') AND o.updated_at < ? AND NOT EXISTS (SELECT 1 FROM shop_faults f WHERE f.order_id = o.id)`, now - 2 * 86_400_000))[0]?.count)
    : null;
  const d13 = {
    available: shopAvailable,
    placed: shopOrders.length,
    accepted: acceptedShopOrders.length,
    acceptRatePct: pct(acceptedShopOrders.length, shopOrders.length),
    acceptLatencyMs: latency(acceptedShopOrders.map(row => n(row.accepted_at) - n(row.order_created_at)).filter(value => value >= 0)),
    cancelReasons: groupCount(shopOrders.filter(row => row.cancel_reason != null), 'cancel_reason'),
    prepAccuracy: { readyOrders: prep.readyOrders, onTime: prep.onTime, onTimePct: prep.onTimePct, meanDeltaMs: prep.meanDeltaMs },
    lines: {
      total: shopLines.length,
      substituted: shopLines.filter(row => row.substitute_for != null).length,
      removedUnreplaced: shopLines.filter(row => n(row.removed) && row.substitute_for == null).length,
    },
    consentByStatus: groupCount(changes, 'status'),
    lateReadyEvents: prep.lateReadyEvents,
    noCaptainAlerts: shopOrders.filter(row => row.no_captain_alerted_at != null).length,
    handoverExceptions: handovers.filter(row => row.result === 'exception').length,
    handoverChecksTotal: handovers.length,
    brokenSeals: seals.filter(row => !n(row.intact)).length,
    faultsByResult: groupCount(faults, 'result'),
    refundedAgorot: securityAvailable ? event('SHOP_REFUND').reduce((sum, row) => sum + n(safeJson(row.detail).amount), 0) : null,
    faultOverdueCount: overdueFaults,
  };

  const completedDoor = orders.filter(row => row.status === 'completed' && row.collected_cents != null);
  const completedWithDoorByService: Record<string, any> = {};
  for (const service of services) {
    const rows = completedDoor.filter(row => row.service === service);
    completedWithDoorByService[service] = {
      completed: rows.length,
      shortCount: rows.filter(row => n(row.collected_cents) < n(row.door_expected_cents)).length,
      overCount: rows.filter(row => n(row.collected_cents) > n(row.door_expected_cents)).length,
      netVarianceCents: rows.reduce((sum, row) => sum + n(row.collected_cents) - n(row.door_expected_cents), 0),
    };
  }
  const cashAvailable = await tableExists(db, 'cash_entries');
  const cash = cashAvailable ? await read(db, "SELECT status, created_at, amount_cents FROM cash_entries WHERE status IN ('pending', 'disputed')") : [];
  const proofAvailable = await tableExists(db, 'proof_attempts');
  const proofLockedOrders = proofAvailable
    ? n((await read(db, 'SELECT COUNT(*) AS count FROM proof_attempts WHERE failures >= 5'))[0]?.count)
    : null;
  const noCodeEvents = dedupeByOrderId(event('RIDE_ENDED_WITHOUT_CODE'));
  const d14 = {
    completedWithDoorByService,
    varianceReasonMix: groupCount(completedDoor.filter(row => row.variance_reason != null), 'variance_reason'),
    remittancesPending: cashAvailable ? cash.filter(row => row.status === 'pending').length : null,
    remittancesDisputed: cashAvailable ? cash.filter(row => row.status === 'disputed').length : null,
    oldestPendingRemittanceAt: minOrNull(cash.filter(row => row.status === 'pending').map(row => n(row.created_at))),
    proofLockedOrders,
    proofFailedEvents: securityAvailable ? event('PROOF_FAILED').length : null,
    proofResets: securityAvailable ? event('PROOF_RESET').length : null,
    cashCapRefusalsSession: opts.cashCapRefusalsSession ?? 0,
    driversWithShortDoorCount: new Set(completedDoor.filter(row => row.driver_id != null && n(row.collected_cents) < n(row.door_expected_cents)).map(row => row.driver_id)).size,
    ridesEndedWithoutCode: securityAvailable ? noCodeEvents.length : null,
  };

  const pushAvailable = await tableExists(db, 'push_outbox');
  const pushes = pushAvailable
    ? await read(db, 'SELECT kind, status, occurred_at, delivered_at FROM push_outbox WHERE occurred_at >= ? AND occurred_at < ?', from, observedTo)
    : [];
  const delivered = pushes.filter(row => row.status === 'delivered' && row.delivered_at != null
    && n(row.delivered_at) >= n(row.occurred_at) && n(row.delivered_at) <= now);
  const pushDeliveredByKind: Record<string, any> = {};
  for (const kind of new Set(delivered.map(row => String(row.kind)))) {
    const rows = delivered.filter(row => row.kind === kind);
    const times = rows.map(row => n(row.delivered_at) - n(row.occurred_at)).filter(value => value >= 0);
    pushDeliveredByKind[kind] = { delivered: rows.length, meanMs: avgOrNull(times), maxMs: maxOrNull(times) };
  }
  const d15 = {
    pushOutboxAvailable: pushAvailable,
    pushDeliveredByKind,
    pushByStatus: groupCount(pushes, 'status'),
    pushDeliveryRatePct: pushAvailable ? pct(delivered.length, pushes.length) : null,
    locationSilenceNotices: pushAvailable ? pushes.filter(row => row.kind === 'location_silent').length : null,
    diagnostics: diagnosticSummary,
  };

  const supportAvailable = (await Promise.all(['support_threads', 'support_messages'].map(name => tableExists(db, name)))).every(Boolean);
  const support = supportAvailable
    ? await read(db, "SELECT id, status, last_from, created_at, updated_at, waiting_since FROM support_threads WHERE created_at < ? AND (updated_at >= ? OR status = 'open')", observedTo, from)
    : [];
  const supportMessages = supportAvailable
    ? await read(db, 'SELECT thread_id, from_staff, created_at FROM support_messages WHERE created_at >= ? AND created_at < ?', from, observedTo)
    : [];
  const firstResponse = computeFirstResponse(supportMessages);
  const disputesAvailable = await tableExists(db, 'order_disputes');
  const disputes = disputesAvailable
    ? await read(db, 'SELECT status, created_at, resolved_at FROM order_disputes WHERE created_at >= ? AND created_at < ?', from, observedTo)
    : [];
  const resolvedDisputeDurations = disputes
    .filter(row => row.resolved_at != null && n(row.resolved_at) >= n(row.created_at) && n(row.resolved_at) <= now)
    .map(row => n(row.resolved_at) - n(row.created_at));
  const safetyAvailable = await tableExists(db, 'safety_incidents');
  const safety = safetyAvailable
    ? await read(db, 'SELECT status, created_at, resolved_at FROM safety_incidents WHERE created_at >= ? AND created_at < ?', from, observedTo)
    : [];
  const unansweredThreads = support.filter(row => row.status === 'open' && row.last_from === 'user');
  const oldestWaitingSince = minOrNull(unansweredThreads.map(row => n(row.waiting_since)).filter(value => value > 0));
  const d16 = {
    firstResponseMs: latency(firstResponse),
    openUnansweredThreads: supportAvailable ? unansweredThreads.length : null,
    oldestWaitingSince,
    disputesByStatus: groupCount(disputes, 'status'),
    disputeMeanResolveMs: avgOrNull(resolvedDisputeDurations),
    safetyIncidentsByStatus: groupCount(safety, 'status'),
    safetyOpenOver15m: safetyAvailable ? safety.filter(row => row.status === 'open' && now - n(row.created_at) > 900_000).length : null,
    ratingCompletion: {
      completedNonShop: orders.filter(row => row.status === 'completed' && row.service !== 'shop').length,
      ratedDriver: orders.filter(row => row.status === 'completed' && row.rating != null).length,
      ratedCustomer: orders.filter(row => row.status === 'completed' && row.customer_rating != null).length,
      completedShop: orders.filter(row => row.status === 'completed' && row.service === 'shop').length,
      ratedMerchant: shopOrders.filter(row => row.order_status === 'completed' && row.merchant_rating != null).length,
    },
    repeatRetention: computeRepeatRetention(orders),
  };

  return {
    schemaVersion: 1,
    window: { from, to, now, timeZone: HEBRON_TZ, fromDate: hebronDateKey(from), toDate: hebronDateKey(to) },
    d11_dispatch: d11,
    d12_routing: d12,
    d13_merchant: d13,
    d14_cash: d14,
    d15_network: d15,
    d16_support: d16,
  };
}

export function registerPilotMetricsRoutes(route: Register, deps: { db: Persistence; need: (user: any, role: 'admin') => void; fail?: (status: number, message: string) => never; routingCounters?: () => Record<string, number>; cashCapRefusalsSession?: () => number; diagnostics?: () => unknown }) {
  route('GET', '/api/admin/pilot-metrics', async ({ user, query }: any) => {
    deps.need(user, 'admin');
    const now = Date.now();
    const rawFrom = query.get('from');
    const rawTo = query.get('to');
    if ((rawFrom !== null && !/^\d+$/.test(rawFrom.trim())) || (rawTo !== null && !/^\d+$/.test(rawTo.trim()))) {
      if (deps.fail) deps.fail(400, 'invalid_input');
      throw new Error('invalid_input');
    }
    const from = rawFrom == null ? now - 86_400_000 : Number(rawFrom);
    const to = rawTo == null ? now : Number(rawTo);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from || to - from > 90 * 86_400_000) {
      if (deps.fail) deps.fail(400, 'invalid_input');
      throw new Error('invalid_input');
    }
    return collectPilotMetrics(deps.db, {
      from,
      to,
      now,
      routingCounters: deps.routingCounters?.(),
      cashCapRefusalsSession: deps.cashCapRefusalsSession?.(),
      diagnostics: deps.diagnostics?.(),
    });
  });
}
