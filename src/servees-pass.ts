// Phase 49 (L5): Palestinian University Servees Commuter Pass Pricing & Redemption State Machine.
// Pure integer-agorot math (zero float drift) honoring Wind's <=500 ILS cash ceiling.
import type { CityId } from './model.ts';

export const SERVEES_CASH_CEILING_MINOR = 50_000; // 500.00 ILS hard server cash cap
export const SERVEES_PASS_TIERS = [10, 20, 40] as const;
export type ServeesPassTier = (typeof SERVEES_PASS_TIERS)[number];

export type UniversityCorridorId =
  | 'birzeit_ramallah'
  | 'najah_nablus'
  | 'hebron_univ'
  | 'bethlehem_univ'
  | 'aaup_jenin';

export type UniversityCorridor = {
  id: UniversityCorridorId;
  cityId: CityId;
  nameAr: string;
  nameEn: string;
  singleRideMinor: number; // standard single shared seat fare in agorot
};

export const UNIVERSITY_CORRIDORS: readonly UniversityCorridor[] = [
  { id: 'birzeit_ramallah', cityId: 'ramallah', nameAr: 'بيرزيت ↔ رام الله', nameEn: 'Birzeit ↔ Ramallah', singleRideMinor: 600 },
  { id: 'najah_nablus', cityId: 'nablus', nameAr: 'جامعة النجاح ↔ نابلس', nameEn: 'An-Najah ↔ Nablus', singleRideMinor: 500 },
  { id: 'hebron_univ', cityId: 'hebron', nameAr: 'جامعة الخليل ↔ وسط المدينة', nameEn: 'Hebron Univ ↔ City Center', singleRideMinor: 500 },
  { id: 'bethlehem_univ', cityId: 'bethlehem', nameAr: 'جامعة بيت لحم ↔ بيت لحم', nameEn: 'Bethlehem Univ ↔ Bethlehem', singleRideMinor: 500 },
  { id: 'aaup_jenin', cityId: 'jenin', nameAr: 'العربية الأمريكية ↔ جنين', nameEn: 'AAUP ↔ Jenin', singleRideMinor: 700 },
];

const CORRIDOR_BY_ID = new Map<UniversityCorridorId, UniversityCorridor>(
  UNIVERSITY_CORRIDORS.map(c => [c.id, c]),
);

const TIER_RULES: Readonly<Record<ServeesPassTier, { discountBps: number; validDays: number }>> = {
  10: { discountBps: 1000, validDays: 30 }, // 10% off, 30 days
  20: { discountBps: 1500, validDays: 45 }, // 15% off, 45 days
  40: { discountBps: 2000, validDays: 75 }, // 20% off, 75 days
};

export type ServeesPassQuote = {
  corridorId: UniversityCorridorId;
  cityId: CityId;
  rides: ServeesPassTier;
  validDays: number;
  singleRideMinor: number;
  retailTotalMinor: number;
  bundleMinor: number;
  savingsMinor: number;
  effectivePerRideMinor: number;
  withinCashCeiling: boolean;
};

/** Compute deterministic integer-agorot bundle pricing for a Palestinian university servees pass. */
export function quoteServeesPass(corridorId: UniversityCorridorId, tier: ServeesPassTier): ServeesPassQuote {
  const corridor = CORRIDOR_BY_ID.get(corridorId);
  if (!corridor) throw new Error('unknown_university_corridor');
  const rule = TIER_RULES[tier];
  if (!rule) throw new Error('invalid_pass_tier');

  const retailTotalMinor = corridor.singleRideMinor * tier;
  // Round discount down to nearest whole shekel/agorot conservatively so effective price stays exact integer agorot.
  const savingsMinor = Math.floor((retailTotalMinor * rule.discountBps) / 10_000);
  const bundleMinor = retailTotalMinor - savingsMinor;
  const effectivePerRideMinor = Math.round(bundleMinor / tier);

  return {
    corridorId: corridor.id,
    cityId: corridor.cityId,
    rides: tier,
    validDays: rule.validDays,
    singleRideMinor: corridor.singleRideMinor,
    retailTotalMinor,
    bundleMinor,
    savingsMinor,
    effectivePerRideMinor,
    withinCashCeiling: bundleMinor <= SERVEES_CASH_CEILING_MINOR,
  };
}

export type ActiveServeesPass = {
  id: string;
  corridorId: UniversityCorridorId;
  totalRides: ServeesPassTier;
  remainingRides: number;
  expiresAtMs: number;
  status: 'active' | 'exhausted' | 'expired' | 'cancelled';
};

export type RedeemServeesResult =
  | { ok: true; nextPass: ActiveServeesPass }
  | { ok: false; reason: 'inactive' | 'expired' | 'exhausted' | 'wrong_corridor' };

/** Pure immutable single-ride redemption state transition for an active commuter pass. */
export function redeemServeesRide(
  pass: ActiveServeesPass,
  corridorId: UniversityCorridorId,
  nowMs = Date.now(),
): RedeemServeesResult {
  if (pass.status !== 'active') return { ok: false, reason: 'inactive' };
  if (pass.corridorId !== corridorId) return { ok: false, reason: 'wrong_corridor' };
  if (!Number.isFinite(pass.expiresAtMs) || !Number.isFinite(nowMs) || nowMs >= pass.expiresAtMs) return { ok: false, reason: 'expired' };
  if (!Number.isInteger(pass.remainingRides) || pass.remainingRides <= 0) return { ok: false, reason: 'exhausted' };

  const remainingRides = pass.remainingRides - 1;
  return {
    ok: true,
    nextPass: {
      ...pass,
      remainingRides,
      status: remainingRides === 0 ? 'exhausted' : 'active',
    },
  };
}
