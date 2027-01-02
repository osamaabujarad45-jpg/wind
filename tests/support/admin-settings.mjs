// Setup-only writes use the same precondition as the admin form. Race and API contract tests
// call the route directly so they can submit a deliberately stale or missing precondition.
export async function saveAdminSettings(call, token, patch) {
  const { settings, pickupPayPerKm } = await call('/me?payroll=1', { token });
  const current = { ...settings, pickupPayPerKm };
  const expected = Object.fromEntries(Object.keys(patch).map(key => [key, current[key]]));
  const payroll = Object.hasOwn(patch, 'pickupPayPerKm') || Object.hasOwn(patch, 'shopHandoverMinutes');
  return call(payroll ? '/admin/settings?payroll=1' : '/admin/settings', { token, body: { ...patch, expected } });
}
