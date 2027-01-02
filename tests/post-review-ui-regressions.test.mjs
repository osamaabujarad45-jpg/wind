// Post-deploy review of master 7875359c: one check per UI finding. Source-level where the screen is TSX that this suite cannot
// render under Node's type stripping; behavioural where the logic is reachable (map.html's role switch, copy, fill).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copy, fill } from '../src/copy.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const track = read('../src/app/track/[token].tsx');
const merchant = read('../src/app/merchant/order/[id].tsx');
const merchantHome = read('../src/merchant-application.tsx');
const driver = read('../src/app/driver/index.tsx');
const driverMap = read('../src/driver-map.tsx');
const driverWork = read('../src/driver-work.tsx');
const driverWorkContext = read('../src/driver-work-context.ts');
const presence = read('../src/driver-presence-card.tsx');
const receipt = read('../src/app/receipt/[id].tsx');
const map = read('../src/map-page.tsx');
const scene = read('../src/scene-map.tsx');
const mapPage = read('../public/map.html');
const tripSearch = read('../src/trip-search.tsx');
const order = read('../src/app/order/[id].tsx');
const adminOrders = read('../src/app/admin/orders.tsx');
const adminSupport = read('../src/app/admin/support.tsx');
const welcome = read('../src/welcome-carousel.tsx'); // the welcome route renders the tour, which holds the switch
const auth = read('../src/app/auth.tsx');
const profile = read('../src/app/profile.tsx');
const help = read('../src/app/help.tsx');
const ui = read('../src/ui.tsx');
const notFound = read('../src/app/+not-found.tsx');
const settings = read('../src/app/admin/settings.tsx');
const screensScript = read('../scripts/screens.mjs');
const geometryAudit = read('../scripts/lib/ui-geometry-audit.mjs');
const phoneQaScript = read('../scripts/check-phone-real-user.mjs');
const arabic = /[؀-ۿ]/;
const between = (source, from, to) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `marker missing: ${from}`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `marker missing after ${from}: ${to}`);
  return source.slice(start, end);
};

// Every key this review added is filled in both languages with the same placeholders.
const added = ['err_shop_pin_outside_town', 'trackPaused', 'takeoverTitle', 'routeFromTo', 'languageSwitch', 'supportTopics', 'supportLast30Days',
  'supportPick', 'supportTags', 'presence_bg_device_off', 'err_link_open_failed', 'ownerProofLocked', 'ownerProofLockedBody', 'ownerNoCodeRides', 'ownerNoCodeRidesBody'];
for (const key of added) {
  assert.ok(copy.ar[key]?.trim() && copy.en[key]?.trim(), `${key} has Arabic and English`);
  assert.deepEqual([...copy.ar[key].matchAll(/\{\w+\}/g)].map(m => m[0]).sort(), [...copy.en[key].matchAll(/\{\w+\}/g)].map(m => m[0]).sort(), `${key} placeholders match`);
  if (key !== 'languageSwitch') assert.ok(arabic.test(copy.ar[key]) && !arabic.test(copy.en[key]), `${key}: Arabic in ar, none in en`);
}
for (const gone of ['merchantPinOutsideTown', 'supportImprovements', 'supportImprovementsClosed'])
  assert.equal(copy.en[gone], undefined, `${gone} is no longer in the catalogue`);

// 1. Guest tracking: pull to refresh, a polite status, a support way out, and feedback when a link will not open.
assert.match(track, /<Screen onRefresh=\{reload\}/, 'guest tracking exposes pull-to-refresh');
const summary = between(track, '<SignPanel style={styles.summary}>', '<View style={styles.map}>');
assert.match(summary, /accessibilityLiveRegion="polite"><Txt variant=\{showEta \? 'label' : 'h1'\}[^>]*>\{statusText\(c, data\)\}/, 'the status is announced');
assert.doesNotMatch(between(summary, 'accessibilityLiveRegion', '</View>'), /EtaLine/, 'the ETA line is outside the live region (it changes every estimate)');
assert.match(track, /SUPPORT_URL \? <Button title=\{c\.support\}[^>]*variant="ghost"[^>]*onPress=\{\(\) => open\(SUPPORT_URL!\)\}/, 'support is a second choice that opens the support line');
assert.match(track, /Linking\.openURL\(url\)\.catch\(\(\) => setLinkFailed\(true\)\)/, 'a link that will not open is not swallowed');
assert.match(track, /linkFailed \? c\.err_link_open_failed/, 'the footer says the link would not open');
assert.doesNotMatch(track, /\.catch\(\(\) => undefined\)/, 'no swallowed openURL on the guest page');

// 1. Merchant Accept sits with the countdown and the preparation minutes, before the items and packing.
const group = between(merchant, '{(requested || requestFailure) && <View', '{s.handoverException');
const order_ = ['>{ltr(clock.text)}</Txt>', '<Stepper value={prep}', '<ShopLines order={order} totalsOnly />',
  "{requestFailure?.action === 'accept' && <ErrorText>"].map(marker => group.indexOf(marker));
assert.ok(order_.every((at, i) => at >= 0 && (i === 0 || at > order_[i - 1])),
  'in one group, countdown, preparation minutes, totals, then the accept refusal');
const footer = between(merchant, 'const footer =', 'return <Screen');
assert.match(footer, /title={c\.merchantAccept}/, 'Accept stays in the sticky footer');
assert.doesNotMatch(group, /title={c\.merchantAccept}/, 'Accept is not duplicated in the request group');
assert.doesNotMatch(between(merchant, '{requestOpen && <>', '</>}'), /requestFailure\?\.action === 'accept'/, 'the accept refusal is not hidden inside the open request');
assert.match(merchant, /\{!\(requested \|\| requestFailure\) && <Plate><PlateRow[^>]*><CaptainDisclosure[^>]*expanded=\{goodsOpen\}[^>]*\/><View style=\{goodsOpen \? undefined : \{ display: 'none' \}\}><ShopLines order=\{order\} totalsOnly \/><\/View><\/PlateRow><\/Plate>\}/,
  'the totals show once: collapsed inside the request group while it is shown, collapsed after the items otherwise');

// 1. Background location: Settings recovery next to the warning and in the optional card.
assert.match(presence, /onOpenSettings\?: \(deviceOff: boolean\) => void/, 'background permission denial has a settings recovery action');
assert.match(presence, /\(result === 'refused' \|\| result === 'device_off'\) && onOpenSettings/, 'refusal and device-off offer Settings');
assert.match(presence, /onPress=\{\(\) => onOpenSettings\(result === 'device_off'\)\}/, 'device-off opens the location switch');
assert.match(driver, /backgroundTrackingWarn[\s\S]{0,300}presence_open_settings[\s\S]{0,200}openLocationSettings\(false\)/, 'active-job warning exposes settings next to the warning');
assert.match(driver, /onOpenSettings=\{openLocationSettings\}/);
assert.match(driver, /Linking\.sendIntent\('android\.settings\.LOCATION_SOURCE_SETTINGS'\)\.catch\(app\)/, 'Android opens its location switch, falling back to app settings');

// 1. Receipt: labels stack above values at large text, full width so Arabic stays at the right edge.
assert.match(receipt, /const stacked = fontScale >= 1\.6;/, 'receipt stacks labels at large text');
assert.match(receipt, /lineStacked: \{ flexDirection: 'column', alignItems: 'stretch' \}/);
assert.match(receipt, /style=\{stacked \? styles\.stackedValue : styles\.value\}/, 'a stacked value takes no flex in a column');
assert.doesNotMatch(receipt.match(/stackedValue: \{[^}]*\}/)[0], /flex/);

// 1. Web map frame: a translated, short name; pin mode names the action, not the long hint.
assert.match(map, /title=\{String\(config\.accessibleTitle \?\? 'map'\)\}/, 'web map iframe uses a translated accessible title');
assert.match(scene, /accessibleTitle: mode === 'pin' \? c\.setOnMap : spokenLabel \?\? c\.routeOnMap/, 'map scenes provide a short accessible title');

// 1. map.html: the role follows the mode the update leads to. Run the page's own lines against a fake map element.
{
  const start = mapPage.indexOf('window.wind = update => {');
  const body = mapPage.slice(mapPage.indexOf('\n', start) + 1, mapPage.indexOf('  const refit_', start)).replace("if (failed || !update || typeof update !== 'object' || Array.isArray(update)) return;", '');
  assert.match(body, /\(update\.mode \?\? state\.mode\) === 'pin'/, 'the next mode is decided before the state is assigned');
  const step = new Function('state', 'mapEl', 'update', `${body}\nObject.assign(state, update);`);
  const element = () => { const attrs = new Map(); return { attrs, setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) }; };
  const run = (mode, updates) => { const state = { mode }, el = element(); for (const u of updates) step(state, el, u); return el.attrs; };
  let attrs = run('pin', [{ mode: 'route', label: 'Route map: A to B' }]);
  assert.equal(attrs.get('role'), 'img', 'pin to route with a label in one update labels the map');
  assert.equal(attrs.get('aria-label'), 'Route map: A to B');
  attrs = run('route', [{ label: 'Route map: A to B' }, { mode: 'pin', label: 'Set on map' }]);
  assert.ok(!attrs.has('role') && !attrs.has('aria-label'), 'switching to pin drops the image role, so the pin instruction is reachable');
  attrs = run('pin', [{ label: 'ignored' }]);
  assert.ok(!attrs.has('role'), 'a label sent while in pin mode does not hide the pin');
  attrs = run('browse', [{ label: 'Map' }]);
  assert.equal(attrs.get('role'), 'img');
}

// 1. Merchant apply: a pin outside the chosen town says which town, in the error family.
assert.match(merchantHome, /fill\(c\.err_shop_pin_outside_town, \{ town: city\(town\)\[language\] \}\)/);
assert.equal(fill(copy.en.err_shop_pin_outside_town, { town: 'Tulkarm' }), 'Put the pin inside Tulkarm.');

// 2. The guest paused note: no account words and no gesture a browser lacks; Retry is the way on.
assert.match(track, /\{c\.trackPaused\}/);
assert.doesNotMatch(track, /c\.updatesPaused/, 'guest tracking does not reuse the signed-in "orders" wording');
assert.doesNotMatch(copy.ar.trackPaused, /الطلبات|اسحب/);
assert.doesNotMatch(copy.en.trackPaused, /pull|order/i);
assert.match(between(track, '{error && <View style={styles.note}>', '</View>}'), /<Banner[^>]*text=\{c\.trackPaused\}[^>]*action=\{c\.retry\}[^>]*onAction=\{\(\) => \{ void reload\(\); \}\}/, 'Retry beside the paused note');

// 3. D1: the device-off cause is told apart (behaviour in background-permission.test.mjs) and has its own words.
assert.match(driverWork, /services:Location\.hasServicesEnabledAsync/, 'device location is read with expo-location hasServicesEnabledAsync');
assert.match(driverWorkContext, /requestBackgroundTracking:\s*\(\)\s*=>\s*Promise<BackgroundResult>/);
assert.match(presence, /result === 'device_off' \? c\.presence_bg_device_off : c\.presence_bg_not_on/);
assert.notEqual(copy.en.presence_bg_device_off, copy.en.presence_bg_not_on);

// 4. A trip-search row without onPress is text, not a dimmed disabled button; Remove keeps working.
const tripRow = between(tripSearch, 'function Row(', 'export function TripSearch(');
assert.doesNotMatch(tripRow, /disabled=\{!onPress\}/, 'no disabled button for an unselectable row');
assert.match(tripRow, /\{onPress \? <Press[\s\S]*?: <View accessible accessibilityLabel=\{aloud\(label\)\}/, 'without onPress the row is a plain accessible group');
assert.match(tripRow, /!onPress && \{ color: palette\.secondary \}/, 'muted with the AA secondary ink, never a 50% wash');
assert.match(tripRow, /\{onForget && <IconButton icon="trash-outline"/, 'the delete control stays outside the conditional');

// 5. The support takeover card always has a heading.
assert.match(order, /<Txt variant="title" header>\{order\.status === 'on_hold' \? c\.exceptionTitle : c\.takeoverTitle\}<\/Txt>/);

// 6. Line edit failures show inside the open line editor, next to the action that failed.
const editor = between(merchant, 'function OrderLineEditor(', 'type PackingSectionModel =');
assert.match(between(editor, 'function OrderLineEditor(', 'function formatActualWeightText('), /<LineWeightEditor\b[\s\S]*?<LineSubstituteEditor\b[\s\S]*?<ErrorText>\{lineFailure\(`r\$\{l\.id\}`\)\}<\/ErrorText>/, 'r failure in OrderLineEditor');
assert.match(between(editor, 'function LineWeightEditor(', 'function substituteOptions('), /<ErrorText>\{lineFailure\(`w\$\{l\.id\}`\)\}<\/ErrorText>/, 'w failure in LineWeightEditor');
assert.match(between(merchant, 'function LineSubstituteEditor(', 'type PackingSectionModel ='), /<ErrorText>\{lineFailure\(`s\$\{l\.id\}`\)\}<\/ErrorText>/, 's failure in LineSubstituteEditor');
assert.match(merchant, /const REQUEST_ACTIONS = \['accept', 'extend', 'reject'\];/);
assert.match(merchant, /const LINE_ACTION_RE = \/\^\[wsr\]\\d\+\$\/;/);
assert.match(merchant, /const isRequestFailure = \(failure: ReportedFailure\) =>\s*failure !== null && REQUEST_ACTIONS\.includes\(failure\.action\);/);
assert.match(merchant, /const isLineFailure = \(failure: ReportedFailure\) =>\s*failure !== null && LINE_ACTION_RE\.test\(failure\.action\);/);
assert.match(merchant, /const requestFailure = isRequestFailure\(failure\) \? failure : null;\s*const lineFailure = \(action: string\) => failure\?\.action === action \? failure\.message : undefined;\s*const hiddenActionError = Boolean\(requestFailure\) \|\| isLineFailure\(failure\);\s*const actionError = hiddenActionError \? undefined : failure\?\.message;/, 'line failures stay out of the Ready area');
assert.ok(['w12', 's3', 'r40'].every(a => /^[wsr]\d+$/.test(a)) && !['ready', 'prep', 'reject'].some(a => /^[wsr]\d+$/.test(a)), 'only line actions match');

// 7. Rating the customer: one request per tap, with a busy state.
const rate = between(merchant, 'function RateCustomer(', '</Card>;');
assert.match(rate, /const once = useOnce\(\)/);
assert.match(rate, /const rate = \(n: number\) => once\(async \(\) => \{/);
assert.match(rate, /loading=\{busy === n\} disabled=\{busy !== null\}/);

// 8. The offer response-time link is hidden while a timed offer is live.
assert.match(driver, /\{selected\.dispatch\?\.myOffer && clock\.current && dispatchAcceptance\(selected, now\) === null\s*&& <Button title=\{c\.dispatchOfferSettings\}/);

// 9. The incident map link says when Maps would not open.
const incidents = between(adminOrders, 'function Incidents(', '// Blank = no credit');
assert.match(incidents, /title=\{c\.openLocation\}[\s\S]*?\.catch\(\(\) => fail\(c\.err_maps_unavailable\)\)/);
assert.doesNotMatch(incidents, /\.catch\(\(\) => undefined\)/);

// 10. Support inbox labels come from the copy catalogue.
for (const literal of ["'Topics'", "'Last 30 days'", "'Select a conversation'", "'Tags'", "'المواضيع'", "'آخر 30", "'اختر محادثة'", "'الوسوم'"])
  assert.ok(!adminSupport.includes(literal), `admin support has no literal ${literal}`);
for (const key of ['supportTopics', 'supportLast30Days', 'supportPick', 'supportTags']) assert.ok(adminSupport.includes(`c.${key}`), key);

// 11. Routes read aloud and shared say "to", never an arrow.
for (const [name, source] of [['scene-map', scene], ['receipt', receipt], ['admin support', adminSupport]]) {
  assert.ok(!/[←→]/.test(source), `${name} has no arrow in text`);
  assert.match(source, /fill(?:In)?\(c\.routeFromTo, \{ from/, `${name} uses the copy word`);
}
for (const file of ['../src/google-map.native.tsx', '../src/google-map.web.tsx', '../src/route-map.native.tsx', '../src/route-preview.tsx', '../src/app/book.tsx'])
  assert.doesNotMatch(read(file).match(/accessibilityLabel=\{`\$\{c\.route(?:OnMap|Diagram)\}[^\n]*|label=\{step === 'pin'[\s\S]*?: c\.routeOnMap\}/)?.[0] ?? '', /[←→]/, `${file}: spoken route has no arrow`);
assert.equal(fill(copy.ar.routeFromTo, { from: 'رام الله', to: 'نابلس' }), 'رام الله إلى نابلس');
assert.equal(fill(copy.en.routeFromTo, { from: 'Ramallah', to: 'Nablus' }), 'Ramallah to Nablus');

// 12. The language switch is labelled in context and tagged with the language it is written in.
for (const [name, source] of [['welcome', welcome], ['auth', read('../src/auth-sign.tsx')]])
  assert.match(source, /<Press accessibilityLabel=\{c\.languageSwitch\} accessibilityLanguage=\{language === 'ar' \? 'en' : 'ar'\}/, `${name} language switch`);
assert.ok(!arabic.test(copy.ar.languageSwitch) && copy.ar.languageSwitch.includes(copy.ar.language), 'Arabic screen: the switch speaks English ("Language: English")');
assert.ok(arabic.test(copy.en.languageSwitch) && copy.en.languageSwitch.includes(copy.en.language), 'English screen: the switch speaks Arabic');
// Account shows the language in use, like the values beside it (copy.X.language names the other one); no chevron, the tap switches in place.
assert.match(read('../src/parts.tsx'), /label=\{c\.languageTitle\} value=\{copy\[language === 'ar' \? 'en' : 'ar'\]\.language\} action /, 'Account language row shows the current language');
assert.match(ui, /accessibilityHint=\{aloud\(accessibilityHint\)\} accessibilityLanguage=\{accessibilityLanguage\} \{\.\.\.lang\}/, 'Press forwards the hint and language');
assert.match(ui, /Platform\.OS === 'web' && accessibilityLanguage \? \{ lang: accessibilityLanguage \}/, 'the web gets a lang attribute');

// 13. Profile: the saved name is announced; the waiting Continue says what to do. Help: links that fail say so.
assert.match(profile, /setSaved\(true\);\s*announce\(c\.nameSaved\);/);
assert.match(profile, /title=\{c\.continue\}[^\n]*reason=\{c\.phone_reason_password\}/);
assert.match(copy.en.phone_reason_password, /^Enter .*\.$/, 'the reason is a sentence with the next step');
assert.equal((help.match(/Linking\.openURL/g) ?? []).length, 1, 'one openURL in help, the one with a catch');
assert.match(help, /Linking\.openURL\(url\)\.catch\(\(\) => setLinkFailed\(true\)\)/);
assert.match(help, /linkFailed \? c\.err_link_open_failed/);

// 14. A disabled Button's reason is also its accessibility hint; a spoken-only hint covers a reason shown elsewhere.
assert.match(ui, /accessibilityHint=\{off \? reason \|\| hint : undefined\}/);
assert.match(notFound, /<Empty icon="map-outline" title=\{c\.notFoundTitle\}/, 'unknown routes use the design-system map empty-state icon');
assert.match(settings, /<Screen scrollRef=\{scroll\}>[\s\S]*<Promos scroll=\{scroll\}/, 'admin settings gives promo failures the page scroll handle');
assert.match(settings, /const revealStopError = \(id: number\)[\s\S]*scroll\.current\?\.scrollTo\(\{ y: Math\.max\(0, sectionY\.current \+ \(rowY\.current\[id\] \?\? 0\) - space\[4\]\)/, 'promo failures reveal the failed code row');
assert.ok(screensScript.includes("if (click === 'signUp') await page.getByRole('button', { name: label, exact: true }).click()"), 'screens opens the standalone registration form');
assert.ok(screensScript.includes('const terms = page.getByText(t.noChangeBook, { exact: true }).first()'), 'screens checks the dedicated cash change warning');
assert.ok(screensScript.includes("await page.getByRole('button', { name: t.bookingReviewFare, exact: true }).click()"), 'scheduled rides wait for Review fare after editing, even when the quote arrives late');
assert.match(geometryAudit, /export async function checkInstallIcons\(page\)/, 'physical QA can verify installed-app icons before device stages');
assert.match(phoneQaScript, /await button\(c\.showPassword\)\.click\(\);\s*await button\(c\.hidePassword\)\.click\(\);/, 'physical QA exercises both password visibility states');
assert.ok(phoneQaScript.includes('await button(c.signUp).click()'), 'physical QA opens registration through its button');
assert.ok(phoneQaScript.includes("getByRole('link', { name: c.backToSignIn, exact: true }).click()"), 'physical QA returns from registration through the sign-in link');
assert.match(phoneQaScript, /getByTestId\('booking-action'\)\.getByRole\('button', .*c\.rideRequestCash\.split\('\{p\}'\).*disabled: false.*\.waitFor\(\)/, 'physical QA waits for the enabled cash request action in the booking footer');

assert.ok(order.includes("{order.proofLocked && (!isAdmin || canReopenProof) && <View"), 'an admin sees the lock only where the reset is offered');
assert.ok(order.includes("{canReopenProof && <Card>") && order.includes("const canReopenProof = isAdmin && (order.status === 'returning' || order.status === 'in_transit' || (order.service === 'parcel' && order.status === 'at_pickup'));"), 'the owner can reset a locked ride or parcel code from the order the Dashboard links to');
assert.ok(scene.includes("...(night && { theme: 'night' as const })"), 'scene maps keep the Night theme');
assert.ok(!scene.split('\n').some(line => line.includes('//') && line.indexOf('//') < line.indexOf('...(night')), 'the Night spread is code, not inside a comment');
// 15. The captain board's Accept, Offer and Decline are single-flight; only the open job speaks its countdown.
assert.match(driver, /const accept = \(order: Order\) => once\(\(\) => acceptJob\(order\)\)/);
assert.match(driver, /once\(\(\) => declineJob/);
assert.match(driver, /offerClock\(order, false\)/, 'list rows keep their countdown silent');
// 16. A once-only rating asks first and shows its selected state; the sign-in notice is spoken and cleared; a recipient name needs a phone.
assert.match(order, /accessibilityState=\{\{ selected: on, disabled \}\}[^\n]*onPress=\{\(\) => confirm\(`\$\{label\} \$\{n\}\/5`, onPress, c\.send, c\.no, false\)\}/);
assert.match(auth, /accessibilityLiveRegion="polite"><Txt variant="caption" center[^\n]*\{notice\}/);
assert.match(auth, /if \(busy\) return;\s*setNotice\(''\);/);
const book = read('../src/app/book.tsx');
// tests/booking-submit.test.mjs checks the field rule itself, including that a replayed booking is never blocked by it.
assert.match(book, /bookingProblems\(\{ pending: !!pending, service,[^}]*\brecipientPhone, recipientName\b[^}]*\}\)/, 'the field errors use the shared recipient rule');
assert.match(book, /!pending && service !== 'ride' && \(!!recipientPhone\.trim\(\) \|\| !!recipientName\.trim\(\)\) && !isValidPhone\(recipientPhone\)/, 'a recipient name without a phone also blocks the sheet');
assert.match(order, /disabled=\{!!value \|\| busy\} onPress=\{\(\) => onRate\(n\)\}/, 'stars wait while another action runs');
assert.match(read('../src/app/(customer)/index.tsx'), /<View accessibilityLiveRegion="polite"[^>]*><Banner icon="refresh-outline" text=\{c\.updatesPaused\} tone="attention" action=\{c\.retry\} onAction=\{\(\) => \{ void reload\(\); \}\} \/><\/View>/, 'the paused-updates banner is announced');
// 17. Web keyboard focus is visible on every Press; a failed load says why next to its Retry.
assert.match(ui, /onFocus=\{\(\) => setRing\(Platform\.OS === 'web' && keyboardFocus\)\}/, 'Press draws a ring after Tab on the web');
assert.match(ui, /ring && focusRing\(colors\.focus\)/, 'the ring uses the system focus colour, not a service hue');
assert.match(ui, /\{!!error && <Row[\s\S]{0,420}\{err\(error\)\}<\/Txt><\/View>\s*<\/Row>\}\s*<Button title=\{c\.retry\}/, 'Loading shows the reason above Retry');
assert.match(adminSupport, /<Loading failed=\{!!list\.error\} onRetry=\{list\.reload\} error=\{list\.error\} \/>/, 'the support list pairs its error with Retry');
// 18. Pulling to refresh the captain's earnings reloads the cash settlement too; reaching the cash limit is announced.
const earnings = read('../src/app/driver/earnings.tsx');
const kit = read('../src/wind-kit.tsx');
assert.match(earnings, /onRefresh=\{\(\) => Promise\.all\(\[reload\(\), cash\.reload\(\)\]\)\}/, 'refresh reloads earnings and cash');
assert.match(earnings, /<Banner icon="alert-circle-outline" tone="attention" role="alert" text=\{c\.cashCapReached\} action=\{c\.help\} onAction=\{\(\) => router\.push\('\/help'\)\} \/>/, 'the cash-limit alert is an attention Banner (fixable: hand over the cash; COMPONENTS Banner) with alert role');
assert.match(kit, /accessibilityRole=\{role\} accessibilityLiveRegion="polite"/, 'Banner forwards optional alert role and keeps polite live region');
// 19. The kit's sizes come from the theme scale, not numbers of its own (A17).
assert.match(ui, /export const size = \{ control: sizes\.control, large: sizes\.controlLg, small: sizes\.controlSm, row: sizes\.row, radius: radius\.lg, gutter: space\[4\] \};/, 'ui.tsx size reads theme.ts');
// 20. A failed location send is not "starting" (K18): the diagnostics carry the receipt's failure and the captain's status says so.
assert.match(driver, /locating && work\.diagnostics\.lastSendFailed \? c\.offline : locating \? c\.locationStarting : c\.locationOff/, 'a failed send reads as offline');
assert.match(read('../src/driver-work.tsx'), /diagnosticReceipt = \{ \.\.\.\(diagnosticReceipt \?\? \{ id: '', lastSentAt: 0, fixAt: 0 \}\), failed: true, problem: undefined \};\n\s*setState\(denied \|\| denials !== at \? current : 'starting', session\);/, 'web marks a failed send');
// A forged place, a wrong clock or a mock-location app is named before the general "starting" (F8 to F10).
assert.match(driver, /located \? c\.sharingLocation : trouble \? c\[`location_\$\{trouble\}`\] : locating/, 'the captain is told what is wrong with the position');
// A send that settles after its effect stopped (or for another session) leaves the receipt and state alone; a denial holds "off".
assert.match(read('../src/driver-work.tsx'), /const setState = \(value[^\n]*=> \{\n\s*if \(!live\(session\)\) return;/, 'a stale web effect cannot set the state');
assert.equal(read('../src/driver-work.tsx').match(/if \(!live\(session\)\) return;/g)?.length, 3, 'an answered and a failed send check they are still live');
assert.match(read('../src/driver-work.tsx'), /if \(!denied && denials === at && receipt\.accepted !== false/, 'an in-flight send cannot undo a denial');
assert.match(read('../src/driver-work.tsx'), /denied = true; queued = null; clearTimeout\(wait\); wait = undefined;/, 'a denial drops the fix waiting to send');
assert.match(read('../src/driver-work.tsx'), /if \(stopped \|\| \(denied && !fresh\) \|\|[^\n]*\n\s*if \(fresh\) denied = false;/, 'only a valid fix from the browser lifts a denial');
assert.match(read('../src/driver-work.tsx'), /getCurrentPosition\(position => \{ if \(denials === at\) fix\(position\); \}, fail, options\)/, 'a heartbeat begun before a denial cannot lift it');
assert.match(read('../src/driver-work.tsx'), /if \(error\.code !== 1\) return;\n\s*denials\+\+;/, 'every denial counts, even a repeat while already denied');
assert.match(read('../src/driver-work.tsx'), /kept\.session === opened \? kept\.receipt : null/, 'a new sign-in starts without the old receipt');
// The LTR driver map puts its outer Road status control in the end corner. Move MapLibre's
// compact credits to the opposite edge so the attribution toggle remains independently tappable.
assert.match(driverMap, /controlsSide=\{rtl \? 'left' : 'right'\}/, 'DriverMap tells the map which edge its outer controls occupy');
assert.match(scene, /controlsSide\?: 'left' \| 'right'/, 'SceneMap exposes the map chrome side contract');
assert.match(scene, /creditsHidden: !!props\.inert/, 'inert shared maps hide controls covered by the search panel');
assert.match(mapPage, /driver-controls-right[\s\S]*maplibregl-ctrl-bottom-right/, 'map chrome moves attribution away from LTR driver controls');
assert.match(mapPage, /credits-hidden[\s\S]*maplibregl-ctrl-attrib/, 'covered map credits are removed from hit testing');
console.log('post-review UI regressions passed');
