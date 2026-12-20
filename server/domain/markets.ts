// Horizon 1 & Horizon 2: additive public market & payment-method discovery routes.
import { activeMarket, marketById, marketPacks, publicMarketSummary } from '../../src/market-pack.ts';
import type { Service } from '../../src/model.ts';
import { resolveMarketPaymentRails } from '../../src/payment-rails.ts';

type Register = (method: string, path: string, handler: (ctx: { params: string[]; query: URLSearchParams }) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;
type Deps = {
  fail: (status: number, message: string) => never;
  configuredMarket?: string | null;
  /** Strictly false in production unless an owner-approved live PSP is explicitly wired. */
  digitalProviderActive?: boolean;
  /** Public pre-login service allowlist so Welcome/Tour never advertise excluded lines (E01 / ONE-13). */
  enabledServices?: readonly Service[];
};

export function registerMarketRoutes(route: Register, deps: Deps) {
  route('GET', '/api/markets', () => {
    const active = activeMarket(deps.configuredMarket);
    return {
      activeMarket: publicMarketSummary(active),
      markets: marketPacks.map(publicMarketSummary),
      ...(deps.enabledServices ? { enabledServices: [...deps.enabledServices] } : {}),
    };
  }, true);

  route('GET', '/api/markets/([^/]+)', ({ params }) => {
    const found = marketById(params[0] ?? '');
    if (!found) deps.fail(404, 'not_found');
    return publicMarketSummary(found);
  }, true);

  route('GET', '/api/payments/methods', ({ query }) => {
    const hasMarketParam = query.has('market');
    const requested = (query.get('market') ?? '').trim();
    const target = hasMarketParam
      ? (requested ? marketById(requested) : undefined)
      : activeMarket(deps.configuredMarket);
    if (!target) deps.fail(404, 'not_found');
    return resolveMarketPaymentRails(target, { digitalProviderActive: deps.digitalProviderActive === true });
  }, true);
}
