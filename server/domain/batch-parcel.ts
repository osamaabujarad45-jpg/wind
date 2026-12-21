// Phase 24: SME CSV Batch Parcel Dispatch API (`POST /api/orders/batch`).
// Supports dryRun preview (exact live tariff incl. Plus discount & <=500 ILS cash-ceiling check, zero order writes)
// and atomic all-or-nothing batch submission with deterministic per-row idempotency via batchId.
import { createHash } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import { isServiceCity, orderCode, overCashCeiling, quote, type CityId, type Order, type Service, type Settings } from '../../src/model.ts';
import { parseBatchParcelCsv, SME_BATCH_MAX_ROWS, SME_BATCH_MIN_ROWS, type BatchParcelRow } from '../../src/batch-parcel.ts';

type Fail = (status: number, code: string) => never;
type Actor = { id: number; role: string; status: string; phone: string };
type Context = { user: Actor; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Derive a deterministic RFC-4122-shaped UUID per batch row so retries replay idempotently. */
export function batchRowRequestId(batchId: string, index: number): string {
  const h = createHash('sha256').update(`wind-batch-v1:${batchId.toLowerCase()}:${index}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type BatchParcelDeps = {
  db: Persistence;
  one: (sql: string, ...args: any[]) => Promise<Row | undefined>;
  run: (sql: string, ...args: any[]) => Promise<any>;
  fail: Fail;
  need: (user: Actor, ...roles: string[]) => void;
  needActive: (user: Actor) => void;
  limit: (key: string, max: number, windowMs: number) => Promise<unknown>;
  enabledServices: readonly Service[];
  isIntakePaused: () => Promise<boolean>;
  readSettings: () => Promise<Settings>;
  hasPlus: (userId: number) => Promise<boolean>;
  readBookingReceipt: (userId: number, requestId: string) => Promise<Row | undefined>;
  getOrder: (id: number, user: Actor) => Promise<Order>;
  createOrder: (user: Actor, input: Row) => Promise<Order>;
  payloadHash: (input: unknown) => string;
};

export function registerBatchParcelRoutes(route: Register, deps: BatchParcelDeps) {
  const {
    db, run, fail, need, needActive, limit, enabledServices,
    isIntakePaused, readSettings, hasPlus, readBookingReceipt, getOrder, createOrder, payloadHash,
  } = deps;

  route('POST', '/api/orders/batch', async ({ user, body }) => {
    need(user, 'customer');
    needActive(user);
    await limit(`orders-batch:${user.id}`, 20, 10 * 60_000);
    if (!enabledServices.includes('parcel')) return fail(409, 'service_unavailable');

    const dryRun = body?.dryRun === true;
    const defaultPickupCity = typeof body?.defaultPickupCity === 'string' && isServiceCity(body.defaultPickupCity)
      ? (body.defaultPickupCity as CityId) : undefined;
    const defaultPickupNote = typeof body?.defaultPickupNote === 'string' ? body.defaultPickupNote.trim() : undefined;

    if (typeof body?.csv !== 'string') return fail(400, 'invalid_csv');
    const parsed = parseBatchParcelCsv(body.csv, { defaultPickupCity, defaultPickupNote });
    if (!parsed.ok) {
      if (parsed.errors.some(e => e.code === 'batch_row_limit')) return fail(400, 'batch_row_limit');
      if (parsed.errors.some(e => e.code === 'csv_too_large')) return fail(400, 'csv_too_large');
      return fail(400, 'invalid_batch_csv');
    }
    if (parsed.rows.length < SME_BATCH_MIN_ROWS || parsed.rows.length > SME_BATCH_MAX_ROWS) {
      return fail(400, 'batch_row_limit');
    }

    const totalRows = parsed.rows.length;
    const buildStableRowIdentity = (row: BatchParcelRow) => ({
      batchTotalRows: totalRows,
      service: 'parcel',
      pickupCity: row.pickupCity,
      dropoffCity: row.dropoffCity,
      pickupNote: row.pickupNote,
      dropoffNote: row.dropoffNote,
      contact: user.phone,
      recipientPhone: row.recipientPhone,
      ...(row.recipientName ? { recipientName: row.recipientName } : {}),
      detail: row.detail,
      option: row.option,
      pieceCount: row.pieceCount,
      cashPayer: row.cashPayer,
      loadingHelp: false,
      shared: false,
    });

    if (dryRun) {
      const [settings, plus] = await Promise.all([readSettings(), hasPlus(user.id)]);
      const priced = parsed.rows.map((row: BatchParcelRow) => {
        const price = quote(settings, {
          service: 'parcel',
          pickupCity: row.pickupCity,
          dropoffCity: row.dropoffCity,
          option: row.option,
          shared: false,
          plus,
        });
        const ceilingExceeded = overCashCeiling(settings, price);
        return { row, price, priceMinor: Math.round(price * 100), ceilingExceeded };
      });
      const totalPriceMinor = priced.reduce((sum, p) => sum + p.priceMinor, 0);
      return {
        dryRun: true,
        count: priced.length,
        currency: 'ILS',
        totalPriceMinor,
        valid: priced.every(p => !p.ceilingExceeded),
        rows: priced.map(p => ({
          rowNumber: p.row.rowNumber,
          pickupCity: p.row.pickupCity,
          dropoffCity: p.row.dropoffCity,
          option: p.row.option,
          pieceCount: p.row.pieceCount,
          cashPayer: p.row.cashPayer,
          price: p.price,
          priceMinor: p.priceMinor,
          ceilingExceeded: p.ceilingExceeded,
        })),
      };
    }

    const batchId = typeof body?.batchId === 'string' ? body.batchId.trim() : '';
    if (!UUID_RE.test(batchId)) return fail(400, 'invalid_batch_id');

    // Replay lookup runs BEFORE mutable tariff, Plus, cash-ceiling, or intake-pause checks so a committed
    // batch always replays cleanly even if settings or intake state change later.
    // Embedding `batchTotalRows` in every row's payload_hash catches shortened/extended batch mismatches too.
    const tryReplay = async () => {
      const firstReqId = batchRowRequestId(batchId, 0);
      const firstReceipt = await readBookingReceipt(user.id, firstReqId);
      if (!firstReceipt) return null;
      const firstHash = payloadHash(buildStableRowIdentity(parsed.rows[0]!));
      if (firstReceipt.payload_hash !== firstHash) return fail(409, 'idempotency_conflict');
      const replayed: { index: number; id: number; orderCode: string; price: number; status: string }[] = [];
      let totalPriceMinor = 0;
      for (let index = 0; index < parsed.rows.length; index++) {
        const reqId = batchRowRequestId(batchId, index);
        const expectedHash = payloadHash(buildStableRowIdentity(parsed.rows[index]!));
        const receipt = await readBookingReceipt(user.id, reqId);
        if (!receipt || receipt.payload_hash !== expectedHash) return fail(409, 'idempotency_conflict');
        const order = await getOrder(Number(receipt.order_id), user);
        totalPriceMinor += Math.round(order.price * 100);
        replayed.push({ index, id: order.id, orderCode: orderCode(order.id), price: order.price, status: order.status });
      }
      return { batchId, replayed: true, createdCount: replayed.length, currency: 'ILS', totalPriceMinor, orders: replayed };
    };

    const existingBatch = await tryReplay();
    if (existingBatch) return existingBatch;

    if (await isIntakePaused()) return fail(503, 'intake_paused');

    const ownTx = !db.inTransaction;
    if (ownTx) await db.exec('BEGIN IMMEDIATE');
    try {
      if (await isIntakePaused()) return fail(503, 'intake_paused');
      const [settings, plus] = await Promise.all([readSettings(), hasPlus(user.id)]);
      const priced = parsed.rows.map((row: BatchParcelRow, index: number) => {
        const price = quote(settings, {
          service: 'parcel',
          pickupCity: row.pickupCity,
          dropoffCity: row.dropoffCity,
          option: row.option,
          shared: false,
          plus,
        });
        const ceilingExceeded = overCashCeiling(settings, price);
        return { index, row, price, ceilingExceeded };
      });
      if (priced.some(p => p.ceilingExceeded)) return fail(409, 'order_cash_ceiling_exceeded');

      const created: { index: number; id: number; orderCode: string; price: number; status: string }[] = [];
      let totalPriceMinor = 0;
      for (const p of priced) {
        const reqId = batchRowRequestId(batchId, p.index);
        const stableIdentity = buildStableRowIdentity(p.row);
        const hash = payloadHash(stableIdentity);
        const existing = await readBookingReceipt(user.id, reqId);
        if (existing) {
          if (existing.payload_hash !== hash) return fail(409, 'idempotency_conflict');
          const order = await getOrder(Number(existing.order_id), user);
          totalPriceMinor += Math.round(order.price * 100);
          created.push({ index: p.index, id: order.id, orderCode: orderCode(order.id), price: order.price, status: order.status });
          continue;
        }
        const { batchTotalRows: _omit, ...orderInput } = stableIdentity;
        const order = await createOrder(user, { ...orderInput, quotedPrice: p.price });
        await run(
          'INSERT INTO order_commands (user_id, request_id, payload_hash, order_id) VALUES (?, ?, ?, ?)',
          user.id, reqId, hash, order.id,
        );
        totalPriceMinor += Math.round(order.price * 100);
        created.push({ index: p.index, id: order.id, orderCode: orderCode(order.id), price: order.price, status: order.status });
      }
      if (ownTx) await db.exec('COMMIT');
      return { batchId, replayed: false, createdCount: created.length, currency: 'ILS', totalPriceMinor, orders: created };
    } catch (error) {
      if (ownTx) await db.exec('ROLLBACK');
      // Concurrent PostgreSQL/SQLite duplicate batchId race: if the winner committed, replay cleanly.
      const code = (error as { code?: string })?.code;
      const msg = String((error as { message?: unknown })?.message ?? '');
      if (code === '23505' || /UNIQUE constraint failed/i.test(msg)) {
        const won = await tryReplay();
        if (won) return won;
      }
      throw error;
    }
  });
}
