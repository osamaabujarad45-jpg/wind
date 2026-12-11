// Persistence gate runs the TRK-11 lost-item cases against a real isolated PostgreSQL schema.
process.env.WIND_LOST_ITEM_TEST_POSTGRES = '1';
await import('./support-lost-item.test.mjs');
