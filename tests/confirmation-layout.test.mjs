import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('merchant Accept follows prep time and Ready follows the packing controls', () => {
  const order = read('src/app/merchant/order/[id].tsx');
  const footer = order.split('const footer = ')[1].split('/** The change')[0];
  const stepper = order.indexOf('<Stepper value={prep}');
  const totals = order.indexOf('<ShopLines order={order} totalsOnly');
  assert.ok(stepper >= 0 && totals > stepper, 'prep Stepper and collapsed ShopLines are in the body in that order');
  assert.match(footer, /title=\{c.merchantAccept\}/);
  assert.match(order, /title=\{c.merchantRemovePackage\}/);
  assert.match(footer, /title=\{c.merchantReady\}[\s\S]*?packages: cleanPacking/);
});

test('the current total, fees and cash terms precede Place order in the cart body', () => {
  const cart = read('src/app/shop/cart.tsx').split('<Screen footer={footer} scrollRef={scroll}>')[1];
  assert.match(cart, /shopDeliverTo[\s\S]*?shopGoodsEstimate[\s\S]*?shopDeliveryFeeLine[\s\S]*?shopServiceFee[\s\S]*?shopCashAtDoor[\s\S]*?money\(\(goods \+ fees\) \/ 100\)[\s\S]*?shopGoodsUpTo[\s\S]*?noChangeBook[\s\S]*?title=\{c.shopPlace\}/);
});

test('the captain accepts and sends a price from the selected job after its details', () => {
  const board = read('src/app/driver/index.tsx');
  const decision = board.split('captain-job-decision-')[1].split(': !!jobs?.length')[0];
  assert.match(decision, /<RouteLine[\s\S]*?shopJobCash[\s\S]*?\{acceptButton\}/);
  assert.match(decision, /value=\{priceForm.text\}[\s\S]*?\{sendOfferButton\}/);
  assert.doesNotMatch(board.split('footer={footer &&')[1].split('header={')[0], /acceptButton|sendOfferButton/);
});

test('location consent follows the entire disclosure in the body', () => {
  const board = read('src/app/driver/index.tsx');
  const presence = read('src/driver-presence-card.tsx');
  assert.match(board, /\{consentOpen \? presence.disclosure :/);
  assert.match(presence, /const disclosure = consenting[\s\S]*?presence_consent_background\}[\s\S]*?presence_consent_agree[\s\S]*?presence_consent_not_now[\s\S]*?const connect =/);
});

test('the completed customer parcel banner labels the amount as a fare', () => {
  const order = read('src/app/order/[id].tsx');
  const banner = order.split("order.status === 'completed' && <Animated.View")[1].split('</Animated.View>')[0];
  assert.match(banner, /c.youEarn : isCustomer && order.service !== 'parcel' \? c.cash : c.fare/);
});

test('each locked cash row has one local reason for all its entry actions', () => {
  const cash = read('src/app/admin/cash.tsx');
  assert.match(cash, /title=\{c.cashRecord\}[\s\S]*?title=\{c.cashPayDriver\}[\s\S]*?title=\{c.cashAdjust\}[\s\S]*?<\/AdminActions>\s*\{storageFailed && <Reason>\{storageRowReason\}<\/Reason>\}/);
  assert.match(cash, /const storageRowReason = lockless \? c.cashBrowserRowBlocked : c.cashStorageRowBlocked/);
});

test('shop acceptance discloses timeout outcome and both timers use the server interval', () => {
  const shop = read('src/shop-ui.tsx');
  const merchant = read('src/app/merchant/order/[id].tsx');
  const copy = read('src/copy-en.ts');
  assert.match(shop, /shopAcceptTimer, \{ t: ltr\(t.text\) \}/);
  assert.match(shop, /shopAcceptTimer[^\n]*c.merchantAcceptTimeout/);
  assert.match(copy, /merchantAcceptTimeout: 'If time runs out, the order is cancelled at no charge\.'/);
  assert.match(shop, /shopExtensionLabel\(c, change.extensionMinutes\)/);
  assert.match(merchant, /shopExtensionLabel\(c, s.acceptExtensionMinutes\)/);
});

test('live-order acceptance shows its route and cash, and progression follows its proof and terms', () => {
  const order = read('src/app/order/[id].tsx');
  const accept = order.split('  const accept = isDriver')[1].split('  const dockAccept')[0];
  assert.match(accept, /tripTitle\(order, language, rtl\)[\s\S]*?cashLabel, dueCents[\s\S]*?c.youEarn, captainShare[\s\S]*?title=\{c.accept\}/);
  const footer = order.split('footer={focusedPanel ? undefined : accept &&')[1].split('      {body}')[0];
  assert.match(footer, /<BoundedFooter><View[\s\S]*?SealToggles[\s\S]*?doorCollected[\s\S]*?codeLabel[\s\S]*?rideArrivalHint[\s\S]*?title=\{advanceTitle\}[\s\S]*?<\/BoundedFooter>/);
  assert.match(order, /\{!!maneuver && <Txt variant="micro">\{orderCode\(order\.id\)\}<\/Txt>\}/, 'a captain with several parcels sees which one this is while directions cover the plate that names it');
  assert.match(order, /const advanceTitle = [\s\S]{0,20}rideAction/);
  assert.doesNotMatch(footer, /<ScrollView/, 'the action and its proof fields scroll together');
});

test('sign-up and catalogue saves follow their form disclosures and fields', () => {
  const auth = read('src/app/auth.tsx');
  assert.match(auth, /label=\{c.consent\}[\s\S]*?accessibilityLabel=\{c.terms\}[\s\S]*?\{submitButton\}/);
  assert.doesNotMatch(auth.split('const primary = mode')[1].split('return renderScreen')[0], /submitButton/);
  const catalogue = read('src/merchant-item-form.tsx').split('function ItemForm')[1];
  // Saving an item commits no money or terms, so Save stays in reach under the thumb; what is missing and what failed sit beside it.
  assert.match(catalogue, /<Screen onRefresh=\{onRefresh\} footer=\{[\s\S]*?<ErrorText>\{error\}<\/ErrorText>[\s\S]*?title=\{c.save\}[\s\S]*?reason=\{reason[\s\S]*?<\/View>\}>[\s\S]*?merchantPricePerKg/);
});

test('booking pin confirmation follows the address and profile switching names its destination', () => {
  const booking = read('src/app/book.tsx');
  const pinSection = booking.split("{step === 'pin' && <>")[1].split("{step === 'trip' && <MapSheet")[0];
  assert.match(pinSection, /styles\.pinAddress[\s\S]*?title=\{pinServed && pinParcelPrice !== null \? fill\(c\.pinNeededUse[\s\S]*?: pinConfirm\}[\s\S]*?onPress=\{confirmPinSpot\}/);
  assert.match(booking, /const pinConfirm = [^;]*c\.confirmPickupSpot/);
  const profiles = read('src/app/profiles.tsx');
  assert.match(profiles, /const switchWarning = confirm[\s\S]*?c.profileSwitchTo[\s\S]*?c.profileShopSwitch[\s\S]*?\{switchWarning\}\{submitSwitch\}/);
});

test('admin reviews settings changes from an action after the editable settings', () => {
  const settings = read('src/app/admin/settings.tsx').split('function AdminSettingsForm')[1].split('type Promo')[0];
  assert.match(settings, /<Screen(?:\s[^>]*)?>[\s\S]*?groups\.map\(group => \(\{ \.\.\.group, visible: visibleKeys\(group\.keys\) \}\)\)\.filter[\s\S]*?<\/AdminLine>\)\}[\s\S]*?onPress=\{save\}[\s\S]*?<Promos/);
  assert.match(settings, /confirm\(fill\(c.settingsReview, \{ changes:/);
});
