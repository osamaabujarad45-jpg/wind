// Wave 5 Step 2: Store Marketplace Item Variants / Modifier Groups & Batched Substitutions.
// Pure shared domain engine (client + server, integer agorot, zero external dependencies).
import { holdsPhoneNumber, type ShopPolicy } from './model.ts';

export const MAX_VARIANT_GROUPS = 6;
export const MAX_VARIANT_OPTIONS = 12;
export const MAX_DELTA_AGOROT = 500_000;
export const MAX_UNIT_AGOROT = 10_000_000;
export const MAX_BATCH_CHANGES = 10;

const VARIANT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const BATCH_KINDS = new Set<string>(['removal', 'weight', 'substitution']);
const SHOP_POLICIES = new Set<string>(['remove', 'ask_first', 'similar']);

export type ItemVariantOption = {
  id: string;
  nameAr: string;
  nameEn: string;
  deltaAgorot: number;
  available: boolean;
};

export type ItemVariantGroup = {
  id: string;
  nameAr: string;
  nameEn: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  options: ItemVariantOption[];
};

export type VariantSelection = {
  groupId: string;
  optionIds: string[];
};

export type PricedVariantOption = {
  groupId: string;
  groupNameAr: string;
  groupNameEn: string;
  optionId: string;
  nameAr: string;
  nameEn: string;
  deltaAgorot: number;
};

export type PricedVariantErrorCode =
  | 'invalid_base_price'
  | 'invalid_variant_groups'
  | 'unknown_group'
  | 'duplicate_group'
  | 'unknown_option'
  | 'duplicate_option'
  | 'option_unavailable'
  | 'min_select_not_met'
  | 'max_select_exceeded'
  | 'price_overflow';

export type PricedVariantResult =
  | {
      ok: true;
      unitAgorot: number;
      deltaAgorot: number;
      selected: PricedVariantOption[];
      selectionKey: string;
      summaryAr: string;
      summaryEn: string;
    }
  | {
      ok: false;
      code: PricedVariantErrorCode;
      groupId?: string;
      optionId?: string;
    };

function cleanLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 60) return null;
  if (CONTROL_CHAR_RE.test(trimmed)) return null;
  if (holdsPhoneNumber(trimmed)) return null;
  return trimmed;
}

/** Validate and normalize a merchant item's modifier/variant group definitions. */
export function validateVariantGroups(
  raw: unknown,
): { ok: true; groups: ItemVariantGroup[] } | { ok: false; code: string } {
  if (!Array.isArray(raw)) return { ok: false, code: 'invalid_variant_groups' };
  if (raw.length > MAX_VARIANT_GROUPS) return { ok: false, code: 'too_many_variant_groups' };

  const seenGroups = new Set<string>();
  const groups: ItemVariantGroup[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { ok: false, code: 'invalid_variant_group' };
    const g = entry as Record<string, unknown>;
    const id = typeof g.id === 'string' ? g.id.trim() : '';
    if (!VARIANT_ID_RE.test(id)) return { ok: false, code: 'invalid_variant_group_id' };
    if (seenGroups.has(id)) return { ok: false, code: 'duplicate_variant_group' };
    seenGroups.add(id);

    const nameAr = cleanLabel(g.nameAr);
    const nameEn = cleanLabel(g.nameEn);
    if (!nameAr || !nameEn) return { ok: false, code: 'invalid_variant_label' };

    if (typeof g.required !== 'boolean') return { ok: false, code: 'invalid_variant_cardinality' };
    const required = g.required;
    const minSelect = g.minSelect;
    const maxSelect = g.maxSelect;
    if (!Number.isInteger(minSelect) || !Number.isInteger(maxSelect)) {
      return { ok: false, code: 'invalid_variant_cardinality' };
    }
    const min = minSelect as number;
    const max = maxSelect as number;

    if (!Array.isArray(g.options) || g.options.length < 1 || g.options.length > MAX_VARIANT_OPTIONS) {
      return { ok: false, code: 'invalid_variant_options' };
    }
    if (min < 0 || max < 1 || min > max || max > g.options.length) {
      return { ok: false, code: 'invalid_variant_cardinality' };
    }
    if (required && min < 1) return { ok: false, code: 'invalid_variant_cardinality' };
    if (!required && min !== 0) return { ok: false, code: 'invalid_variant_cardinality' };

    const seenOpts = new Set<string>();
    const options: ItemVariantOption[] = [];
    for (const optEntry of g.options) {
      if (!optEntry || typeof optEntry !== 'object') return { ok: false, code: 'invalid_variant_option' };
      const o = optEntry as Record<string, unknown>;
      const optId = typeof o.id === 'string' ? o.id.trim() : '';
      if (!VARIANT_ID_RE.test(optId)) return { ok: false, code: 'invalid_variant_option_id' };
      if (seenOpts.has(optId)) return { ok: false, code: 'duplicate_variant_option' };
      seenOpts.add(optId);

      const optNameAr = cleanLabel(o.nameAr);
      const optNameEn = cleanLabel(o.nameEn);
      if (!optNameAr || !optNameEn) return { ok: false, code: 'invalid_variant_label' };

      const delta = o.deltaAgorot;
      if (!Number.isSafeInteger(delta) || (delta as number) < 0 || (delta as number) > MAX_DELTA_AGOROT) {
        return { ok: false, code: 'invalid_variant_delta' };
      }
      if (typeof o.available !== 'boolean') return { ok: false, code: 'invalid_variant_option' };

      options.push({
        id: optId,
        nameAr: optNameAr,
        nameEn: optNameEn,
        deltaAgorot: delta as number,
        available: o.available,
      });
    }

    groups.push({ id, nameAr, nameEn, required, minSelect: min, maxSelect: max, options });
  }

  return { ok: true, groups };
}

/** Format selected variant options concisely for Arabic or English receipts and basket rows. */
export function formatVariantSummary(
  selected: readonly Pick<PricedVariantOption, 'nameAr' | 'nameEn'>[],
  lang: 'ar' | 'en',
): string {
  return selected.map(s => (lang === 'ar' ? s.nameAr : s.nameEn)).join(' · ');
}

/** Validate customer selections against an item's modifier groups and compute exact integer agorot price. */
export function priceItemWithVariants(
  basePriceAgorot: number,
  groupsInput: readonly ItemVariantGroup[],
  selectionsInput: readonly VariantSelection[],
): PricedVariantResult {
  if (!Number.isSafeInteger(basePriceAgorot) || basePriceAgorot < 1 || basePriceAgorot > MAX_UNIT_AGOROT) {
    return { ok: false, code: 'invalid_base_price' };
  }
  const validated = validateVariantGroups(groupsInput);
  if (!validated.ok) return { ok: false, code: 'invalid_variant_groups' };
  const groups = validated.groups;
  if (!Array.isArray(selectionsInput)) return { ok: false, code: 'unknown_group' };

  const groupMap = new Map(groups.map(g => [g.id, g]));
  const pickedByGroup = new Map<string, Set<string>>();

  for (const sel of selectionsInput) {
    if (!sel || typeof sel !== 'object' || typeof sel.groupId !== 'string' || !Array.isArray(sel.optionIds)) {
      return { ok: false, code: 'unknown_group' };
    }
    const group = groupMap.get(sel.groupId);
    if (!group) return { ok: false, code: 'unknown_group', groupId: sel.groupId };
    if (pickedByGroup.has(group.id)) return { ok: false, code: 'duplicate_group', groupId: group.id };

    const optMap = new Map(group.options.map(o => [o.id, o]));
    const picked = new Set<string>();
    for (const rawOptId of sel.optionIds) {
      if (typeof rawOptId !== 'string') return { ok: false, code: 'unknown_option', groupId: group.id };
      const opt = optMap.get(rawOptId);
      if (!opt) return { ok: false, code: 'unknown_option', groupId: group.id, optionId: rawOptId };
      if (picked.has(opt.id)) return { ok: false, code: 'duplicate_option', groupId: group.id, optionId: opt.id };
      if (!opt.available) return { ok: false, code: 'option_unavailable', groupId: group.id, optionId: opt.id };
      picked.add(opt.id);
    }
    pickedByGroup.set(group.id, picked);
  }

  // Canonical ordering follows merchant group order and option order so selectionKey is deterministic.
  const selected: PricedVariantOption[] = [];
  const keyParts: string[] = [];
  let deltaAgorot = 0;

  for (const group of groups) {
    const picked = pickedByGroup.get(group.id) ?? new Set<string>();
    if (picked.size < group.minSelect) {
      return { ok: false, code: 'min_select_not_met', groupId: group.id };
    }
    if (picked.size > group.maxSelect) {
      return { ok: false, code: 'max_select_exceeded', groupId: group.id };
    }
    const orderedIds: string[] = [];
    for (const opt of group.options) {
      if (!picked.has(opt.id)) continue;
      orderedIds.push(opt.id);
      deltaAgorot += opt.deltaAgorot;
      if (!Number.isSafeInteger(deltaAgorot) || basePriceAgorot + deltaAgorot > MAX_UNIT_AGOROT) {
        return { ok: false, code: 'price_overflow', groupId: group.id, optionId: opt.id };
      }
      selected.push({
        groupId: group.id,
        groupNameAr: group.nameAr,
        groupNameEn: group.nameEn,
        optionId: opt.id,
        nameAr: opt.nameAr,
        nameEn: opt.nameEn,
        deltaAgorot: opt.deltaAgorot,
      });
    }
    if (orderedIds.length) keyParts.push(`${group.id}:${orderedIds.join(',')}`);
  }

  return {
    ok: true,
    unitAgorot: basePriceAgorot + deltaAgorot,
    deltaAgorot,
    selected,
    selectionKey: keyParts.join('|'),
    summaryAr: formatVariantSummary(selected, 'ar'),
    summaryEn: formatVariantSummary(selected, 'en'),
  };
}

// ---------- Choosing options (the item sheet) ----------

/** What the item sheet opens with: only a required group with no real choice left (exactly as many available options as it
 *  needs) is filled in. Anything the customer could pick differently waits for them, so nothing is chosen in silence. */
export function openingSelections(groups: readonly ItemVariantGroup[]): VariantSelection[] {
  return groups.flatMap(g => {
    const open = g.options.filter(o => o.available);
    return g.required && open.length === g.minSelect ? [{ groupId: g.id, optionIds: open.map(o => o.id) }] : [];
  });
}

/** Tap an option: a one-of group swaps (and an optional one clears on a second tap); a several-of group adds up to its limit. */
export function toggleOption(groups: readonly ItemVariantGroup[], current: readonly VariantSelection[], groupId: string, optionId: string): VariantSelection[] {
  const group = groups.find(g => g.id === groupId);
  if (!group?.options.some(o => o.id === optionId && o.available)) return [...current];
  const picked = current.find(s => s.groupId === groupId)?.optionIds ?? [];
  const has = picked.includes(optionId);
  const next = group.maxSelect === 1
    ? (has ? (group.required ? picked : []) : [optionId])
    : has ? picked.filter(id => id !== optionId) : picked.length < group.maxSelect ? [...picked, optionId] : picked;
  return [...current.filter(s => s.groupId !== groupId), ...(next.length ? [{ groupId, optionIds: [...next] }] : [])];
}

/** The first group still short of its minimum: the sheet's button names it. */
export function missingGroup(groups: readonly ItemVariantGroup[], current: readonly VariantSelection[]): ItemVariantGroup | null {
  return groups.find(g => (current.find(s => s.groupId === g.id)?.optionIds.length ?? 0) < g.minSelect) ?? null;
}

/** The least and the most this item can cost with today's choices, or null when a required group cannot be met today. */
export function unitRange(basePriceAgorot: number, groups: readonly ItemVariantGroup[]): { low: number; high: number } | null {
  let low = basePriceAgorot, high = basePriceAgorot;
  for (const g of groups) {
    const extras = g.options.filter(o => o.available).map(o => o.deltaAgorot).sort((a, b) => a - b);
    if (extras.length < g.minSelect) return null;
    low += extras.slice(0, g.minSelect).reduce((sum, d) => sum + d, 0);
    high += extras.slice(-g.maxSelect).reduce((sum, d) => sum + d, 0);
  }
  return { low, high };
}

/** The choices that can still be ordered: an option sold out while the sheet is open is taken back out. */
export function openSelections(groups: readonly ItemVariantGroup[], current: readonly VariantSelection[]): VariantSelection[] {
  return current.flatMap(s => {
    const open = groups.find(g => g.id === s.groupId)?.options.filter(o => o.available).map(o => o.id) ?? [];
    const optionIds = s.optionIds.filter(id => open.includes(id));
    return optionIds.length ? [{ groupId: s.groupId, optionIds }] : [];
  });
}

// ---------- Batched Substitutions (SRS DLV-06 multi-line parity) ----------

export type BatchChangeKind = 'removal' | 'weight' | 'substitution';
export type BatchChangeOutcome = 'refuse_ceiling' | 'pause' | 'below_minimum' | 'apply';

export type BatchChangeLineSpec = {
  lineId: number;
  kind: BatchChangeKind;
  policy: ShopPolicy;
  fromAgorot: number;
  toAgorot: number;
};

export type BatchChangeEvaluation =
  | {
      ok: true;
      outcome: BatchChangeOutcome;
      fromTotalAgorot: number;
      toTotalAgorot: number;
      goodsAfterAgorot: number;
      askFirstLineIds: number[];
    }
  | {
      ok: false;
      code:
        | 'empty_batch'
        | 'batch_too_large'
        | 'duplicate_line_id'
        | 'invalid_amount'
        | 'substitution_refused';
      lineId?: number;
    };

/**
 * Evaluate a multi-line merchant basket change in exact SRS DLV-06 priority order:
 * 1. Cash ceiling refusal (`goodsAfter + fees > ceiling`) — never pauses.
 * 2. Customer consent pause if any substitution targets an `ask_first` line.
 * 3. Below minimum (`goodsAfter < minimum` or `goodsAfter === 0`).
 * 4. Customer consent pause if `goodsAfter > cap`.
 * 5. Direct apply otherwise.
 */
export function evaluateBatchedChanges(input: {
  currentGoodsAgorot: number;
  feesAgorot: number;
  ceilingAgorot: number;
  minimumAgorot: number;
  capAgorot: number;
  items: readonly BatchChangeLineSpec[];
}): BatchChangeEvaluation {
  const { currentGoodsAgorot, feesAgorot, ceilingAgorot, minimumAgorot, capAgorot, items } = input;
  if (!Array.isArray(items) || items.length === 0) return { ok: false, code: 'empty_batch' };
  if (items.length > MAX_BATCH_CHANGES) return { ok: false, code: 'batch_too_large' };
  if (
    !Number.isSafeInteger(currentGoodsAgorot) || currentGoodsAgorot < 0 ||
    !Number.isSafeInteger(feesAgorot) || feesAgorot < 0 ||
    !Number.isSafeInteger(ceilingAgorot) || ceilingAgorot < 0 ||
    !Number.isSafeInteger(minimumAgorot) || minimumAgorot < 0 ||
    !Number.isSafeInteger(capAgorot) || capAgorot < 0
  ) {
    return { ok: false, code: 'invalid_amount' };
  }

  const seen = new Set<number>();
  let fromTotal = 0;
  let toTotal = 0;
  const askFirstLineIds: number[] = [];

  for (const item of items) {
    if (!Number.isSafeInteger(item.lineId) || item.lineId <= 0) {
      return { ok: false, code: 'invalid_amount', lineId: item.lineId };
    }
    if (!BATCH_KINDS.has(item.kind) || !SHOP_POLICIES.has(item.policy)) {
      return { ok: false, code: 'invalid_amount', lineId: item.lineId };
    }
    if (seen.has(item.lineId)) {
      return { ok: false, code: 'duplicate_line_id', lineId: item.lineId };
    }
    seen.add(item.lineId);

    if (
      !Number.isSafeInteger(item.fromAgorot) || item.fromAgorot < 0 ||
      !Number.isSafeInteger(item.toAgorot) || item.toAgorot < 0
    ) {
      return { ok: false, code: 'invalid_amount', lineId: item.lineId };
    }
    if (item.kind === 'removal' && item.toAgorot !== 0) {
      return { ok: false, code: 'invalid_amount', lineId: item.lineId };
    }
    if (item.kind === 'substitution' && item.policy === 'remove') {
      return { ok: false, code: 'substitution_refused', lineId: item.lineId };
    }
    if (item.kind === 'substitution' && item.policy === 'ask_first') {
      askFirstLineIds.push(item.lineId);
    }

    fromTotal += item.fromAgorot;
    toTotal += item.toAgorot;
  }

  if (fromTotal > currentGoodsAgorot) return { ok: false, code: 'invalid_amount' };
  const goodsAfter = currentGoodsAgorot - fromTotal + toTotal;
  if (!Number.isSafeInteger(goodsAfter) || goodsAfter < 0) return { ok: false, code: 'invalid_amount' };

  let outcome: BatchChangeOutcome;
  if (goodsAfter + feesAgorot > ceilingAgorot) outcome = 'refuse_ceiling';
  else if (askFirstLineIds.length > 0) outcome = 'pause';
  else if (goodsAfter < minimumAgorot || goodsAfter === 0) outcome = 'below_minimum';
  else if (goodsAfter > capAgorot) outcome = 'pause';
  else outcome = 'apply';

  return {
    ok: true,
    outcome,
    fromTotalAgorot: fromTotal,
    toTotalAgorot: toTotal,
    goodsAfterAgorot: goodsAfter,
    askFirstLineIds,
  };
}

export type PartialConsentResult =
  | {
      ok: true;
      goodsAfterAgorot: number;
      overCeiling: boolean;
      belowMinimum: boolean;
      approvedIds: number[];
      declinedIds: number[];
    }
  | { ok: false; code: 'invalid_decisions' };

/**
 * Resolve per-line customer decisions ('approve' | 'decline') for a paused batched change.
 * Every proposed lineId must have an explicit decision; declined lines are removed per DLV-06.
 */
export function resolveBatchedConsentOutcome(input: {
  currentGoodsAgorot: number;
  feesAgorot: number;
  ceilingAgorot: number;
  minimumAgorot: number;
  items: readonly { lineId: number; fromAgorot: number; toAgorot: number }[];
  decisions: Record<string, unknown>;
}): PartialConsentResult {
  const { currentGoodsAgorot, feesAgorot, ceilingAgorot, minimumAgorot, items, decisions } = input;
  if (
    !Number.isSafeInteger(currentGoodsAgorot) || currentGoodsAgorot < 0 ||
    !Number.isSafeInteger(feesAgorot) || feesAgorot < 0 ||
    !Number.isSafeInteger(ceilingAgorot) || ceilingAgorot < 0 ||
    !Number.isSafeInteger(minimumAgorot) || minimumAgorot < 0
  ) {
    return { ok: false, code: 'invalid_decisions' };
  }
  if (!Array.isArray(items) || items.length === 0 || !decisions || typeof decisions !== 'object' || Array.isArray(decisions)) {
    return { ok: false, code: 'invalid_decisions' };
  }
  const decisionKeys = Object.keys(decisions);
  if (decisionKeys.length !== items.length) return { ok: false, code: 'invalid_decisions' };

  let fromTotal = 0;
  let toApprovedTotal = 0;
  const approvedIds: number[] = [];
  const declinedIds: number[] = [];
  const expectedKeys = new Set<string>();

  for (const item of items) {
    if (
      !Number.isSafeInteger(item.lineId) || item.lineId <= 0 ||
      !Number.isSafeInteger(item.fromAgorot) || item.fromAgorot < 0 ||
      !Number.isSafeInteger(item.toAgorot) || item.toAgorot < 0
    ) {
      return { ok: false, code: 'invalid_decisions' };
    }
    const key = String(item.lineId);
    if (expectedKeys.has(key)) return { ok: false, code: 'invalid_decisions' };
    expectedKeys.add(key);
    if (!Object.prototype.hasOwnProperty.call(decisions, key)) return { ok: false, code: 'invalid_decisions' };
    const decision = decisions[key];
    fromTotal += item.fromAgorot;
    if (!Number.isSafeInteger(fromTotal)) return { ok: false, code: 'invalid_decisions' };
    if (decision === 'approve') {
      approvedIds.push(item.lineId);
      toApprovedTotal += item.toAgorot;
      if (!Number.isSafeInteger(toApprovedTotal)) return { ok: false, code: 'invalid_decisions' };
    } else if (decision === 'decline') {
      declinedIds.push(item.lineId);
    } else {
      return { ok: false, code: 'invalid_decisions' };
    }
  }

  for (const key of decisionKeys) {
    if (!expectedKeys.has(key)) return { ok: false, code: 'invalid_decisions' };
  }
  if (fromTotal > currentGoodsAgorot) return { ok: false, code: 'invalid_decisions' };
  const goodsAfter = currentGoodsAgorot - fromTotal + toApprovedTotal;
  if (!Number.isSafeInteger(goodsAfter) || goodsAfter < 0) return { ok: false, code: 'invalid_decisions' };

  return {
    ok: true,
    goodsAfterAgorot: goodsAfter,
    overCeiling: goodsAfter + feesAgorot > ceilingAgorot,
    belowMinimum: goodsAfter < minimumAgorot || goodsAfter === 0,
    approvedIds,
    declinedIds,
  };
}

/** Preview the goods total after explicit per-line choices, for the consent card. */
export function previewBatchedConsent(input: {
  currentGoodsAgorot: number;
  minimumAgorot: number;
  items: readonly { lineId: number; fromAgorot: number; toAgorot: number }[];
  decisions: Record<string, unknown>;
}): { goodsAfterAgorot: number; belowMinimum: boolean } | null {
  if (!Number.isSafeInteger(input.currentGoodsAgorot) || input.currentGoodsAgorot < 0 ||
    !Number.isSafeInteger(input.minimumAgorot) || input.minimumAgorot < 0 ||
    !Array.isArray(input.items) || !input.items.length || !input.decisions || typeof input.decisions !== 'object' || Array.isArray(input.decisions)) return null;
  if (Object.keys(input.decisions).length !== input.items.length) return null;
  let goods = input.currentGoodsAgorot;
  const seen = new Set<number>();
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.lineId) || item.lineId <= 0 || seen.has(item.lineId) ||
      !Number.isSafeInteger(item.fromAgorot) || item.fromAgorot < 0 || !Number.isSafeInteger(item.toAgorot) || item.toAgorot < 0) return null;
    seen.add(item.lineId);
    const decision = input.decisions[String(item.lineId)];
    if (decision !== 'approve' && decision !== 'decline') return null;
    goods -= item.fromAgorot;
    if (decision === 'approve') goods += item.toAgorot;
  }
  if (Object.keys(input.decisions).some(key => !seen.has(Number(key))) || goods < 0) return null;
  return { goodsAfterAgorot: goods, belowMinimum: goods === 0 || goods < input.minimumAgorot };
}
