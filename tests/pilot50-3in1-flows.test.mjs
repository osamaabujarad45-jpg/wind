// Wave 3B: Ride, Parcel and Shop feel like one app. Saved places in shop checkout, editing a placed shop order, one share text per
// service with the handover code only in a message the customer sends, the shop's preparing step on /track (never its codes or
// people), "again" and "report" from a receipt, and the shop inbox: filters and an offline copy. Pure Node; the /track contract
// itself is asserted end to end in tests/shop-flow.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copy, fill } from '../src/copy.ts';
import { adminShopCancels, city, merchantRejects } from '../src/model.ts';
import { bucketCounts, filterOrders, merchantBucket, merchantFilters, merchantSnapshot, readMerchantSnapshot, MERCHANT_SNAPSHOT_ROWS } from '../src/merchant-orders.ts';
import { counterProblem, merchantOrderOver, merchantStep } from '../src/merchant-order-state.ts';
import { receiptActions } from '../src/receipt-actions.ts';
import { sendToRecipient, shareMessage, shareableCode, whatsappLink } from '../src/share-message.ts';
import { answerShopNote, canEditShopLines, canEditShopNote, draftQty, newShopEditDraft, refreshShopEditDraft, setDraftQty, shopEditBody } from '../src/shop-edit.ts';
import { selectedShopPlace, shopPlaceChoices } from '../src/shop-places.ts';
import { fetchReorder, reorderChanges } from '../src/shop-reorder.ts';
import { publicShopState, shopStepOpen, trackShopKey, trackShopStates } from '../src/track-shop.ts';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { en, ar } = copy;

// ---- /track: the shop's step, nothing else ----
assert.deepEqual(trackShopStates, ['pending', 'accepted', 'preparing', 'awaiting_approval', 'ready', 'handed_over']);
assert.equal(publicShopState(null), 'pending', 'a shop that has not answered is pending');
assert.equal(publicShopState(undefined), 'pending');
for (const state of trackShopStates.slice(1)) assert.equal(publicShopState(state), state);
assert.equal(publicShopState('<script>'), 'pending', 'an unknown word is never echoed');
assert.equal(publicShopState('pending'), 'pending');
for (const state of trackShopStates) { assert.ok(en[trackShopKey(state)] && ar[trackShopKey(state)], `${state} reads in both languages`); }
assert.equal(trackShopKey('awaiting_approval'), 'shop_preparing', 'the recipient has nothing to answer');
assert.deepEqual(['requested', 'searching', 'assigned', 'at_pickup', 'in_transit', 'completed', 'cancelled'].filter(shopStepOpen), ['requested', 'searching', 'assigned', 'at_pickup']);
const server = source('server/main.ts');
const trackView = server.slice(server.indexOf('async function trackView('), server.indexOf('// One dispute per finished order'));
assert.match(trackView, /r\.service === 'shop' && shopStepOpen\(r\.status\)/, 'only an open shop order carries a step');
assert.match(trackView, /SELECT merchant_state FROM shop_orders WHERE order_id = \?/, 'the step is the only shop column read for the public page');
assert.match(trackView, /\.\.\.\(shopState && \{ shopState \}\)/);
assert.ok(!/pickup_code|handover_code|owner_user_id|merchants|shop_lines/.test(trackView.slice(trackView.indexOf('const shopState'), trackView.indexOf('const shopState') + 400)), 'no shop code, owner or goods reach /track');
const track = source('src/app/track/[token].tsx');
assert.match(track, /data\.shopState && shopStepOpen\(data\.status\)[\s\S]*?c\[trackShopKey\(data\.shopState\)\]/, 'the page names the step in the reader\'s language');
assert.match(track, /SUPPORT_URL[\s\S]*?c\.support/, 'a guest keeps the public support entry (TRK-05)');

// ---- saved places in shop checkout ----
const tulkarm = city('tulkarm'), ramallah = city('ramallah');
const saved = [
  { id: 4, label: 'other', city: 'tulkarm', note: 'Clinic gate', point: tulkarm },
  { id: 3, label: 'work', city: 'ramallah', note: 'Office', point: ramallah },
  { id: 2, label: 'work', city: 'tulkarm', note: 'Shop door', point: { latitude: tulkarm.latitude + 0.002, longitude: tulkarm.longitude } },
  { id: 1, label: 'home', city: 'tulkarm', note: 'Blue door', point: tulkarm },
  { id: 5, label: 'home', city: 'tulkarm', note: 'No pin yet' },
  { id: 6, label: 'other', city: 'tulkarm', note: 'Pinned elsewhere', point: ramallah },
];
const choices = shopPlaceChoices(saved, 'tulkarm');
assert.deepEqual(choices.map(choice => choice.id), [1, 2, 4], 'Home, Work, Other; only pinned, same-town places');
assert.deepEqual(shopPlaceChoices(undefined, 'tulkarm'), []);
assert.deepEqual(shopPlaceChoices(saved, 'ramallah').map(choice => choice.id), [3]);
assert.equal(shopPlaceChoices(Array.from({ length: 9 }, (_, i) => ({ id: i + 1, label: 'other', city: 'tulkarm', note: 'x', point: tulkarm })), 'tulkarm').length, 4, 'a short row');
assert.equal(selectedShopPlace(choices, tulkarm, 'Blue door'), 1);
assert.equal(selectedShopPlace(choices, tulkarm, 'Edited note'), null, 'editing the note releases the chip');
assert.equal(selectedShopPlace(choices, null, 'Blue door'), null);
const cart = source('src/app/shop/cart.tsx');
assert.match(cart, /useApi<Places>\('\/me\/places', 60_000\)/);
const body = cart.split('<Screen footer={footer} scrollRef={scroll}>')[1];
assert.ok(body.indexOf('shopDeliverTo') < body.indexOf('<ShopSavedPlaces') && body.indexOf('<ShopSavedPlaces') < body.indexOf('shopCashAtDoor'), 'the chips sit in the delivery section');
assert.match(cart, /onSelect=\{setDeliveryAddress\}/, 'a chip fills the same pin and note the form edits');

// ---- editing a placed shop order ----
const line = (id, itemId, qtyMilli, extra = {}) => ({ id, itemId, nameAr: 'خبز', nameEn: `Item ${id}`, policy: 'remove', byWeight: false, qtyMilli, unitAgorot: 500, estimateAgorot: 500, removed: false, ...extra });
const placed = { service: 'shop', status: 'requested', dropoffNote: 'Second floor',
  shop: { role: 'customer', canEditLines: true, basketRevision: 7, state: null, lines: [line(1, 10, 1000), line(2, 11, 2000), line(3, null, 1000, { removed: true })] } };
assert.equal(canEditShopNote(placed), true);
assert.equal(canEditShopLines(placed), true);
assert.equal(canEditShopLines({ ...placed, shop: { ...placed.shop, canEditLines: false } }), false, 'after the shop accepts the basket is closed');
assert.equal(canEditShopNote({ ...placed, status: 'in_transit' }), false, 'the captain has the goods');
assert.equal(canEditShopNote({ ...placed, shop: { ...placed.shop, state: 'handed_over' }, status: 'at_pickup' }), false);
assert.equal(canEditShopNote({ ...placed, shop: { ...placed.shop, role: 'merchant' } }), false, 'only the customer edits');
assert.equal(canEditShopNote({ ...placed, service: 'parcel' }), false);
assert.equal(shopEditBody(placed, newShopEditDraft(placed)), null, 'nothing changed');
assert.equal(shopEditBody(placed, { ...newShopEditDraft(placed), note: 'ab' }), null, 'a note under three letters is refused as at checkout');
assert.deepEqual(shopEditBody(placed, { ...newShopEditDraft(placed), note: '  Third floor  ' }), { dropoffNote: 'Third floor', expectedDropoffNote: 'Second floor' });
assert.deepEqual(shopEditBody(placed, { ...newShopEditDraft(placed), qty: { 2: 3000 } }),
  { lines: [{ lineId: 1, itemId: 10, qtyMilli: 1000, policy: 'remove' }, { lineId: 2, itemId: 11, qtyMilli: 3000, policy: 'remove' }], basketRevision: 7 });
assert.equal(shopEditBody({ ...placed, shop: { ...placed.shop, basketRevision: 8 } }, { ...newShopEditDraft(placed), qty: { 2: 3000 } }), null, 'quantities typed for an older basket are never sent for a newer one');
let draft = setDraftQty(placed, newShopEditDraft(placed), 1, 0);
assert.equal(draftQty(placed, draft, 1), 0);
assert.deepEqual(shopEditBody(placed, draft).lines, [{ lineId: 2, itemId: 11, qtyMilli: 2000, policy: 'remove' }], 'a zero takes the line off');
assert.equal(setDraftQty(placed, draft, 2, 0), draft, 'a basket keeps one line');
assert.equal(shopEditBody({ ...placed, shop: { ...placed.shop, lines: [line(1, null, 1000)] } }, { ...newShopEditDraft(placed), qty: { 1: 2000 } }), null, 'a line with no item cannot be re-priced');
assert.equal(shopEditBody({ dropoffNote: null, shop: placed.shop }, { note: 'Gate 2', noteFrom: '', qty: {} }).dropoffNote, 'Gate 2');
{ // Another device changes the note while this form is open: a quantity edit never sends the old one back.
  const moved = { ...placed, dropoffNote: 'Desk B' }, open = { ...newShopEditDraft(placed), qty: { 2: 3000 } };
  assert.equal(shopEditBody(moved, open).dropoffNote, undefined, 'an untouched note is not sent, even before the form catches up');
  assert.deepEqual(refreshShopEditDraft(moved, open), { ...open, note: 'Desk B', noteFrom: 'Desk B' }, 'an untouched note follows the saved one and the quantities stay');
  const written = { ...open, note: 'Gate 2' };
  assert.equal(refreshShopEditDraft(moved, written), written, 'a note being written stays');
  assert.equal(shopEditBody(moved, written).expectedDropoffNote, 'Second floor', 'and names the note it was changing');
  assert.equal(shopEditBody(moved, { ...written, note: 'Second floor ' }).dropoffNote, undefined, 'typed and put back is not a change');
  assert.equal(shopEditBody(moved, { ...open, qty: {}, note: 'Desk B' }), null, 'the note both devices wrote needs no save');
  assert.equal(shopEditBody(moved, answerShopNote(moved, written)).expectedDropoffNote, 'Desk B', 'after the refusal, saving again answers the newer note');
  assert.equal(answerShopNote(moved, open), open, 'an untouched note never becomes a written one');
  const basket = { ...moved, shop: { ...placed.shop, basketRevision: 8 } };
  assert.deepEqual(refreshShopEditDraft(basket, written), { note: 'Gate 2', noteFrom: 'Second floor', qty: {}, basketRevision: 8 }, 'a changed basket restarts the quantities, not the written note');
  const settled = refreshShopEditDraft(basket, open);
  assert.equal(refreshShopEditDraft(basket, settled), settled, 'nothing moved: the same draft, so the form does not render again');
}
const ui = source('src/shop-ui.tsx');
assert.match(ui, /api<Order>\(`\/orders\/\$\{order\.id\}\/shop\/edit`, body\)/, 'the editor posts to the edit route');
assert.match(ui, /\(canEditShopNote\(order\) \|\| canEditShopLines\(order\)\) && <ShopEditor/);

// ---- one share text per service; the handover code only when sent on purpose ----
const url = 'https://wind.example/track/abc';
assert.equal(shareMessage(en, 'ride', url, '1234'), fill(en.shareMessage, { url }), 'a ride never carries a code');
assert.equal(shareMessage(en, 'parcel', url), fill(en.shareMessageParcel, { url }));
assert.equal(shareMessage(en, 'shop', url), fill(en.shareMessageShop, { url }));
assert.equal(shareMessage(en, 'shop', url, '4821'), `${fill(en.shareMessageShop, { url })}\n${fill(en.shareCodeLine, { code: '4821' })}`);
assert.equal(shareMessage(ar, 'parcel', url, '0007'), `${fill(ar.shareMessageParcel, { url })}\n${fill(ar.shareCodeLine, { code: '0007' })}`);
for (const bad of ['123', '12345', 'abcd', '', null, undefined]) assert.equal(shareableCode('parcel', bad), null, `${bad} is not a code`);
assert.equal(shareableCode('ride', '1234'), null);
assert.equal(shareableCode('shop', '1234'), '1234');
for (const phone of ['0599123456', '+970599123456', '00970599123456', '+972599123456', '059 912 3456']) {
  assert.equal(whatsappLink(phone, 'hi there').startsWith('https://wa.me/970599123456?text=hi%20there'), true, `${phone} is one line`);
}
assert.equal(whatsappLink('12345', 'x'), null);
assert.equal(whatsappLink(null, 'x'), null);
const opened = [], shared = [];
const io = { open: async link => { opened.push(link); }, share: async message => { shared.push(message); } };
assert.equal(await sendToRecipient('+972599123456', 'text', io), 'whatsapp');
assert.deepEqual([opened.length, shared.length], [1, 0]);
assert.equal(await sendToRecipient('0599123456', 'text', { ...io, open: async () => { throw new Error('not installed'); } }), 'share', 'WhatsApp failing falls back to the share sheet');
assert.deepEqual(shared, ['text']);
assert.equal(await sendToRecipient(null, 'plain', io), 'share', 'no number goes straight to the share sheet');
assert.equal(opened.length, 1);
assert.deepEqual(shared, ['text', 'plain']);
const orderScreen = source('src/app/order/[id].tsx');
assert.match(orderScreen, /shareMessage\(c, order\.service, url, withCode \? codeToShare : null\)/);
assert.match(orderScreen, /shareableCode\(order\.service, order\.handoverCode\)/);
assert.match(orderScreen, /shareOrder\('share', false, null\)/, 'the plain link never carries the code');
assert.ok(!/fill\(c\.shareMessage, \{ url \}\)/.test(orderScreen), 'no screen builds its own ride text');
assert.match(orderScreen, /isCustomer && live && !order\.safetyHold/, 'the code is offered only while the order is live');

// ---- receipt: again and report ----
const done = { id: 41, service: 'parcel', status: 'completed' };
assert.deepEqual(receiptActions(done, 'customer'), { again: { kind: 'book', href: { pathname: '/book', params: { again: '41', service: 'parcel' } } }, report: { pathname: '/support', params: { order: '41' } },
  lostItem: { pathname: '/support', params: { order: '41', topic: 'lost_item' } } });
assert.deepEqual(receiptActions({ ...done, service: 'ride' }, 'customer').again, { kind: 'book', href: { pathname: '/book', params: { again: '41', service: 'ride' } } });
assert.deepEqual(receiptActions({ ...done, service: 'shop' }, 'customer').again, { kind: 'shop' });
assert.deepEqual(receiptActions(done, 'driver'), { again: null, report: null, lostItem: null }, 'a captain\'s receipt is theirs alone');
assert.deepEqual(receiptActions(done, 'admin'), { again: null, report: null, lostItem: null });
assert.equal(receiptActions({ ...done, service: 'shop', status: 'in_transit' }, 'customer').again, null);
const receipt = source('src/app/receipt/[id].tsx');
assert.match(receipt, /reorderShop\(\{ id: order!\.id, customerId: me\?\.user\.id \?\? null \}/, 'the cart belongs to this account');
assert.ok(!/shopReplaceCart/.test(receipt), 'the receipt carries no sentence of its own: the shared flow asks');
const reorderFlow = ui.slice(ui.indexOf('export async function reorderShop('), ui.indexOf('/** Customer decision and basket'));
assert.match(reorderFlow, /fetchReorder\(order\.id, api\)/);
assert.match(reorderFlow, /currentCart\(order\.customerId \?\? undefined\)/);
assert.match(reorderFlow, /replaceCart\(cart\)[\s\S]*?router\.push\(\{ pathname: '\/shop\/cart'/);
assert.match(ui, /reorderShop\(order, \{ c, language, money, err \}, setError\)/, 'the order screen uses the same flow');
assert.match(receipt, /router\.push\(next\.report!\)/);
// the order screen and the receipt rebuild the cart the same way
const shopAgain = { merchant: { id: 7, name: 'Bakery', city: 'tulkarm', minOrderAgorot: 1000, deliveryFeeAgorot: 800, serviceFeeAgorot: 200 },
  lines: [{ itemId: 10, qtyMilli: 2000, policy: 'remove' }, { itemId: 99, qtyMilli: 1000, policy: 'ask' }],
  changes: [{ itemId: 10, nameAr: 'خبز', nameEn: 'Bread', kind: 'price', toAgorot: 650 }, { itemId: 99, nameAr: 'حليب', nameEn: 'Milk', kind: 'unavailable', toAgorot: null }] };
const items = [{ id: 10, nameAr: 'خبز', nameEn: 'Bread', priceAgorot: 650, byWeight: false, available: true, section: '' }];
assert.equal(reorderChanges(shopAgain, 'en', 'Not available now', n => `₪${n}`), 'Bread: ₪6.5\nMilk: Not available now');
assert.equal(reorderChanges({ changes: [] }, 'en', 'x', String), null);
const calls = [];
const result = await fetchReorder(41, async (path, bodyArg) => { calls.push([path, bodyArg]); return shopAgain; });
assert.deepEqual(calls, [['/orders/41/shop/again', {}]]);
assert.deepEqual(result, { kind: 'choose_fresh', merchantId: 7 }, 'a legacy response cannot attest to the original unit');
const attested = { ...shopAgain, basketTermsVersion: 1, lines: [{ ...shopAgain.lines[0], byWeight: false }], items };
const selectedAgain = await fetchReorder(41, async () => attested);
assert.equal(selectedAgain.kind, 'cart');
assert.deepEqual(selectedAgain.cart, { merchantId: 7, merchantName: 'Bakery', city: 'tulkarm', minOrderAgorot: 1000, deliveryFeeAgorot: 800, serviceFeeAgorot: 200,
  lines: [{ itemId: 10, nameAr: 'خبز', nameEn: 'Bread', unitAgorot: 650, byWeight: false, qtyMilli: 2000, policy: 'remove' }] });
for (const uncertain of [{ ...attested, basketTermsVersion: 2 }, { ...attested, lines: [shopAgain.lines[0]] },
  { ...attested, items: [{ ...items[0], byWeight: true }] }, { ...attested, items: undefined }])
  assert.deepEqual(await fetchReorder(41, async () => uncertain), { kind: 'choose_fresh', merchantId: 7 });

// ---- shop inbox: filters and the offline copy ----
const shopOrder = (id, status, state, extra = {}) => ({ id, status, service: 'shop', shop: { state, lines: [line(1, 10, 1000), line(2, 11, 1000, { removed: true })], goodsAgorot: 1500, pickupCode: '4321', ...extra } });
const inbox = [shopOrder(1, 'requested', null), shopOrder(2, 'requested', 'accepted'), shopOrder(3, 'requested', 'preparing'), shopOrder(4, 'requested', 'awaiting_approval'),
  shopOrder(5, 'searching', 'ready'), shopOrder(6, 'assigned', 'ready'), shopOrder(7, 'in_transit', 'handed_over'), shopOrder(8, 'completed', 'handed_over'), shopOrder(9, 'cancelled', null)];
assert.deepEqual(inbox.map(merchantBucket), ['new', 'preparing', 'preparing', 'preparing', 'ready', 'ready', 'done', 'done', 'done']);
// An order that ended keeps its last shop step ("ready", "preparing"): the shop reads the ending, in its own words, and is offered no step.
// The captain at the counter reported a missing item: the row read just "Preparing", in the middle of the list, and the page still offered a code
// the server refuses until the shop has packed it again.
const reported = { status: 'at_pickup', shop: { state: 'preparing', handoverException: 'missing_item' } };
for (const words of [copy.en, copy.ar]) assert.equal(merchantStep(words, reported), words.adminAttn_handover);
assert.equal(merchantStep(copy.en, { status: 'at_pickup', shop: { state: 'preparing', handoverException: null } }), copy.en.merchantState_preparing);
assert.deepEqual([reported, { ...reported, status: 'cancelled' }, { ...reported, shop: { ...reported.shop, state: 'awaiting_approval' } }].map(counterProblem), [true, false, false]);
assert.match(source('src/app/merchant/order/[id].tsx'), /const code4 = !over && s\.pickupCode && !s\.handoverException &&/);
assert.match(source('src/app/merchant/index.tsx'), /\[\.\.\.fresh, \.\.\.waiting\.filter\(counterProblem\), /);
assert.match(source('src/merchant-settings.tsx'), /c\.adminShopPayable, \{ r:/, 'why nothing is payable yet stands beside the amount');
const endedStep = (status, state, cancelReason, words = copy.en) => merchantStep(words, { status, shop: { state, cancelReason } });
assert.equal(endedStep('completed', 'handed_over'), copy.en.completed, 'a delivered order does not stay "With the captain"');
assert.equal(endedStep('at_pickup', 'ready'), copy.en.merchantState_ready);
assert.equal(endedStep('cancelled', null, 'customer_before_accept'), 'Customer cancelled');
assert.equal(endedStep('cancelled', null, 'out_of_stock', copy.ar), `${copy.ar.cancelled} · ${copy.ar.merchantReject_out_of_stock}`);
for (const reason of ['customer_before_accept', 'accept_expired', 'below_minimum', ...adminShopCancels, ...merchantRejects]) for (const words of [copy.ar, copy.en]) {
  const said = endedStep('cancelled', 'preparing', reason, words);
  assert.ok(said && !said.includes('undefined') && said !== words.cancelled, reason);
  assert.notEqual(said, words[`shopCancel_${reason}`], `${reason}: the customer's sentence is not the shop's`);
}
assert.ok(merchantOrderOver({ status: 'cancelled' }) && !merchantOrderOver({ status: 'returning' }));
const shopOrderScreen = source('src/app/merchant/order/[id].tsx');
assert.match(shopOrderScreen, /preparing = s\.state === 'preparing' && !over/);
assert.match(shopOrderScreen, /const canStart = !over && s\.state === 'accepted';[\s\S]*?\{canStart && <>[\s\S]*?c\.merchantStartPreparing/, 'no "Start preparing" on an order that ended');
assert.match(shopOrderScreen, /const code4 = !over && s\.pickupCode/, 'no pickup code to hand out for an order that ended');
assert.deepEqual(merchantFilters, ['new', 'preparing', 'ready', 'done']);
assert.deepEqual(bucketCounts(inbox), { new: 1, preparing: 3, ready: 2, done: 3 });
assert.deepEqual(filterOrders(inbox, 'ready').map(o => o.id), [5, 6]);
assert.deepEqual(bucketCounts([]), { new: 0, preparing: 0, ready: 0, done: 0 });
for (const key of merchantFilters) assert.ok(en[`merchantFilter_${key}`] && ar[`merchantFilter_${key}`]);
const now = 1_800_000_000_000, maxAge = 60 * 60_000;
const snapshot = merchantSnapshot(5, 12, inbox, now);
assert.deepEqual(snapshot.orders.map(row => [row.id, row.bucket, row.pickupCode]), [[1, 'new', null], [2, 'preparing', null], [3, 'preparing', null], [4, 'preparing', null], [5, 'ready', '4321'], [6, 'ready', '4321']],
  'only active orders, and the pickup code only once the goods are ready');
assert.equal(snapshot.orders[0].lines, 1, 'a removed line is not counted');
const stored = JSON.stringify(snapshot);
for (const leak of ['Item', 'Second floor', 'contact', 'phone', 'dropoff', 'address', 'note']) assert.ok(!stored.includes(leak), `the copy never holds ${leak}`);
assert.deepEqual(readMerchantSnapshot(JSON.parse(stored), now + 1000, maxAge, 5, 12), snapshot);
for (const pickupCode of [4321, ['4321'], { toString: null }]) {
  const ready = shopOrder(5, 'searching', 'ready', { pickupCode });
  assert.equal(merchantSnapshot(5, 12, [ready], now).orders[0].pickupCode, null);
  assert.equal(readMerchantSnapshot({ ...snapshot, orders: [{ ...snapshot.orders[4], pickupCode }] }, now, maxAge, 5, 12), null);
}
const leadingZero = merchantSnapshot(5, 12, [shopOrder(5, 'assigned', 'ready', { pickupCode: '0123' })], now);
assert.equal(readMerchantSnapshot(leadingZero, now, maxAge, 5, 12).orders[0].pickupCode, '0123');
assert.equal(readMerchantSnapshot(JSON.parse(stored), now + 1000, maxAge, 6, 12), null, 'another account never reads it');
assert.equal(readMerchantSnapshot(JSON.parse(stored), now + 1000, maxAge, 5, 13), null, 'another shop never reads it');
assert.equal(readMerchantSnapshot(JSON.parse(stored), now + maxAge, maxAge, 5, 12), null, 'it expires');
assert.equal(readMerchantSnapshot(JSON.parse(stored), now - 60_000, maxAge, 5, 12), null, 'a copy from the future is refused');
assert.equal(readMerchantSnapshot({ ...snapshot, orders: [{ ...snapshot.orders[0], pickupCode: '12' }] }, now, maxAge, 5, 12), null);
assert.equal(readMerchantSnapshot({ ...snapshot, orders: [{ ...snapshot.orders[0], bucket: 'done' }] }, now, maxAge, 5, 12), null);
assert.equal(readMerchantSnapshot(null, now, maxAge, 5, 12), null);
assert.equal(readMerchantSnapshot({ ...snapshot, schemaVersion: 2 }, now, maxAge, 5, 12), null);
const rebuilt = readMerchantSnapshot({ ...snapshot, orders: [{ ...snapshot.orders[4], customerPhone: '0599' }] }, now, maxAge, 5, 12);
assert.ok(!JSON.stringify(rebuilt).includes('0599'), 'extra fields never pass');
const many = merchantSnapshot(5, 12, Array.from({ length: 30 }, (_, i) => shopOrder(i + 1, 'requested', 'ready')), now);
assert.equal(many.orders.length, MERCHANT_SNAPSHOT_ROWS);
assert.ok(JSON.stringify(many).length < 1000, 'small enough for the encrypted store (2000 characters sealed)');
const merchant = source('src/app/merchant/index.tsx');
assert.match(merchant, /cacheMerchantOrders\(actorId, merchantId, orders\)/);
assert.match(merchant, /savedMerchantOrders\(actorId, merchantId\)/);
assert.match(merchant, /saved\?\.sessionRev === sessionRev &&\s+ownsSnapshot\(saved\.snapshot, actorId, merchantId\) \? saved : null/, 'the render path gates cached orders by session and identity');
assert.match(merchant, /function ownsSnapshot\([^{]+\{\s+return snapshot\.actorId === actorId && snapshot\.merchantId === merchantId;/, 'both the actor and the merchant must match');
assert.match(merchant, /me\?\.user\?\.id/, 'optional user chain handles partial session state');
assert.match(merchant, /<Choices[\s\S]*?merchantFilters\.map/);
assert.match(merchant, /filterOrders\(ordered, activeFilter\)/);
assert.match(source('src/protected-recovery.ts'), /'merchant-orders'/);
assert.match(source('src/protected-recovery.ts'), /slot === 'shop-checkout' \|\| slot === 'merchant-orders'/, 'the shop copy only expires; it schedules no wake');

// ---- words: short, no full stops, both languages, and the budget does not move ----
const added = ['shareMessageParcel', 'shareMessageShop', 'shareCodeLine', 'shareWithCode', 'reportIssue', 'shopEditNote', 'shopEditOrder', 'merchantOffline',
  ...merchantFilters.map(key => `merchantFilter_${key}`)];
for (const key of added) for (const [name, table] of [['en', en], ['ar', ar]]) {
  const text = table[key];
  assert.ok(text, `${name}.${key} exists`);
  assert.ok(!/[.…]$/.test(text), `${name}.${key} carries no full stop`);
  if (!key.startsWith('share')) assert.ok(text.trim().split(/\s+/).length <= 7, `${name}.${key} is seven words or fewer`);
}
for (const key of ['shareMessageParcel', 'shareMessageShop']) for (const table of [en, ar]) assert.ok(table[key].includes('{url}'), `${key} carries the link`);
assert.ok(en.shareCodeLine.includes('{code}') && ar.shareCodeLine.includes('{code}'));

console.log('Pilot 50 three-in-one flows passed');
