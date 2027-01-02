// The app does not force RTL (app.json supportsRTL is false), so logical edges (start/end) follow the device, not the in-app language,
// while rows follow the language. Edges therefore pick left or right explicitly (useCopy().rtl). Animated entrances honour reduced motion.
// Run: node tests/design-rtl-motion.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { radius, sizes, space } from '../src/theme.ts';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const files = [];
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (/\.tsx$/.test(entry.name)) files.push(full);
  }
};
walk(srcDir);
assert.ok(files.length > 50, 'the source tree was found');

// Comments may talk about start and end; only code counts. Newlines are kept so line numbers stay right.
const code = source => source.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const where = file => path.relative(srcDir, file).split(path.sep).join('/');

const logical = /\b(?:padding|margin)(?:Start|End)\b|\bborder(?:Start|End)(?:Width|Color|Style)\b|\bborder(?:Top|Bottom)?(?:Start|End)(?:Start|End)?Radius\b|\b(?:padding|margin|inset)Inline(?:Start|End)\b|\bborderInline(?:Start|End)(?:Width|Color|Style)?\b/;
// The pattern itself: web's border and inset spellings are covered, symmetric shorthands are not edges.
for (const edge of ['borderInlineStartWidth', 'borderInlineEndColor', 'borderInlineStart', 'insetInlineStart', 'paddingInlineEnd', 'borderStartStyle', 'marginEnd'])
  assert.ok(logical.test(edge), `${edge} is a logical edge`);
for (const both of ['paddingInline', 'marginInline', 'paddingHorizontal', 'borderStartWidthless']) assert.ok(!logical.test(both), `${both} is not`);
for (const file of files) {
  code(fs.readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
    assert.ok(!logical.test(line), `${where(file)}:${i + 1} uses a logical edge (start/end): pick left or right from useCopy().rtl`);
  });
}

// A `start`/`end` offset is a logical edge too (the profile dot used `end: -2`; React Native views are already positioned,
// so the key alone moves them). Brackets are matched in full, past nested objects, arrays, strings and template literals.
// Caught: the key anywhere in a `style`/`*Style` prop or a StyleSheet.create, and in any object that sets `position`.
// Plain data objects ({ start: 16 }, setPinFor({ id, start })) and a ternary `rtl ? start : 0` pass.
const offset = /[{,]\s*(?:start|end)\s*:/;
const pairs = { '{': '}', '[': ']', '(': ')' };
// Index of the bracket that closes the one at `open`, skipping quoted strings and template literals (with their ${…}).
const close = (source, open) => {
  const stack = [pairs[source[open]]];
  for (let i = open + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'") { for (i++; i < source.length && source[i] !== ch; i++) if (source[i] === '\\') i++; continue; }
    if (ch === '`') {
      for (i++; i < source.length && source[i] !== '`'; i++) {
        if (source[i] === '\\') i++;
        else if (source[i] === '$' && source[i + 1] === '{') i = close(source, i + 1);
      }
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack[stack.length - 1] && stack.pop() && !stack.length) return i;
  }
  return source.length - 1;
};
// The `{` that opens the object around `index`: the nearest one to the left whose match closes past it.
const around = (source, index) => {
  for (let i = index; i >= 0; i--) if (source[i] === '{' && close(source, i) > index) return i;
  return -1;
};
const logicalOffsets = source => {
  const found = [];
  for (const m of source.matchAll(/\b\w*[sS]tyle=\{|\b(?:StyleSheet|css)\.create\(|\bthemedStyles\(/g)) {
    const open = m.index + m[0].length - 1, text = source.slice(open, close(source, open) + 1);
    if (offset.test(text)) found.push(m.index);
  }
  for (const m of source.matchAll(/\bposition\s*:/g)) {
    const open = around(source, m.index);
    if (open >= 0 && offset.test(source.slice(open, close(source, open) + 1))) found.push(open);
  }
  return found;
};
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const index of logicalOffsets(source)) {
    assert.fail(`${where(file)}:${lineOf(source, index)} offsets a view with start/end: pick left or right from useCopy().rtl`);
  }
}
// The guard itself, run through the same helper on the forms the review listed.
for (const caught of [
  "const s = { position: 'absolute', shadowOffset: { width: 0, height: 1 },\n  end: inset };",
  "const s = { position: 'absolute', transform: [{ scale: 1 }], top: `${a}px`, start: 4 };",
  '<View style={[styles.dot, { end: -2 }]} />',
  '<View style={{ end: -2 }} />',
  '<View style={rtl ? { left: -2 } : { end: -2 }} />',
  '<ScrollView contentContainerStyle={[{ transform: [{ scale: 1 }]}, { start: 8 }]} />',
  "const styles = StyleSheet.create({ dot: { top: 0, end: 2 } });",
  "const s = css.create({ chip: { end: 4 } });",
  "const useStyles = themedStyles(palette => ({ dot: { start: 2, backgroundColor: palette.ink } }));",
]) assert.ok(logicalOffsets(caught).length, `the guard catches: ${caught}`);
for (const passes of [
  "const ZOOM = { start: 16, min: 8 };",
  "setPinFor({ id: 'draft', start: point });",
  '<View style={{ left: rtl ? start : 0, width: `${n}%` }} />',
  "const s = { position: 'absolute', left: 0, started: 2, endAt: 3 };",
]) assert.equal(logicalOffsets(passes).length, 0, `the guard lets pass: ${passes}`);

// A screen reader says direction marks (isolate, ltr, LRM/RLM) aloud, so nothing it reads may carry them. One rule makes that
// hold however a label was built (tripTitle, placeDetail, err, a local const): every label handed to a component that is not
// declared in src (a React Native primitive, Animated.*, a library) and every announceForAccessibility text goes through
// aloud() from src/model.ts, unless it is a single copy key (`c.name`), which never carries marks. Components declared in src
// (Press, Button, Choices, kit parts) speak through those primitives, so callers hand them visible text as it is.
const declared = new Set();
for (const file of files) for (const m of fs.readFileSync(file, 'utf8').matchAll(/\b(?:function|const|let)\s+([A-Z]\w*)/g)) declared.add(m[1]);
const copyKey = /^c\.\w+$/;
const throughAloud = text => /^aloud\(/.test(text) && close(text, text.indexOf('(')) === text.length - 1;
const unspoken = source => {
  const found = [];
  for (const m of source.matchAll(/<([\w.]+)\b/g)) {
    if (declared.has(m[1]) || !/^[A-Z]/.test(m[1])) continue;
    let labelled = false, alerting = false, i = m.index + m[0].length;
    while (i < source.length && source[i] !== '>' && !(source[i] === '/' && source[i + 1] === '>')) {
      const a = /^(accessibilityLabel|accessibilityHint|aria-label)=(\{|")/.exec(source.slice(i, i + 40));
      if (a) labelled ||= a[1] !== 'accessibilityHint';
      if (/^(?:accessibilityRole="alert"|accessibilityLiveRegion=|aria-live=|role="alert")/.test(source.slice(i, i + 40))) alerting = true;
      if (a && a[2] === '{') {
        const open = i + a[0].length - 1, end = close(source, open), said = source.slice(open + 1, end).trim();
        if (!copyKey.test(said) && !throughAloud(said)) found.push(i);
        i = end + 1; continue;
      }
      if (a) { i = source.indexOf('"', i + a[0].length) + 1; continue; } // a quoted literal is written in the source, unmarked
      i = source[i] === '{' ? close(source, i) + 1 : i + 1;
    }
    // An alert or live text node reads its own children; with no label it would read their marks.
    if (alerting && !labelled && /^(?:Animated\.)?Text$/.test(m[1])) found.push(m.index);
  }
  for (const m of source.matchAll(/\bannounceForAccessibility\w*\(/g)) {
    const open = m.index + m[0].length - 1, args = source.slice(open + 1, close(source, open));
    let depth = 0, cut = args.length;
    for (let k = 0; k < args.length; k++) {
      if ('([{'.includes(args[k])) depth++; else if (')]}'.includes(args[k])) depth--; else if (args[k] === ',' && !depth) { cut = k; break; }
    }
    const said = args.slice(0, cut).trim();
    if (!copyKey.test(said) && !throughAloud(said)) found.push(m.index);
  }
  return found;
};
const scripts = [];
const walkScripts = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) walkScripts(full); else if (/\.ts$/.test(entry.name)) scripts.push(full);
} };
walkScripts(srcDir);
for (const file of [...files, ...scripts]) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const index of unspoken(source)) {
    assert.fail(`${where(file)}:${lineOf(source, index)} speaks text that can carry direction marks: wrap it in aloud() from src/model.ts`);
  }
}
for (const caught of [
  '<Pressable accessibilityLabel={label} />',
  '<View accessibilityLabel={tripTitle(order, language, rtl)} />',
  '<Text accessibilityLabel={`${c.call} ${isolate(name)}`} />',
  '<Animated.View aria-label={route} />',
  '<TextInput accessibilityHint={error || hint} />',
  '<Pressable accessibilityLabel={aloud(a) + b} />',
  'AccessibilityInfo.announceForAccessibility(`${name}: ${shown}`);',
  'AccessibilityInfo.announceForAccessibilityWithOptions(next.text, { queue: false });',
  '<Text accessibilityRole="alert" style={styles.error}>{children}</Text>',
  '<Text accessibilityLiveRegion="polite">{error}</Text>',
]) assert.ok(unspoken(caught).length, `the guard catches: ${caught}`);
for (const passes of [
  '<Pressable accessibilityLabel={aloud(label)} />',
  '<View accessibilityLabel={c.tripProgress} />',
  '<View accessibilityLabel="Wind" />',
  '<Press accessibilityLabel={tripTitle(order, language, rtl)} />', // Press is declared in src and speaks through aloud()
  '<Button title={isolate(name)} />',
  'AccessibilityInfo.announceForAccessibilityWithOptions(aloud(next.text), { queue: false });',
  'AccessibilityInfo.announceForAccessibility(c.saved);',
  '<Text accessibilityRole="alert" accessibilityLabel={aloud(children)}>{children}</Text>',
  '<View accessibilityLiveRegion="polite"><Txt>{message}</Txt></View>', // Txt speaks marked words through aloud() itself
]) assert.equal(unspoken(passes).length, 0, `the guard lets pass: ${passes}`);
// The shared components hand their labels to those primitives as they are, so the primitives' aloud() covers every caller.
// A Txt without a label of its own speaks its marked plain-text children through aloud() too (an unlabelled native Text reads
// them), and announce() cleans its text once on entry, so the iOS completion echo and the web live region match what was said.
const uiSource = fs.readFileSync(path.join(srcDir, 'ui.tsx'), 'utf8');
assert.ok(fs.readFileSync(path.join(srcDir, 'announcements.tsx'), 'utf8').includes('const text = aloud(raw);'), 'announce() cleans its text on entry');
assert.ok(fs.readFileSync(path.join(srcDir, 'scene-map.tsx'), 'utf8').includes('const spokenLabel = aloud(label);'), 'the map frame title and aria-label are cleaned');
const localAlertSource = fs.readFileSync(path.join(srcDir, 'local-alert.ts'), 'utf8');
assert.ok(localAlertSource.includes('title: aloud(title)') && localAlertSource.includes('body: aloud(body)'), 'localAlert strips direction marks from native notification text');
for (const said of ['accessibilityLabel={aloud(accessibilityLabel ?? markedWords(children))}', 'accessibilityLabel={aloud(item.label)}', 'announceForAccessibility(aloud(children))'])
  assert.ok(uiSource.includes(said), `ui.tsx speaks through aloud(): ${said}`);

// An entrance animation is undefined while reduced motion is on: every `entering={…}` expression names `reduced` or `still`
// (the useReducedMotion result) and the file calls the hook. motion.tsx owns the primitives and checks it itself.
for (const file of files) {
  if (path.basename(file) === 'motion.tsx') continue;
  const source = code(fs.readFileSync(file, 'utf8'));
  const entrances = [...source.matchAll(/\bentering=\{([^{}]*)\}/g)].map(m => m[1]);
  if (!entrances.length) continue;
  assert.ok(/\buseReducedMotion\b/.test(source), `${where(file)} animates an entrance without calling useReducedMotion`);
  for (const expression of entrances) {
    assert.ok(/\b(?:reduced|still)\b/.test(expression), `${where(file)}: entering must be undefined when motion is reduced: ${expression.trim().slice(0, 90)}`);
  }
}

// The spacing and radius scales are steps of the 4 px grid and strictly grow.
const strictlyGrows = list => list.every((v, i) => i === 0 || v > list[i - 1]);
const steps = Object.values(space);
assert.ok(steps.length > 0 && steps.every(v => v > 0 && v % 4 === 0), 'space steps are positive multiples of 4');
assert.ok(strictlyGrows(steps), 'space grows with its key');
const radii = Object.values(radius);
assert.ok(radii.length > 0 && strictlyGrows(radii), 'radius grows with its key');
assert.ok(radii.slice(0, -1).every(v => v > 0 && v % 4 === 0), 'radius steps (but the pill) are positive multiples of 4');

// A map's Retry sits on a card fill. A raw <Text> takes the platform's default colour, which is dark on the Night card, so each
// one names its ink (directly or through a style of its file that does), and the Pressable it sits in names itself with c.retry.
let retries = 0;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  for (const match of source.matchAll(/<Text\b([^>]*)>\s*\{c\.retry\}\s*<\/Text>/g)) {
    retries++;
    const style = /style=\{styles\.(\w+)\}/.exec(match[1]);
    const inked = /color: palette\.ink\b/.test(match[1])
      || !!style && new RegExp(`\\b${style[1]}: \\{[^}]*color: palette\\.ink\\b`).test(source);
    assert.ok(inked, `${where(file)}: a Retry label names its colour`);
    const before = source.slice(0, match.index);
    const opened = before.lastIndexOf('<Pressable');
    assert.ok(opened >= 0 && before.indexOf('</Pressable>', opened) < 0, `${where(file)}: a Retry label sits in its Pressable`);
    assert.match(before.slice(opened), /accessibilityLabel=\{(?:[^{}]|\{[^{}]*\})*\bc\.retry\b/, `${where(file)}: a Retry button has its name`);
  }
}
assert.ok(retries >= 9, `every map Retry label was found (${retries})`);

// A16: keyboard focus rings use colors.focus across shared controls and map buttons; PersonRow uses non-scaling Avatar;
// native Google Recenter clears sheet insets instead of hiding at bottom: 34.
const kitSource = fs.readFileSync(path.join(srcDir, 'wind-kit.tsx'), 'utf8');
const adminLayoutSource = fs.readFileSync(path.join(srcDir, 'admin-layout.tsx'), 'utf8');
const googleNativeSource = fs.readFileSync(path.join(srcDir, 'google-map.native.tsx'), 'utf8');
const mapHtmlSource = fs.readFileSync(fileURLToPath(new URL('../public/map.html', import.meta.url)), 'utf8');
assert.ok(uiSource.includes('export const isKeyboardFocus') && (uiSource.match(/focusRing\(colors\.focus\)/g)?.length ?? 0) >= 8, 'ui.tsx applies colors.focus ring across Press, IconButton, Choices, Stepper, FilterChips, TabBar, SideRail');
assert.ok(uiSource.includes("styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)"), 'Field TextInput suppresses default browser outline because inputWrap renders the 2px focus border');
assert.ok(kitSource.includes('focusRing(colors.focus)'), 'ServiceTiles applies colors.focus keyboard ring');
assert.ok(adminLayoutSource.includes('focusRing(colors.focus)'), 'AdminTabs applies colors.focus keyboard ring');
assert.ok(kitSource.includes('<Avatar name={initial} size={44} />'), 'PersonRow uses shared non-scaling Avatar so 200% text never overflows its 44px disc');
assert.ok(googleNativeSource.includes('bottom: 34 + (props.insets?.bottom ?? 0)'), 'Google native Recenter clears MapSheet bottom inset');
assert.ok(mapHtmlSource.includes('#map canvas { cursor: grab; }') && mapHtmlSource.includes('#recenter:focus-visible, #tilt:focus-visible'), 'map.html sets grab/grabbing cursor and focus-visible rings on map controls');

// Slice 15: Recenter inset parity across Apple and Google web maps, Android Back collapses open MapSheet,
// unavailable shop items cannot be added, support replies announce once, book map locate keeps 8px gap,
// PersonRow isolates names, and ticking Countdown does not spam polite live regions.
const googleWebSource = fs.readFileSync(path.join(srcDir, 'google-map.web.tsx'), 'utf8');
const routeNativeSource = fs.readFileSync(path.join(srcDir, 'route-map.native.tsx'), 'utf8');
const mapSheetSource = fs.readFileSync(path.join(srcDir, 'map-sheet.tsx'), 'utf8');
const shopSource = fs.readFileSync(path.join(srcDir, 'app/shop/[id].tsx'), 'utf8');
const supportSource = fs.readFileSync(path.join(srcDir, 'app/support.tsx'), 'utf8');
const bookSource = fs.readFileSync(path.join(srcDir, 'app/book.tsx'), 'utf8');
const pinSheetSource = fs.readFileSync(path.join(srcDir, 'pin-sheet.tsx'), 'utf8');
assert.ok(googleWebSource.includes('bottom: 34 + (props.insets?.bottom ?? 0)') && googleWebSource.includes('focusRing(colors.focus)') && (googleWebSource.match(/setRecenterFocused\(false\)/g)?.length ?? 0) >= 5, 'Google web Recenter clears sheet insets, shows keyboard focus ring, and resets focus when dismissed or re-shown');
assert.ok(routeNativeSource.includes('bottom: 34 + (props.insets?.bottom ?? 0)'), 'Apple native Recenter clears MapSheet bottom inset');
assert.ok(mapSheetSource.includes('!focused || !open || !expandable') && mapSheetSource.includes("BackHandler.addEventListener('hardwareBackPress'"), 'MapSheet collapses on Android hardware Back only while focused');
assert.ok(shopSource.includes('disabled={!merchantOpen || !available}') && shopSource.includes('canIncrease={merchantOpen && available}') && shopSource.includes('c.shopNowUnavailable'), 'shop items respect item.available on Add and QtyControl increases while allowing decrease/removal');
assert.ok(supportSource.includes("for (const m of fresh) announce(`${c.supportFromWind}: ${m.body}`, { once: `support:${m.id}` });") && !supportSource.includes('borderRadius: 14'), 'support queues every incoming staff reply in order and uses token radius');
assert.ok(/<ScrollView style=\{\{ maxHeight: railRoom, flexGrow: 0 \}\}[^\n]*\n\s*<ControlStrip>/.test(pinSheetSource),
  'pin controls are one strip of 48dp keys that scrolls when height is constrained');
assert.ok(pinSheetSource.includes("<IconButton icon={locating ? 'hourglass-outline' : 'locate'}"), 'PinSheet keeps locate, and says when it is locating');
const countdownSection = kitSource.slice(kitSource.indexOf('export function Countdown'), kitSource.indexOf('export function Banner'));
assert.ok(kitSource.includes('{isolate(name)}') && !countdownSection.includes('accessibilityLiveRegion'), 'PersonRow isolates names and Countdown omits ticking live-region spam');

// Wind 4 Slice 2: Captain offers show price-labeled Accept, outline Counter, quick counter-price pills, and secondary buttons use colors.actionSoft.
const driverIndexSource = fs.readFileSync(path.join(srcDir, 'app/driver/index.tsx'), 'utf8');
assert.ok(driverIndexSource.includes('trailing={earn(selected)}') && driverIndexSource.includes('counterOfferBounds(selected.recommendedPrice!, cashCeiling, selected.codGoodsMinor, counterSeats)') && driverIndexSource.includes('counterPresets(priceForm.recommended, cashCeiling, priceForm.order.codGoodsMinor, counterSeats)') && driverIndexSource.includes('counterBlocked ? <Reason>{c.err_over_cash_ceiling}</Reason>'), 'Captain offers carry trailing earn figure on Accept, COD-aware + per-seat ceiling bounds, and ceiling-block explanation when hi < lo');
assert.ok(uiSource.includes('secondary: { bg: colors.actionSoft, fg: colors.onActionSoft }') && uiSource.includes('const stackTrailing = !!trailing && fontScale > wrapAbove;') && uiSource.includes("justifyContent: 'space-between', flexWrap: 'wrap', alignContent: 'center', rowGap: 2, columnGap: 10, paddingVertical: 8"), 'Button secondary uses Wind 4 colors.actionSoft/onActionSoft and wraps/stacks trailing figure cleanly on web zoom and native large text');

// Cash pricing Group 1: SafetyRow + MoneyLine in wind-kit, parcel pricing views (B-ParcelPrice, B-PinNeeded, B-Unavailable) wired in book.tsx.
assert.ok(kitSource.includes('export function SafetyRow(') && kitSource.includes('palette.muted') && kitSource.includes('export function MoneyLine('), 'wind-kit exports neutral SafetyRow and MoneyLine');
const parcelViewsSource = fs.readFileSync(path.join(srcDir, 'parcel-pricing-views.tsx'), 'utf8');
assert.ok(parcelViewsSource.includes('export function ParcelPriceSection') && parcelViewsSource.includes('export function ParcelPinNeededCard') && !parcelViewsSource.includes('export function ParcelPinOverlay') && parcelViewsSource.includes('export function RouteUnavailableCard'), 'parcel-pricing-views exports B-ParcelPrice, B-PinNeeded and B-Unavailable without a second floating price');
assert.ok(bookSource.includes('<ParcelPriceSection') && bookSource.includes('<ParcelPinNeededCard') && bookSource.includes('<RouteUnavailableCard'), 'book.tsx wires all three parcel cash-pricing views');
// Cash pricing Group 2: O-Offers, D-OfferRange, O-PriceChanged wired in order/[id].tsx and driver/index.tsx.
const offerViewsSource = fs.readFileSync(path.join(srcDir, 'offer-pricing-views.tsx'), 'utf8');
const orderScreenSource = fs.readFileSync(path.join(srcDir, 'app/order/[id].tsx'), 'utf8');
assert.ok(offerViewsSource.includes('export function CustomerOffersPanel') && offerViewsSource.includes('export function ReassignedHigherOfferCard') && offerViewsSource.includes('export function CaptainOfferBreakdown'), 'offer-pricing-views exports O-Offers, O-PriceChanged, and D-OfferRange breakdown');
assert.ok(orderScreenSource.includes('<CustomerOffersPanel') && orderScreenSource.includes('<ReassignedHigherOfferCard')
  && orderScreenSource.includes('expectedPrice: offer.price') && orderScreenSource.includes('expectedRevision: offer.revision'), 'order/[id].tsx wires O-Offers, O-PriceChanged, and exact offer revision consent');
assert.ok(driverIndexSource.includes('<CaptainOfferBreakdown') && driverIndexSource.includes('offerRangeChips(lo, hi, priceForm.recommended)'), 'driver/index.tsx wires D-OfferRange chips, live breakdown, and withdraw');
// Cash pricing Group 3: D-Collect, D-TripCode, O-PickupCode wired in order/[id].tsx and clay CodeCells in wind-kit.
const cashCodeViewsSource = fs.readFileSync(path.join(srcDir, 'cash-code-views.tsx'), 'utf8');
assert.ok(kitSource.includes("tone?: 'muted' | 'clay'") && kitSource.includes('palette.clayPale'), 'CodeCells supports warm clay tint for O-PickupCode');
assert.ok(cashCodeViewsSource.includes('export function CaptainCollectCard') && cashCodeViewsSource.includes('export function CaptainTripCodePanel') && cashCodeViewsSource.includes('export function SenderPickupCodeCard'), 'cash-code-views exports D-Collect, D-TripCode, and O-PickupCode');
assert.ok(orderScreenSource.includes('<CaptainCollectCard') && orderScreenSource.includes('<CaptainTripCodePanel') && orderScreenSource.includes('<SenderPickupCodeCard') && orderScreenSource.includes('<CodeField label={codeLabel} length={4}'), 'order/[id].tsx wires D-Collect, D-TripCode (4-cell CodeField), and O-PickupCode');
assert.ok(orderScreenSource.includes('hideParcelDeliveryCode') && orderScreenSource.includes('!hideParcelDeliveryCode') && orderScreenSource.includes('order.recipientName || c.recipient') && orderScreenSource.includes("pathname: '/support', params: { order: String(order.id) }"), 'order/[id].tsx gates delivery handoverCode at parcel pickup, keeps recipient fallback truthful, and passes numeric order id to /support');
assert.ok(!cashCodeViewsSource.includes('pickupCallThroughWind') && cashCodeViewsSource.includes("const senderPays = order.cashPayer === 'sender';") && orderScreenSource.includes('<CaptainCard name={order.driverName}') && orderScreenSource.includes('onCall={!hearingMode && order.driverPhone'), 'SenderPickupCodeCard stays focus-only while CaptainCard owns direct Call and treats legacy null cashPayer as delivery-paid');
// Cash pricing Group 4: B-RideReview, D-JobsFix, D-SharedJob, R-ReceiptCash wired across book.tsx, driver/index.tsx, and receipt/[id].tsx.
const rideViewsSource = fs.readFileSync(path.join(srcDir, 'ride-pricing-views.tsx'), 'utf8');
const receiptSource = fs.readFileSync(path.join(srcDir, 'app/receipt/[id].tsx'), 'utf8');
assert.ok(rideViewsSource.includes('export function RideReviewSection') && rideViewsSource.includes('export function CaptainSharedJobCard') && rideViewsSource.includes('export function ReceiptCashHeader') && rideViewsSource.includes('export function ReceiptTipNote') && rideViewsSource.includes('export function ReceiptRatingCard'), 'ride-pricing-views exports B-RideReview, D-SharedJob, and R-ReceiptCash components');
assert.ok(bookSource.includes('<RideReviewSection') && bookSource.includes('sharedRideAllowed(pickupCity, dropoffCity)') && bookSource.includes('quotedTotal={price}') && bookSource.includes('c.rideRequestCash'), 'book.tsx wires B-RideReview with Tulkarm<->Nablus shared corridor gating, authoritative quotedTotal, and cash CTA');
assert.ok(driverIndexSource.includes('<CaptainSharedJobCard') && driverIndexSource.includes('styles.earnSign, assigned ? styles.earnPlain : { backgroundColor: colors.sign }') && driverIndexSource.includes('minWidth: 120'), 'driver/index.tsx leads the opened job with what it pays, 120px single-line offer button, and D-SharedJob');
assert.ok(receiptSource.includes('<ReceiptCashHeader') && receiptSource.includes('<ReceiptTipNote />') && receiptSource.includes('<ReceiptRatingCard') && receiptSource.includes('useOnce') && receiptSource.includes('c.receiptPromo'), 'receipt/[id].tsx wires R-ReceiptCash hero total, promo dash line, PAY-08 tip note, and useOnce-guarded inline customer rating');
// Cash pricing Group 5: P-CartPrice, D-ShopFee, and P-DriverLowered wired across shop/cart.tsx, driver/index.tsx, and shop-ui.tsx.
const shopPricingViewsSource = fs.readFileSync(path.join(srcDir, 'shop-pricing-views.tsx'), 'utf8');
const cartSource = fs.readFileSync(path.join(srcDir, 'app/shop/cart.tsx'), 'utf8');
const shopUiSource = fs.readFileSync(path.join(srcDir, 'shop-ui.tsx'), 'utf8');
assert.ok(!shopPricingViewsSource.includes('ShopCartLowerNote') && shopPricingViewsSource.includes('export function CaptainShopFeePanel') && shopPricingViewsSource.includes('export function ShopDriverLoweredCard'), 'shop-pricing-views drops P-CartPrice prose and keeps D-ShopFee and P-DriverLowered components');
assert.ok(!cartSource.includes('ShopCartLowerNote') && cartSource.includes('palette.olive') && cartSource.includes('trailing={money((goods + fees) / 100)}'), 'shop/cart.tsx drops repeated fee prose and keeps olive ₪0 service fee and total-labeled Place order CTA');
assert.ok(driverIndexSource.includes('<CaptainShopFeePanel') && driverIndexSource.includes('deliveryFee: chosenFee'), 'driver/index.tsx wires D-ShopFee downward-only fee chips and accept payload');
assert.ok(shopUiSource.includes('<ShopDriverLoweredCard') && shopUiSource.includes('originalDeliveryFeeAgorot'), 'shop-ui.tsx wires P-DriverLowered informational notice and strikethrough lowered fee');
// Cash pricing Group 6: D-Problem, D-NoShow, O-Cancel, D-Chat, D-Call, D-Earnings and month-plan removal.
const flowViewsSource = fs.readFileSync(path.join(srcDir, 'flow-views.tsx'), 'utf8');
const earningsSource = fs.readFileSync(path.join(srcDir, 'app/driver/earnings.tsx'), 'utf8');
assert.ok(flowViewsSource.includes('export function ProblemSheetCard') && flowViewsSource.includes('export function NoShowDecisionCard') && flowViewsSource.includes('export function CancelOrderCard') && flowViewsSource.includes('export function TripCallModal'), 'flow-views exports D-Problem, D-NoShow, O-Cancel, and D-Call components');
assert.ok(orderScreenSource.includes('<ProblemSheetCard') && orderScreenSource.includes('<NoShowDecisionCard') && orderScreenSource.includes('<CancelOrderCard') && orderScreenSource.includes('<TripCallModal') && orderScreenSource.includes('c.chatPrivacyNote') && orderScreenSource.includes('c.chatMessagesOnlySub') && orderScreenSource.includes('c.chatQuickReplies'), 'order/[id].tsx wires D-Problem, D-NoShow, O-Cancel, D-Call, and D-Chat upgrades');
assert.ok(!earningsSource.includes('PlanCard') && earningsSource.includes('c.earningsAfterCut') && earningsSource.includes('c.earningsHandInOffice') && earningsSource.includes('c.earningsTipsNote'), 'driver/earnings.tsx wires D-Earnings and drops month-plan PlanCard');
// Cash pricing Group 7: Q-CaptainCar, Q-CaptainPapers (insurance "Not needed for now") wired in captain-apply.tsx.
const captainSignupViewsSource = fs.readFileSync(path.join(srcDir, 'captain-signup-views.tsx'), 'utf8');
const captainApplySource = fs.readFileSync(path.join(srcDir, 'app/captain-apply.tsx'), 'utf8');
assert.ok(captainSignupViewsSource.includes('export function CaptainCarStep') && captainSignupViewsSource.includes('export function CaptainPapersStep') && captainSignupViewsSource.includes('export function PaperNumberModal') && captainSignupViewsSource.includes('c.captainInsuranceNotNeeded'), 'captain-signup-views exports Q-CaptainCar, Q-CaptainPapers (with insurance deferred), and the paper number sheet');
assert.ok(captainApplySource.includes('<CaptainCarStep') && captainApplySource.includes('<CaptainPapersStep') && captainApplySource.includes('<PaperNumberModal'), 'captain-apply.tsx wires all Group 7 captain sign-up steps');

// R2.1: Skeleton shimmer respects useReducedMotion and cleans up on unmount; kit, MapSheet, and admin/support avoid off-scale drift.
const adminSupportSource = fs.readFileSync(path.join(srcDir, 'app/admin/support.tsx'), 'utf8');
const skeletonSection = kitSource.slice(kitSource.indexOf('export function Skeleton'), kitSource.indexOf('export function CodeCells'));
assert.ok(skeletonSection.includes('useReducedMotion()') && skeletonSection.includes('opacity.setValue(1)') && skeletonSection.includes('motion.livePulse') && skeletonSection.includes('return () => anim.stop()') && skeletonSection.includes('borderRadius: radius.sm'), 'Skeleton shimmer honours useReducedMotion, uses motion.livePulse + radius.sm, and stops on unmount');
for (const [name, source] of [['wind-kit.tsx', kitSource], ['admin/support.tsx', adminSupportSource], ['map-sheet.tsx', mapSheetSource]]) {
  assert.doesNotMatch(source, /borderRadius:\s*14\b|paddingHorizontal:\s*14\b|paddingVertical:\s*10\b/, `${name} avoids off-scale 14/10 radius and padding drift`);
}

// R2.2: SkeletonList & SkeletonCard expose progressbar loading semantics using Skeleton; core screens adopt SkeletonList/SkeletonCard, JourneyRail, Note, and underline Choices.
const skeletonListSection = kitSource.slice(kitSource.indexOf('export function SkeletonList'), kitSource.indexOf('export function SkeletonCard'));
const skeletonCardSection = kitSource.slice(kitSource.indexOf('export function SkeletonCard'), kitSource.indexOf('export function CodeCells'));
assert.ok(skeletonListSection.includes("'progressbar'") && skeletonListSection.includes('c.loadingState') && skeletonListSection.includes('<Skeleton') && skeletonListSection.includes('decorative'), 'SkeletonList announces loading as progressbar (with decorative opt-out when paired) and renders Skeleton rows');
assert.ok(skeletonCardSection.includes('accessibilityRole="progressbar"') && skeletonCardSection.includes('c.loadingState') && skeletonCardSection.includes('<Skeleton'), 'SkeletonCard announces loading as progressbar and renders Skeleton blocks');
assert.ok(orderScreenSource.includes('<JourneyRail') && orderScreenSource.includes('<Note icon="shield-outline" tone="attention">{c.safetyPaused}</Note>') && orderScreenSource.includes('<SkeletonCard'), 'order/[id].tsx adopts JourneyRail, Note for safetyPaused, and SkeletonCard');
const shopListSource = fs.readFileSync(path.join(srcDir, 'app/shop/index.tsx'), 'utf8');
assert.ok(shopListSource.includes('<KindRail') && shopListSource.includes('<SkeletonList'), 'shop/index.tsx picks a kind of shop by its picture (KindRail) and loads with SkeletonList');
const customerOrdersSource = fs.readFileSync(path.join(srcDir, 'app/(customer)/orders.tsx'), 'utf8');
const customerHomeSource = fs.readFileSync(path.join(srcDir, 'app/(customer)/index.tsx'), 'utf8');
assert.ok(customerOrdersSource.includes('<SkeletonList') && customerHomeSource.includes('<SkeletonList') && earningsSource.includes('<SkeletonList'), 'customer orders, customer home, and driver earnings render SkeletonList');

// R2.3: PersonRow verification badge + LTR plate + aloud labels, Order Live PersonRow delegation, and Captain Jobs kit/token adoption.
const personRowSection = kitSource.slice(kitSource.indexOf('export function PersonRow'), kitSource.indexOf('export function JourneyRail'));
assert.ok(personRowSection.includes('approved?: boolean') && personRowSection.includes('palette.blue') && personRowSection.includes('ltr(plate)') && personRowSection.includes('aloud(approvedLabel)') && personRowSection.includes('aloud(messageLabel)') && personRowSection.includes('aloud(callLabel)'), 'PersonRow supports optional title, Safety Sky approved badge, LTR plate, and aloud-wrapped accessibility labels');
const orderPersonSection = orderScreenSource.slice(orderScreenSource.indexOf('function Person('), orderScreenSource.indexOf('function Detail('));
assert.ok(orderPersonSection.includes('<PersonRow') && !orderPersonSection.includes('<Avatar') && !orderScreenSource.includes('styles.plate'), 'order/[id].tsx delegates Person directly to PersonRow without duplicate local plate/person styles');
assert.ok(driverIndexSource.includes('<MapChip label={') && driverIndexSource.includes('<Banner icon="location-outline"') && driverIndexSource.includes('<SkeletonList rows={3}'), 'driver/index.tsx adopts MapChip, Banner, and SkeletonList');
assert.doesNotMatch(driverIndexSource, /paddingHorizontal:\s*10\b|paddingVertical:\s*10\b/, 'driver/index.tsx avoids off-scale 10px padding drift');

// R3.1: Captain dispatch countdown delegates to kit Countdown (tabular-nums, 5s problem urgency, outcome sentence per A11Y-08, hidden meter track, announcements preserved).
const offerClockSource = fs.readFileSync(path.join(srcDir, 'driver-offer-clock.tsx'), 'utf8');
const kitCountdownSection = kitSource.slice(kitSource.indexOf('export function Countdown'), kitSource.indexOf('export function Banner'));
assert.ok(kitCountdownSection.includes("'problem'") && kitCountdownSection.includes('palette.error') && kitCountdownSection.includes('accessibilityElementsHidden') && kitCountdownSection.includes('importantForAccessibility="no-hide-descendants"'), 'Countdown supports problem urgency tone and hides decorative meter track from assistive tech');
assert.ok(offerClockSource.includes('total = 15') && offerClockSource.includes('total?: number'), 'OfferClock accepts optional total defaulting to 15');
assert.ok(offerClockSource.includes('<Countdown') && offerClockSource.includes("tone={seconds <= 5 ? 'problem' : 'attention'}") && offerClockSource.includes("outcome={seconds === 0 ? '' : c.err_dispatch_offer_closed}"), 'OfferClock delegates to kit Countdown with <=5s problem urgency and end-outcome text');
assert.ok(offerClockSource.includes('label={seconds === 0 ? c.dispatchExpired : c.dispatchOfferSettings}') && offerClockSource.includes("left={seconds === 0 ? ltr('0:00') : fill(c.dispatchOfferSeconds, { n: seconds })}"), 'OfferClock says the seconds once, and a lapsed offer says it expired once');
assert.ok(offerClockSource.includes('AccessibilityInfo.announceForAccessibility(aloud(announcement))') && offerClockSource.includes('accessibilityLiveRegion="polite"'), 'OfferClock preserves native and web accessibility announcements');
assert.ok(driverIndexSource.includes('offerWindowSeconds(order.dispatch.myOffer)') && driverIndexSource.includes('Number.isFinite(span) && span > 0'), 'driver/index.tsx guards computed offer window before passing total to OfferClock');

// R4.1: Roads urgency sorting + city corridor filter + skeleton loading + token cleanup, and Shop storefront polish.
const roadsSource = fs.readFileSync(path.join(srcDir, 'app/roads.tsx'), 'utf8');
assert.ok(roadsSource.includes('sortRoadsByUrgency(') && roadsSource.includes('<FilterChips label={c.roadCities}') && roadsSource.includes('<SkeletonList rows={4} />'), 'roads.tsx adopts urgency sorting, corridor FilterChips, and SkeletonList');
assert.doesNotMatch(roadsSource, /paddingHorizontal:\s*14\b|marginTop:\s*10\b/, 'roads.tsx avoids off-scale 14/10 spacing drift');
assert.ok(shopSource.includes('<SkeletonCard />') && shopSource.includes('<SkeletonList rows={4} decorative />'), 'shop/[id].tsx renders SkeletonCard + decorative SkeletonList on initial load');
assert.ok(!shopSource.includes('!m.open && hours') && shopSource.includes('shopEta'), 'shop/[id].tsx keeps the compact W1A hours/ETA header for open and closed shops');
assert.ok(!shopSource.includes('<ShopFacts shop={m} />') && shopSource.includes('shopEta') && shopSource.includes('facts')
  && (shopSource.match(/fontVariant:\s*\['tabular-nums'\]/g)?.length ?? 0) >= 2,
  'shop/[id].tsx uses the compact W1A header and facts row with shopEta and tabular-nums prices');

// R4.2: Corridor road alerts urgency + town deep-link, PlaceSheet semantic open/closed & ODbL attribution, Receipt shimmer & tabular-nums, Support shimmer, and Shop Cart Note.
const placeSheetSource = fs.readFileSync(path.join(srcDir, 'place-sheet.tsx'), 'utf8');
assert.ok(bookSource.includes('sortRoadsByUrgency(roadAlerts(') && bookSource.includes('roadCityIds(alerts)') && bookSource.includes('hasClosedAlert ? palette.error : palette.warn') && bookSource.includes("pathname: '/roads', params: { city: alertCities[0] }"), 'book.tsx sorts corridor road alerts by urgency, highlights closed alerts in error red, and deep-links single-city alerts to /roads');
assert.ok(roadsSource.includes('useLocalSearchParams') && roadsSource.includes('isServiceCity(initialCity) ? initialCity : \'all\''), 'roads.tsx initializes cityFilter from useLocalSearchParams with graceful fallback');
assert.ok(placeSheetSource.includes('placeOpenState(facts.hours, now)') && placeSheetSource.includes('placeOpenLabel(facts.hours, language, now)') && placeSheetSource.includes('openState.open ? palette.olive : palette.error') && placeSheetSource.includes("facts.source === 'osm'") && placeSheetSource.includes('c.mapCredit') && placeSheetSource.includes('space[1]') && placeSheetSource.includes('space[2]'), 'place-sheet.tsx applies semantic open/closed color from one shared clock, shows ODbL c.mapCredit for OSM facts, and uses space tokens');
assert.ok(receiptSource.includes('<SkeletonCard />') && receiptSource.includes('<SkeletonList rows={3} decorative />') && (receiptSource.match(/fontVariant:\s*\['tabular-nums'\]/g)?.length ?? 0) >= 3, 'receipt/[id].tsx renders SkeletonCard + decorative SkeletonList and tabular-nums on totals and line values');
assert.doesNotMatch(receiptSource, /borderRadius:\s*22\b|paddingVertical:\s*9\b/, 'receipt/[id].tsx avoids off-scale 22/9 drift');
assert.ok(supportSource.includes('<SkeletonList rows={3} />'), 'support.tsx renders SkeletonList while loading');
assert.ok(cartSource.includes('<Note icon="information-circle-outline" tone="attention">'), 'shop/cart.tsx uses kit Note for reorder changes');

// R5.1: Guest Live Tracking, Captain Trips, and Merchant Inbox adopt Wind 4 kit components, tabular figures, touchMin, and spacing/radius tokens.
const trackSource = fs.readFileSync(path.join(srcDir, 'app/track/[token].tsx'), 'utf8');
assert.ok(
  trackSource.includes('<SkeletonCard /><SkeletonList rows={2} decorative />') &&
  trackSource.includes('<Banner icon="cloud-offline-outline" tone="attention"') &&
  trackSource.includes('<PersonRow') &&
  trackSource.includes('radius.lg') &&
  trackSource.includes('space[3]'),
  'track/[token].tsx adopts SkeletonCard + decorative SkeletonList, Banner, PersonRow, and radius.lg / space tokens',
);
const tripsSource = fs.readFileSync(path.join(srcDir, 'app/driver/trips.tsx'), 'utf8');
assert.ok(tripsSource.includes('<SkeletonList rows={4} />') && tripsSource.includes('minHeight: sizes.touchMin'), 'driver/trips.tsx renders SkeletonList and uses sizes.touchMin');
assert.doesNotMatch(tripsSource, /paddingVertical:\s*10\b|minHeight:\s*44\b/, 'driver/trips.tsx avoids off-scale 10/44 drift');
const merchantInboxSource = fs.readFileSync(path.join(srcDir, 'app/merchant/index.tsx'), 'utf8');
assert.ok(
  (merchantInboxSource.match(/<SkeletonList rows=\{4\} \/>/g)?.length ?? 0) === 2 &&
  (merchantInboxSource.match(/fontVariant:\s*\['tabular-nums'\]/g)?.length ?? 0) >= 3 &&
  merchantInboxSource.includes('space[3]'),
  'merchant/index.tsx renders SkeletonList for both profile and inbox loads and uses tabular-nums + space tokens',
);

// R5.2: Remaining Merchant screens and core Admin operations screens adopt shimmer SkeletonCard/SkeletonList + touchMin/space tokens while preserving <Loading failed retry states.
const merchantCatalogueSource = fs.readFileSync(path.join(srcDir, 'app/merchant/catalogue.tsx'), 'utf8');
assert.ok(
  merchantCatalogueSource.includes('<SkeletonList rows={4} />') &&
  merchantCatalogueSource.includes('minHeight: sizes.rowTall') &&
  merchantCatalogueSource.includes('space[2]') &&
  merchantCatalogueSource.includes('<Loading failed onRetry={reload} error={error} />'),
  'merchant/catalogue.tsx adopts SkeletonList, tall rows for its pictures, space tokens, and error retry',
);
assert.doesNotMatch(merchantCatalogueSource, /minHeight:\s*44\b/, 'merchant/catalogue.tsx replaces 44dp switch row with sizes.touchMin');
for (const [name, source] of [
  ['merchant/shop.tsx', fs.readFileSync(path.join(srcDir, 'app/merchant/shop.tsx'), 'utf8')],
  ['merchant/order/[id].tsx', fs.readFileSync(path.join(srcDir, 'app/merchant/order/[id].tsx'), 'utf8')],
]) {
  assert.ok(source.includes('<SkeletonCard /><SkeletonList rows={3} decorative />') && source.includes('<Loading failed onRetry={reload} error={error} />'), `${name} adopts SkeletonCard + decorative SkeletonList while keeping error retry`);
}
for (const [name, source, needle] of [
  ['admin/index.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/index.tsx'), 'utf8'), '<SkeletonCard /><SkeletonList rows={3} decorative />'],
  ['admin/settings.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/settings.tsx'), 'utf8'), '<SkeletonCard /><SkeletonList rows={3} decorative />'],
  ['admin/orders.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/orders.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
  ['admin/cash.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/cash.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
  ['admin/users.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/users.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
  ['admin/merchants.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/merchants.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
  ['admin/places.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/places.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
  ['admin/support.tsx', adminSupportSource, '<SkeletonList rows={4} />'],
  ['admin/approvals.tsx', fs.readFileSync(path.join(srcDir, 'app/admin/approvals.tsx'), 'utf8'), '<SkeletonList rows={4} />'],
]) {
  assert.ok(source.includes(needle) && source.includes('<Loading failed'), `${name} adopts shimmer skeleton while keeping <Loading failed error retry`);
}
assert.ok(adminSupportSource.includes('<SkeletonList rows={3} />'), 'admin/support.tsx detail view adopts SkeletonList rows={3}');

// R2.4b: Wind 4 kit adoption finish across admin-assign (OptionRow + SkeletonList + tokens), admin/index (Banner alerts + tokens),
// admin/support (PersonRow + FilterChips + tokens), and driver/index (MapControls).
const adminAssignSource = fs.readFileSync(path.join(srcDir, 'admin-assign.tsx'), 'utf8');
const adminIndexSource = fs.readFileSync(path.join(srcDir, 'app/admin/index.tsx'), 'utf8');
assert.ok(
  kitSource.includes('accessibilityLabel?: string;') &&
  kitSource.includes('accessibilityLabel={accessibilityLabel ?? [title, subtitle, price].filter(Boolean).join(\', \')}'),
  'OptionRow accepts an optional accessibilityLabel override without breaking existing callers',
);
// A choice's caption is what tells it apart ("Fits a bag, or a box up to 10 kg"): on a 360 px phone one line cut the number off.
assert.ok(kitSource.includes('{!!subtitle && <Txt variant="caption">{subtitle}</Txt>}\n      {large && amount}'), 'OptionRow never cuts its caption');
assert.ok(
  adminAssignSource.includes('<OptionRow') &&
  adminAssignSource.includes('<SkeletonList rows={3} />') &&
  adminAssignSource.includes('<Loading failed onRetry={reload} error={error} />') &&
  adminAssignSource.includes('<Reason>{blocked}</Reason>') &&
  adminAssignSource.includes('space[2]'),
  'admin-assign.tsx adopts OptionRow, SkeletonList, and space tokens while preserving error retry and blocked reasons',
);
assert.doesNotMatch(adminAssignSource, /minHeight:\s*44\b|marginBottom:\s*12\b/, 'admin-assign.tsx removes hardcoded 44/12 spacing literals');
assert.equal((adminIndexSource.match(/<Banner\b/g)?.length ?? 0), 9, 'admin/index.tsx adopts Banner across all 9 ops alert surfaces');
assert.doesNotMatch(adminIndexSource, /paddingVertical:\s*10\b|marginTop:\s*10\b|gap:\s*14\b/, 'admin/index.tsx removes off-scale 10/14 spacing literals');
assert.ok(
  adminSupportSource.includes('<FilterChips<\'all\' | Tag> label={c.supportTopics}') &&
  adminSupportSource.includes('<PersonRow') &&
  adminSupportSource.includes('openLink(`tel:${data.person.phone}`)') &&
  adminSupportSource.includes('ltr(data.person.phone)') &&
  adminSupportSource.includes('accessibilityRole="checkbox"'),
  'admin/support.tsx adopts FilterChips for inbox topic filter and PersonRow for conversation identity while keeping multi-select conversation tag checkboxes',
);
assert.ok(
  driverIndexSource.includes('<MapControls bottom={side ? 0 : peek} sideInset={side ? SIDE_SHEET : 0}>'),
  'driver/index.tsx adopts MapControls for floating map-corner controls clear of MapSheet peek and side sheet',
);

// R2.4c: Wind 4 kit adoption & token sweep across wind-kit Banner, driver/earnings, office-ui, and book.tsx.
const officeUiSource = fs.readFileSync(path.join(srcDir, 'office-ui.tsx'), 'utf8');
assert.ok(
  kitSource.includes("role?: 'alert'") &&
  kitSource.includes('accessibilityRole={role} accessibilityLiveRegion="polite"'),
  'Banner accepts optional role="alert" while keeping polite live region',
);
assert.ok(
  earningsSource.includes('<Banner icon="alert-circle-outline" tone="attention" role="alert" text={c.cashCapReached} action={c.help} onAction={() => router.push(\'/help\')} />') &&
  earningsSource.includes('cash.error ? <Loading failed onRetry={cash.reload} error={cash.error} /> : <SkeletonList rows={3} />'),
  'driver/earnings.tsx: Banner alert at the cash limit; SkeletonList only while loading, error + Retry on failure',
);
assert.match(earningsSource, /<Choices tabs label=\{c\.earnings\}/, 'earnings uses the shared tab choices');
assert.match(earningsSource, /capAlert: \{ marginVertical: space\[2\] \}/, 'cash-limit alert spacing on tokens (the Banner draws the surface)');
assert.ok(
  officeUiSource.includes('<Countdown') &&
  officeUiSource.includes('outcome={c.officeHoldOutcome}') &&
  officeUiSource.includes("tone={overdue ? 'problem' : 'attention'}") &&
  officeUiSource.includes('<Note icon="snow-outline" tone="attention">{c.officePerishableKept}</Note>') &&
  officeUiSource.includes('<Card><SkeletonList rows={2} /></Card>') &&
  officeUiSource.includes('useState(serverNow)') && officeUiSource.includes('setNow(serverNow())') &&
  !/Date\.now/.test(officeUiSource),
  'office-ui.tsx: Countdown with a real outcome on the server clock, Note for perishables, SkeletonList inside the Card it resolves to',
);
assert.match(officeUiSource, /<View style=\{\{ marginTop: space\[4\] \}\}>/, 'office shelf spacing on tokens');
assert.match(officeUiSource, /<Row gap=\{space\[3\]\} style=\{\{ minHeight: sizes\.touchMin/, 'office shelf rows keep the 44 touch floor');
assert.ok(
  bookSource.includes('<Skeleton width="62%" height={16}') &&
  bookSource.includes('<Skeleton width="38%" height={11}') &&
  !bookSource.includes('styles.skeleton'),
  'book.tsx: both pin-step address lines use the kit Skeleton',
);
assert.ok(bookSource.includes('<ControlStrip across') && pinSheetSource.includes('<ControlStrip across'), 'both full-screen pins close from the same joined top strip');
assert.ok(bookSource.includes('pinPanel({') && pinSheetSource.includes('pinPanel({'), 'both full-screen pins keep one panel height, from src/pin-layout.ts');
assert.doesNotMatch(bookSource, /borderRadius:\s*(?:18|22)\b|padding:\s*14\b/, 'book.tsx avoids off-scale 18/22 radius and 14 padding drift');
assert.ok(sizes.control >= 48 && sizes.touchMin >= 44, 'the token touch floors stay at 48 / 44');

// The office hold clock (src/office-clock.ts): minutes up to 59, then hours rounded up; overdue has no figure; no NaN.
const { holdClock } = await import('../src/office-clock.ts');
const H = 3_600_000, M = 60_000;
assert.deepEqual(holdClock(0, 24 * H, 25 * H), { overdue: true, total: 0, left: null }, 'past the deadline: overdue, empty meter');
assert.deepEqual(holdClock(0, 24 * H, 24 * H), { overdue: true, total: 0, left: null }, 'exactly at the deadline counts as over');
assert.deepEqual(holdClock(0, 24 * H, 24 * H - 59 * M).left, { unit: 'min', n: 59 }, '59 minutes left shows minutes');
assert.deepEqual(holdClock(0, 24 * H, 24 * H - 59 * M - 1000).left, { unit: 'h', n: 1 }, '59 min 1 s left shows 1 h, never "60 min"');
assert.deepEqual(holdClock(0, 24 * H, 24 * H - 1000).left, { unit: 'min', n: 1 }, 'seconds left still shows 1 min');
assert.deepEqual(holdClock(0, 24 * H, 24 * H - H).left, { unit: 'h', n: 1 }, 'exactly 1 h left');
assert.deepEqual(holdClock(0, 24 * H, 22 * H + M).left, { unit: 'h', n: 2 }, '1 h 59 min left rounds up to 2 h');
assert.equal(holdClock(0, 24 * H, 6 * H).total, 0.75, 'the meter is the share of the hold still to run');
const zero = holdClock(5 * H, 5 * H, 4 * H);
assert.ok(zero.total === 1 && zero.left?.unit === 'h' && Number.isFinite(zero.left.n), 'receivedAt == until: no division by zero, no NaN');

// Ticket #36: assistive operation, modal focus return / Escape / Back / aria-modal, reduced motion on modals,
// non-clipping QuickChips height at 200% text, Section keyboard focus ring, and Field aria-invalid.
const modalA11ySource = fs.readFileSync(path.join(srcDir, 'use-modal-a11y.ts'), 'utf8');
assert.ok(
  modalA11ySource.includes("event.key === 'Escape'") &&
  modalA11ySource.includes('document.activeElement') &&
  modalA11ySource.includes('previous?.isConnected') &&
  modalA11ySource.includes('previous.focus({ preventScroll: true })'),
  'use-modal-a11y.ts handles Escape, saves activeElement, and restores focus when connected',
);
let modalCount = 0;
for (const file of files) {
  const source = code(fs.readFileSync(file, 'utf8'));
  if (!/<Modal\b/.test(source)) continue;
  modalCount++;
  const rel = where(file);
  assert.ok(source.includes('useModalA11y('), `${rel} uses useModalA11y for Escape close and web focus return`);
  assert.ok(/animationType=\{still \? 'none' :/.test(source), `${rel} disables Modal animation under reduced motion`);
  assert.ok(source.includes('onRequestClose='), `${rel} handles Android hardware Back via onRequestClose`);
  assert.ok(source.includes('accessibilityViewIsModal') && source.includes('aria-modal'), `${rel} marks Modal content as modal for native and web screen readers`);
}
assert.ok(modalCount >= 5, `all shared Modal components were audited (${modalCount})`);
const quickChipsSection = kitSource.slice(kitSource.indexOf('export function QuickChips'), kitSource.indexOf('export const lineArt'));
assert.ok(quickChipsSection.includes('minHeight: sizes.control') && !/\bheight:\s*sizes\.control\b/.test(quickChipsSection), 'QuickChips uses minHeight so 200% text never clips');
const sectionBlock = uiSource.slice(uiSource.indexOf('export function Section('), uiSource.indexOf('export function Card('));
assert.ok(sectionBlock.includes('focusRing(colors.focus)') && sectionBlock.includes('webNoOutline'), 'Section trailing action shows the Wind keyboard focus ring');
assert.ok(uiSource.includes('aria-invalid={!!error}'), 'Field exposes aria-invalid on TextInput for web screen readers');

console.log('design rtl and motion ok');
