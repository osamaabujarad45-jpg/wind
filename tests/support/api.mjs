// Shared JSON client for the server tests: sends one request, asserts the status, returns the parsed body.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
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
  const end = Date.now() + 366 * 86_400_000;
  const report = reconcileShift(dbPath, 0, end);
  const app = await call('/admin/cash', { token: adminToken });
  assert.ok(app.length > 0);
  assert.equal(report.drivers.length, app.length);
  for (const row of app)
    assert.equal(Number(report.drivers.find(d => d.driver_id === row.driverId)?.closing_owed_cents), row.owedCents, `captain ${row.driverId}`);
  for (const key of ['ledgerUnexplainedAgorot', 'undatedFinishedOrders', 'floatCommAnomalies']) assert.equal(report.totals[key], 0, key);
  // Split the history at each money time: one shift must open on what the shift before it closed on, with nothing counted twice or lost.
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const shop = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'shop_ledger'").get();
  const times = db.prepare(`SELECT completed_at AS at FROM orders WHERE completed_at IS NOT NULL UNION SELECT created_at FROM cash_entries
    ${shop ? "UNION SELECT created_at FROM shop_ledger WHERE book = 'captain'" : ''} ORDER BY at`).all().map(row => Number(row.at));
  db.close();
  for (const at of times.filter((_, i) => i % Math.ceil(times.length / 12) === 0)) {
    const before = reconcileShift(dbPath, 0, at), after = reconcileShift(dbPath, at, end);
    assert.equal(after.totals.openingOwedCents, before.totals.closingOwedCents, `split at ${at}`);
    assert.equal(before.totals.shiftShopCents + after.totals.shiftShopCents, report.totals.shiftShopCents, `shop split at ${at}`);
    assert.equal(after.totals.closingOwedCents, report.totals.closingOwedCents);
    assert.equal(before.totals.ledgerUnexplainedAgorot + after.totals.ledgerUnexplainedAgorot, 0);
  }
  return report;
}
