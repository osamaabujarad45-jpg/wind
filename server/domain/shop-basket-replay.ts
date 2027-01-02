// Pure helpers for basket-change and customer-consent replay matching (zero I/O).
import { lineAgorot, type ShopLine } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

export type ConsentReplayPlan =
  | { kind: 'no' }
  | { kind: 'yes' }
  | { kind: 'check_events'; action: 'SHOP_CHANGE_PARTIAL' | 'SHOP_CHANGE_APPROVED'; wanted: number[] | null };

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value) return false;
  if (typeof value !== 'object') return false;
  return !Array.isArray(value);
}

function isValidLineId(id: unknown): id is number {
  if (typeof id !== 'number') return false;
  return Number.isSafeInteger(id);
}

export function hasUniqueLineIds(entries: Row[]): boolean {
  const ids = new Set<number>();
  for (const entry of entries) {
    const id = entry?.lineId;
    if (!isValidLineId(id)) return false;
    if (ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

function approvedLineIds(lineDecisions: Record<string, unknown>): number[] {
  return Object.entries(lineDecisions)
    .filter(([, decision]) => decision === 'approve')
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
}

function isDecidedChange(change: Row): boolean {
  if (change.status === 'approved') return true;
  return change.status === 'declined';
}

function declinedPlan(change: Row): ConsentReplayPlan {
  return { kind: change.status === 'declined' ? 'yes' : 'no' };
}

function partialReplayPlan(ctx: { change: Row; lineDecisions: unknown }): ConsentReplayPlan {
  if (!isPlainRecord(ctx.lineDecisions)) return { kind: 'no' };
  const wanted = approvedLineIds(ctx.lineDecisions);
  if (!wanted.length) return declinedPlan(ctx.change);
  return { kind: 'check_events', action: 'SHOP_CHANGE_PARTIAL', wanted };
}

export function planConsentReplay(ctx: { change: Row; body: Row }): ConsentReplayPlan {
  const { change, body } = ctx;
  if (body.extend === true) return { kind: 'no' };
  if (!isDecidedChange(change)) return { kind: 'no' };
  if (body.decision === 'decline') return declinedPlan(change);
  if (body.decision === 'approve') return { kind: 'check_events', action: 'SHOP_CHANGE_APPROVED', wanted: null };
  if (body.decision !== 'partial') return { kind: 'no' };
  return partialReplayPlan({ change, lineDecisions: body.lineDecisions });
}

function parseEventDetail(raw: unknown): Record<string, unknown> {
  return typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>);
}

function sameApprovedIds(detail: Record<string, unknown>, wanted: number[]): boolean {
  const recorded = [...(detail.approvedIds as unknown[])].map(Number).sort((a, b) => a - b);
  return JSON.stringify(recorded) === JSON.stringify(wanted);
}

export function eventsMatchConsent(ctx: { rows: Row[]; changeId: number; wanted: number[] | null }): boolean {
  const { rows, changeId, wanted } = ctx;
  return rows.some(row => {
    const detail = parseEventDetail(row.detail);
    if (Number(detail.changeId) !== changeId) return false;
    return wanted === null || sameApprovedIds(detail, wanted);
  });
}

function sameSubstituteSpec(ctx: { entry: Row; target: Row }): boolean {
  const { entry, target } = ctx;
  if (Number(target.itemId) !== entry.substituteItemId) return false;
  if (entry.qtyMilli !== undefined && Number(target.qtyMilli) !== entry.qtyMilli) return false;
  return entry.expectedAgorot === undefined || Number(target.toAgorot) === entry.expectedAgorot;
}

function pendingItemMatches(ctx: { entry: Row; item: Row }): boolean {
  const { entry, item } = ctx;
  if (Number(item.lineId) !== entry?.lineId) return false;
  if (entry.remove === true) return item.kind === 'removal';
  if (entry.weightGrams !== undefined) return item.kind === 'weight' && Number(item.qtyMilli) === entry.weightGrams;
  return entry.substituteItemId !== undefined && item.kind === 'substitution' && sameSubstituteSpec({ entry, target: item });
}

function entryMatchesRemove(ctx: { line: ShopLine; swapped: ShopLine | undefined }): boolean {
  return ctx.line.removed && !ctx.swapped;
}

function entryMatchesWeight(ctx: { entry: Row; line: ShopLine }): boolean {
  const { entry, line } = ctx;
  if (!line.byWeight) return false;
  if (line.removed) return false;
  if (line.qtyMilli !== entry.weightGrams) return false;
  return line.finalAgorot === lineAgorot(line.unitAgorot, entry.weightGrams);
}

function entryMatchesSubstitute(ctx: { entry: Row; swapped: ShopLine | undefined }): boolean {
  const { entry, swapped } = ctx;
  if (entry.substituteItemId === undefined) return false;
  if (!swapped) return false;
  return sameSubstituteSpec({ entry, target: { ...swapped, toAgorot: swapped.estimateAgorot } });
}

function appliedEntryMatches(ctx: { entry: Row; lines: ShopLine[] }): boolean {
  const { entry, lines } = ctx;
  const line = lines.find(item => item.id === entry?.lineId);
  if (!line) return false;
  const swapped = lines.find(item => item.substituteFor === entry?.lineId);
  if (entry.remove === true) return entryMatchesRemove({ line, swapped });
  if (entry.weightGrams !== undefined) return entryMatchesWeight({ entry, line });
  return entryMatchesSubstitute({ entry, swapped });
}

export function matchesAppliedChanges(ctx: { entries: Row[]; lines: ShopLine[]; pending: Row | null }): boolean {
  const { entries, lines, pending } = ctx;
  if (!entries.length) return false;
  if (!hasUniqueLineIds(entries)) return false;
  if (pending) {
    const payload = JSON.parse(pending.payload);
    const asked: Row[] = payload.batch ? payload.items : [{ ...payload, lineId: pending.line_id }];
    return asked.length === entries.length && entries.every(entry => asked.some(item => pendingItemMatches({ entry, item })));
  }
  return entries.every(entry => appliedEntryMatches({ entry, lines }));
}
