// Regression suite for the 18 Solid Ground bugs found in Ember 1.1 deep bug hunts (13 Dec 2026).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { foldPlace } from '../src/model.ts';

const cartStubs = {
  react: 'export const useSyncExternalStore = () => null;',
  './storage': 'export const storage = { get: async () => null, set: async () => {} };',
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/src/shop-cart.ts')) {
      if (specifier in cartStubs) return { url: `sg-cart:${specifier}`, shortCircuit: true };
      if (specifier === './model') return next('./model.ts', context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    return url.startsWith('sg-cart:') ? { format: 'module', source: cartStubs[url.slice(8)], shortCircuit: true } : next(url, context);
  },
});
const { readCart } = await import('../src/shop-cart.ts');
hooks.deregister();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

// 1. Orders search: per-account preset isolation, hydration gate + Arabic/Indic folding.
const ordersSrc = read('src/app/(customer)/orders.tsx');
assert.ok(ordersSrc.includes('`wind.orderPresets.${me.user.id}.v1`'), 'orders presets are namespaced per account');
assert.ok(ordersSrc.includes("storage.set('wind.orderPresets.v1', null)"), 'legacy unscoped presets key is dropped');
assert.ok(ordersSrc.includes('presetState.key !== presetsKey'), 'orders presets wait for hydration before saving');
assert.ok(ordersSrc.includes('foldPlace(query)'), 'orders search folds Arabic variants and Arabic-Indic digits');
assert.equal(foldPlace('أريحا'), foldPlace('اريحا'), 'hamza-less Arabic search matches Jericho');
assert.equal(foldPlace('٠٥٩٩١٢٣٤٥٦'), foldPlace('0599123456'), 'Arabic-Indic phone search matches Latin digits');

// 2. Order detail: route id in wrapper key + no stale closure overwrite on share/unshare.
const orderSrc = read('src/app/order/[id].tsx');
assert.match(orderSrc, /key=\{`\$\{me\?\.user\.id\}:\$\{me\?\.user\.role\}:\$\{me\?\.accountProfile\?\.revision \?\? ''\}:\$\{id \?\? ''\}`\}/, 'OrderScreen remounts OrderDetail per route id');
assert.doesNotMatch(orderSrc, /setData\(\{\s*\.\.\.order,\s*sharing:/, 'share/unshare never overwrite polled order with stale closure');

// 3. Trips & Earnings: unknown-status fallbacks and zero-earnings hero label.
const tripsSrc = read('src/app/driver/trips.tsx');
assert.ok(tripsSrc.includes('<OrderRow order={order} grounded />'), 'the captain’s trips are the same rows as everyone’s orders');
assert.ok(read('src/ui.tsx').includes('?? statusTone.completed') || read('src/ui.tsx').includes('?? stateLook.done'), 'their status badge guards unknown future statuses');
const earningsSrc = read('src/app/driver/earnings.tsx');
assert.ok(earningsSrc.includes('bucket.gross > 0 && bucket.commission > 0'), 'earnings hero omits percentage when gross is zero');
assert.ok(earningsSrc.includes('(tones[entryTone[entry.status]] ?? tones.warn).fg'), 'earnings entries guard unknown future statuses');

// 4. Captain application: refresh failure after successful POST still advances to review step.
const captainApplySrc = read('src/app/captain-apply.tsx');
assert.ok(captainApplySrc.includes('await refresh().catch(() => undefined);'), 'captain-apply tolerates transient /me refresh failure after POST');

// 5. RTL mirroring for OrderRow Badge and PlanCard action + stable useCopy callbacks.
const uiSrc = read('src/ui.tsx');
assert.ok(uiSrc.includes('const err = useCallback('), 'useCopy memoizes err callback by language so focus effects do not restart on rerender');
const partsSrc = read('src/parts.tsx');
assert.ok(partsSrc.includes('<Row><Badge label={state}'), 'OrderRow wraps Badge in Row so RTL right-aligns without shifting horizontal rows vertically');
assert.ok(partsSrc.includes("alignSelf: rtl ? 'flex-end' : 'flex-start'"), 'PlanCard action mirrors alignSelf in RTL');

// 6. Double-tap useOnce guards on auth, PasswordCard, driver availability, and merchant apply.
const authSrc = read('src/app/auth.tsx');
assert.ok(authSrc.includes('const once = useOnce();') && (authSrc.match(/await once\(async \(\) => \{/g)?.length ?? 0) >= 3, 'auth reset/submit/entraSignIn guarded by useOnce');
assert.ok(partsSrc.includes('const once = useOnce();'), 'PasswordCard.save guarded by useOnce');
const driverIndexSrc = read('src/app/driver/index.tsx');
assert.ok(driverIndexSrc.includes('availabilityOnce(async () => {'), 'driver toggleAvailability guarded by useOnce');
const merchantIndexSrc = read('src/app/merchant/index.tsx');
assert.ok(merchantIndexSrc.includes('const once = useOnce();') && merchantIndexSrc.includes('await once(async () => {'), 'merchant Apply.apply guarded by useOnce');

// 7. Admin console: merchant optimistic concurrency, bicycle plate clearing, and approvals partial-load resilience.
const shopDomainSrc = read('server/domain/shop.ts');
assert.ok(shopDomainSrc.includes('updatedAt: Number(m.updated_at)'), 'merchantView exposes updatedAt to operators');
const adminMerchantsSrc = read('src/app/admin/merchants.tsx');
assert.ok(adminMerchantsSrc.includes('expectedUpdatedAt: baseUpdatedAt'), 'admin merchants sends expectedUpdatedAt on saves');
assert.match(adminMerchantsSrc, /m\.status === 'pending' && !m\.declined && declining === null && <Button title=\{c\.reject\}/, 'a waiting shop can be refused, not only approved');
assert.match(merchantIndexSrc, /merchant\.declined\) return <Apply [^>]*refused=\{merchant\}/, 'a refused shop sees the answer and can apply again');
const adminUsersSrc = read('src/app/admin/users.tsx');
assert.ok(adminUsersSrc.includes("editing.vehicle === 'bicycle' ? null : editing.plate.trim() || null"), 'admin users clears stale plate when switching driver to bicycle');
const adminApprovalsSrc = read('src/app/admin/approvals.tsx');
assert.ok(adminApprovalsSrc.includes('const anyLoaded ='), 'admin approvals renders loaded sections even when a sibling endpoint fails');

// 8. Booking & search: reverse-geocode sequence guard (including swapStops), 60s /roads polling, and saved-place POI dedupe.
const bookSrc = read('src/app/book.tsx');
assert.ok(bookSrc.includes("useApi<Road[]>('/roads', 60_000)"), 'book screen polls /roads every 60s');
assert.ok(bookSrc.includes('const describeSeq = useRef(0);') && bookSrc.includes('if (describeSeq.current === seq)'), 'book screen guards late GPS reverse-geocode against overwriting newer pickup notes');
assert.match(bookSrc, /const swapStops = \(\) => \{[^\n]*\n\s*describeSeq\.current\+\+;/, 'swapStops invalidates pending GPS reverse-geocode');
const tripSearchSrc = read('src/trip-search.tsx');
assert.ok(tripSearchSrc.includes('const shownHits = shown?.hits.filter('), 'trip-search dedupes server POI hits against saved places');

// 9. Shop cart: closed-shop quantity guard + retry receipt error surfacing + readCart open compatibility.
const cartSrc = read('src/app/shop/cart.tsx');
assert.ok(cartSrc.includes("code === 'shop_closed'"), 'shop_closed triggers cart refresh review');
assert.ok(cartSrc.includes('canIncrease={cart.open !== false}'), 'shop cart blocks quantity increases when shop is closed');
assert.ok(cartSrc.includes("if (action === 'retry' && receiptError) setError(err(receiptError));"), 'manual retry surfaces offline receipt error');
const baseCart = {
  merchantId: 1, merchantName: 'Shop', city: 'ramallah', minOrderAgorot: 2000, deliveryFeeAgorot: 1000, serviceFeeAgorot: 0,
  lines: [{ itemId: 10, nameAr: 'خبز', nameEn: 'Bread', unitAgorot: 500, byWeight: false, qtyMilli: 1000, policy: 'ask_first' }],
};
assert.deepEqual(readCart(baseCart), baseCart, 'legacy cart without open flag still parses verbatim');
assert.deepEqual(readCart({ ...baseCart, open: false }), { ...baseCart, open: false }, 'cart with open: false parses cleanly');
assert.equal(readCart({ ...baseCart, open: 'yes' }), null, 'invalid open flag is rejected');

// 10. Server authz & chat idempotency: recorder-scoped cash receipts (A-01), support scope on incidents, savepoint-safe chat unique-violation replay.
const cashReceiptsSrc = read('server/domain/cash-receipts.ts');
assert.ok(cashReceiptsSrc.includes('WHERE request_id = ? AND recorded_by = ?'), 'cash receipt route stays scoped to the recording admin for A-01 recovery');
const serverMainSrc = read('server/main.ts');
assert.ok(serverMainSrc.includes("route('GET', '/api/admin/incidents', async ({ user }) => {\n  need(user, 'admin');\n  needStaff(await staffActor(persistence, user), fail, 'support');"), 'GET /api/admin/incidents requires support scope');
assert.ok(serverMainSrc.includes("route('POST', '/api/admin/incidents/:id/resolve', async ({ user, params, body }) => {\n  need(user, 'admin');\n  needStaff(await staffActor(persistence, user), fail, 'support');"), 'POST /api/admin/incidents/:id/resolve requires support scope');
assert.ok(serverMainSrc.includes("await persistence.savepoint(insertMessage);"), 'chat insert handles concurrent unique violation inside savepoint');

// 11. Driver tracking sheet wait cap raised above 2s with session/mount bailout.
const driverWorkSrc = read('src/driver-work.tsx');
assert.ok(driverWorkSrc.includes('mounted.current && actorRef.current === actor && apiSessionRevision() === session && waited < 60_000'), 'prepareTracking waits cleanly for system dialogs without dropping after 2s');

console.log('solid-ground-regressions: ok');
