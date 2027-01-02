import { createHash } from 'node:crypto';
import type { Persistence } from '../db/persistence.ts';

type Fail = (status: number, message: string) => never;

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value as Record<string, unknown>)
            .sort()
            .map(key => [key, canonical((value as Record<string, unknown>)[key])]),
        )
      : value;

export type PartnerPayloadHashes = { canonicalHash: string; legacyHash: string };

export type PartnerLookupResult =
  | { kind: 'missing' }
  | { kind: 'matched'; orderId: number; upgradeFrom?: string }
  | { kind: 'conflict' };

/** Computes canonical and legacy un-canonicalized SHA-256 digests for partner order replay checks. */
export function partnerPayloadHashes(identity: Record<string, unknown>): PartnerPayloadHashes {
  return {
    canonicalHash: sha(JSON.stringify(canonical(identity))),
    legacyHash: sha(JSON.stringify(identity)),
  };
}

/** Validates a partner order identifier so overflow or zero values never reach database integer columns. */
export function isValidPartnerOrderId(id: number): boolean {
  return Number.isSafeInteger(id) && id > 0;
}

/** Compares an existing partner_orders row against canonical and legacy hashes without mutating state. */
export function evaluatePartnerMapping(
  existing: { order_id?: unknown; payload_hash?: unknown } | undefined | null,
  hashes: PartnerPayloadHashes,
): PartnerLookupResult {
  if (!existing) return { kind: 'missing' };
  const stored = String(existing.payload_hash);
  if (stored === hashes.canonicalHash) return { kind: 'matched', orderId: Number(existing.order_id) };
  if (stored === hashes.legacyHash) return { kind: 'matched', orderId: Number(existing.order_id), upgradeFrom: stored };
  return { kind: 'conflict' };
}

/** Resolves an existing partner_orders mapping by external reference, upgrading legacy hashes conditionally. */
export async function resolvePartnerMapping(
  db: Persistence,
  externalRef: string,
  hashes: PartnerPayloadHashes,
  fail: Fail,
): Promise<number | null> {
  const existing = await db.one('SELECT order_id, payload_hash FROM partner_orders WHERE external_ref = ?', externalRef);
  const result = evaluatePartnerMapping(existing, hashes);
  if (result.kind === 'missing') return null;
  if (result.kind === 'conflict') fail(409, 'idempotency_conflict');
  if (result.upgradeFrom) {
    await db.run(
      'UPDATE partner_orders SET payload_hash = ? WHERE external_ref = ? AND payload_hash = ?',
      hashes.canonicalHash,
      externalRef,
      result.upgradeFrom,
    );
  }
  return result.orderId;
}
