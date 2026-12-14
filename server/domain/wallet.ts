// Horizon 2 — Pillar 3: Additive authenticated customer wallet summary route (`GET /api/me/wallet`).
// Reads the caller's own active, unexpired, unredeemed promo/goodwill/referral credits on both SQLite & PostgreSQL
// with zero schema migrations and wraps them in the canonical multi-currency minor-unit wallet contract.
import { activeMarket } from '../../src/market-pack.ts';
import { buildCustomerWalletSummary, type WalletBalanceSummary } from '../../src/wallet-contract.ts';
import type { Role, User } from '../../src/model.ts';
import type { Row } from '../db/persistence.ts';

type Register = (method: string, path: string, handler: (ctx: { user: User }) => Promise<unknown>) => unknown;

export type WalletDeps = {
  need: (user: User, ...roles: Role[]) => void;
  needActive: (user: User) => void;
  limit: (key: string, maximum: number, windowMs: number) => Promise<void>;
  identityKey: (kind: string, value: string | number) => string;
  all: (sql: string, ...args: (string | number | null)[]) => Promise<Row[]>;
  configuredMarket?: string | null;
};

export async function customerWalletSummary(
  deps: Pick<WalletDeps, 'all' | 'configuredMarket'>,
  userId: number,
  now = Date.now(),
): Promise<WalletBalanceSummary> {
  const rows = await deps.all(
    `SELECT p.code, p.amount, p.expires_at
       FROM promo_owners w
       JOIN promo_codes p ON p.id = w.promo_id
      WHERE w.user_id = ?
        AND p.active = 1
        AND p.expires_at > ?
        AND NOT EXISTS (
          SELECT 1 FROM promo_redemptions pr
          JOIN orders o ON o.id = pr.order_id
          WHERE pr.promo_id = p.id AND o.status <> 'cancelled'
        )
      ORDER BY p.expires_at ASC, p.code ASC`,
    userId,
    now,
  );
  return buildCustomerWalletSummary(
    activeMarket(deps.configuredMarket),
    rows.map(r => ({ code: r.code, amount: Number(r.amount), expiresAt: Number(r.expires_at) })),
    now,
  );
}

export function registerWalletRoutes(route: Register, deps: WalletDeps): void {
  route('GET', '/api/me/wallet', async ({ user }) => {
    deps.need(user, 'customer');
    deps.needActive(user);
    await deps.limit(deps.identityKey('wallet', user.id), 120, 10 * 60_000);
    return customerWalletSummary(deps, user.id);
  });
}
