import type { AccountMode, Service, User } from './model.ts';

export type PushTap = {
  identifier: string;
  url: string;
  kind?: string;
  recipient?: number;
};

export type PushAccount = {
  user: Pick<User, 'id' | 'role' | 'status' | 'accountMode' | 'modeRevision'>;
  accountProfile?: { mode?: AccountMode; shop?: unknown | null } | null;
  capabilities?: { enabledServices?: readonly Service[] } | null;
};

export type NotificationResponseLike = {
  notification?: {
    request?: {
      identifier?: unknown;
      content?: { data?: unknown };
    };
  };
} | null | undefined;

const SAFE_LOCAL_PATH_RE = /^\/(?!\/)[^\\#\s]*$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const PROFILE_ROUTE_RE = /^\/profiles(?:\?notice=[A-Za-z0-9_-]{24})?$/;
const ORDER_ROUTE_RE = /^\/(?:order|receipt)\/[1-9]\d*$/;
const DRIVER_ROUTE_RE = /^\/driver(?:\/(?:trips|earnings|account))?$/;
const MERCHANT_ROUTE_RE = /^\/merchant(?:\/order\/[1-9]\d*)?$/;
const ADMIN_ROUTE_RE = /^\/admin(?:\/(?:orders|approvals|users|cash|subscriptions|merchants|support))?$/;
const CUSTOMER_TAB_RE = /^\/(?:account|orders)$/;
const ORDER_DETAIL_RE = /^\/(?:order|receipt|merchant\/order)\/([1-9]\d*)$/;

const PUSH_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/$/,
  /^\/support$/,
  CUSTOMER_TAB_RE,
  PROFILE_ROUTE_RE,
  ORDER_ROUTE_RE,
  DRIVER_ROUTE_RE,
  MERCHANT_ROUTE_RE,
  ADMIN_ROUTE_RE,
];

/** Extract the OS notification identifier even when the payload itself is malformed, so it can still be cleared. */
export function tapIdentifier(response: NotificationResponseLike): string | null {
  const id = response?.notification?.request?.identifier;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Normalize and validate an incoming notification route against registered app notification paths. */
export function normalizePushUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (!SAFE_LOCAL_PATH_RE.test(raw)) return null;
  const normalized = raw === '/admin/shop/attention' ? '/admin/orders' : raw;
  return PUSH_ROUTE_PATTERNS.some(pattern => pattern.test(normalized)) ? normalized : null;
}

function isPositiveSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function parseRecipientNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return isPositiveSafeInt(raw) ? raw : null;
  if (typeof raw !== 'string' || !POSITIVE_INT_RE.test(raw)) return null;
  const parsed = Number(raw);
  return isPositiveSafeInt(parsed) ? parsed : null;
}

function tapPayloadData(response: NotificationResponseLike): Record<string, unknown> {
  const raw = response?.notification?.request?.content?.data;
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

/** Parse and validate an Expo notification response into a safe push tap, or null if malformed/unregistered. */
export function parsePushTap(response: NotificationResponseLike): PushTap | null {
  const identifier = tapIdentifier(response);
  const data = tapPayloadData(response);
  const url = normalizePushUrl(data.url);
  if (!identifier || !url) return null;
  const recipient = data.recipient === undefined ? undefined : parseRecipientNumber(data.recipient);
  if (recipient === null) return null;
  const kind = typeof data.kind === 'string' ? data.kind : undefined;
  return { identifier, url, kind, recipient };
}

function isPendingDriverAllowedTarget(tap: PushTap): boolean {
  if (tap.kind === 'support_reply') return tap.url === '/support';
  if (tap.kind === 'approved') return tap.url === '/driver';
  return false;
}

/** A captain awaiting approval may still open their own support reply or approval notice before foreground refresh. */
export function isPendingDriverTap(tap: PushTap, user: PushAccount['user']): boolean {
  if (user.status !== 'pending' || user.role !== 'driver') return false;
  return tap.recipient === user.id && isPendingDriverAllowedTarget(tap);
}

/** Confirm the signed-in account matches the tap's recipient binding and active/allowed pending status. */
export function canAccountOpenTap(tap: PushTap, account: PushAccount): boolean {
  if (tap.recipient !== undefined && tap.recipient !== account.user.id) return false;
  return account.user.status === 'active' || isPendingDriverTap(tap, account.user);
}

export function accountActiveMode(account: PushAccount): AccountMode | undefined {
  return account.accountProfile?.mode ?? account.user.accountMode;
}

export function accountHasProfiles(account: PushAccount): boolean {
  return account.user.role !== 'admin' && Boolean(account.accountProfile || account.user.accountMode);
}

export function shopServiceEnabled(account: PushAccount): boolean {
  const services = account.capabilities?.enabledServices;
  return !services || services.includes('shop');
}

/** Registered home route for the currently active profile and enabled service catalogue. */
export function homeRouteForAccount(account: PushAccount): string {
  if (account.user.role === 'admin') return '/admin';
  if (account.user.role === 'driver') return '/driver';
  if (accountActiveMode(account) !== 'shop') return '/';
  if (shopServiceEnabled(account)) return '/merchant';
  return accountHasProfiles(account) ? '/profiles' : '/';
}

function resolveCustomerTabRoute(url: string, account: PushAccount): string | null {
  if (account.user.role !== 'customer') return null;
  return accountActiveMode(account) === 'shop' ? null : url;
}

function resolveMerchantRoute(url: string, account: PushAccount): string | null {
  if (account.user.role !== 'customer') return null;
  if (!shopServiceEnabled(account)) return homeRouteForAccount(account);
  const mode = accountActiveMode(account);
  return !mode || mode === 'shop' ? url : null;
}

function resolveAdminRoute(url: string, account: PushAccount): string | null {
  if (account.user.role !== 'admin') return null;
  return url === '/admin/merchants' && !shopServiceEnabled(account) ? '/admin' : url;
}

function resolveDriverRoute(url: string, account: PushAccount): string | null {
  if (account.user.role !== 'driver') return null;
  const mode = accountActiveMode(account);
  return !mode || mode === 'captain' ? url : null;
}

type RouteMatcher = {
  match: RegExp;
  resolve: (url: string, account: PushAccount) => string | null;
};

const ROUTE_MATCHERS: readonly RouteMatcher[] = [
  { match: /^\/$/, resolve: (_url, account) => homeRouteForAccount(account) },
  { match: /^\/support$/, resolve: url => url },
  { match: ORDER_ROUTE_RE, resolve: url => url },
  { match: PROFILE_ROUTE_RE, resolve: (url, account) => (accountHasProfiles(account) ? url : null) },
  { match: DRIVER_ROUTE_RE, resolve: resolveDriverRoute },
  { match: ADMIN_ROUTE_RE, resolve: resolveAdminRoute },
  { match: CUSTOMER_TAB_RE, resolve: resolveCustomerTabRoute },
  { match: MERCHANT_ROUTE_RE, resolve: resolveMerchantRoute },
];

/** Resolve a normalized notification path for the given account, role, active profile mode, and enabled services. */
export function resolvePushRoute(url: string, account: PushAccount): string | null {
  const matcher = ROUTE_MATCHERS.find(entry => entry.match.test(url));
  return matcher ? matcher.resolve(url, account) : null;
}

/** Safe fallback in profile-switching accounts when a valid non-admin route belongs to another profile or withdrawn service. */
export function profileFallbackRoute(url: string, account: PushAccount): string | null {
  if (url.startsWith('/admin') || !accountHasProfiles(account)) return null;
  if (url.startsWith('/merchant') && !shopServiceEnabled(account)) return homeRouteForAccount(account);
  return '/profiles';
}

export function extractOrderId(url: string): string | null {
  return ORDER_DETAIL_RE.exec(url)?.[1] ?? null;
}

/** Whether the mounted navigator's role/mode guards already match the fresh server account snapshot. */
export function modesAligned(local: PushAccount, current: PushAccount): boolean {
  return local.user.role === current.user.role && accountActiveMode(local) === accountActiveMode(current);
}
