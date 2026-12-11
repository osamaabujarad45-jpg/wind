// Sender recipient/return flows on PostgreSQL (schema 56): the same assertions as
// tests/order-recipient-return.test.mjs, against the migrated PG schema.
import { freshPostgres, selectRuntime } from './pg-support.mjs';
const pg = await freshPostgres('order_recipient');
await pg.database.close();
selectRuntime(pg.schema);
await import('./order-recipient-return.test.mjs');
