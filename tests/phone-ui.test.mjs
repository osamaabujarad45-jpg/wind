// WP06 phone UI rules: truthful states, command IDs across lost acknowledgments, session-scoped storage, exact request bodies.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  awaitingProvider, clock, codeInput, codeUsable, deliveryKey, gateOf, gateReasonKey, issueKey, latestChallenge, normalizePhoneInput,
  outcomeOf, phoneInputOk, secondsUntil,
} from '../src/phone/flow.ts';
import { commandSlot, memorySlot, sessionScope, stableDeviceId, storedSlot } from '../src/phone/command.ts';
import { issueBody, phoneRequests, proveBody, recoveryIssueBody, recoveryProveBody } from '../src/phone/requests.ts';
import { copy, fill } from '../src/copy.ts';
import * as model from '../src/model.ts';
import * as merchantCatalogue from '../src/merchant-catalogue.ts';
import * as merchantInput from '../src/merchant-input.ts';
import { ApiError, errorCode } from '../src/api-client.ts';
import { webGet, webSet } from '../src/web-storage.ts';
import { makeOnce } from '../src/use-once.ts';
import { themeModules } from './theme-mock.mjs';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let counter = 0;
// Deterministic UUIDs in the right shape for tests; the app passes expo-crypto's randomUUID instead.
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

// Phone input: the server's accepted forms, Arabic digits and separators; obvious non-mobile forms rejected.
assert.equal(normalizePhoneInput(' ٠٥٩ ٩٩٩-١٢٣٤٥٦ '), '059999123456');
assert.equal(normalizePhoneInput('00970 599 123 456'), '+970599123456');
for (const ok of ['0599123456', '599123456', '+972599123456', '00970599123456', '056 123 4567', '+970 56 123 4567', '٠٥٦١٢٣٤٥٦٧'])
  assert.ok(phoneInputOk(ok), ok);
for (const bad of ['', '0588123456', '+972588123456', '12345', '059912345678', '+1 5551234567', '05991234x'])
  assert.ok(!phoneInputOk(bad), bad);
assert.equal(codeInput('12 34-56789'), '123456');
// The handover PIN goes through the same filter at its own length: an Arabic keypad's digits are the same digits.
for (const [input, expected] of [['٤٢٧١', '4271'], ['۴۲۷۱', '4271'], ['4٢7۱9', '4271'], ['42 71', '4271']]) assert.equal(codeInput(input, 4), expected, input);
assert.match(readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8'), /setProofInput\(\{ context: proofContext, value: codeInput\(value, 4\) \}\)/, 'the order screen filters the handover PIN');

// Accessibility: errors speak on change; both boarding PINs read as separate digits.
{
  const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
  const errorText = ui.slice(ui.indexOf('export function ErrorText'), ui.indexOf('// ---------- display ----------'));
  assert.match(errorText, /useEffect\(\(\) => \{ if \(children && Platform\.OS !== 'web'\) AccessibilityInfo\.announceForAccessibility\(aloud\(children\)\); \}, \[children\]\)/);
  assert.match(errorText, /accessibilityRole="alert"/);
  const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  assert.equal(screen.match(/<OrderCode digits=\{boardingPin\} label=\{c\.rideBoardingCode\}[^>]*selectable/g)?.length, 1, 'the PIN shows once and can be copied');
  assert.match(screen, /const spoken = `\$\{label\} \$\{digits\.split\(''\)\.join\(' '\)\}`;[\s\S]*?<Text selectable[^>]*accessibilityLabel=\{aloud\(spoken\)\}/,
    'the selectable PIN reads as separate digits');
  assert.match(ui.slice(ui.indexOf('export function Txt'), ui.indexOf('// Section heading')), /<Text[^>]*accessibilityLabel=\{aloud\(accessibilityLabel \?\? markedWords\(children\)\)\}/);

  // Status and receipt effects are exercised with the permanent root in order-announcements.test.mjs.
  assert.match(screen, /useOrderAnnouncements\(polled, me\?\.user, c\)/);
}

// The map is hidden as a sibling, not an ancestor of the search overlay.
{
  const book = readFileSync(new URL('../src/app/book.tsx', import.meta.url), 'utf8');
  assert.match(book, /<View[^>]*accessibilityElementsHidden=\{step === 'search'\}[^>]*importantForAccessibility=\{step === 'search' \? 'no-hide-descendants' : 'auto'\}[^>]*aria-hidden=\{step === 'search'\}[^>]*>\s*<SceneMap/);
  const mapClose = /onFail=\{\(\) => \{ setMapReady\(false\); setMapFailed\(true\);[^}]*\}\} \/>\s*<\/View>/.exec(book);
  assert.ok(mapClose, "the hidden map view closes right after SceneMap's failure handler");
  assert.ok(book.indexOf("{step === 'search' && <TripSearch") > mapClose.index, 'the overlay is outside the hidden map view');
  assert.match(book, /if \(locationError && Platform\.OS !== 'web'\) AccessibilityInfo\.announceForAccessibility\(aloud\(locationError\)\)/);
  const submit = book.slice(book.indexOf('  async function submit()'), book.indexOf('  async function release('));
  assert.match(submit, /\} catch \(e\) \{\s*if \(!current\(\)\) return;\s*haptic\.error\(\);\s*setSheetOpen\(true\);/);
  const search = readFileSync(new URL('../src/trip-search.tsx', import.meta.url), 'utf8');
  assert.match(search, /value && !query\[which\] \? `: \$\{value\}`/);
}

// Controls expose count, selection and actual Android-sized targets, without overlapping neighbours.
{
  const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
  const stepper = ui.slice(ui.indexOf('export function Stepper'), ui.indexOf('// Horizontal scroller'));
  assert.match(stepper, /accessibilityValue=\{\{ min, max, now: value, text: String\(value\) \}\}/);
  assert.match(stepper, /previous\.current !== value && Platform\.OS !== 'web'\) AccessibilityInfo\.announceForAccessibility\(aloud\(`\$\{label\}: \$\{value\}`\)\)/);
  assert.equal(stepper.match(/styles\.stepperKey\b/g)?.length, 2);
  const style = name => ui.match(new RegExp(`^  ${name}: \\{([^}]+)\\}`, 'm'))?.[1];
  // ui.tsx size.control is theme.ts sizes.control (A17).
  assert.match(ui, /export const size = \{ control: sizes\.control,/);
  const control = Number(readFileSync(new URL('../src/theme.ts', import.meta.url), 'utf8').match(/export const sizes = \{[^}]*\bcontrol: (\d+)/)?.[1]);
  const dimension = (source, name) => source?.includes(`${name}: size.control`) ? control : Number(source?.match(new RegExp(`${name}: (\\d+)`))?.[1]);
  for (const name of ['button', 'buttonSmall']) assert.ok(dimension(style(name), 'minHeight') >= 48, `${name} has a real 48dp target`);
  for (const axis of ['width', 'height']) assert.ok(dimension(style('stepperKey'), axis) >= 48, `Stepper ${axis} reaches 48dp`);
  assert.doesNotMatch(stepper, /hitSlop/, 'Stepper targets do not overlap');
  const sheet = readFileSync(new URL('../src/map-sheet.tsx', import.meta.url), 'utf8');
  const gripArea = Number(readFileSync(new URL('../src/theme.ts', import.meta.url), 'utf8').match(/export const sheet = \{[^}]*grip:\s*\{[^}]*\btouch:\s*(\d+)/)?.[1]);
  assert.ok((sheet.includes('const GRIP = sheet.grip.area') ? gripArea : Number(sheet.match(/const GRIP = (\d+)/)?.[1])) >= 48, 'the grip has a real 48dp target');
  assert.match(sheet, /onStartShouldSetResponder=\{\(\) => expandable && !open\}/, 'and what the header covers of it opens the sheet as well');
  assert.match(sheet, /gripArea: \{ height: GRIP, minHeight: sheet\.grip\.touch/);
  assert.doesNotMatch(sheet, /gripArea: \{[^}]*marginBottom/);
  assert.match(sheet, /accessibilityState=\{\{ expanded: open \}\} aria-expanded=\{open\} style=\{styles\.gripArea\}/);
  const admin = readFileSync(new URL('../src/app/admin/index.tsx', import.meta.url), 'utf8');
  assert.match(admin, /\$\{c\.commissionRevenue\} \$\{money\(d\.commission\)\}, \$\{c\.subscriptionRevenue\} \$\{money\(d\.subscriptions\)\}/);
  assert.match(admin, /accessibilityState=\{\{ selected: i === safeSelected \}\}/); // the clamp keeps the reported state in bounds
  const catalogue = readFileSync(new URL('../src/app/merchant/catalogue.tsx', import.meta.url), 'utf8');
  assert.match(catalogue, /useState<\{ item: MerchantItem \| null; starter\?: StarterItem \} \| null>/); // each opening of the form has its own identity
  assert.match(catalogue, /setEditing\(current => current === editing \? null : current\)/); // a late save closes only its own form
  assert.match(catalogue, /available=\{data\.items\.find\(.*editing\.item\?\.id\)\?\.available\}/); // use the current catalogue snapshot
  assert.match(readFileSync(new URL('../src/merchant-item-form.tsx', import.meta.url), 'utf8'), /priceAgorot, byWeight, available: item \? available : true,/); // include stock for older servers
  const apply = readFileSync(new URL('../src/merchant-application.tsx', import.meta.url), 'utf8');
  const expiry = apply.indexOf('label={c.merchantExpiry}');
  assert.ok(expiry >= 0 && apply.indexOf('title={admin ? c.adminShopNew : c.merchantApply}') > expiry, 'submit follows the visible licence fields for both roles');
  const owner = readFileSync(new URL('../src/app/merchant/index.tsx', import.meta.url), 'utf8').split('function Apply(')[1];
  assert.match(owner, /<ShopApplication /);
  assert.doesNotMatch(owner, /<Screen[^>]*footer=/);
  // Siblings that share a key are not an error to React: it keeps a stale copy on every update (a shop approval card piled up,
  // 28 Nov). Each part of an order screen keys its reset on the order with its own name in front.
  for (const file of ['../src/app/order/[id].tsx', '../src/app/merchant/order/[id].tsx', '../src/shop-ui.tsx', '../src/app/track/[token].tsx'])
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /key=\{(order\??\.id|id)\}/, `${file}: a bare order id as a key collides with a sibling`);
  const map = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  assert.match(map, /document\.documentElement\.lang = config\.language === 'ar' \? 'ar' : 'en'/);
  const scene = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');
  const configBuilder = scene.slice(scene.indexOf('function buildMapConfig('), scene.indexOf('function buildRouteStops('));
  const updateBuilder = scene.slice(scene.indexOf('function buildMapUpdate('), scene.indexOf('function renderLoadingOverlay('));
  assert.match(configBuilder, /\blanguage:\s*meta\.language\s*,/, 'the map page receives the selected language');
  assert.match(scene, /buildMapConfig\(props,\s*\{[^}]*\blanguage\b[^}]*\}\)/, 'SceneMapView passes the selected language into buildMapConfig');
  assert.match(scene, /const run = `\$\{language\}:\$\{attempt\}`/); // a language change or Retry boots the page again
  assert.doesNotMatch(scene.slice(scene.indexOf('const run ='), scene.indexOf('\n', scene.indexOf('const run ='))), /night/, 'a theme change restyles the running page, never reboots it');
  assert.match(updateBuilder, /theme:\s*meta\.night \? 'night' as const : 'day' as const/, 'the theme travels in the live update');
}
for (const [input, expected] of [
  ['٠١٢٣٤٥', '012345'], ['٦٧٨٩', '6789'], ['۰۱۲۳۴۵', '012345'], ['۶۷۸۹', '6789'],
  ['123456', '123456'], ['1٢۳-٤۵6extra7', '123456'], ['', ''],
]) assert.equal(codeInput(input), expected, input);

// Exercise the real email-code callbacks and their request bodies, not just the helper in isolation.
{
  let slots = [], cursor = 0, first = true;
  let currentTime = 1_000_000, tick;
  const timers = new Map();
  let nextTimer = 0;
  const advance = ms => { currentTime += ms; for (const callback of [...timers.values()]) callback(); };
  const calls = []; let c = copy.en, language = 'en', linkMode = false, profileLinkMode = false, inboxConfirmed = false;
  const react = {
    cloneElement: (node, props) => ({ ...node, props: { ...node.props, ...props } }),
    useState(value) { const slot = slots[cursor++] ??= { value: typeof value === 'function' ? value() : value };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }]; },
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useMemo(fn) { return fn(); },
    useEffect(fn, deps) {
      const slot = slots[cursor++] ??= {};
      if (first || deps?.some((value, i) => value !== slot.deps?.[i])) {
        slot.deps = deps;
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.cleanup = fn();
      }
    },
    useLayoutEffect(fn, deps) {
      const slot = slots[cursor++] ??= {};
      if (first || deps?.some((value, i) => value !== slot.deps?.[i])) {
        slot.deps = deps;
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.cleanup = fn();
      }
    },
  };
  const ui = Object.fromEntries(['Appear', 'Avatar', 'BoundedFooter', 'Button', 'Check', 'Choices', 'Empty', 'ErrorText', 'Field', 'FilterChips', 'Header', 'Loading', 'Logo', 'Press', 'Row', 'Screen', 'Txt'].map(name => [name, name]));
  const user = { id: 1, name: 'Test', email: 'test@example.com', emailVerifiedAt: null, createdAt: 0 };
  const modules = {
    react, 'react/jsx-runtime': { Fragment: 'Fragment', jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    '../../assets/welcome-hills.jpg': 1,
    'react-native': { Image: 'Image', useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), KeyboardAvoidingView: 'KeyboardAvoidingView', Linking: {}, Platform: { OS: 'web' }, StyleSheet: { create: value => value }, View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' }, 'expo-router': { router: {}, useIsFocused: () => true },
    '../api': { apiSessionRevision: () => 0, api: async (path, body) => {
      calls.push({ path, body });
      if (path === '/auth/options') return { registrationOpen: true, emailReset: !linkMode, ...(linkMode && { emailResetLinkProof: true }) };
      if (path === '/me/email/link/confirm') return { user: { ...user, emailVerifiedAt: inboxConfirmed ? 1 : null } };
      return {};
    } },
    '../model': model, '../parts': { HelpLinks: 'HelpLinks', useFormat: () => ({ date: () => '' }), useEntraReauth: () => ({}) },
    '../auth-sign': { AuthSign: 'AuthSign' }, '../install-link': { InstallLink: 'InstallLink' }, '../phone-recovery': { PhoneRecovery: 'PhoneRecovery' }, '../phone-card': { PhoneCard: 'PhoneCard' },
    '../announcements': { announce() {} }, '../use-text-scale': { useTextScale: () => 1 },
    '../session': { useSession: () => ({ me: { user, capabilities: { emailVerification: !profileLinkMode, emailVerificationLink: profileLinkMode } },
      refresh: async () => { if (inboxConfirmed) user.emailVerifiedAt = 1; }, signIn: async () => {}, language }) },
    '../use-once': { useOnce: () => { let busy = false; return async work => { if (busy) return; busy = true; try { return await work(); } finally { busy = false; } }; } },
    '../entra-auth': { entraConfigured: false }, '../phone/client': { phoneApi: { capabilities: async () => ({ available: false, enabled: false }) } },
    '../phone/flow': { clock, codeInput, gateOf, secondsUntil }, '../phone/notice': { takeAuthNotice: () => null },
    '../ui': { ...ui, fill, haptic: { success() {}, error() {} }, useCopy: () => ({ c, err: error => String(error) }) },
    ...themeModules('../'),
  };
  const setTimer = callback => { const id = ++nextTimer; timers.set(id, callback); tick = callback; return id; };
  const clearTimer = id => { timers.delete(id); };
  const secondTickSource = ts.transpileModule(readFileSync(new URL('../src/use-second-tick.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const secondTickContext = { exports: {}, Date: class extends Date { static now() { return currentTime; } },
    setInterval: setTimer, clearInterval: clearTimer,
    require: name => { assert.equal(name, 'react'); return react; } };
  runInNewContext(secondTickSource, secondTickContext);
  modules['../use-second-tick'] = secondTickContext.exports;
  const load = file => {
    const source = ts.transpileModule(readFileSync(new URL(`../src/app/${file}.tsx`, import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
    const context = { exports: {}, Date: class extends Date { static now() { return currentTime; } },
      setInterval: setTimer, clearInterval: clearTimer,
      require: name => { assert.ok(name in modules, name); return modules[name]; } };
    runInNewContext(source, context);
    return context.exports.default;
  };
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    for (const child of [node.props?.children, node.props?.footer].flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
  };
  const field = tree => find(tree, node => node.type === 'Field' && node.props.label === c.emailCodeLabel)?.props;
  const button = (tree, title) => find(tree, node => node.type === 'Button' && node.props.title === title)?.props;
  const inputs = [['٠١٢٣٤٥', '012345'], ['۰۱۲۳۴۵', '012345'], ['123456', '123456'], ['1٢۳٤۵6', '123456']];
  const exercise = render => {
    for (const [input, expected] of inputs) {
      field(render()).onChangeText(input);
      assert.equal(field(render()).value, expected, input);
    }
  };
  const Auth = load('auth');
  const renderAuth = () => { cursor = 0; const tree = Auth(); first = false; return tree; };
  renderAuth(); await Promise.resolve();
  find(renderAuth(), node => node.type === 'Press' && node.props.accessibilityLabel === c.forgotPasswordEmail).props.onPress();
  find(renderAuth(), node => node.type === 'Field' && node.props.label === c.identifier).props.onChangeText('test@example.com');
  await button(renderAuth(), c.resetSend).onPress();
  field(renderAuth()).onChangeText('123');
  advance(59_999);
  assert.equal(button(renderAuth(), c.emailResend).disabled, true);
  assert.equal(button(renderAuth(), c.emailResend).reason, fill(c.phone_resend_wait, { t: '0:01' }));
  await button(renderAuth(), c.emailResend).onPress();
  assert.equal(calls.filter(call => call.path === '/auth/reset/code').length, 1);
  assert.equal(field(renderAuth()).value, '123');
  advance(1);
  assert.equal(button(renderAuth(), c.emailResend).disabled, false);
  const resendingCode = button(renderAuth(), c.emailResend).onPress();
  assert.equal(button(renderAuth(), c.emailResend).loading, true);
  assert.equal(button(renderAuth(), c.resetSave).loading, false);
  assert.equal(button(renderAuth(), c.resetSave).disabled, true);
  await resendingCode;
  assert.equal(calls.filter(call => call.path === '/auth/reset/code').length, 2);
  assert.equal(field(renderAuth()).value, '123', 'generic OK need not mean a new message was delivered');
  exercise(renderAuth);
  find(renderAuth(), node => node.type === 'Field' && node.props.label === c.newPassword).props.onChangeText('Synthetic-password-123');
  await button(renderAuth(), c.resetSave).onPress();
  assert.equal(calls.find(call => call.path === '/auth/reset').body.code, '123456');

  // A typo must not lock out a corrected address. Switching back keeps the original cooldown.
  slots = []; cursor = 0; first = true; calls.length = 0;
  renderAuth(); await Promise.resolve();
  find(renderAuth(), node => node.type === 'Press' && node.props.accessibilityLabel === c.forgotPasswordEmail).props.onPress();
  const changeIdentifier = value => find(renderAuth(), node => node.type === 'Field' && node.props.label === c.identifier).props.onChangeText(value);
  changeIdentifier('typo@example.com');
  await button(renderAuth(), c.resetSend).onPress();
  changeIdentifier('test@example.com');
  assert.equal(button(renderAuth(), c.resetSend).disabled, false);
  await button(renderAuth(), c.resetSend).onPress();
  changeIdentifier(' TYpo@EXAMPLE.COM ');
  assert.equal(button(renderAuth(), c.resetSend).disabled, true);
  await button(renderAuth(), c.resetSend).onPress();
  assert.equal(calls.filter(call => call.path === '/auth/reset/code').length, 2);
  advance(60_000);
  assert.equal(button(renderAuth(), c.resetSend).disabled, false);

  linkMode = true;
  for (language of ['en', 'ar']) {
    c = copy[language]; slots = []; cursor = 0; first = true; calls.length = 0;
    renderAuth(); await Promise.resolve();
    find(renderAuth(), node => node.type === 'Press' && node.props.accessibilityLabel === c.forgotPasswordEmail).props.onPress();
    find(renderAuth(), node => node.type === 'Field' && node.props.label === c.identifier).props.onChangeText('test@example.com');
    assert.equal(field(renderAuth()), undefined, 'link mode never asks for a code');
    await button(renderAuth(), c.emailSendLink).onPress();
    const request = calls.find(call => call.path === '/auth/reset/link/code');
    assert.equal(request.body.identifier, 'test@example.com');
    assert.equal(request.body.lang, language);
    assert.ok(find(renderAuth(), node => node.type === 'Txt' && node.props.children === c.resetLinkSent));
    find(renderAuth(), node => node.type === 'Field' && node.props.label === c.emailLinkProof).props.onChangeText('old');
    find(renderAuth(), node => node.type === 'Field' && node.props.label === c.newPassword).props.onChangeText('old password');
    assert.equal(button(renderAuth(), c.emailResendLink).disabled, true);
    assert.equal(button(renderAuth(), c.emailResendLink).reason, fill(c.phone_resend_wait, { t: '1:00' }));
    await button(renderAuth(), c.emailResendLink).onPress();
    assert.equal(calls.filter(call => call.path === '/auth/reset/link/code').length, 1);
    assert.equal(find(renderAuth(), node => node.type === 'Field' && node.props.label === c.emailLinkProof).props.value, 'old');
    assert.equal(find(renderAuth(), node => node.type === 'Field' && node.props.label === c.newPassword).props.value, 'old password');
    advance(60_000);
    assert.equal(button(renderAuth(), c.emailResendLink).disabled, false);
    const resendingLink = button(renderAuth(), c.emailResendLink).onPress();
    assert.equal(button(renderAuth(), c.emailResendLink).loading, true);
    assert.equal(button(renderAuth(), c.resetSave).loading, false);
    assert.equal(button(renderAuth(), c.resetSave).disabled, true);
    await resendingLink;
    assert.equal(calls.filter(call => call.path === '/auth/reset/link/code').length, 2);
    assert.equal(find(renderAuth(), node => node.type === 'Field' && node.props.label === c.newPassword).props.value, 'old password');
    const mailbox = find(renderAuth(), node => node.type === 'Field' && node.props.label === c.emailLinkProof);
    assert.equal(mailbox.props.value, 'old');
    mailbox.props.onChangeText('A'.repeat(32));
    find(renderAuth(), node => node.type === 'Field' && node.props.label === c.newPassword).props.onChangeText('Synthetic-password-123');
    await button(renderAuth(), c.resetSave).onPress();
    assert.equal(calls.find(call => call.path === '/auth/reset/link').body.mailboxProof, 'A'.repeat(32));
    assert.ok(!calls.some(call => call.path === '/auth/reset'));
  }
  c = copy.en;

  slots = []; cursor = 0;
  const Profile = load('profile');
  const profile = Profile();
  assert.equal(profile.type, 'PhoneCard');
  const emailCard = profile.props.layout(() => null);
  assert.equal(emailCard.type.name, 'EmailCard');
  slots = [];
  const renderEmail = () => { cursor = 0; return emailCard.type(emailCard.props); };
  exercise(renderEmail);
  const prove = async () => {
    find(renderEmail(), node => node.type === 'Field' && node.props.label === c.currentPassword).props.onChangeText('Synthetic-password-123');
    await button(renderEmail(), c.continue).onPress();
  };
  button(renderEmail(), c.emailConfirm).onPress();
  await prove();
  assert.equal(calls.find(call => call.path === '/me/email/verify').body.code, '123456');

  await test('English and Arabic sign-up allow an empty email but reject a malformed one', async () => {
    for (language of ['en', 'ar']) {
      c = copy[language]; slots = []; first = true; calls.length = 0;
      renderAuth(); await Promise.resolve();
      const getField = label => find(renderAuth(), node => node.type === 'Field' && node.props.label === label)?.props;
      getField(c.identifier).onChangeText('previous@example.test');
      getField(c.password).onChangeText('Do not carry this');
      button(renderAuth(), c.signUp).onPress();
      assert.equal(getField(c.phone).value, '');
      assert.equal(getField(c.password).value, '');
      getField(c.password).onChangeText('New registration password');
      find(renderAuth(), node => node.type === 'Press' && node.props.accessibilityLabel === c.backToSignIn).props.onPress();
      assert.equal(getField(c.password).value, '');
      button(renderAuth(), c.signUp).onPress();
      for (const [label, value] of [[c.name, 'Wind test'], [c.phone, '0599991234'], [c.password, 'Synthetic-password-123']]) getField(label).onChangeText(value);
      find(renderAuth(), node => node.type === 'Check').props.onChange(true);
      const recovery = getField(c.recoveryEmailOptional);
      assert.ok(recovery, 'sign-up labels the optional recovery email');
      recovery.onChangeText('bad email');
      assert.equal(button(renderAuth(), c.createAccount).disabled, true);
      getField(c.recoveryEmailOptional).onChangeText('');
      assert.equal(button(renderAuth(), c.createAccount).disabled, false);
      await button(renderAuth(), c.createAccount).onPress();
      assert.ok(calls.find(call => call.path === '/auth/register' && !('email' in call.body)));
    }
  });
  await test('English and Arabic Profile can send and check Firebase verification links', async () => {
    for (language of ['en', 'ar']) {
      c = copy[language]; slots = []; profileLinkMode = true; inboxConfirmed = false; user.emailVerifiedAt = null; calls.length = 0;
      assert.equal(field(renderEmail()), undefined);
      button(renderEmail(), c.emailSendLink).onPress();
      await prove();
      assert.equal(calls.find(call => call.path === '/me/email/link').body.lang, language);
      assert.equal(button(renderEmail(), c.emailConfirm).disabled, true);
      find(renderEmail(), node => node.type === 'Field' && node.props.label === c.emailLinkProof).props.onChangeText('A'.repeat(32));
      inboxConfirmed = true;
      button(renderEmail(), c.emailConfirm).onPress();
      await prove();
      const confirmation = calls.find(call => call.path === '/me/email/link/confirm');
      assert.equal(confirmation.body.mailboxProof, 'A'.repeat(32));
      assert.equal(confirmation.body.current, 'Synthetic-password-123');
      assert.ok(find(renderEmail(), node => node.type === 'Txt' && node.props.children === c.verified));
    }
  });

  const item = { id: 1, section: 'Pantry', nameAr: 'سكر', nameEn: 'Sugar', priceAgorot: 350, byWeight: false, available: true };
  const catalogueHarness = ({ items, edits = [], announce = () => {}, focused = () => true }) => {
    Object.assign(modules, {
      'expo-router': { ...modules['expo-router'], useIsFocused: focused },
      '../../announcements': { useAnnouncement: announce },
      '../../api': { ApiError, useApi: path => ({ data: path === '/merchant' ? { merchant: { category: 'grocery' } } : { items: items() }, reload: async () => {} }),
        api: async (path, body) => { edits.push({ path, body: JSON.parse(JSON.stringify(body)) }); } },
      '../../command-id': { newRequestId: newId }, '../../model': model, '../../shop-sections': { knownShopSections: [{ ar: 'بقالة', en: 'Groceries' }], sectionLabel: (value, language) => value === 'بقالة' && language === 'en' ? 'Groceries' : value }, '../../merchant-catalogue': merchantCatalogue, '../../merchant-input': merchantInput, '../../merchant-options': { OptionGroupsEditor: 'OptionGroupsEditor' }, '../../session': modules['../session'],
      '../../use-once': { useOnce: () => makeOnce(react.useRef(false)) },
      '../../wind-kit': { SkeletonList: 'SkeletonList' }, '../../light-filter': { LightFilter: 'LightFilter' }, '../../order-plates': { Plate: 'Plate', PlateRow: 'PlateRow' }, '../../art': { Art: 'Art' }, '../../photo-field': { PhotoField: 'PhotoField', photoName: photo => photo ?? null },
      '../../shop-art': { itemArt: () => 'basket', kindOf: () => ({ key: 'grocery', category: 'grocery' }) }, '../../shop-pictures': { ItemPicture: 'ItemPicture' },
      '../../shop-ui': { itemPrice: i => String(i.priceAgorot) }, '../../merchant-starters': { missingStarters: () => [], StarterRail: 'StarterRail', StarterShelf: 'StarterShelf' },
      '../../ui': { ...modules['../ui'], Section: 'Section', useCopy: () => ({ c, language, money: String, err: String }) },
      ...themeModules('../../'),
    });
    // The form lives beside the screen (src/merchant-item-form.tsx): the same doubles, one folder up.
    const form = ts.transpileModule(readFileSync(new URL('../src/merchant-item-form.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
    const formContext = { exports: {}, require: name => { const key = name.replace(/^\.\//, '../../'); assert.ok(key in modules, name); return modules[key]; } };
    runInNewContext(form, formContext);
    modules['../../merchant-item-form'] = formContext.exports;
    const Catalogue = load('merchant/catalogue');
    const catalogueState = [];
    return () => { slots = catalogueState; cursor = 0; return Catalogue(); };
  };
  await test('Catalogue edit preserves typed details and sends refreshed stock to an older API', async () => {
    language = 'en'; c = copy.en;
    let items = [item];
    const edits = [];
    const renderCatalogue = catalogueHarness({ items: () => items, edits });
    const formState = [];
    const renderItemForm = () => {
      const form = find(renderCatalogue(), node => node.type?.name === 'ItemForm');
      slots = formState; cursor = 0;
      return form.type(form.props);
    };
    find(renderCatalogue(), node => node.type === 'Press' && node.props.accessibilityLabel?.startsWith(`${c.edit} `)).props.onPress();
    find(renderItemForm(), node => node.type === 'Field' && node.props.label === c.merchantNameEn).props.onChangeText('Typed name');
    items = [{ ...item, nameEn: 'Refreshed name', available: false }];
    await button(renderItemForm(), c.save).onPress();
    assert.deepEqual(edits, [{ path: '/merchant/items/1', body: {
      section: item.section, nameAr: item.nameAr, nameEn: 'Typed name', descriptionAr: null, descriptionEn: null, priceAgorot: item.priceAgorot, byWeight: false, available: false,
    } }]);
  });

  await test('Catalogue distinguishes filter misses from an empty catalogue and leaves filters clearable after refresh', () => {
    const four = Array.from({ length: 4 }, (_, i) => ({ ...item, id: i + 1 }));
    for (language of ['ar', 'en']) {
      c = copy[language];
      let items = four;
      let spoken, focused = true;
      const render = catalogueHarness({ items: () => items, announce: text => { spoken = text; }, focused: () => focused });
      const search = tree => find(tree, node => node.type === 'Field' && node.props.label === c.merchantSearchItems);
      const filters = tree => find(tree, node => node.type === 'LightFilter' && node.props.label === c.merchantCatalogue);
      const empty = tree => find(tree, node => node.type === 'Empty')?.props.title;
      const shelf = tree => find(tree, node => node.type === 'StarterShelf');
      search(render()).props.onChangeText('unmatched');
      items = four.slice(0, 3);
      let tree = render();
      assert.equal(empty(tree), c.merchantNoMatchingItems);
      assert.equal(spoken, c.merchantNoMatchingItems);
      focused = false;
      tree = render();
      assert.equal(spoken, '', 'a hidden catalogue tab does not announce');
      focused = true;
      search(tree).props.onChangeText('');
      assert.equal(empty(render()), undefined);
      assert.equal(spoken, '');

      items = four;
      filters(render()).props.onChange('out');
      items = four.slice(0, 3);
      tree = render();
      assert.equal(empty(tree), c.merchantNoMatchingItems);
      items = [];
      tree = render();
      assert.equal(empty(tree), undefined);
      assert.ok(shelf(tree), 'an empty catalogue starts from the usual items, not from a blank page');
      assert.equal(spoken, '');
      assert.equal(filters(tree).props.value, 'out');
      filters(tree).props.onChange('all');
      tree = render();
      assert.ok(shelf(tree));
      assert.equal(filters(tree), undefined);

      items = four.slice(0, 3);
      tree = render();
      assert.equal(empty(tree), undefined);
      assert.equal(filters(tree), undefined);
    }
  });
}

// Gates: the module can be absent (SQLite), switched off (no provider), or ready; a failed check is never "closed".
assert.equal(gateOf(null, false), 'checking');
assert.equal(gateOf(null, true), 'failed');
assert.equal(gateOf({ available: false, enabled: false }, false), 'unavailable');
assert.equal(gateOf({ available: true, enabled: false }, false), 'disabled');
assert.equal(gateOf({ available: true, enabled: true }, false), 'ready');
assert.equal(gateReasonKey('disabled'), 'phone_reason_disabled');
for (const gate of ['checking', 'failed', 'unavailable', 'disabled']) assert.ok(copy.ar[gateReasonKey(gate)] && copy.en[gateReasonKey(gate)], gate);

// Provider outcomes: an accepted answer is never shown as delivery; every state has its own sentence in both languages.
const states = ['prepared', 'requested', 'accepted', 'failed', 'unknown', 'obsolete', 'suppressed'];
for (const state of states) {
  const key = deliveryKey(state);
  assert.ok(copy.ar[key] && copy.en[key], state);
  assert.doesNotMatch(copy.en[key], /delivered/i, state);
}
assert.equal(deliveryKey('accepted'), 'phone_state_accepted');
assert.equal(deliveryKey('requested'), 'phone_state_recorded');
assert.ok(awaitingProvider('prepared') && awaitingProvider('requested') && !awaitingProvider('accepted'));
assert.match(copy.en.phone_state_accepted, /does not confirm it reached your phone/);
assert.doesNotMatch(copy.en.phone_state_accepted, /delivered/i);

// A code is usable only as the server allows: not expired, under five attempts, and not failed, obsolete or suppressed.
const now = 1_000_000;
const challenge = { deliveryState: 'accepted', expiresAt: now + 60_000, attempts: 0 };
assert.ok(codeUsable(challenge, now));
assert.ok(codeUsable({ ...challenge, deliveryState: 'unknown' }, now));
assert.ok(!codeUsable(challenge, now + 60_000));
assert.ok(!codeUsable({ ...challenge, attempts: 5 }, now));
for (const deliveryState of ['failed', 'obsolete', 'suppressed']) assert.ok(!codeUsable({ ...challenge, deliveryState }, now), deliveryState);

// Errors: only transport-level failures leave the outcome unknown; any answer with an error code is final.
for (const code of ['network', 'aborted', 'server_error', 'session_changed']) assert.equal(outcomeOf(code), 'unknown', code);
for (const code of ['phone_proof_invalid', 'phone_resend_cooldown', 'idempotency_conflict', 'unauthorized']) assert.equal(outcomeOf(code), 'definitive', code);
assert.equal(clock(300), '5:00');
assert.equal(clock(45), '0:45');
assert.equal(clock(-3), '0:00');
assert.equal(clock(3605), '60:05');
assert.equal(secondsUntil(now + 1500, now), 2);
assert.equal(secondsUntil(now - 5, now), 0);

// Server's own view picks the newest challenge for the purpose and trusts its effective state (lease expiry becomes unknown).
const view = [
  { id: 'a', purpose: 'change', delivery_state: 'requested', effectiveDeliveryState: 'unknown', expires_at: 5, attempts: 1, resend_at: 9 },
  { id: 'b', purpose: 'verify', delivery_state: 'accepted', effectiveDeliveryState: 'accepted', expires_at: 7, attempts: 0, resend_at: null },
];
assert.deepEqual(latestChallenge(view, ['verify']), { id: 'b', purpose: 'verify', deliveryState: 'accepted', expiresAt: 7, attempts: 0, resendAt: 0 });
assert.equal(latestChallenge(view, ['recovery']), null);
assert.equal(latestChallenge(view, ['change']).deliveryState, 'unknown');
assert.equal(issueKey({ kind: 'self', phone: '+970599123456', purpose: 'change', revision: 3 }), 'issue|self|+970599123456|change|3');

// Command IDs: a lost acknowledgment keeps its ID; an answered attempt does not.
{
  const memory = memorySlot();
  const slot = commandSlot(memory, newId);
  const key = 'issue|self|x|verify|1';
  const first = await slot.begin(key);
  assert.equal(await slot.begin(key), first, 'same payload after an unknown outcome keeps the ID');
  await slot.settle('network');
  assert.equal(await slot.begin(key), first, 'network failure is unresolved: retry replays the same ID');
  await slot.settle('phone_proof_invalid');
  assert.notEqual(await slot.begin(key), first, 'an answered error is final: the next attempt is a new command');
  const answered = await slot.begin(key);
  await slot.settle('ok');
  assert.notEqual(await slot.begin(key), answered, 'success ends the attempt: a resend is a new challenge');
  const changed = await slot.begin('issue|self|x|verify|2');
  assert.notEqual(changed, answered, 'a different payload never reuses an ID');
  await slot.settle('network');
  assert.notEqual(await slot.begin('issue|self|x|verify|3'), changed, 'a changed code or revision gets a new ID');
}

// Stored slot: bound to one session scope, and only the non-secret key and ID are written.
{
  const values = new Map();
  const store = { get: async k => values.get(k) ?? null, set: async (k, v) => { if (v === null) values.delete(k); else values.set(k, v); } };
  const sha256 = async v => `sha256:${createHash('sha256').update(v).digest('hex')}`;
  const scopeA = await sessionScope('token-one-synthetic', sha256);
  const scopeB = await sessionScope('token-two-synthetic', sha256);
  assert.equal(await sessionScope(null, sha256), 'none');
  assert.ok(!scopeA.includes('token-one-synthetic'), 'the bearer token is not stored in the scope');
  const slotA = commandSlot(storedSlot(store, 'wp06.phone.issue.self', scopeA), newId);
  const id = await slotA.begin('issue|self|+970599123456|change|4');
  const raw = values.get('wp06.phone.issue.self');
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['commandId', 'key', 'scope']);
  assert.notEqual(await commandSlot(storedSlot(store, 'wp06.phone.issue.self', scopeB), newId).begin('issue|self|+970599123456|change|4'), id,
    'another sign-in does not replay an earlier session request');
  values.set('wp06.phone.issue.self', '{broken');
  assert.equal(await storedSlot(store, 'wp06.phone.issue.self', scopeA).read(), null);
  // Device scope: stable across restarts, validated, never a guessable seed.
  const deviceValues = new Map([['wp06.phone.device', 'not-a-uuid']]);
  const device = { get: async k => deviceValues.get(k) ?? null, set: async (k, v) => { deviceValues.set(k, v); } };
  const fresh = await stableDeviceId(device, newId);
  assert.match(fresh, UUID_V4);
  assert.equal(await stableDeviceId(device, () => 'should-not-be-used'), fresh, 'the saved device survives a restart');
}

// Failing storage: a receipt that cannot be saved is never sent. The error names storage, not the server; a retry after the
// store recovers sends; a lost reply still replays its ID without a second write.
{
  const values = new Map();
  let unreadable = true, unwritable = true;
  const store = {
    get: async k => { if (unreadable) throw new Error('SecurityError'); return values.get(k) ?? null; },
    // Web storage.set: a failed write is swallowed unless the caller asks for it to be required.
    set: async (k, v, required = false) => {
      try {
        if (unwritable) throw new Error('QuotaExceededError');
        if (v === null) values.delete(k); else values.set(k, v);
      } catch (e) { if (required) throw e; }
    },
  };
  const slot = commandSlot(storedSlot(store, 'wp06.phone.issue.self', 'none'), newId);
  const key = 'issue|self|+970599123456|verify|5';
  const sent = [];
  let lose = true;
  const send = async commandId => {
    sent.push(commandId);
    if (lose) { lose = false; throw new ApiError('network'); }
    return { ok: true };
  };
  // The order the screens use: persist the ID, send, then settle the attempt by its outcome.
  const attempt = async () => {
    let commandId = '';
    try {
      commandId = await slot.begin(key);
      await send(commandId);
      await slot.settle('ok');
    } catch (failure) {
      if (commandId) await slot.settle(errorCode(failure));
      throw failure;
    }
  };
  unreadable = false;
  await assert.rejects(attempt(), e => errorCode(e) === 'storage_unavailable', 'a failed save is named as storage');
  assert.equal(sent.length, 0, 'nothing is sent when the receipt cannot be saved');
  assert.equal(values.size, 0, 'and nothing is left half-saved');
  unreadable = true;
  unwritable = false;
  await assert.rejects(attempt(), e => errorCode(e) === 'storage_unavailable', 'a failed read also stops before the request');
  assert.equal(sent.length, 0, 'an unreadable receipt is never replaced by a new ID');

  unreadable = false;
  unwritable = false;
  await assert.rejects(attempt(), e => errorCode(e) === 'network', 'the lost reply is unresolved');
  assert.equal(sent.length, 1);
  assert.ok(values.get('wp06.phone.issue.self'), 'the receipt is saved before the request');

  unwritable = true; // writes fail from here on; the held receipt is reused without a write
  await attempt(); // a failed clear after success is best-effort, the answer already came back
  assert.equal(sent[1], sent[0], 'the retry replays the same command ID');
  assert.equal(sent.length, 2);
  assert.ok(values.get('wp06.phone.issue.self'), 'the settled receipt is still stored: the clear failed');

  // The stale copy is never replayed in this session: the next attempt is a new command, not the answered one.
  unwritable = false;
  await attempt();
  assert.notEqual(sent[2], sent[0], 'a settled ID is not replayed after its clear failed');
  assert.equal(values.get('wp06.phone.issue.self'), undefined, 'the new attempt settled and cleared cleanly');

  // A device ID that cannot be saved is an error, not a silently unsaved ID.
  const unsaved = { get: async () => null, set: async () => { throw new Error('QuotaExceededError'); } };
  await assert.rejects(stableDeviceId(unsaved, newId), e => errorCode(e) === 'storage_unavailable');
}

// Concurrent first use: callers that start together share one saved device ID, so none of them keeps an ID that was overwritten.
{
  const values = new Map();
  const pause = () => new Promise(resolve => setTimeout(resolve, 5));
  const store = { get: async k => { await pause(); return values.get(k) ?? null; }, set: async (k, v) => { await pause(); values.set(k, v); } };
  const ids = await Promise.all([1, 2, 3, 4].map(() => stableDeviceId(store, newId)));
  assert.equal(new Set(ids).size, 1, 'concurrent callers receive one device ID');
  assert.equal(values.get('wp06.phone.device'), ids[0], 'the saved ID is the one they received');
  assert.equal(await stableDeviceId(store, newId), ids[0], 'a later caller reads the same ID');
}

// Web storage through the real adapter: a receipt that cannot be read or saved stops the request; best-effort calls stay best-effort.
{
  const data = new Map();
  let blockReads = false, blockWrites = false;
  const blockedError = name => { throw Object.assign(new Error(name), { name }); };
  const local = {
    getItem: k => blockReads ? blockedError('SecurityError') : data.get(k) ?? null,
    setItem: (k, v) => blockWrites ? blockedError('QuotaExceededError') : void data.set(k, v),
    removeItem: k => blockWrites ? blockedError('SecurityError') : void data.delete(k),
  };
  const store = () => local;
  const throwingAccess = () => blockedError('SecurityError'); // reading localStorage itself can throw in a blocked browser
  assert.equal(webGet(throwingAccess, 'k'), null, 'best-effort read of a blocked store is empty');
  assert.throws(() => webGet(throwingAccess, 'k', true), /SecurityError/);
  blockWrites = true;
  assert.doesNotThrow(() => webSet(store, 'k', 'v'), 'best-effort write is swallowed');
  assert.throws(() => webSet(store, 'k', 'v', true), /QuotaExceededError/, 'a required write is not swallowed');
  blockWrites = false;
  webSet(store, 'k', 'v', true);
  assert.equal(webGet(store, 'k', true), 'v');
  data.clear();

  const web = { get: (k, required) => webGet(store, k, required), set: (k, v, required) => webSet(store, k, v, required) };
  const key = 'issue|self|+970599123456|verify|6';
  const webSlot = () => commandSlot(storedSlot(web, 'wp06.phone.issue.self', 'none'), newId);
  blockWrites = true;
  await assert.rejects(webSlot().begin(key), e => errorCode(e) === 'storage_unavailable', 'an unsaved receipt names storage');
  blockWrites = false;
  assert.equal(data.size, 0, 'nothing is left half-saved');
  blockReads = true;
  await assert.rejects(webSlot().begin(key), e => errorCode(e) === 'storage_unavailable', 'an unreadable receipt is not replaced');
  blockReads = false;
  const saved = await webSlot().begin(key);
  assert.equal(await webSlot().begin(key), saved, 'a saved receipt is replayed after a reload');
}

// Request bodies: exactly the fields each route accepts; the server rejects any extra key.
const ids = { commandId: newId(), deviceId: newId(), challengeId: newId() };
assert.deepEqual(Object.keys(issueBody({ ...ids, phone: '0599123456', purpose: 'verify', expectedRevision: 2 })).sort(),
  ['commandId', 'countryContext', 'deviceId', 'expectedRevision', 'phone', 'purpose']);
assert.deepEqual(Object.keys(issueBody({ ...ids, phone: '0599123456', purpose: 'change', expectedRevision: 2, currentPassword: 'x' })).sort(),
  ['commandId', 'countryContext', 'currentPassword', 'deviceId', 'expectedRevision', 'phone', 'purpose']);
assert.deepEqual(Object.keys(recoveryIssueBody({ ...ids, phone: '0599123456' })).sort(), ['commandId', 'countryContext', 'deviceId', 'phone']);
assert.deepEqual(Object.keys(proveBody({ ...ids, purpose: 'verify', code: '123456' })).sort(), ['challengeId', 'code', 'commandId', 'deviceId', 'purpose']);
assert.deepEqual(recoveryProveBody({ ...ids, code: '123456', password: 'Synthetic-password-123' }).purpose, 'recovery');
assert.equal('currentPassword' in issueBody({ ...ids, phone: '0599123456', purpose: 'verify', expectedRevision: 2 }), false);

// End to end over the request layer: a lost acknowledgment resends the same command; a resend after success does not.
{
  const sent = [];
  let fail = true;
  const call = async (path, body) => {
    sent.push({ path, body });
    if (fail) { fail = false; throw Object.assign(new Error('network'), { status: undefined }); }
    return { challengeId: body.commandId, state: 'requested', expiresAt: 1, resendAfterSeconds: 45 };
  };
  const api = phoneRequests(call);
  const slot = commandSlot(memorySlot(), newId);
  const deviceId = newId();
  const key = 'issue|self|+970599123456|verify|1';
  const send = async () => {
    const commandId = await slot.begin(key);
    try { const r = await api.issueSelf(issueBody({ commandId, deviceId, phone: '0599123456', purpose: 'verify', expectedRevision: 1 })); await slot.settle('ok'); return r; }
    catch (e) { await slot.settle(e.message); throw e; }
  };
  await assert.rejects(send(), /network/);
  const second = await send();
  assert.equal(sent[0].body.commandId, sent[1].body.commandId, 'the lost request and its retry share one command ID');
  assert.equal(second.challengeId, sent[1].body.commandId);
  await send();
  assert.notEqual(sent[2].body.commandId, sent[1].body.commandId, 'a resend after an answered challenge is a new command');
  assert.deepEqual(sent.map(x => x.path), ['/me/phone/challenges', '/me/phone/challenges', '/me/phone/challenges']);
}

// Copy parity: every phone key exists in both languages, so typecheck and tests agree.
const phoneKeys = Object.keys(copy.ar).filter(k => k.startsWith('phone_') || k.startsWith('err_phone_') || k.startsWith('err_idempotency') || k.startsWith('err_invalid_command') || k.startsWith('err_invalid_purpose'));
assert.ok(phoneKeys.length > 60, 'phone copy present');
for (const key of phoneKeys) assert.ok(typeof copy.en[key] === 'string' && copy.en[key].length > 0, key);
for (const key of Object.keys(copy.en).filter(k => k.startsWith('phone_') || k.startsWith('err_phone_'))) assert.ok(copy.ar[key], key);
// A storage failure names storage in both languages, and never claims the server or the code was sent.
for (const lang of ['ar', 'en']) assert.ok(copy[lang].err_storage_unavailable, lang);
assert.match(copy.en.err_storage_unavailable, /nothing was sent/);

{ // A53 walk 18 Nov: a layout's `href: null` (expo-router -> tabBarItemStyle display none) hides the tab in our bar too,
  // and a locked field looks locked.
  const ui = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
  assert.ok(ui.includes("StyleSheet.flatten(descriptors[key].options.tabBarItemStyle)?.display === 'none'") && ui.includes('if (hidden(route.key)) return null;'), 'TabBar skips hidden routes');
  assert.ok(ui.includes("const marked = hidden(current.key) ? state.routes.find(route => route.name === 'more')?.key : current.key;"), 'More stays marked on a page reached from it');
  assert.match(ui, /disabled && styles\.inputDisabled/);
  const admin = readFileSync(new URL('../src/app/admin/_layout.tsx', import.meta.url), 'utf8');
  assert.match(admin, /name="merchants".*href: shop \? onRail : null/, 'Shops is hidden while the shop line is off, and sits under More on a phone');
  // Design system: five admin tabs on a phone. Eight split Arabic labels mid-word once the app moved to Readex.
  for (const name of ['users', 'cash', 'settings']) assert.match(admin, new RegExp(`name="${name}".*href: onRail`), `${name} is on the rail, under More on a phone`);
  assert.match(admin, /name="subscriptions".*href: null/, 'subscriptions tab stays hidden in Wind 4 cash pricing');
  const more = readFileSync(new URL('../src/app/admin/more.tsx', import.meta.url), 'utf8');
  for (const path of ['users', 'cash', 'merchants', 'settings']) assert.ok(more.includes(`router.navigate('/admin/${path}')`), `More leads to ${path}`);
  assert.ok(!more.includes("router.navigate('/admin/subscriptions')"), 'More omits dropped month-plan subscriptions screen');
  // An Arabic name leading an English line flipped it ("Van · سائق" on the receipt): names in mixed lines are isolated.
  for (const [file, name] of [['../src/app/receipt/[id].tsx', 'order.driverName'],
    ['../src/admin-assign.tsx', 'd.name'], ['../src/app/admin/cash.tsx', 'entry.userName'], ['../src/app/admin/users.tsx', 'user.name'],
    ['../src/app/book.tsx', 'r.name'], ['../src/app/order/[id].tsx', 'r.name'], ['../src/app/merchant/order/[id].tsx', 'name(l)'],
    ['../src/shop-ui.tsx', 'lineName(l, language)']])
    assert.ok(readFileSync(new URL(file, import.meta.url), 'utf8').includes(`isolate(${name})`), `${file} isolates ${name}`);
  assert.match(readFileSync(new URL('../src/app/track/[token].tsx', import.meta.url), 'utf8'), /<PersonRow[^>]*name=\{data\.driver\.firstName\}/, 'track delegates driver name isolation to PersonRow');
  assert.ok(readFileSync(new URL('../src/wind-kit.tsx', import.meta.url), 'utf8').includes('isolate(name)'), 'PersonRow isolates names');
}
console.log('Phone UI rules passed');

// A system permission sheet pauses the app. Found on the phone: the first Accept after granting said location was off.
{
  const work = readFileSync(new URL('../src/driver-work.tsx', import.meta.url), 'utf8');
  const prepare = work.slice(work.indexOf('const prepareTracking'), work.indexOf('const requestBackgroundPermission'));
  assert.ok(prepare.indexOf('if (asked) await backFromSheet()') > prepare.indexOf('requestPermission()') && prepare.indexOf('if (asked) await backFromSheet()') < prepare.indexOf('if (!current() || !value?.granted)'), 'the revision is re-read after the sheet, before the answer is judged');
  assert.match(prepare, /const backFromSheet = async \(\) => \{[\s\S]*?revision = lifecycleRef\.current\.revision;[\s\S]*?\};/, 'and re-reading it moves the revision current() compares');
  assert.match(work, /if\(lifecycleRef\.current\.revision!==askedAt\)ticket=presenceStartGuard\.snapshot\(\)/, 'going online survives the same sheet');
}
{ // Order actions: a second tap before React re-renders must not send accept/cancel/arrive twice (review 8 Nov).
  const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  assert.match(order, /if \(!order \|\| busy \|\| acting\.current.*return;\s*acting\.current = true;/, 'act() claims a ref synchronously');
  assert.match(order, /finally \{ acting\.current = false; setBusy\(null\); \}/, 'and releases it when done');
}
{ // Recovery 409s reload the order once in act()'s catch; a reload before the throw made the driver wait two round trips (Step review 8 Nov).
  const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  const recovery = order.slice(order.indexOf("if (result.state === 'previous')"), order.indexOf("if (result.state === 'conflict')"));
  assert.ok(recovery.length > 0 && !recovery.includes('await reload()'), 'no reload before a recovery throw');
}
{ // Touch targets on the order screen and map controls are at least 48 dp (review 8 Nov: chat, stars, Recenter, native Retry were 44-46).
  const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  const map = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
  const apple = readFileSync(new URL('../src/route-map.native.tsx', import.meta.url), 'utf8');
  assert.match(order, /const starTarget = \{ flex: 1, minWidth: 48, height: 56/, 'rating stars');
  assert.match(order, /send: \{ width: 48, height: 48/, 'chat Send');
  assert.match(order, /quick: \{ minHeight: 48/, 'quick replies');
  assert.match(map, /#recenter \{[^}]*width: 48px; height: 48px/, 'web/Android Recenter');
  assert.match(apple, /recenter: \{[^}]*width: 48, height: 48/, 'Apple Recenter');
  assert.match(apple, /retry: \{ minWidth: 48, minHeight: 48/, 'Apple map Retry');
}
{ // The pin modal has no search control: its hint and failure text must not send the user to one (review 8 Nov).
  const sheet = readFileSync(new URL('../src/pin-sheet.tsx', import.meta.url), 'utf8');
  assert.ok(!sheet.includes('c.pinHint') && !sheet.includes('c.pinUnavailable'), 'PinSheet uses its own copy');
  assert.ok(sheet.includes('c.pinSheetHint') && sheet.includes('c.pinSheetUnavailable'));
  assert.ok(readFileSync(new URL('../src/app/roads.tsx', import.meta.url), 'utf8').includes('unavailable={c.roadPinUnavailable}'), 'roads has no landmark field: its own failure text');
}
{ // A live trip named the customer twice for the driver: sheet header and body card (A53, 8 Nov).
  const order = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
  assert.ok(order.includes("{(isAdmin || !live) && <PlateRow pad><Person title={c.customer} name={order.customerName ?? ''} phone={order.contact} /></PlateRow>}"), 'body card skips the customer over the live map');
}
