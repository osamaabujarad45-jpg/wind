import type { DriverStats, Service } from '../../src/model.ts';
import type { Persistence } from '../db/persistence.ts';
import { toCustomerStats, toDriverStats, type CustomerStats } from './ratings.ts';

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
    const row = await reader.one(
      `SELECT AVG(rating) rating, AVG(price_rating) price_rating,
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
