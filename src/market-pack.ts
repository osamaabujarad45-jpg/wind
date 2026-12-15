// Horizon 1 — Global Market Pack Engine (Palestine First -> MENA -> Worldwide).
// Shared by the app and API server; imports only the leaf service-area geometry so there are no cycles.
import { cities, crowKm, serviceCities, SERVICE_KM, type Point } from './service-area.ts';

export type MarketId = 'ps' | 'jo' | 'ae' | 'sa';
export type CurrencyCode = 'ILS' | 'JOD' | 'AED' | 'SAR';
export type CurrencyExponent = 0 | 2 | 3;
export type PaymentMethod = 'cash' | 'card' | 'apple_pay' | 'google_pay' | 'mada';
export type MarketStatus = 'active' | 'planned';

export type MarketZone = {
  readonly id: string;
  readonly ar: string;
  readonly en: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly active: boolean;
};

export type MarketPack = {
  readonly id: MarketId;
  readonly countryCode: string;
  readonly status: MarketStatus;
  readonly name: { readonly ar: string; readonly en: string };
  readonly currency: {
    readonly code: CurrencyCode;
    readonly symbol: { readonly ar: string; readonly en: string };
    readonly minorUnit: number;
    readonly exponent: CurrencyExponent;
  };
  readonly phone: {
    readonly callingCodes: readonly string[];
    readonly defaultCallingCode: string;
    readonly localPrefixes: readonly string[];
    readonly nationalLength: readonly [number, number];
    readonly sample: string;
  };
  readonly timeZone: string;
  readonly sameDayCutoffHour: number;
  readonly defaultLocale: 'ar' | 'en';
  readonly supportedLocales: readonly string[];
  readonly serviceKm: number;
  readonly zones: readonly MarketZone[];
  readonly paymentMethods: readonly PaymentMethod[];
  readonly capabilities: {
    readonly checkpoints: boolean;
    readonly cashFirst: boolean;
    readonly sharedRides: boolean;
    readonly shop: boolean;
    readonly freight: boolean;
  };
};

const activePalestineZones = new Set<string>(serviceCities.map(c => c.id));

export const marketPacks: readonly MarketPack[] = [
  {
    id: 'ps',
    countryCode: 'PS',
    status: 'active',
    name: { ar: 'فلسطين', en: 'Palestine' },
    currency: { code: 'ILS', symbol: { ar: '₪', en: '₪' }, minorUnit: 100, exponent: 2 },
    phone: {
      callingCodes: ['970', '972'],
      defaultCallingCode: '970',
      localPrefixes: ['05'],
      nationalLength: [9, 9],
      sample: '0599123456',
    },
    timeZone: 'Asia/Hebron',
    sameDayCutoffHour: 12,
    defaultLocale: 'ar',
    supportedLocales: ['ar-PS', 'en-GB'],
    serviceKm: SERVICE_KM,
    zones: cities.map(c => ({
      id: c.id,
      ar: c.ar,
      en: c.en,
      latitude: c.latitude,
      longitude: c.longitude,
      active: activePalestineZones.has(c.id),
    })),
    paymentMethods: ['cash'],
    capabilities: { checkpoints: true, cashFirst: true, sharedRides: true, shop: true, freight: true },
  },
  {
    id: 'jo',
    countryCode: 'JO',
    status: 'planned',
    name: { ar: 'الأردن', en: 'Jordan' },
    currency: { code: 'JOD', symbol: { ar: 'د.أ', en: 'JOD' }, minorUnit: 1000, exponent: 3 },
    phone: {
      callingCodes: ['962'],
      defaultCallingCode: '962',
      localPrefixes: ['07'],
      nationalLength: [9, 9],
      sample: '0791234567',
    },
    timeZone: 'Asia/Amman',
    sameDayCutoffHour: 14,
    defaultLocale: 'ar',
    supportedLocales: ['ar-JO', 'en-GB'],
    serviceKm: 25,
    zones: [
      { id: 'amman', ar: 'عمّان', en: 'Amman', latitude: 31.9539, longitude: 35.9106, active: true },
      { id: 'irbid', ar: 'إربد', en: 'Irbid', latitude: 32.5568, longitude: 35.8469, active: true },
      { id: 'zarqa', ar: 'الزرقاء', en: 'Zarqa', latitude: 32.0728, longitude: 36.0880, active: true },
      { id: 'aqaba', ar: 'العقبة', en: 'Aqaba', latitude: 29.5321, longitude: 35.0063, active: true },
      { id: 'salt', ar: 'السلط', en: 'As-Salt', latitude: 32.0392, longitude: 35.7272, active: true },
      { id: 'madaba', ar: 'مأدبا', en: 'Madaba', latitude: 31.7160, longitude: 35.7939, active: true },
    ],
    paymentMethods: ['cash', 'card', 'apple_pay', 'google_pay'],
    capabilities: { checkpoints: false, cashFirst: true, sharedRides: true, shop: true, freight: true },
  },
  {
    id: 'ae',
    countryCode: 'AE',
    status: 'planned',
    name: { ar: 'الإمارات', en: 'United Arab Emirates' },
    currency: { code: 'AED', symbol: { ar: 'د.إ', en: 'AED' }, minorUnit: 100, exponent: 2 },
    phone: {
      callingCodes: ['971'],
      defaultCallingCode: '971',
      localPrefixes: ['05'],
      nationalLength: [9, 9],
      sample: '0501234567',
    },
    timeZone: 'Asia/Dubai',
    sameDayCutoffHour: 16,
    defaultLocale: 'ar',
    supportedLocales: ['ar-AE', 'en-GB'],
    serviceKm: 35,
    zones: [
      { id: 'dubai', ar: 'دبي', en: 'Dubai', latitude: 25.2048, longitude: 55.2708, active: true },
      { id: 'abu_dhabi', ar: 'أبوظبي', en: 'Abu Dhabi', latitude: 24.4539, longitude: 54.3773, active: true },
      { id: 'sharjah', ar: 'الشارقة', en: 'Sharjah', latitude: 25.3463, longitude: 55.4209, active: true },
      { id: 'ajman', ar: 'عجمان', en: 'Ajman', latitude: 25.4052, longitude: 55.5136, active: true },
    ],
    paymentMethods: ['card', 'apple_pay', 'google_pay', 'cash'],
    capabilities: { checkpoints: false, cashFirst: false, sharedRides: true, shop: true, freight: true },
  },
  {
    id: 'sa',
    countryCode: 'SA',
    status: 'planned',
    name: { ar: 'السعودية', en: 'Saudi Arabia' },
    currency: { code: 'SAR', symbol: { ar: 'ر.س', en: 'SAR' }, minorUnit: 100, exponent: 2 },
    phone: {
      callingCodes: ['966'],
      defaultCallingCode: '966',
      localPrefixes: ['05'],
      nationalLength: [9, 9],
      sample: '0551234567',
    },
    timeZone: 'Asia/Riyadh',
    sameDayCutoffHour: 15,
    defaultLocale: 'ar',
    supportedLocales: ['ar-SA', 'en-GB'],
    serviceKm: 40,
    zones: [
      { id: 'riyadh', ar: 'الرياض', en: 'Riyadh', latitude: 24.7136, longitude: 46.6753, active: true },
      { id: 'jeddah', ar: 'جدة', en: 'Jeddah', latitude: 21.4858, longitude: 39.1925, active: true },
      { id: 'dammam', ar: 'الدمام', en: 'Dammam', latitude: 26.4207, longitude: 50.0888, active: true },
      { id: 'mecca', ar: 'مكة', en: 'Mecca', latitude: 21.3891, longitude: 39.8579, active: true },
      { id: 'medina', ar: 'المدينة', en: 'Medina', latitude: 24.5247, longitude: 39.5692, active: true },
    ],
    paymentMethods: ['mada', 'apple_pay', 'card', 'cash'],
    capabilities: { checkpoints: false, cashFirst: false, sharedRides: true, shop: true, freight: true },
  },
] as const;

export const DEFAULT_MARKET_ID: MarketId = 'ps';

const packIndex = new Map<string, MarketPack>(marketPacks.map(pack => [pack.id, pack]));

export function isMarketId(value: unknown): value is MarketId {
  return typeof value === 'string' && packIndex.has(value);
}

export function marketById(id: string): MarketPack | undefined {
  return packIndex.get(id.trim().toLowerCase());
}

/** Resolves the configured active market (defaults to Palestine `ps` if unset or unknown). */
export function activeMarket(configured?: string | null): MarketPack {
  const found = configured ? marketById(configured) : undefined;
  return found ?? packIndex.get(DEFAULT_MARKET_ID)!;
}

/** Safely resolves the active MarketPack from a GET /api/markets payload (defaults to `ps`). */
export function resolveSessionMarket(payload: unknown): MarketPack {
  if (payload && typeof payload === 'object' && 'activeMarket' in payload) {
    const active = (payload as { activeMarket?: unknown }).activeMarket;
    if (active && typeof active === 'object' && 'id' in active && typeof (active as { id?: unknown }).id === 'string') {
      return activeMarket((active as { id: string }).id);
    }
  }
  return activeMarket();
}

/** Converts integer minor units (agorot / fils / halalas) to major units using the market's exact currency scale. */
export function fromMinorUnits(minor: number, market: Pick<MarketPack, 'currency'>): number {
  if (!Number.isFinite(minor)) return Number.NaN;
  return minor / market.currency.minorUnit;
}

/** Converts major currency units to rounded integer minor units without binary-float drift (half away from zero). */
export function toMinorUnits(major: number, market: Pick<MarketPack, 'currency'>): number {
  if (!Number.isFinite(major)) return Number.NaN;
  if (major === 0) return 0;
  const sign = major < 0 ? -1 : 1;
  const [mantissa, expStr] = Math.abs(major).toExponential().split('e');
  const dot = mantissa.indexOf('.');
  const digits = dot === -1 ? mantissa : mantissa.slice(0, dot) + mantissa.slice(dot + 1);
  const fracLen = dot === -1 ? 0 : mantissa.length - dot - 1;
  const shift = Number(expStr) - fracLen + market.currency.exponent;
  if (shift >= 0) {
    return sign * Number(`${digits}${'0'.repeat(shift)}`);
  }
  const cut = digits.length + shift;
  if (cut < 0) return 0;
  const whole = cut === 0 ? 0 : Number(digits.slice(0, cut));
  const roundUp = digits.charCodeAt(cut) >= 53; // '5'..'9' -> half away from zero
  const rounded = whole + (roundUp ? 1 : 0);
  return rounded === 0 ? 0 : sign * rounded;
}

const hourFormatters = new Map<string, Intl.DateTimeFormat>();
function hourInTimeZone(at: number, timeZone: string): number {
  let fmt = hourFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' });
    hourFormatters.set(timeZone, fmt);
  }
  return Number(fmt.format(at));
}

/** Timezone-aware same-day cutoff check for any configured market. */
export function sameDayOpenForMarket(at: number, market: Pick<MarketPack, 'timeZone' | 'sameDayCutoffHour'>): boolean {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return false;
  return hourInTimeZone(at, market.timeZone) < market.sameDayCutoffHour;
}

function toAsciiDigits(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

const BIDI_MARKS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const PHONE_BODY = /^[\d(][\d\s().-]*[\d)]$/;

/**
 * Normalizes a phone number into canonical E.164 (`+<cc><nsn>`) for the target market.
 * Validates strict phone grammar first (allowing only digits, standard separators, balanced
 * non-empty parentheses, and at most one leading `+` or `00` international prefix), then handles
 * Arabic-Indic / Persian digits, leading `0` national numbers, and Palestine's dual `+970`/`+972`
 * prefixes cleanly. Returns null when invalid.
 */
export function normalizeMarketPhone(raw: string, marketId: MarketId = DEFAULT_MARKET_ID): string | null {
  if (typeof raw !== 'string') return null;
  const pack = marketById(marketId);
  if (!pack) return null;
  const ascii = toAsciiDigits(raw.replace(BIDI_MARKS, '')).trim();
  if (!ascii) return null;
  const hasPlus = ascii.startsWith('+');
  const body = hasPlus ? ascii.slice(1) : ascii;
  if (!PHONE_BODY.test(body)) return null;

  let parenDepth = 0;
  let parenHasDigit = false;
  for (const ch of body) {
    if (ch === '(') {
      if (parenDepth > 0) return null;
      parenDepth = 1;
      parenHasDigit = false;
    } else if (ch === ')') {
      if (parenDepth !== 1 || !parenHasDigit) return null;
      parenDepth = 0;
    } else if (parenDepth === 1 && ch >= '0' && ch <= '9') {
      parenHasDigit = true;
    }
  }
  if (parenDepth !== 0) return null;

  const digits = body.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (hasPlus && digits.startsWith('0')) return null;

  const hasDoubleZero = !hasPlus && body.startsWith('00');
  const explicitIntl = hasPlus || hasDoubleZero;
  const intlDigits = hasDoubleZero ? digits.slice(2) : digits;

  const [minLen, maxLen] = pack.phone.nationalLength;
  const validNational = (nsn: string): boolean => {
    if (nsn.length < minLen || nsn.length > maxLen) return false;
    return pack.phone.localPrefixes.some(prefix => {
      const stripped = prefix.startsWith('0') ? prefix.slice(1) : prefix;
      return nsn.startsWith(stripped);
    });
  };

  for (const cc of pack.phone.callingCodes) {
    if (intlDigits.startsWith(cc)) {
      let nsn = intlDigits.slice(cc.length);
      if (nsn.startsWith('0')) nsn = nsn.slice(1);
      if (validNational(nsn)) return `+${cc}${nsn}`;
    }
  }

  if (!explicitIntl) {
    const matchedPrefix = pack.phone.localPrefixes.some(prefix => digits.startsWith(prefix));
    if (matchedPrefix) {
      const nsn = digits.startsWith('0') ? digits.slice(1) : digits;
      if (validNational(nsn)) return `+${pack.phone.defaultCallingCode}${nsn}`;
    }
  }

  return null;
}

export function isValidMarketPhone(raw: string, marketId: MarketId = DEFAULT_MARKET_ID): boolean {
  return normalizeMarketPhone(raw, marketId) !== null;
}

/** Finds the nearest served market and zone for a GPS coordinate. */
export function resolveMarketForPoint(
  point: Point,
  options: { activeOnly?: boolean } = {},
): { market: MarketPack; zone: MarketZone; distanceKm: number } | null {
  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return null;
  let best: { market: MarketPack; zone: MarketZone; distanceKm: number } | null = null;
  for (const pack of marketPacks) {
    if (options.activeOnly && pack.status !== 'active') continue;
    for (const zone of pack.zones) {
      if (!zone.active) continue;
      const distanceKm = crowKm(point, zone);
      if (distanceKm <= pack.serviceKm && (!best || distanceKm < best.distanceKm)) {
        best = { market: pack, zone, distanceKm };
      }
    }
  }
  return best;
}

/** Safe public projection returned by GET /api/markets and GET /api/markets/:id. */
export function publicMarketSummary(market: MarketPack) {
  return {
    id: market.id,
    countryCode: market.countryCode,
    status: market.status,
    name: market.name,
    currency: market.currency,
    phone: {
      callingCodes: market.phone.callingCodes,
      defaultCallingCode: market.phone.defaultCallingCode,
      sample: market.phone.sample,
    },
    timeZone: market.timeZone,
    sameDayCutoffHour: market.sameDayCutoffHour,
    defaultLocale: market.defaultLocale,
    supportedLocales: market.supportedLocales,
    serviceKm: market.serviceKm,
    zones: market.zones.filter(z => z.active).map(({ id, ar, en, latitude, longitude }) => ({ id, ar, en, latitude, longitude })),
    paymentMethods: market.paymentMethods,
    capabilities: market.capabilities,
  };
}
