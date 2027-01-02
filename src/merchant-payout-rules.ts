export const payoutChannels = ['bank_transfer', 'office_cash'] as const;
export const payoutFrequencies = ['weekly', 'biweekly', 'monthly'] as const;
export type PayoutChannel = typeof payoutChannels[number];
export type PayoutFrequency = typeof payoutFrequencies[number];

export type PayoutTerms = {
  payoutChannel: PayoutChannel;
  payoutFrequency: PayoutFrequency;
  payoutMinAgorot: number;
  payoutAccountRef: string | null;
};

export type PrivatePayout = {
  [K in keyof PayoutTerms]?: PayoutTerms[K] | null;
} & {
  payoutTermsVersion?: number;
  payoutTermsVerifiedAt?: number | null;
  lastPayoutAt?: number | null;
};

type Input = { [K in keyof PayoutTerms]?: unknown };

export function validPayoutMinimum(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 2_147_483_647;
}

function accountRef(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.includes('\0')) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 120) return undefined;
  return trimmed || null;
}

export function parsePayoutTerms(input: Input): PayoutTerms | null {
  const { payoutMinAgorot, payoutAccountRef } = input;
  const payoutChannel = payoutChannels.find(channel => channel === input.payoutChannel);
  const payoutFrequency = payoutFrequencies.find(frequency => frequency === input.payoutFrequency);
  if (!payoutChannel || !payoutFrequency) return null;
  if (!validPayoutMinimum(payoutMinAgorot)) return null;
  const ref = accountRef(payoutAccountRef);
  if (ref === undefined) return null;
  if (payoutChannel === 'bank_transfer' && !ref) return null;
  return { payoutChannel, payoutFrequency, payoutMinAgorot, payoutAccountRef: ref };
}

export function verifiedPayout(merchant: PrivatePayout) {
  if (!merchant.payoutTermsVerifiedAt || !merchant.payoutTermsVersion) return null;
  return parsePayoutTerms(merchant);
}

const intervals = { weekly: 7, biweekly: 14, monthly: 30 };

type Confirmation = {
  merchant: PrivatePayout;
  expectedTermsVersion?: number;
  amountAgorot: number;
  payableAgorot: number;
  now: number;
};

export function payoutBlocker({ merchant, expectedTermsVersion, amountAgorot, payableAgorot, now }: Confirmation) {
  const terms = verifiedPayout(merchant);
  if (!terms) return 'terms_missing';
  if (expectedTermsVersion !== undefined && expectedTermsVersion !== merchant.payoutTermsVersion) return 'terms_stale';
  if (amountAgorot < terms.payoutMinAgorot) return 'payout_under_minimum';
  if (amountAgorot > payableAgorot) return 'insufficient_balance';
  const interval = intervals[terms.payoutFrequency] * 86_400_000;
  if (merchant.lastPayoutAt != null && now < merchant.lastPayoutAt + interval) return 'not_due';
  return null;
}
