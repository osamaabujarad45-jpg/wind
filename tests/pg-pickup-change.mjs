// Persistence gate runs the pickup-correction cases against a real isolated PostgreSQL schema, including migration 60.
process.env.WIND_PICKUP_TEST_POSTGRES = '1';
await import('./pickup-change.test.mjs');
