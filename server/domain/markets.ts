// Horizon 1: additive public market discovery routes (GET /api/markets, GET /api/markets/:id).
import { activeMarket, marketById, marketPacks, publicMarketSummary } from '../../src/market-pack.ts';

type Register = (method: string, path: string, handler: (ctx: { params: string[] }) => Promise<unknown> | unknown, isPublic?: boolean) => unknown;
type Deps = {
  fail: (status: number, message: string) => never;
  configuredMarket?: string | null;
};

export function registerMarketRoutes(route: Register, deps: Deps) {
  route('GET', '/api/markets', () => {
    const active = activeMarket(deps.configuredMarket);
    return {
      activeMarket: publicMarketSummary(active),
      markets: marketPacks.map(publicMarketSummary),
    };
  }, true);

  route('GET', '/api/markets/([^/]+)', ({ params }) => {
    const found = marketById(params[0] ?? '');
    if (!found) deps.fail(404, 'not_found');
    return publicMarketSummary(found);
  }, true);
}
