// Item options, batched changes and basket edits on PostgreSQL: the same assertions as tests/shop-variants-batch-w5.test.mjs.
import { freshPostgres, selectRuntime } from './pg-support.mjs';
const pg = await freshPostgres('shop_variants'); await pg.database.close(); selectRuntime(pg.schema);
await import('./shop-variants-batch-w5.test.mjs');
