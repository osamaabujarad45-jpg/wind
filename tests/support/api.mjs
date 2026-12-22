// Shared JSON client for the server tests: sends one request, asserts the status, returns the parsed body.
import assert from 'node:assert/strict';
import { reconcileShift } from '../../scripts/shift-reconcile.mjs';

/**
 * `call(path, { token, partnerKey, body, method, expect })` against the server whose origin `base()` returns.
 * `base` is a getter so a test can create its server after this helper is made. Pass `fetchImpl` when the test
 * replaces the global fetch and still needs the real one.
 */
export function apiCaller(base, fetchImpl = (...args) => fetch(...args)) {
  return async function call(path, { token, partnerKey, body, method, expect = 200 } = {}) {
    let res;
    try {
      res = await fetchImpl(base() + path, {
        method: method ?? (body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(partnerKey && { 'X-Partner-Key': partnerKey }) },
        body: body && JSON.stringify(body),
      });
    } catch (cause) { throw new Error(`Test request failed: ${path}`, { cause }); }
    const data = await res.json();
    assert.equal(res.status, expect, `${path}: ${JSON.stringify(data)}`);
    return data;
  };
}

/** The shift report must close on exactly what the app shows each captain owes; returns the report. */
export async function assertShiftMatchesApp(call, adminToken, dbPath) {
  const report = reconcileShift(dbPath, 0, Date.now() + 366 * 86_400_000);
  const app = await call('/admin/cash', { token: adminToken });
  assert.ok(app.length > 0);
  for (const row of app)
    assert.equal(Number(report.drivers.find(d => d.driver_id === row.driverId)?.closing_owed_cents), row.owedCents, `captain ${row.driverId}`);
  assert.equal(report.totals.ledgerUnexplainedAgorot, 0);
  return report;
}
