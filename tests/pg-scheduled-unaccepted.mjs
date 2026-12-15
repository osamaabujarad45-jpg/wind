// Persistence gate runs the RIDE-12 sweep cases against a real isolated PostgreSQL schema, including migration 58 on an existing database.
process.env.WIND_UNACCEPTED_TEST_POSTGRES = '1';
await import('./scheduled-unaccepted.test.mjs');
