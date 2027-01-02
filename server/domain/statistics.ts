import type { DriverStats, Service } from '../../src/model.ts';
import type { Persistence } from '../db/persistence.ts';
import { toCustomerStats, toDriverStats, type CustomerStats } from './ratings.ts';

// The legacy profile has one pair of score fields. Only populate it when both scores refer to one service.
const oneRatedService = 'COUNT(DISTINCT service) FILTER (WHERE rating IS NOT NULL OR price_rating IS NOT NULL) = 1';

// Each aggregate belongs to the current async reader/transaction. Never cache an uncommitted promise globally.
export async function driverStatistics(
  reader: Pick<Persistence, 'one' | 'memo'>,
  id: number,
  finishedSql: string,
  service?: Service,
): Promise<DriverStats> {
  return reader.memo(`driver-stats:${id}:${finishedSql}:${service ?? '*'}`, async () => {
    const filter = service ? ' AND service = ?' : '';
    const params = service ? [id, service] : [id];
    const scores = service ? 'AVG(rating) rating, AVG(price_rating) price_rating'
      : `CASE WHEN ${oneRatedService} THEN AVG(rating) END rating,
         CASE WHEN ${oneRatedService} THEN AVG(price_rating) END price_rating`;
    const row = await reader.one(
      `SELECT ${scores},
        COUNT(*) FILTER (WHERE status IN (${finishedSql})) trips FROM orders WHERE driver_id = ?${filter}`,
      ...params,
    );
    return toDriverStats(row);
  });
}

export async function customerStatistics(
  reader: Pick<Persistence, 'one' | 'memo'>,
  id: number,
  finishedSql: string,
  service?: Service,
): Promise<CustomerStats> {
  return reader.memo(`customer-stats:${id}:${finishedSql}:${service ?? '*'}`, async () => {
    const filter = service ? ' AND service = ?' : '';
    const params = service ? [id, service] : [id];
    const row = await reader.one(
      `SELECT AVG(customer_rating) rating, COUNT(customer_rating) rated,
        COUNT(*) FILTER (WHERE status IN (${finishedSql})) trips FROM orders WHERE customer_id = ?${filter}`,
      ...params,
    );
    return toCustomerStats(row);
  });
}
