import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shopEta } from '../src/shop-eta.ts';
import { shopSectionLabel } from '../src/shop-sections.ts';
import { readShopDelivery, shopAgreeLimitOptions } from '../src/shop-checkout.ts';

assert.deepEqual(shopEta({ prepMinutes: 17, busyExtraMinutes: 3, crowKm: 2 }), { low: 30, high: 40 });
assert.deepEqual(shopEta({ prepMinutes: 17, busyExtraMinutes: 3 }), { low: 20, high: 30 }, 'prep-only ETA has no address drive time');
assert.equal(shopSectionLabel('مخبوزات', 'en'), 'Bakery');
assert.equal(shopSectionLabel('ألبان', 'en'), 'Dairy');
assert.equal(shopSectionLabel('Typed by the shop', 'ar'), 'Typed by the shop');
assert.deepEqual(shopAgreeLimitOptions({ shopAgreeLimit: 0 }), [0]);
assert.deepEqual(shopAgreeLimitOptions({ shopAgreeLimit: 0.1 }), [0, 0.1, 0.2]);
assert.deepEqual(shopAgreeLimitOptions({ shopAgreeLimit: 0.3 }), [0, 0.3, 0.5]);
assert.deepEqual(shopAgreeLimitOptions({ shopAgreeLimit: 0.5 }), [0, 0.5]);

assert.match(readFileSync(new URL('../src/shop-cart.ts', import.meta.url), 'utf8'), /photo\?: string/);
const delivery = { requestId: '00000000-0000-4000-8000-000000000000', expectedGoodsAgorot: 100,
  agreeLimit: 0.5, dropoffCity: 'tulkarm', dropoffPoint: { latitude: 32.31, longitude: 35.03 }, dropoffNote: 'Gate', contact: '0599510003' };
assert.equal(readShopDelivery(delivery, delivery.requestId)?.agreeLimit, 0.5);
assert.equal(readShopDelivery({ ...delivery, agreeLimit: 0.7 }, delivery.requestId), null);

const rail = readFileSync(new URL('../src/wind-kit.tsx', import.meta.url), 'utf8');
assert.match(rail, /backgroundColor: live \? palette\.clay : done \? road : stateLook\.attention\.bg/);
assert.doesNotMatch(rail, /roadHere:[^\n]*palette\.clay/);
const shop = readFileSync(new URL('../server/domain/shop.ts', import.meta.url), 'utf8');
assert.match(shop, /COUNT\(merchant_rating\).*AVG\(merchant_rating\)/s, 'merchant ratings use one grouped query');
assert.match(shop, /count >= 3 \? Math\.round\(Number\(row\.rating\) \* 10\) \/ 10 : null/);
assert.match(shop, /merchant_items WHERE merchant_id = \? AND deleted_at IS NULL ORDER BY section, sort, id/);
assert.match(shop, /COUNT\(DISTINCT l\.order_id\).*HAVING COUNT\(DISTINCT l\.order_id\) >= 3/s, 'popular threshold is distinct completed orders');
assert.match(shop, /descriptionAr: description\(body\.descriptionAr\)/);
assert.match(shop, /hasDropoff && body\.lines !== undefined\) fail\(400, 'invalid_input'\)/);
assert.match(shop, /SHOP_DESTINATION_CHANGED.*city: requested\.city, note/s);
assert.match(shop, /repeated\.city === r\.dropoff_city/);
const sqlite = readFileSync(new URL('../server/db/sqlite-shop.ts', import.meta.url), 'utf8');
assert.match(sqlite, /PRAGMA table_info\(merchant_items\)/);
assert.match(readFileSync(new URL('../server/db/postgres-schema.ts', import.meta.url), 'utf8'), /POSTGRES_SCHEMA_VERSION = 74/);
const cart = readFileSync(new URL('../src/app/shop/cart.tsx', import.meta.url), 'utf8');
assert.match(cart, /detail: shopNote\.trim\(\)/);
assert.match(cart, /shopFarOk/);
const store = readFileSync(new URL('../src/app/shop/[id].tsx', import.meta.url), 'utf8');
assert.match(store, /★ \${m\.rating\.toFixed\(1\)}/, 'store rating is compact and visible');
assert.match(store, /accessibilityLabel=\{aloud\(fill\(c\.shopRated/, 'store rating keeps its spoken label');
const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
assert.match(order, /JourneyRail step=\{railStep\} label=\{c\.tripProgress\} live=\{false\}/, 'awaiting approval shows a non-live journey rail');
const shopList = readFileSync(new URL('../src/app/shop/index.tsx', import.meta.url), 'utf8');
assert.match(shopList, /onChange=\{\(\) => setOpenOnly\(now => !now\)\}/, 'Open now toggles on and off');
assert.doesNotMatch(shopList, /onChange=\{value => setOpenOnly\(value === 'open'\)\}/, 'Open now is not a one-way filter');
console.log('shop W1A pure logic and source guards passed');
