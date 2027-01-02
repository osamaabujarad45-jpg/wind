// Real UI journeys against a throwaway database. GPS and OSRM are controlled fixtures;
// MapLibre, its worker, fonts, styles and map tiles load normally from their real URLs.
// npm run test:scenarios [-- --no-build]
// npm run test:scenarios -- --parcel-lifecycle  # focused EN/AR Gate A lifecycle matrix
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { checkMissingGlyphRange } from './map-assets/browser.mjs';
import { MAP_WIRE_BUDGET_BYTES, ROUTE_BUDGET_ETA_LABEL, assertMapWireBudget } from './lib/scenario-wire-budget.mjs';
import { resolveHarnessTilesDir } from './lib/tiles-dir.mjs';
import { acceptJobLabel, cancelFree, pinLabel, priceLabel, visibleText } from './browser-labels.mjs';
import { parcelLifecycleTrace } from './lib/parcel-lifecycle-evidence.mjs';
import { orderRequest, pendingKey } from '../src/booking.ts';
import { copy } from '../src/copy.ts';
import { aloud, orderCode } from '../src/model.ts';
import { apiCaller } from '../tests/support/api.mjs';

const root = resolve(import.meta.dirname, '..');
const base = 'http://localhost:4188';
const parcelOnly = process.argv.includes('--parcel-lifecycle');
const output = join(root, parcelOnly ? '.expo/scenarios-parcel' : '.expo/scenarios');
mkdirSync(output, { recursive: true });
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'wind-scenarios-')), 'stories.db');
process.env.WEB_ROOT = join(root, '.expo/location-review-web');
process.env.WIND_TILES_DIR = resolveHarnessTilesDir({
  root,
  label: 'check-scenarios',
  fallbackDirs: process.argv.includes('--no-build') ? [join(process.env.WEB_ROOT, 'tiles')] : [],
});
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = parcelOnly ? 'parcel' : 'parcel,ride,freight';
// Same isolation contract as the other web gates: a caller's Postgres configuration
// must not override the throwaway SQLite database, even in --no-build mode.
for (const name of ['WIND_DATABASE_URL', 'WIND_POSTGRES_STAGING', 'WIND_POSTGRES_TEST_ONLY', 'WIND_POSTGRES_TEST_SCHEMA', 'DATABASE_URL', 'NODE_ENV']) delete process.env[name];
if (parcelOnly) {
  delete process.env.WIND_CONTACT_VERIFICATION_REQUIRED;
  delete process.env.WIND_PROFILE_SWITCHING;
  delete process.env.GOOGLE_MAPS_SERVER_KEY;
  delete process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY;
}
delete process.env.WIND_DRIVER_PRESENCE; // Check the offline card after approval before testing direct acceptance.
if (!process.argv.includes('--no-build')) {
  // --clear: Metro's cache does not key on EXPO_PUBLIC_* values, so another build's API URL could be baked in.
  const build = spawnSync(process.execPath, [join(root, 'node_modules/expo/bin/cli'), 'export', '-p', 'web', '--max-workers', '1', '--clear', '--output-dir', process.env.WEB_ROOT], {
    cwd: root, encoding: 'utf8', env: { ...process.env, EXPO_PUBLIC_API_URL: base, EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1' },
  });
  writeFileSync(join(output, 'build.log'), build.stdout + build.stderr);
  assert.equal(build.status, 0, `Web export failed: ${output}/build.log`);
}
assert.ok(existsSync(join(process.env.WEB_ROOT, 'index.html')), 'No local Expo web export; omit --no-build for the first gate run');
const osrm = createServer((req, res) => {
  const points = decodeURIComponent(new URL(req.url, base).pathname.split('/').pop()).split(';').map(p => p.split(',').map(Number));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 5000, duration: 600, geometry: { type: 'LineString', coordinates: points } }] }));
});
await new Promise(r => osrm.listen(0, '127.0.0.1', r));
process.env.OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
const { server, db, promote, shutdown, liveWatcherCount } = await import('../server/main.ts');
await new Promise(r => server.listen(4188, '127.0.0.1', r));
const call = apiCaller(() => base + '/api');
const browser = await chromium.launch({ headless: true });
const c = copy.en, password = 'Scenario_Local_2026';
const pages = [], errors = [], checks = [], requests = [], parcelLifecycle = [];
let stage = 'setup';
const apiRoutes = new Map();
const apiRoute = pathname => {
  if (!apiRoutes.has(pathname)) apiRoutes.set(pathname, new RegExp(`${pathname.replaceAll('*', '[^/?]+')}(?:[?].*)?$`));
  return apiRoutes.get(pathname); // route/unroute share the same matcher identity; `*` is one path segment
};
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function jobAccept(page, id) {
  const decision = page.getByTestId(`captain-job-decision-${id}`);
  const choice = page.getByTestId(`captain-job-choice-${id}`).getByRole('button');
  await decision.or(choice).waitFor();
  if (await choice.count()) await choice.click();
  await decision.waitFor();
  return button(page, acceptJobLabel(c));
}
// A driver standing still uploads every 15 s (locationCadence): two rounds and some slack.
const NEXT_FIX = 40_000;
const field = (page, name) => page.getByLabel(name, { exact: true });
const bookingField = (page, name) => page.getByRole('textbox', { name, exact: true });
async function until(read, predicate, message, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (predicate(value)) return value;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail(message);
}
const mapOf = page => page.frameLocator('iframe[data-wind-map]').last();
// The pickup's spot, from the trip: its row opens search, Set on map opens the pin over the same map.
async function openPickupPin(page) {
  await page.getByRole('button', { name: new RegExp(`^${c.pickup}: `) }).click();
  await button(page, c.setOnMap).click();
}
function pass(message) { checks.push(message); console.log(`PASS ${message}`); }
async function newPage(language = 'en', viewport = { width: 390, height: 844 }, { observed = false } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', permissions: ['geolocation'],
    ...(observed && { serviceWorkers: 'block' }), // a fetch handled in a worker would be invisible to the request counter
    geolocation: { latitude: 31.9038, longitude: 35.2034, accuracy: 15 } });
  if (observed) {
    // Also protect login and inter-case navigation, before each per-case recorder is attached.
    await context.route(url => url.origin !== base, route => {
      const req = route.request(), url = new URL(req.url());
      if (/^\/api(?:\/|$)/.test(url.pathname) || !['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.abort('blockedbyclient');
      return route.continue();
    });
  }
  await context.addInitScript(language => {
    if (!localStorage.getItem('language')) localStorage.setItem('language', language);
    localStorage.setItem('onboarded', '1');
    const geo = navigator.geolocation;
    const watch = geo.watchPosition.bind(geo), clear = geo.clearWatch.bind(geo);
    window.scenarioWatches = new Set();
    geo.watchPosition = (receive, fail, options) => {
      const id = watch(position => { window.scenarioFixCount = (window.scenarioFixCount ?? 0) + 1; window.scenarioFixAge = Date.now() - position.timestamp; receive(position); },
        error => { window.scenarioGeoError = error.message; fail?.(error); }, options);
      window.scenarioWatches.add(id); return id;
    };
    geo.clearWatch = id => { window.scenarioWatches.delete(id); clear(id); };
  }, language);
  return scenarioPage(context);
}
async function scenarioPage(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', e => errors.push({ stage, message: e.message }));
  page.on('response', r => { if (r.url().startsWith(base + '/api/')) requests.push({ stage, path: new URL(r.url()).pathname, status: r.status(),
    ...(r.url().endsWith('/api/location') && { location: r.request().postDataJSON() }) }); });
  page.on('dialog', dialog => dialog.accept());
  pages.push(page);
  return page;
}
async function login(page, identifier, words = c) {
  await page.goto(base + '/auth');
  await field(page, words.identifier).fill(identifier);
  await field(page, words.password).fill(password);
  await button(page, words.signIn).click();
  await page.waitForURL(url => !url.pathname.startsWith('/auth'));
}
// The full-screen map fallback on an open order. The sheet's grip is its top edge; Playwright's own scrolling is never
// used to measure. Only the column's Retry counts: the map page's centred one shows for a moment before the fallback.
function fallbackOn(page) {
  const column = page.getByTestId('route-preview-column');
  const columnRetry = column.getByRole('button', { name: c.retry, exact: true });
  const grip = button(page, c.sheetExpand);
  const between = async () => {
    const area = await column.boundingBox(), sheet = await grip.boundingBox();
    return { top: area.y, height: area.height, gap: sheet.y - (area.y + area.height) };
  };
  // Settled once it starts under the top bar and ends at the sheet; before both are measured it covers the screen.
  const placed = state => state.top > 0 && Math.abs(state.gap) <= 2;
  // `clear`: all of Retry is inside the column and above the sheet, and a tap at the middle of any side or the centre
  // lands on it.
  const retryNow = async () => {
    const area = await column.boundingBox(), sheetTop = (await grip.boundingBox()).y;
    const box = await columnRetry.evaluate(element => {
      const { top, bottom, left, right, width, height } = element.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
      const taps = [[x, y], [x, top + 1], [x, bottom - 1], [left + 1, y], [right - 1, y]];
      return { top, bottom, left, right, width, height, hit: taps.every(tap => element.contains(document.elementFromPoint(...tap))) };
    });
    const inside = box.left >= area.x - 0.5 && box.right <= area.x + area.width + 0.5
      && box.top >= area.y - 0.5 && box.bottom <= Math.min(area.y + area.height, sheetTop) + 0.5;
    return { ...box, sheetTop, columnTop: area.y, columnBottom: area.y + area.height, scrolled: await column.evaluate(element => element.scrollTop), clear: inside && box.hit };
  };
  const wheel = async () => {
    const area = await column.boundingBox();
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 600);
  };
  return { column, columnRetry, between, placed, retryNow, wheel };
}
// 200% text as Android's font scale does it: every text element's size and line height double.
const doubleText = async page => {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll('body *')) {
      if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue;
      const computed = getComputedStyle(element);
      const fontSize = parseFloat(computed.fontSize);
      const lineHeight = computed.lineHeight === 'normal' ? null : parseFloat(computed.lineHeight);
      element.style.fontSize = `${fontSize * 2}px`;
      if (lineHeight !== null && Number.isFinite(lineHeight)) element.style.lineHeight = `${lineHeight * 2}px`;
    }
  });
  await page.waitForTimeout(400);
};
async function signup(page, phone, name, driver = false) {
  await page.goto(base + '/auth');
  await page.getByRole('button', { name: c.signUp, exact: true }).click();
  await field(page, c.name).fill(name);
  await field(page, c.recoveryEmailOptional).fill(`${phone}@example.test`);
  await field(page, c.phone).fill(phone);
  await field(page, c.password).fill(password);
  if (driver) {
    await page.getByRole('radio', { name: c.driver, exact: true }).click();
    await field(page, c.plate).fill('12-345-67'); // the plate is required for a motor vehicle
  }
  await page.getByRole('checkbox', { name: c.consent }).click();
  await button(page, c.createAccount).click();
  await page.waitForURL(url => !url.pathname.startsWith('/auth'));
  return page.evaluate(() => localStorage.getItem('token'));
}
const state = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
async function atStatus(id, status) { return until(() => state(id), o => o?.status === status, `Order ${id} did not reach ${status}`); }
function parcelRequest(page, words, scheduled = false) {
  return page.getByTestId('booking-action').getByRole('button', { name: new RegExp(`^${escapeRegExp(scheduled ? words.scheduleRequest : words.request)}`) });
}
// `here`: complete the form already on screen (a copied one) instead of opening a new one.
async function fillBooking(page, { service = 'parcel', scheduled = false, words = c, detail, here = false, buyer = { note: 'QA dropoff: office reception', phone: '0599000707', name: 'QA Recipient' } } = {}) {
  if (!here) {
    await page.goto(`${base}/book?service=${service}&from=ramallah&to=nablus`);
    await button(page, words.sheetExpand).click();
  }
  if (!here) await bookingField(page, service === 'ride' ? words.pickupNote_ride : words.pickupNote).fill('QA pickup: shop entrance');
  if (service !== 'ride') await bookingField(page, words.dropoffNote).fill(buyer.note);
  await bookingField(page, words[`${service}Detail`]).fill(detail ?? (service === 'parcel' ? 'Sealed documents' : service === 'freight' ? 'One boxed appliance' : 'Meet at the entrance'));
  if (service !== 'ride') {
    await bookingField(page, words.recipientPhone).fill(buyer.phone);
    await bookingField(page, words.recipientName).fill(buyer.name);
  }
  if (scheduled) {
    // The compact booking row is named after its service. Keep the time-title fallback
    // for older exports so this scenario remains useful across candidate snapshots.
    const bookingWhen = new RegExp(`^(?:${escapeRegExp(words[service])}|${escapeRegExp(words.whenTitle)})(?:\\s|:)`);
    await button(page, bookingWhen).click();
    await page.getByRole('radio', { name: words.later, exact: true }).click();
  }
  if (service !== 'ride') {
    const prohibited = page.getByRole('checkbox', { name: words.prohibitedConfirm, exact: true });
    if (!(await prohibited.isChecked())) await prohibited.click();
  }
  const requestAction = parcelRequest(page, words, scheduled);
  if (service === 'ride') {
    let posts = 0;
    const countOrder = request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders') posts++;
    };
    page.on('request', countOrder);
    await bookingField(page, words.dropoffNote_ride).fill('QA dropoff: office reception');
    const review = button(page, words.bookingReviewFare);
    await review.waitFor();
    assert.equal(await requestAction.count(), 0, 'the final text edit must not expose Request before review');
    await review.click();
    await requestAction.waitFor();
    const cash = page.getByTestId('booking-summary').getByText(words.bookingCashTerms, { exact: true });
    await cash.waitFor();
    assert.ok(await cash.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), 'review brings the cash terms into view');
    page.off('request', countOrder);
    assert.equal(posts, 0, 'the tap that ends editing cannot create an order');
  }
  return { requestAction };
}
async function bookedOrder(page, expected) {
  await page.waitForURL(url => url.origin === base && (expected === undefined ? /^\/order\/\d+$/.test(url.pathname) : url.pathname === `/order/${expected}`));
  return Number(new URL(page.url()).pathname.split('/').pop());
}
async function booking(page, options) {
  const { requestAction } = await fillBooking(page, options);
  await requestAction.click();
  return bookedOrder(page);
}
const savedParcel = (page, customerId) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), pendingKey(customerId));
const orderIds = customerId => db.prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY id').all(customerId).map(row => row.id);
const commandOrders = (customerId, requestId) => db.prepare('SELECT order_id FROM order_commands WHERE user_id = ? AND request_id = ?').all(customerId, requestId).map(row => row.order_id);
async function requirePending(page, words) {
  const summary = page.getByTestId('booking-summary');
  await summary.getByText(words.bookingPending, { exact: true }).waitFor();
  await summary.getByText(words.bookingRecoveryWait, { exact: true }).waitFor();
  assert.equal(await button(summary, words.bookingEdit).isDisabled(), true, 'An unresolved booking must not become editable');
  assert.equal(await button(summary, words.bookingDiscard).isDisabled(), true, 'An unresolved booking must not become discardable');
}
async function observedReceipt(trace, phase, disposition, orderId) {
  await until(trace.report, ({ traffic }) => traffic.some(row => row.phase === phase && row.kind === 'receipt'
    && row.disposition === disposition && row.orderId === orderId), `${phase}: missing expected command receipt response`);
}
async function coldParcelPage(old, trace, nextPhase) {
  const context = old.context(), url = old.url();
  await old.close(); // actual new document/client execution, but the same isolated storage profile
  trace.begin(nextPhase);
  const page = await scenarioPage(context);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}
async function committedParcel(page, customerId, words, { verifyFare = false } = {}) {
  const context = page.context(), trace = parcelLifecycleTrace(base);
  const before = orderIds(customerId);
  await context.route(trace.match, trace.handle);
  try {
    trace.begin('committed-submit');
    const { requestAction } = await fillBooking(page, { words });
    if (verifyFare) {
      await requestAction.waitFor();
      await page.getByTestId('booking-summary').getByText(words.noChangeBook, { exact: true }).waitFor();
      const offset = await page.getByTestId('booking-summary').evaluate(summary => {
        for (let p = summary.parentElement; p; p = p.parentElement) {
          if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
          const initial = p.scrollTop;
          p.scrollTop = p.scrollHeight;
          return { initial, end: p.scrollTop };
        }
      });
      assert.ok(offset && offset.initial < 2 && offset.end > 100, 'completed booking brings the fare back into view before the user scrolls to the last field');
    }
    await requestAction.click();
    await observedReceipt(trace, 'committed-submit', 'receipt-held');
    await requirePending(page, words);
    await page.getByText(words.bookingOfflineSaved, { exact: true }).waitFor();
    if (verifyFare) {
      await page.waitForFunction(() => {
        const summary = document.querySelector('[data-testid="booking-summary"]');
        if (!summary) return false;
        const rect = summary.getBoundingClientRect();
        return rect.y > 0 && summary.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + 20));
      }, null, { timeout: 4000 });
    }
    const saved = await savedParcel(page, customerId);
    assert.ok(saved?.requestId, 'Committed command was not durable before the document closed');
    const [committed] = commandOrders(customerId, saved.requestId);
    assert.ok(committed, 'The response disappeared without a durable server command');
    assert.deepEqual(orderIds(customerId), [...before, committed], 'Expected one committed parcel before restart');
    page = await coldParcelPage(page, trace, 'committed-reopen');
    const id = await bookedOrder(page, committed);
    assert.equal(trace.verifyCommitted(id, orderRequest(saved)), saved.requestId, 'Recovery did not use the persisted identity');
    assert.deepEqual(orderIds(customerId), [...before, id], 'Read-only recovery changed the order set');
    assert.equal(await savedParcel(page, customerId), null, 'Successful reconciliation did not clear the saved command');
    pass('committed reply lost: fresh document reads the exact receipt, creates no repeat POST, clears pending');
    return { page, id };
  } finally {
    parcelLifecycle.push({ stage, scenario: 'committed', ...trace.report() });
    await context.unroute(trace.match, trace.handle);
  }
}
async function uncommittedParcel(page, customerId, words) {
  const context = page.context(), trace = parcelLifecycleTrace(base);
  const before = orderIds(customerId), detail = 'QA parcel lifecycle retry';
  await context.route(trace.match, trace.handle);
  try {
    trace.begin('uncommitted-submit');
    const { requestAction } = await fillBooking(page, { words, detail });
    // Non-default fields distinguish a real replay from a new default parcel.
    await button(page, `${words.stepperIncrease} ${words.parcelPieces}`).click();
    const payer = aloud(words.parcelPayerRecipientNamed.replace('{name}', 'QA Recipient'));
    await page.getByRole('radio', { name: payer, exact: true }).click();
    await requestAction.click();
    await observedReceipt(trace, 'uncommitted-submit', 'forwarded', null);
    await requirePending(page, words);
    await page.getByText(words.bookingOfflineSaved, { exact: true }).waitFor();
    const saved = await savedParcel(page, customerId);
    assert.ok(saved?.requestId, 'Lost request must remain saved before closing the document');
    assert.equal(saved.payload.pieceCount, 2);
    assert.equal(saved.payload.cashPayer, 'recipient');
    assert.deepEqual(commandOrders(customerId, saved.requestId), [], 'A request dropped before the server produced a receipt');
    assert.deepEqual(orderIds(customerId), before, 'A request dropped before the server made an order');
    page = await coldParcelPage(page, trace, 'uncommitted-reopen');
    await observedReceipt(trace, 'uncommitted-reopen', 'forwarded', null);
    await requirePending(page, words);
    assert.deepEqual(await savedParcel(page, customerId), saved, 'Fresh document did not preserve the original draft');
    assert.deepEqual(orderIds(customerId), before, 'Opening the saved command must not submit it');
    trace.begin('uncommitted-retry');
    await button(page.getByTestId('booking-action'), words.retry).click();
    const oldOrder = await bookedOrder(page);
    assert.equal(trace.verifyUncommitted(oldOrder, orderRequest(saved)), saved.requestId, 'Retry did not use the persisted identity');
    assert.deepEqual(commandOrders(customerId, saved.requestId), [oldOrder], 'Retry did not produce exactly one durable receipt');
    assert.equal(Number(state(oldOrder).piece_count), 2, 'The accepted replay lost the parcel piece count');
    assert.equal(state(oldOrder).cash_payer, 'recipient', 'The accepted replay changed the cash payer');
    assert.deepEqual(orderIds(customerId), [...before, oldOrder]);
    assert.equal(await savedParcel(page, customerId), null, 'Successful retry did not clear the saved command');
    pass('request lost before commit: cold reopen remains pending; one explicit retry keeps the full wire identity');
    trace.begin('cancel');
    await cancelFree(page, words);
    await atStatus(oldOrder, 'cancelled');
    assert.equal(new URL(page.url()).pathname, `/order/${oldOrder}`, 'Cancellation must stay on the source parcel');
    trace.begin('order-again-draft');
    const again = button(page, words.orderAgain);
    await again.waitFor();
    await again.click();
    await page.waitForURL(url => url.origin === base && url.pathname === '/book'
      && url.searchParams.get('again') === String(oldOrder) && url.searchParams.get('service') === 'parcel');
    const summary = page.getByTestId('booking-summary');
    await summary.waitFor();
    // Opening a copied draft is not consent to reorder. Editing the goods confirmation is a fresh action.
    await button(page, words.sheetExpand).click();
    const copied = words.orderAgainFrom.replace('{code}', orderCode(oldOrder));
    await summary.getByText(visibleText(copied)).waitFor();
    const copiedDetail = bookingField(page, words.parcelDetail);
    await until(() => copiedDetail.inputValue(), value => value === detail, 'The cancelled parcel details were not copied');
    const goods = page.getByRole('checkbox', { name: words.prohibitedConfirm, exact: true });
    assert.equal(await goods.isChecked(), false, 'A new order must not inherit the old confirmation');
    await goods.click();
    const confirm = parcelRequest(page, words);
    await until(() => confirm.isEnabled(), Boolean, 'Fresh fare not requestable after goods confirmation');
    assert.equal(await savedParcel(page, customerId), null, 'Opening Order Again wrote a pending command');
    assert.deepEqual(orderIds(customerId), [...before, oldOrder], 'Opening Order Again made an order');
    trace.begin('order-again-submit');
    await confirm.click();
    const newOrder = await bookedOrder(page);
    const freshCommand = trace.verifyReorder(oldOrder, newOrder);
    assert.deepEqual(commandOrders(customerId, freshCommand), [newOrder]);
    assert.deepEqual(orderIds(customerId), [...before, oldOrder, newOrder]);
    const old = state(oldOrder), fresh = state(newOrder);
    assert.equal(old.status, 'cancelled', 'Fresh order changed the cancelled parcel');
    assert.equal(fresh.service, 'parcel');
    assert.equal(Number(fresh.piece_count ?? 1), 1, 'Order Again must start with a fresh piece count, not replay the old parcel');
    for (const field of ['pickup_city', 'dropoff_city', 'pickup_note', 'dropoff_note', 'detail', 'cash_payer'])
      assert.equal(fresh[field], old[field], `Fresh booking changed the copied ${field}`);
    assert.equal(await savedParcel(page, customerId), null);
    pass('cancel and Order Again: original stays cancelled; opening only quotes, explicit confirmation creates a new command and order');
    return { page, id: newOrder };
  } finally {
    parcelLifecycle.push({ stage, scenario: 'uncommitted and reorder', ...trace.report() });
    await context.unroute(trace.match, trace.handle);
  }
}
async function parcelMatrix() {
  for (const [i, [locale, viewport]] of [['en', { width: 390, height: 844 }], ['ar', { width: 320, height: 568 }]].entries()) {
    stage = `parcel lifecycle ${locale} ${viewport.width}x${viewport.height}`;
    const phone = `059900071${i}`, words = copy[locale];
    const account = await call('/auth/register', { body: { name: 'Parcel QA', phone, password, consent: true } });
    const page = await newPage(locale, viewport, { observed: true });
    await login(page, phone, words);
    const recovered = await committedParcel(page, account.user.id, words);
    const retried = await uncommittedParcel(recovered.page, account.user.id, words);
    await retried.page.context().close();
  }
  assert.deepEqual(errors, [], 'Unhandled browser errors');
}
async function advance(page, id, current, next, code) {
  if (code) await field(page, current === 'at_pickup' ? c.pickupCodeLabel : current === 'returning' ? c.codeFromSender : c.codeFromRecipient).fill(code); // booked parcels name a recipient
  const advance = button(page, c[`advance_${current}`]);
  // The exact-cash screen names the amount collected instead of the transition.
  await (current === 'at_pickup' || current === 'in_transit' ? advance.or(button(page, priceLabel(c.collectGotCash))) : advance).click();
  await atStatus(id, next);
}
async function checkMapTransfer(pickup, dropoff) {
  // Maps Item 2: enforce cold wire ceiling (<= 330 KB first-party) and zero warm immutable payload bytes.
  // Ticket #18: Brotli is required on compressible assets; 206 PMTiles byte ranges and no-store /tiles/manifest.json
  // may use identity encoding, and their bytes are explicitly counted in the 330,000 B cold/route budgets.
  const budgetCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const budgetPage = await budgetCtx.newPage();
  await budgetPage.addInitScript(() => {
    window.mapMessages = [];
    window.ReactNativeWebView = { postMessage: json => window.mapMessages.push(JSON.parse(json)) };
  });
  const budgetCdp = await budgetCtx.newCDPSession(budgetPage);
  await budgetCdp.send('Network.enable');
  const browse = { mode: 'browse', language: 'ar', center: pickup };
  const measureFirstPartyMap = async (cacheDisabled, config = browse, update = null) => {
    const seen = new Map(), networkStatus = new Map(), requested = new Map(), failed = new Map();
    const onRequest = p => {
      if (p.request.url.startsWith(`${base}/`)) requested.set(p.requestId, p.request.url.slice(base.length));
    };
    // Chromium exposes a revalidated document as 200 to JavaScript, but the actual
    // HTTP status is carried in ExtraInfo (which can precede responseReceived).
    const onExtra = p => networkStatus.set(p.requestId, p.statusCode);
    const onResp = p => {
      if (p.response.url.startsWith(`${base}/`)) {
        seen.set(p.requestId, {
          path: new URL(p.response.url).pathname,
          url: p.response.url,
          status: p.response.status,
          encoding: p.response.headers['content-encoding'] || p.response.headers['Content-Encoding'] || 'none',
          cacheControl: p.response.headers['cache-control'] || p.response.headers['Cache-Control'] || '',
          fromCache: !!(p.response.fromDiskCache || p.response.fromMemoryCache || p.response.status === 304),
          bytes: 0,
        });
      }
    };
    const done = new Set();
    const onFin = p => { const r = seen.get(p.requestId); if (r) r.bytes = p.encodedDataLength || 0; done.add(p.requestId); };
    const onFail = p => {
      const path = requested.get(p.requestId) || seen.get(p.requestId)?.path;
      if (path) failed.set(path, p.errorText);
      done.add(p.requestId);
    };
    budgetCdp.on('Network.requestWillBeSent', onRequest);
    budgetCdp.on('Network.responseReceivedExtraInfo', onExtra);
    budgetCdp.on('Network.responseReceived', onResp);
    budgetCdp.on('Network.loadingFinished', onFin);
    budgetCdp.on('Network.loadingFailed', onFail);
    try {
      await budgetCdp.send('Network.setCacheDisabled', { cacheDisabled });
      await budgetPage.goto('about:blank');
      await budgetPage.goto(`${base}/map/v1/map.html#${encodeURIComponent(JSON.stringify(config))}`);
      await budgetPage.waitForFunction(() => window.mapMessages.some(m => m.type === 'drawing'));
      if (update) {
        await budgetPage.evaluate(value => window.wind(value), update);
        // A plain predicate: an async one returns a promise, which Playwright takes as true at once.
        await budgetPage.waitForFunction(({ pickup, dropoff }) => {
          const shown = [...document.querySelectorAll('.stop-label:not([hidden])')].map(chip => chip.textContent);
          return shown.some(text => text.includes(pickup)) && shown.some(text => text.includes(dropoff))
            && [...document.fonts].some(font => font.family.replaceAll('"', '') === 'Wind Sans' && font.status === 'loaded');
        }, update.labels, { timeout: 20_000 });
        // MapLibre's worker fetches its right-to-left plugin out of this session's sight (and only once real Arabic tiles
        // arrive). A first Arabic route pays for it, so it is counted here, once.
        if (![...seen.values()].some(r => r.path.endsWith('/mapbox-gl-rtl-text.js')))
          await budgetPage.evaluate(() => fetch('/vendor/mapbox-gl-rtl-text.js', { cache: 'reload' }).then(r => r.arrayBuffer()));
      }
      // A request still waiting for headers at the cutoff would be missed: let the page go quiet first.
      // (The worker script reports on the worker's own target, not this page session; it is ~5 KB of the budget.)
      await budgetPage.waitForLoadState('networkidle', { timeout: 20_000 })
        .catch(() => { throw new Error('map page never went network-idle: a request still pending would be missing from the wire budget'); });
      // Bytes land on loadingFinished: an asset still downloading at the cutoff would count as 0 B.
      // Chromium reports the module preload and a separate start for a dedicated
      // worker. The latter finishes on its own target, never on this page session.
      // Require both the finished HTTP preload in the budget and the live worker.
      const transferredWorker = id => {
        const path = requested.get(id);
        if (seen.has(id) || !path?.endsWith('/maplibre-gl-worker.mjs')) return;
        if ([...requested].filter(([key, url]) => url === path && !seen.has(key)).length !== 1) return;
        const preloads = [...seen].filter(([, asset]) => asset.url === base + path);
        if (preloads.length !== 1) return;
        const [[key, preload]] = preloads;
        if (preload.status !== 200 || !done.has(key) || (cacheDisabled && !preload.bytes)) return;
        return budgetPage.workers().find(worker => worker.url() === base + path);
      };
      const pending = () => [...new Set([...requested.keys(), ...seen.keys()])].filter(id => !done.has(id) && !transferredWorker(id));
      for (const until = Date.now() + 10_000; pending().length && Date.now() < until;) await new Promise(r => setTimeout(r, 50));
      assert.deepEqual(pending().map(id => requested.get(id) || seen.get(id).path), [], 'first-party map requests still downloading after 10 s');
      assert.deepEqual([...failed], [], 'failed first-party map requests must not count as zero-byte cache hits');
      for (const [id, path] of requested) if (!seen.has(id)) {
        const worker = transferredWorker(id);
        assert.ok(worker, `missing first-party response for ${path}`);
        assert.equal(await worker.evaluate(() => self.location.href), base + path, 'worker must answer on its own target');
      }
      return [...seen].map(([id, record]) => ({ ...record, wireStatus: networkStatus.get(id) }));
    } finally {
      budgetCdp.off('Network.requestWillBeSent', onRequest);
      budgetCdp.off('Network.responseReceivedExtraInfo', onExtra);
      budgetCdp.off('Network.responseReceived', onResp);
      budgetCdp.off('Network.loadingFinished', onFin);
      budgetCdp.off('Network.loadingFailed', onFail);
    }
  };
  const coldAssets = await measureFirstPartyMap(true);
  await measureFirstPartyMap(false); // prime the cache after a disabled-cache measurement
  const warmAssetsSecond = await measureFirstPartyMap(false);
  // A route with stop names and an ETA is the page's heaviest cold open: it adds the label face.
  const routeAssets = await measureFirstPartyMap(true, { mode: 'route', language: 'ar', pickup, dropoff, padding: 40 },
    { labels: { pickup: 'دوار الشهداء', dropoff: 'جامعة بيرزيت' }, eta: ROUTE_BUDGET_ETA_LABEL });
  await budgetCtx.close();

  assert.ok(coldAssets.length >= 5, `Expected map.html + MapLibre modules on cold open, saw ${coldAssets.length}`);
  assert.ok(!coldAssets.some(a => a.path.endsWith('.woff2')), 'The browse map must not download route label fonts');
  const cold = assertMapWireBudget(coldAssets, { label: 'First-party cold map', budget: MAP_WIRE_BUDGET_BYTES });
  const coldWire = cold.totalBytes;
  console.log('Cold Wind map wire bytes', coldWire, cold, coldAssets.map(({ path, bytes, encoding, wireStatus }) => [path, bytes, encoding, wireStatus]));
  console.log('Warm Wind map wire bytes', warmAssetsSecond.map(({ path, bytes, wireStatus }) => [path, bytes, wireStatus]));
  // server/main.ts and map-cache.test.mjs require no-cache + ETag, not stale immutable HTML.
  const pagesOnWire = warmAssetsSecond.filter(asset => asset.path === '/map/v1/map.html');
  assert.equal(pagesOnWire.length, 1, 'the map must revalidate exactly once');
  const [pageOnWire] = pagesOnWire;
  assert.equal(pageOnWire.wireStatus, 304, 'a 200 would redownload the map instead of revalidating');
  assert.ok(pageOnWire.bytes > 0 && pageOnWire.bytes <= 2048, 'only bounded revalidation headers belong on the wire');
  const warmManifests = warmAssetsSecond.filter(asset => asset.path === '/tiles/manifest.json');
  assert.ok(warmManifests.every(asset => asset.bytes <= 2048), `unbounded warm manifest transfer: ${JSON.stringify(warmManifests)}`);
  const warmStatic = warmAssetsSecond.filter(asset => asset !== pageOnWire && asset.path !== '/tiles/manifest.json');
  assert.ok(warmStatic.length >= 4, 'the warm run must still exercise the module graph');
  assert.equal(warmStatic.reduce((sum, asset) => sum + asset.bytes, 0), 0, 'immutable map assets must transfer zero bytes');
  const faces = routeAssets.filter(a => a.path.endsWith('.woff2'));
  assert.deepEqual(faces.map(a => a.path.split('/').pop()), ['WindSans-SemiBold.woff2'], 'a labelled route loads one label face');
  assert.ok(faces[0].status === 200 && !faces[0].fromCache && faces[0].bytes > 10_000, `the label face really downloads: ${JSON.stringify(faces)}`);
  assert.equal(routeAssets.filter(a => a.path.endsWith('/mapbox-gl-rtl-text.js') && a.bytes > 10_000).length, 1, 'the right-to-left plugin is counted once');
  const route = assertMapWireBudget(routeAssets, { label: 'Labelled cold route', budget: MAP_WIRE_BUDGET_BYTES, minBytes: coldWire + 1 });
  const routeWire = route.totalBytes;
  console.log('Cold Wind route wire bytes', routeWire, route, routeAssets.map(({ path, bytes, encoding, wireStatus }) => [path, bytes, encoding, wireStatus]));
  pass(`labelled cold route wire weight (${routeWire} B <= 330,000 B budget, manifest=${route.manifestBytes} B, pmtiles206=${route.pmtilesRangeBytes} B) with one label face`);
  pass(`page session incl. worker preload: cold map wire weight (${coldWire} B <= 330,000 B budget, manifest=${cold.manifestBytes} B, pmtiles206=${cold.pmtilesRangeBytes} B) and 0 B warm payload plus ${pageOnWire.bytes} B of 304 headers verified`);
}
async function fullScenario() {
  stage = 'recovery messaging when phone codes are unavailable';
  for (const language of ['en', 'ar']) for (const emailReset of [false, true]) {
    const page = await newPage(language), text = copy[language];
    await page.route('**/api/auth/options', route => route.fulfill({ json: { registrationOpen: true, emailReset } }));
    await page.route('**/api/phone/capabilities', route => route.fulfill({ json: { available: false, enabled: false } }));
    const capabilities = page.waitForResponse('**/api/phone/capabilities');
    await page.goto(base + '/auth');
    await capabilities;
    const warning = page.getByText(text.phone_recovery_unavailable, { exact: true });
    await page.getByRole('link', { name: emailReset ? text.forgotPasswordEmail : text.forgotPassword, exact: true }).waitFor();
    if (emailReset) assert.equal(await warning.count(), 0, 'A working email reset needs no note about phone codes');
    else {
      await warning.waitFor();
      assert.doesNotMatch(await warning.innerText(), /email|البريد/i, 'Do not suggest a recovery method that may be unavailable');
    }
    // Help gives the same answer as sign-in: the email path only where the server can send one.
    const options = page.waitForResponse('**/api/auth/options');
    await page.goto(base + '/help?topic=password');
    await options;
    await page.waitForTimeout(300); // let the answer settle on what the server said
    // This mock offers no link proof, so the email path sends a code (help.tsx chooses the same way).
    const answers = [text.a_password, text.a_password_code, text.a_password_support];
    const expected = emailReset ? text.a_password_code : text.a_password_support;
    const passwordQuestion = page.getByRole('button', { name: text.q_password, exact: true });
    await page.getByText(expected, { exact: true }).waitFor();
    assert.equal(await passwordQuestion.getAttribute('aria-expanded'), 'true', 'the password deep link opens its answer');
    for (const other of answers.filter(answer => answer !== expected))
      assert.equal(await page.getByText(other, { exact: true }).count(), 0, 'Help gives one answer: the email path only where the server can send one');
    await passwordQuestion.click();
    assert.equal(await passwordQuestion.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByText(expected, { exact: true }).count(), 0);
  }
  pass('recovery guidance matches available methods in Arabic and English');

  stage = 'phone recovery capability retry';
  const phoneRetry = await newPage();
  let capabilityAttempts = 0;
  // Two failures: the client repeats a failed read once by itself before anything reaches the screen.
  await phoneRetry.route('**/api/phone/capabilities', route => ++capabilityAttempts <= 2
    ? route.abort() : route.fulfill({ json: { available: true, enabled: true } }));
  await phoneRetry.goto(base + '/auth');
  await phoneRetry.getByText(c.phone_status_failed, { exact: true }).waitFor();
  await button(phoneRetry, c.retry).click();
  await phoneRetry.getByRole('link', { name: c.phone_recovery_open, exact: true }).waitFor();
  pass('phone recovery capability can be retried after a network failure');

  stage = 'signup and approval';
  await call('/auth/register', { body: { name: 'QA Administrator', email: 'admin@example.test', phone: '0599000709', password, consent: true } });
  await promote('0599000709');
  let customerPage = await newPage('en', undefined, { observed: true });
  const driverPage = await newPage(), adminPage = await newPage();
  const customerToken = await signup(customerPage, '0599000701', 'QA Customer');
  await signup(driverPage, '0599000702', 'QA Driver', true);
  await driverPage.getByText(c.pendingTitle, { exact: true }).waitFor();
  assert.equal(await button(driverPage, acceptJobLabel(c)).count(), 0);
  await login(adminPage, '0599000709');
  await adminPage.goto(base + '/admin/users');
  await field(adminPage, c.search).fill('QA Driver');
  await button(adminPage, `${c.permanentlyApprove}: QA Driver`).click();
  await adminPage.getByText(c.permanentlyApproved, { exact: true }).waitFor();
  await driverPage.reload();
  // Approval may revoke the pending session; the same credentials must still work.
  await until(() => driverPage.url(), url => /\/(driver|auth)/.test(url), 'Driver did not refresh after approval');
  if (new URL(driverPage.url()).pathname === '/auth') await login(driverPage, '0599000702');
  await driverPage.getByText(c.presence_offline_title, { exact: true }).waitFor(); // approved drivers land on the jobs screen with the presence card offline (SPEC-driver-presence)
  const driverToken = await driverPage.evaluate(() => localStorage.getItem('token'));
  pass('customer and driver UI registration, pending gate, admin approval, driver login');
  process.env.WIND_DRIVER_PRESENCE = 'off'; // The SQLite pilot uses direct acceptance.
  await driverPage.reload();

  stage = 'remove an unavailable saved address';
  const legacyNote = 'Old delivery entrance';
  const owner = (await call('/me', { token: customerToken })).user;
  const legacyPlace = db.prepare("INSERT INTO saved_places(user_id,label,city,note,created_at) VALUES(?,'other','gaza',?,?)")
    .run(owner.id, legacyNote, Date.now());
  await customerPage.goto(base + '/book?service=parcel');
  // An out-of-area stop is information with its own Remove control, not a dimmed disabled button (review of 29 Nov).
  const inactivePlace = customerPage.getByLabel(legacyNote + ', ' + c.placeOutsideArea, { exact: true });
  await inactivePlace.waitFor();
  assert.equal(await button(customerPage, legacyNote + ', ' + c.placeOutsideArea).count(), 0, 'the unavailable stop is not offered as a button');
  // The town's accessible name includes its distance once a location is available.
  const town = button(customerPage, /^Tulkarm(?:, \d+(?:\.\d)?\s+km)?$/);
  await town.waitFor();
  assert.ok(await town.isEnabled(), 'a supported town remains selectable');
  const removedPlace = customerPage.waitForResponse(response => response.url().endsWith('/api/me/places/' + legacyPlace.lastInsertRowid)
    && response.request().method() === 'DELETE');
  await button(customerPage, c.forgetPlace + ': ' + legacyNote).click();
  assert.equal((await removedPlace).status(), 200);
  await inactivePlace.waitFor({ state: 'detached' });
  pass('historic saved address is removable while booking still offers supported towns');

  stage = 'admin action errors on long lists';
  const subscriptionsPath = apiRoute('/api/admin/subscriptions'), subscriptionAction = apiRoute('/api/admin/subscriptions/918');
  const cashPath = apiRoute('/api/admin/cash'), cashAction = apiRoute('/api/admin/cash/remittance');
  const promosPath = apiRoute('/api/admin/promos'), promoAction = apiRoute('/api/admin/promos/951/deactivate');
  await adminPage.route(subscriptionsPath, route => route.fulfill({ json: Array.from({ length: 18 }, (_, i) => ({
    id: 901 + i, userId: 901 + i, plan: 'plus', status: 'pending', price: 10, endsAt: null, createdAt: Date.now(), userName: `QA Subscription ${i + 1}`, userPhone: '0599000701',
  })) }));
  await adminPage.route(subscriptionAction, route => route.fulfill({ status: 409, json: { error: 'route_prohibited' } }));
  await adminPage.route(cashPath, route => route.fulfill({ json: Array.from({ length: 18 }, (_, i) => ({
    driverId: 901 + i, name: `QA Cash Driver ${i + 1}`, phone: '0599000702', owedCents: 1000, pendingCents: 0, lastRemittanceAt: null,
  })) }));
  await adminPage.route(cashAction, route => route.fulfill({ status: 409, json: { error: 'route_prohibited' } }));
  await adminPage.route(promosPath, route => route.fulfill({ json: Array.from({ length: 18 }, (_, i) => ({
    id: 951 + i, code: `QAPROMO${i + 1}`, amount: 10, maxUses: 100, uses: 0, expiresAt: Date.now() + 86400000, firstOrderOnly: false, active: true, live: true,
  })) }));
  await adminPage.route(promoAction, route => route.fulfill({ status: 409, json: { error: 'route_prohibited' } }));
  try {
    await adminPage.goto(base + '/admin/subscriptions');
    await adminPage.getByText('QA Subscription 18', { exact: false }).waitFor();
    // Each row's action names its person for screen readers ("Activate: name").
    const activate = adminPage.getByRole('button', { name: new RegExp(`^${c.activate}: QA Subscription`) });
    await activate.last().scrollIntoViewIfNeeded();
    assert.ok((await adminPage.getByText('QA Subscription 1', { exact: false }).first().boundingBox()).y < 0, 'Subscription list must be scrolled down');
    await activate.last().click();
    const subError = adminPage.getByText(c.err_route_prohibited, { exact: true });
    await subError.waitFor();
    await until(() => subError.boundingBox(), box => box && box.y >= 0 && box.y + box.height <= adminPage.viewportSize().height, 'Subscription error is off-screen');

    await adminPage.goto(base + '/admin/cash');
    // FlatList mounts distant rows as the cashier scrolls past the summary.
    const firstDriver = adminPage.getByText(/QA Cash Driver 1(?!\d)/);
    await firstDriver.scrollIntoViewIfNeeded();
    await firstDriver.hover();
    const lastDriver = adminPage.getByText(/QA Cash Driver 18(?!\d)/);
    await until(async () => {
      if (await lastDriver.isVisible()) return true;
      await adminPage.mouse.wheel(0, 600);
      return false;
    }, Boolean, 'Cash list never reached the last captain');
    const captain = button(adminPage, /^QA Cash Driver 18 · /);
    await captain.scrollIntoViewIfNeeded();
    assert.ok((await firstDriver.boundingBox()).y < 0, 'Cash list must be scrolled down');
    await captain.click();
    await button(adminPage, `${c.cashRecord}: QA Cash Driver 18`).click();
    await field(adminPage, c.cashAmount).waitFor();
    await button(adminPage, c.cashRecord).click();
    const cashError = adminPage.getByText(c.err_route_prohibited, { exact: true });
    await cashError.waitFor();
    await until(() => cashError.boundingBox(), box => box && box.y >= 0 && box.y + box.height <= adminPage.viewportSize().height, 'Cash error is off-screen');

    await adminPage.goto(base + '/admin/settings');
    await button(adminPage, `${c.promoDeactivate} QAPROMO1`).click();
    const promoError = adminPage.getByText(c.err_route_prohibited, { exact: true });
    await promoError.waitFor();
    await until(() => promoError.boundingBox(), box => box && box.y >= 0 && box.y + box.height <= adminPage.viewportSize().height, 'Promo stop error is off-screen');
    pass('long subscription and cash lists reveal failed actions, and promo stop errors stay beside the code');
  } finally {
    await adminPage.unroute(subscriptionsPath); await adminPage.unroute(subscriptionAction);
    await adminPage.unroute(cashPath); await adminPage.unroute(cashAction);
    await adminPage.unroute(promosPath); await adminPage.unroute(promoAction);
  }

  stage = 'checkpoint move retry';
  const roadsPath = apiRoute('/api/roads'), roadPlace = apiRoute('/api/admin/roads/991/place');
  const roadStart = { latitude: 31.9038, longitude: 35.2034 };
  await adminPage.route(roadsPath, route => route.fulfill({ json: [{ id: 991, name: 'QA checkpoint', cities: ['ramallah'], point: roadStart, status: null, note: '', reportedAt: null, agreeing: 0 }] }));
  await adminPage.route(roadPlace, route => route.fulfill({ status: 409, json: { error: 'route_prohibited' } }));
  try {
    await adminPage.goto(base + '/roads');
    await button(adminPage, c.roadMove).click();
    await until(() => button(adminPage, c.confirmPin).isEnabled(), Boolean, 'Checkpoint map did not become ready');
    const roadCanvas = mapOf(adminPage).locator('canvas.maplibregl-canvas').last();
    const roadBox = await roadCanvas.boundingBox();
    await adminPage.mouse.move(roadBox.x + roadBox.width / 2, roadBox.y + roadBox.height / 2);
    await adminPage.mouse.down();
    await adminPage.mouse.move(roadBox.x + roadBox.width / 2 + 60, roadBox.y + roadBox.height / 2 + 20, { steps: 10 });
    await adminPage.mouse.up();
    const firstMove = adminPage.waitForRequest(r => new URL(r.url()).pathname === '/api/admin/roads/991/place' && r.method() === 'POST');
    await button(adminPage, c.confirmPin).click();
    const chosenRoad = (await firstMove).postDataJSON().point;
    assert.ok(Math.abs(chosenRoad.latitude - roadStart.latitude) + Math.abs(chosenRoad.longitude - roadStart.longitude) > 0.0001, 'Checkpoint pin must actually move');
    await adminPage.getByText(c.err_route_prohibited, { exact: true }).waitFor();
    await button(adminPage, c.roadMove).click();
    await until(() => button(adminPage, c.confirmPin).isEnabled(), Boolean, 'Checkpoint retry map did not become ready');
    const retryMove = adminPage.waitForRequest(r => new URL(r.url()).pathname === '/api/admin/roads/991/place' && r.method() === 'POST');
    const retryResponse = adminPage.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/roads/991/place' && r.request().method() === 'POST');
    await button(adminPage, c.confirmPin).click();
    const retriedRoad = (await retryMove).postDataJSON().point;
    await retryResponse;
    assert.ok(Math.abs(chosenRoad.latitude - retriedRoad.latitude) + Math.abs(chosenRoad.longitude - retriedRoad.longitude) < 0.00001, 'Retry must retain the chosen checkpoint point');
    pass('a failed checkpoint move retains the chosen point for retry');
  } finally {
    await adminPage.unroute(roadsPath); await adminPage.unroute(roadPlace);
  }

  stage = 'booking retry';
  const { user: { id: customerId } } = await call('/me', { token: customerToken });
  const recovered = await committedParcel(customerPage, customerId, c, { verifyFare: true });
  const { id } = recovered;
  customerPage = recovered.page;

  stage = 'driver acceptance and live map';
  // Deliver a fresh GPS fix while an upload is still in flight: it must be uploaded next, not discarded.
  // Whether the in-flight first upload is the pre-acceptance cached fix (rejected as stale) or already a
  // grace-accepted fresh one depends on that fix's age — the grace window is pinned deterministically by
  // the location unit suites, so the browser scenario pins only the not-discarded guarantee.
  await driverPage.route('**/api/location', async route => {
    const response = await route.fetch();
    // The next point is 122 m away: 8 s after the first fix is a street pace, sooner is a jump the server rejects.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 8_000 - route.request().postDataJSON().age)));
    const before = await driverPage.evaluate(() => window.scenarioFixCount);
    await driverPage.context().setGeolocation({ latitude: 31.9045, longitude: 35.2044, accuracy: 15 });
    await driverPage.waitForFunction(n => (window.scenarioFixCount ?? 0) > n, before);
    await route.fulfill({ response });
  }, { times: 1 });
  // The emulated browser keeps stamping a fix with the time it was set, and the app rightly drops one older than 30 s.
  await driverPage.context().setGeolocation({ latitude: 31.9038, longitude: 35.2034, accuracy: 15 });
  await driverPage.goto(base + '/driver');
  await (await jobAccept(driverPage, id)).click();
  await driverPage.waitForURL(new RegExp(`/order/${id}$`));
  await atStatus(id, 'assigned');
  await until(() => call(`/orders/${id}`, { token: customerToken }), o => o.driverLocation?.latitude === 31.9045, 'Latest GPS fix was lost during the previous upload', NEXT_FIX);
  await customerPage.getByText(c.assigned, { exact: true }).waitFor();
  await mapOf(customerPage).locator('.maplibregl-marker').nth(2).waitFor();
  // The live marker follows the driver: a new fix moves the car on the customer's map, with no user gesture.
  const liveMarker = mapOf(customerPage).locator('.maplibregl-marker').nth(2);
  const markerSpot = () => liveMarker.evaluate(el => { const box = el.getBoundingClientRect(); return [box.x, box.y]; });
  const beforeMove = await markerSpot();
  const fixesBefore = await driverPage.evaluate(() => window.scenarioFixCount ?? 0);
  // A car's real pace: the server rejects a jump no vehicle could make, so the test moves it like a slow street.
  await driverPage.context().setGeolocation({ latitude: 31.9049, longitude: 35.2047, accuracy: 15 });
  await driverPage.waitForFunction(n => (window.scenarioFixCount ?? 0) > n, fixesBefore);
  await until(() => call(`/orders/${id}`, { token: customerToken }), o => o.driverLocation?.latitude === 31.9049,
    'The server did not accept the next driver fix', NEXT_FIX);
  await until(markerSpot, ([x, y]) => Math.hypot(x - beforeMove[0], y - beforeMove[1]) > 0.5,
    'The live marker did not follow the driver to its new position');
  // The camera rides with the car, framing it with the next stop, so it never drifts out of the map.
  await new Promise(resolve => setTimeout(resolve, 2500));
  const [carX, carY] = await markerSpot();
  const mapBox = await mapOf(customerPage).locator('.maplibregl-map').first().boundingBox();
  assert.ok(carX > 0 && carX < mapBox.width && carY > 0 && carY < mapBox.height, `The camera lost the car (${Math.round(carX)},${Math.round(carY)})`);
  await customerPage.screenshot({ path: join(output, 'customer-live-map.png'), fullPage: true });
  await driverPage.screenshot({ path: join(output, 'driver-assigned.png'), fullPage: true });
  pass('driver accepts, real MapLibre renders pickup/dropoff/driver, GPS reaches customer');

  stage = 'chat and recipient';
  // The contact row's button gives the chat the whole sheet, so the field is in reach (OPPO, 28 Dec).
  await button(customerPage, c.messages).and(customerPage.locator(':not([aria-expanded])')).first().click();
  await until(() => field(customerPage, c.chatMessage).evaluate(el => { const r = el.getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight; }), Boolean,
    'The chat button left the message field out of view');
  await button(driverPage, c.messages).and(driverPage.locator(':not([aria-expanded])')).first().click();
  await field(customerPage, c.chatMessage).fill('Please use the shop entrance.');
  await button(customerPage, c.send).click();
  await driverPage.getByText(visibleText('Please use the shop entrance.')).waitFor();
  await field(driverPage, c.chatMessage).fill('I am at the entrance.');
  await button(driverPage, c.send).click();
  await customerPage.getByText(visibleText('I am at the entrance.')).waitFor();
  // A long chat opens at its end: the newest message and the field, not the first message.
  for (let n = 1; n <= 12; n++) await call(`/orders/${id}/messages`, { token: driverToken, body: { body: `Update ${n}` } });
  await customerPage.getByText(visibleText('Update 12')).waitFor();
  const closeChat = page => button(page, c.close);
  await field(customerPage, c.chatMessage).fill('Unsent draft');
  await button(customerPage, c.safety).click();
  await until(() => field(customerPage, c.chatMessage).isVisible(), v => !v, 'Safety has the sheet to itself');
  await button(customerPage, c.close).waitFor();
  await button(customerPage, c.close).click();
  await field(customerPage, c.chatMessage).waitFor();
  assert.equal(await field(customerPage, c.chatMessage).inputValue(), 'Unsent draft', 'Safety preserves the chat draft');
  await closeChat(customerPage).click();
  await button(customerPage, c.messages).and(customerPage.locator(':not([aria-expanded])')).first().click();
  await until(() => field(customerPage, c.chatMessage).evaluate(el => { const r = el.getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight; }), Boolean,
    'A long chat left the message field out of view');
  assert.equal(await field(customerPage, c.chatMessage).inputValue(), 'Unsent draft', 'closing chat preserves the draft on this assignment');
  // Leaving the chat brings the trip back, on both sides.
  await closeChat(customerPage).click();
  await closeChat(driverPage).click();
  await button(driverPage, c.messages).and(driverPage.locator(':not([aria-expanded])')).first().waitFor();
  await button(customerPage, c.sheetExpand).click();
  await button(customerPage, c.trackingLink).and(customerPage.locator('[aria-expanded="false"]')).click();
  const shareResponse = customerPage.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/orders/${id}/share`) && r.request().method() === 'POST');
  await button(customerPage, c.shareTracking).click();
  const share = await (await shareResponse).json();
  const recipient = await newPage();
  await recipient.goto(base + share.path);
  await mapOf(recipient).locator('.maplibregl-marker').first().waitFor();
  const publicText = await recipient.locator('body').innerText();
  assert.ok(!publicText.includes('0599000701') && !publicText.includes('QA pickup:') && !publicText.includes('0599000707'));
  await recipient.screenshot({ path: join(output, 'recipient-tracking.png'), fullPage: true });
  pass('two-way chat and anonymous recipient tracking without private contacts or landmarks');

  stage = 'handover and receipt';
  await call('/location', { token: driverToken, body: { latitude: 31.9049, longitude: 35.2047, accuracy: 5 } });
  await recipient.getByText(/^Driver arrives in /).waitFor();
  const pickupEta = recipient.waitForResponse(r => r.url().includes(`/track/${share.token}/eta?`) && new URL(r.url()).searchParams.get('status') === 'at_pickup');
  await advance(driverPage, id, 'assigned', 'at_pickup');
  await pickupEta;
  // Arrived: the page says so and counts no more minutes to that stop.
  await until(() => recipient.getByText(/^Driver arrives in /).count(), n => n === 0, 'The recipient page still counts minutes to a pickup the driver reached');
  let releaseTransitEta, transitEtaWaiting = false;
  const transitEtaGate = new Promise(resolve => { releaseTransitEta = resolve; });
  await recipient.route(`**/api/track/${share.token}/eta?*`, async route => {
    if (new URL(route.request().url()).searchParams.get('status') === 'in_transit') { transitEtaWaiting = true; await transitEtaGate; }
    await route.continue();
  });
  await advance(driverPage, id, 'at_pickup', 'in_transit', (await call(`/orders/${id}`, { token: customerToken })).pickupCode);
  await until(() => transitEtaWaiting, Boolean, 'The new trip-stage ETA was not requested');
  assert.equal(await recipient.getByText(/^Arrives in /).count(), 0, 'The pickup estimate cannot be relabeled as a dropoff ETA');
  releaseTransitEta();
  await recipient.getByText(/^Arrives in /).waitFor();
  await recipient.unroute(`**/api/track/${share.token}/eta?*`);
  pass('public ETA is cleared and refetched when the same driver changes trip stage');
  const order = await call(`/orders/${id}`, { token: customerToken });
  // A lost reply holds the typed code so it can replay, and says why the field is locked; the server's answer then frees it.
  const advancePath = apiRoute(`/api/orders/${id}/advance`);
  await driverPage.route(advancePath, route => route.abort());
  // Leaving the focused chat restored the collapsed road view (`doorLater`), so tap the delivery button once to open the door steps.
  const deliverBtn = button(driverPage, c.advance_in_transit).or(button(driverPage, priceLabel(c.collectGotCash)));
  if (await field(driverPage, c.codeFromRecipient).count() === 0) await deliverBtn.click();
  await field(driverPage, c.codeFromRecipient).fill(order.handoverCode === '0000' ? '1111' : '0000');
  await deliverBtn.click();
  await driverPage.getByText(c.codeHeldForRetry).waitFor();
  await driverPage.unroute(advancePath);
  await deliverBtn.click();
  await driverPage.getByText(c.err_wrong_code, { exact: true }).waitFor();
  assert.equal(state(id).status, 'in_transit');
  await advance(driverPage, id, 'in_transit', 'completed', order.handoverCode);
  await until(() => driverPage.evaluate(() => window.scenarioWatches.size), n => n === 0, 'GPS did not stop after delivery');
  await button(driverPage, `${c.rateCustomer} 5/5`).click();
  await button(customerPage, `${c.rateDriver} 5/5`).click();
  await button(customerPage, `${c.ratePrice} 4/5`).click();
  await until(() => call(`/orders/${id}`, { token: customerToken }), o => o.rating === 5 && o.priceRating === 4, 'Ratings were not saved');
  assert.equal((await call(`/orders/${id}`, { token: driverToken })).customerRating, 5);
  await button(customerPage, c.viewReceipt).click();
  await customerPage.waitForURL(new RegExp(`/receipt/${id}$`));
  await customerPage.getByText(c.paymentUnconfirmed, { exact: true }).waitFor();
  await customerPage.screenshot({ path: join(output, 'customer-receipt.png'), fullPage: true });
  pass('arrival, pickup, wrong-code rejection, handover, GPS stop, both ratings and truthful receipt');

  stage = 'cash settlement';
  // Settle this delivery before the later return earns pickup pay and offsets the commission.
  const beforeCash = await call('/driver/cash', { token: driverToken });
  assert.ok(beforeCash.owedCents > 0);
  await adminPage.goto(base + '/admin/cash');
  await button(adminPage, /^QA Driver · /).click();
  await button(adminPage, `${c.cashRecord}: QA Driver`).click();
  await field(adminPage, c.cashAmount).fill(String(beforeCash.owedCents / 100));
  await field(adminPage, c.problemNote).fill('QA cash handover at office.');
  const cashPrompts = [];
  const notePrompt = dialog => cashPrompts.push(dialog.message());
  adminPage.on('dialog', notePrompt); // the page-level handler still accepts it
  await button(adminPage, c.cashRecord).click();
  await until(() => cashPrompts.length, n => n === 1, 'The cash handover was not confirmed exactly once');
  adminPage.off('dialog', notePrompt);
  assert.ok(cashPrompts[0].includes(String(beforeCash.owedCents / 100).split('.')[0]), `The confirm names the amount: ${cashPrompts[0]}`);
  // The confirm is answered before the entry is saved: wait for it in the ledger.
  const pendingHandover = cash => cash.entries.find(entry => entry.status === 'pending');
  const handover = pendingHandover(await until(() => call('/driver/cash', { token: driverToken }), cash => !!pendingHandover(cash)?.reference, 'the cashier created no referenced handover'));
  await driverPage.goto(base + '/driver/earnings');
  await driverPage.getByText(c.cashPending, { exact: true }).waitFor();
  await driverPage.getByText(handover.reference, { exact: false }).waitFor();
  await button(driverPage, c.cashConfirm).click();
  await until(() => call('/driver/cash', { token: driverToken }), cash => cash.owedCents === 0, 'Confirmed handover did not settle the ledger');
  pass('admin cash record, driver confirmation and zero reconciled balance');

  stage = 'rebook and cancellation';
  await customerPage.goto(`${base}/order/${id}`);
  await button(customerPage, c.sendAnother).click();
  // The pickup stays; search asks for the next destination, and nothing of the old recipient comes along.
  await customerPage.getByPlaceholder('QA pickup: shop entrance').waitFor();
  await customerPage.getByPlaceholder(c.whereTo).waitFor();
  await button(customerPage, /^Nablus(,|$)/).click();
  await button(customerPage, c.sheetExpand).click();
  // Read the copied form itself before typing: only the pickup came along, and the goods are confirmed afresh.
  assert.equal(await bookingField(customerPage, c.pickupNote).inputValue(), 'QA pickup: shop entrance');
  // A picked town names the new drop-off; nothing of the old buyer's spot may follow it.
  assert.equal(await bookingField(customerPage, c.dropoffNote).inputValue(), 'Nablus');
  for (const name of [c.parcelDetail, c.recipientPhone, c.recipientName])
    assert.equal(await bookingField(customerPage, name).inputValue(), '', `Send another must leave "${name}" blank`);
  assert.equal(await customerPage.getByRole('checkbox', { name: c.prohibitedConfirm, exact: true }).isChecked(), false, 'Send another asks for the goods confirmation again');
  const firstOrder = state(id), ordersBefore = orderIds(customerId);
  const cancelId = await booking(customerPage, { here: true, detail: 'Second buyer: a book', buyer: { note: 'QA second dropoff: side door', phone: '0599000799', name: 'QA Second Buyer' } });
  assert.deepEqual(orderIds(customerId), [...ordersBefore, cancelId], 'Send another creates exactly one new order');
  assert.deepEqual(state(id), firstOrder, 'Send another leaves the first order unchanged');
  const second = state(cancelId);
  assert.equal(second.pickup_note, 'QA pickup: shop entrance');
  assert.equal(second.dropoff_note, 'QA second dropoff: side door');
  assert.equal(second.recipient_name, 'QA Second Buyer');
  await cancelFree(customerPage, c);
  await atStatus(cancelId, 'cancelled');
  pass('send another retains pickup only; customer cancellation reaches terminal state');

  stage = 'scheduled delivery';
  const scheduledId = await booking(customerPage, { scheduled: true });
  assert.ok(state(scheduledId).scheduled_for > Date.now());
  const scheduledSnapshot = await call(`/orders/${scheduledId}?journeyProtocol=1`, { token: customerToken });
  assert.ok(!(await call('/jobs', { token: driverToken })).some(o => o.id === scheduledId), 'Future jobs must not be dispatched immediately');
  await button(customerPage, c.sheetExpand).click();
  await cancelFree(customerPage, c);
  await atStatus(scheduledId, 'cancelled');
  pass('scheduled booking stays out of immediate driver dispatch and can be cancelled');

  stage = 'failed delivery and return';
  const returnId = await booking(customerPage);
  await driverPage.goto(base + '/driver');
  await (await jobAccept(driverPage, returnId)).click();
  await driverPage.waitForURL(new RegExp(`/order/${returnId}$`));
  // Far from the pickup by GPS: warned and asked, never blocked (found on the A53, 80 minutes away).
  const prompts = [], farPath = apiRoute(`/api/orders/${returnId}`);
  driverPage.on('dialog', dialog => prompts.push(dialog.message()));
  await driverPage.route(farPath, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), pickupPoint: { latitude: 31.9, longitude: 35.2 }, driverLocation: { latitude: 32.31, longitude: 35.03, updatedAt: Date.now(), ageSeconds: 0 } } });
  });
  await driverPage.getByText(new RegExp(c.parcelPickupFar.replace('{km}', '[\\d.,]+'))).waitFor();
  await advance(driverPage, returnId, 'assigned', 'at_pickup');
  assert.ok(prompts.some(text => text.includes(c.parcelPickupFarConfirm.split('{km}')[1])), `the far pickup must ask first: ${JSON.stringify(prompts)}`);
  await driverPage.unroute(farPath);
  // Near: the real order is city-level (no pin), and the courier is where this page's GPS is, in Ramallah. A fresh fix
  // replaces the far one above, which the screen would otherwise keep; city-level and far is asked too (A53, 12 Nov).
  await driverPage.route(farPath, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), pickupPoint: null, driverLocation: { latitude: 31.9049, longitude: 35.2047, updatedAt: Date.now(), ageSeconds: 0 } } });
  });
  prompts.length = 0;
  await driverPage.getByText(new RegExp(c.parcelPickupFar.replace('{km}', '[\\d.,]+'))).waitFor({ state: 'hidden' });
  await driverPage.getByText(new RegExp(c.parcelPickupFarCity.replace('{km}', '[\\d.,]+').replace('{city}', '.+'))).waitFor({ state: 'hidden' });
  await advance(driverPage, returnId, 'at_pickup', 'in_transit', (await call(`/orders/${returnId}`, { token: customerToken })).pickupCode);
  assert.deepEqual(prompts, [], 'near or unknown, the courier is not asked');
  pass('a courier far from the pickup is warned and asked, and can still continue');
  await driverPage.unroute(farPath);
  await button(driverPage, c.sheetExpand).click(); // the problem form is on the open sheet, as for a real driver
  const problemDisclosure = button(driverPage, c.reportProblem).and(driverPage.locator('[aria-expanded="false"]'));
  await problemDisclosure.click();
  await field(driverPage, c.problemNote).fill('Recipient absent after contact attempts.');
  await button(driverPage, c.reportProblem).and(driverPage.locator(':not([aria-expanded])')).click();
  await atStatus(returnId, 'on_hold');
  await adminPage.goto(`${base}/order/${returnId}`);
  await button(adminPage, c.sheetExpand).click();
  await field(adminPage, c.proofResetReason).fill('Sender confirms return to the pickup shop.');
  await button(adminPage, c.returnToSender).click();
  await atStatus(returnId, 'returning');
  const returning = await call(`/orders/${returnId}`, { token: customerToken });
  await advance(driverPage, returnId, 'returning', 'returned', returning.returnCode);
  pass('recipient absent, admin return decision, sender-code return closure');

  stage = 'ride service';
  const rideId = await booking(customerPage, { service: 'ride' });
  await driverPage.goto(base + '/driver');
  await (await jobAccept(driverPage, rideId)).click();
  await driverPage.waitForURL(new RegExp(`/order/${rideId}$`));
  await advance(driverPage, rideId, 'assigned', 'at_pickup');
  await button(driverPage, c.advance_at_pickup_ride).click();
  await atStatus(rideId, 'in_transit');
  // This ride has no destination pin. The road view keeps code entry behind End trip.
  const endTrip = button(driverPage, priceLabel(c.tripCodeEndCollect));
  await endTrip.click();
  await field(driverPage, c.codeFromRider).waitFor();
  assert.equal(state(rideId).status, 'in_transit', 'Opening the code field must not finish the ride');
  for (const label of [c.codeFromCustomer, c.codeFromRecipient])
    assert.equal(await field(driverPage, label).count(), 0, 'Passenger trip must not request a parcel code');
  const ride = await call(`/orders/${rideId}`, { token: customerToken });
  assert.match(ride.handoverCode, /^\d{4}$/, 'the rider receives a trip code to share after payment');
  await field(driverPage, c.codeFromRider).fill(ride.handoverCode);
  await endTrip.click();
  await atStatus(rideId, 'completed');
  pass('enabled ride service: boarding and trip completion with the rider trip code');

  stage = 'subscription';
  await customerPage.goto(base + '/account');
  await customerPage.getByRole('button', { name: new RegExp(`^${c.plusTitle}`) }).click(); // the plan's details open from its row
  await button(customerPage, c.subscribe).click();
  await customerPage.getByText(`${c.pending}. ${c.subPending}`, { exact: true }).waitFor();
  await adminPage.goto(base + '/admin/subscriptions');
  await adminPage.getByRole('button', { name: new RegExp(`^${c.activate}: `) }).click(); // the row's action names its person
  await until(() => call('/me', { token: customerToken }), me => me.plan === 'plus', 'Plan was not activated');
  pass('customer subscription request and admin activation');

  stage = 'reassignment with unavailable snapshot';
  const adminToken = await adminPage.evaluate(() => localStorage.getItem('token'));
  const replacement = await call('/auth/register', { body: { name: 'Baker Driver', email: 'replacement@example.test', phone: '0599000708', password, consent: true, registrationRole: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${replacement.user.id}/approve`, { token: adminToken, body: {} });
  const swapId = await booking(customerPage);
  await call(`/jobs/${swapId}/accept`, { token: driverToken, body: {} });
  await call('/location', { token: driverToken, body: { latitude: 31.91, longitude: 35.21, accuracy: 10 } });
  const swapShare = await call(`/orders/${swapId}/share`, { token: customerToken, body: {} });
  await customerPage.reload();
  await customerPage.getByText(/QA Driver/).first().waitFor();
  const swapRecipient = await newPage();
  await swapRecipient.goto(base + swapShare.path);
  await swapRecipient.getByText(/QA/).first().waitFor();
  await until(() => liveWatcherCount(swapId), n => n >= 2, 'Both live trackers did not subscribe');
  const swapMessages = apiRoute(`/api/orders/${swapId}/messages`);
  await button(customerPage, c.messages).and(customerPage.locator(':not([aria-expanded])')).first().click();
  // Return a stable transport failure. Aborting a repeatable POST can be retried by the client and turn into a 409,
  // which removes the queued message before the reassignment check can exercise its discard-only path.
  // Wait for the intercepted 503 POST and settled error before unrouting: outbox.save() paints chatNotSent before POST fires.
  let postFailed;
  const swapPostFailed = new Promise(resolve => { postFailed = resolve; });
  await customerPage.route(swapMessages, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'network' }) });
    postFailed();
  });
  await field(customerPage, c.chatMessage).fill('Old pickup directions');
  await button(customerPage, c.send).click();
  await swapPostFailed;
  await customerPage.getByText(c.chatNotSent, { exact: true }).waitFor();
  await customerPage.getByText(c.err_network, { exact: true }).waitFor();
  await customerPage.unroute(swapMessages);
  await customerPage.route(apiRoute(`/api/orders/${swapId}`), route => route.abort());
  await swapRecipient.route(`**/api/track/${swapShare.token}`, route => route.abort());
  await call(`/orders/${swapId}/release`, { token: driverToken, body: {} });
  await call(`/jobs/${swapId}/accept`, { token: replacement.token, body: {} });
  await call('/location', { token: replacement.token, body: { latitude: 31.92, longitude: 35.22, accuracy: 10 } });
  await until(() => customerPage.getByText(/QA Driver/).count(), n => n === 0, 'Old driver remained on the customer page after release');
  await until(() => swapRecipient.getByText(/QA/).count(), n => n === 0, 'Old driver remained on the public page after release');
  assert.equal(await customerPage.locator('.driver-marker').count(), 0, 'Old map stays hidden when the snapshot refresh fails');
  await customerPage.unroute(apiRoute(`/api/orders/${swapId}`));
  await swapRecipient.unroute(`**/api/track/${swapShare.token}`);
  await customerPage.getByText(/Baker Driver/).first().waitFor({ timeout: 35_000 });
  await swapRecipient.getByText(/Baker/).first().waitFor({ timeout: 35_000 });
  assert.equal(await field(customerPage, c.chatMessage).count(), 0, 'reassignment closes the old focused chat');
  await button(customerPage, c.messages).and(customerPage.locator(':not([aria-expanded])')).first().click();
  await field(customerPage, c.chatMessage).waitFor();
  await button(customerPage, c.chatDiscardPrevious).waitFor();
  assert.equal(await field(customerPage, c.chatMessage).inputValue(), '');
  assert.equal(await customerPage.getByText(/Old pickup directions/).count(), 0);
  assert.equal(await button(customerPage, `${c.chatResend}: Old pickup directions`).count(), 0);
  await closeChat(customerPage).click();
  await call(`/orders/${swapId}/release`, { token: replacement.token, body: {} });
  await call(`/orders/${swapId}/cancel`, { token: customerToken, body: {} });
  pass('reassignment hides the old driver during failed refresh and shows the replacement after recovery');

  stage = 'reassignment while an old snapshot is in flight';
  const raceId = await booking(customerPage);
  await call(`/jobs/${raceId}/accept`, { token: driverToken, body: {} });
  await call('/location', { token: driverToken, body: { latitude: 31.91, longitude: 35.21, accuracy: 10 } });
  const raceShare = await call(`/orders/${raceId}/share`, { token: customerToken, body: {} });
  await customerPage.reload();
  await customerPage.getByText(/QA Driver/).first().waitFor();
  const raceRecipient = await newPage();
  await raceRecipient.goto(base + raceShare.path);
  await raceRecipient.getByText(/QA/).first().waitFor();
  await until(() => liveWatcherCount(raceId), n => n >= 2, 'Both trackers did not subscribe for the in-flight test');
  let customerIntercepted = false, recipientIntercepted = false, customerHeld = false, recipientHeld = false;
  let customerReleased = false, recipientReleased = false, unblock, allowFresh;
  const heldSnapshots = new Promise(resolve => { unblock = resolve; });
  const freshSnapshots = new Promise(resolve => { allowFresh = resolve; });
  const holdFirst = (take, ready, released, lateError = false) => async route => {
    if (take()) {
      const response = await route.fetch(); ready(); await heldSnapshots;
      if (lateError) await route.fulfill({ status: 404, json: { error: 'not_found' } });
      else await route.fulfill({ response });
      released();
    }
    else { await freshSnapshots; await route.continue(); }
  };
  await customerPage.route(apiRoute(`/api/orders/${raceId}`), holdFirst(() => { if (customerIntercepted) return false; customerIntercepted = true; return true; },
    () => { customerHeld = true; }, () => { customerReleased = true; }, true));
  await raceRecipient.route(`**/api/track/${raceShare.token}`, holdFirst(() => { if (recipientIntercepted) return false; recipientIntercepted = true; return true; },
    () => { recipientHeld = true; }, () => { recipientReleased = true; }));
  await until(() => customerHeld && recipientHeld, Boolean, 'Both old snapshots were not held');
  await call(`/orders/${raceId}/release`, { token: driverToken, body: {} });
  await call(`/jobs/${raceId}/accept`, { token: replacement.token, body: {} });
  allowFresh();
  await customerPage.getByText(/Baker Driver/).first().waitFor({ timeout: 6_000 });
  await raceRecipient.getByText(/Baker/).first().waitFor({ timeout: 6_000 });
  let laterPolls = 0;
  const observePoll = request => { if (customerReleased && new URL(request.url()).pathname === `/api/orders/${raceId}`) laterPolls++; };
  customerPage.on('request', observePoll);
  unblock(); // an older 404 must not stop polling; the old public response must not overwrite the newer driver
  await until(() => customerReleased && recipientReleased, Boolean, 'Held snapshots did not finish');
  await customerPage.unroute(apiRoute(`/api/orders/${raceId}`));
  await raceRecipient.unroute(`**/api/track/${raceShare.token}`);
  await customerPage.getByText(/Baker Driver/).first().waitFor();
  await raceRecipient.getByText(/Baker/).first().waitFor();
  await until(() => laterPolls, n => n > 0, 'A superseded 404 stopped future snapshot polls');
  customerPage.off('request', observePoll);
  await call(`/orders/${raceId}/release`, { token: replacement.token, body: {} });
  await call(`/orders/${raceId}/cancel`, { token: customerToken, body: {} });
  pass('reassignment overtakes old snapshots and a late 404 cannot stop polling');

  stage = 'driver location provider timeout';
  const timeoutId = await booking(customerPage);
  const stalledDriver = await newPage();
  await stalledDriver.addInitScript(() => {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => descriptor.name === 'geolocation'
      ? Promise.resolve({ state: 'prompt', onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } })
      : query(descriptor);
    navigator.geolocation.getCurrentPosition = () => {}; // provider never responds
  });
  await login(stalledDriver, '0599000708');
  const retryAccept = await jobAccept(stalledDriver, timeoutId);
  await retryAccept.click();
  await stalledDriver.getByText(c.locationOff, { exact: true }).waitFor({ timeout: 20_000 });
  assert.equal(await retryAccept.isEnabled(), true, 'The driver can retry after a stalled permission request');
  assert.equal(state(timeoutId).status, 'searching', 'A timed-out location request must not accept the job');
  await call(`/orders/${timeoutId}/cancel`, { token: customerToken, body: {} });
  pass('unresponsive driver location request times out without accepting and can be retried');

  stage = 'account switch during driver permission';
  const switchDriver = await call('/auth/register', { body: { name: 'Switch Driver', email: 'switch@example.test', phone: '0599000710', password, consent: true, registrationRole: 'driver', vehicle: 'car' } });
  await call(`/admin/users/${switchDriver.user.id}/approve`, { token: adminToken, body: {} });
  const switchId = await booking(customerPage);
  const switching = await newPage();
  await switching.addInitScript(() => {
    window.pendingPermission = [];
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => descriptor.name === 'geolocation' ? Promise.resolve({ state: 'prompt' }) : query(descriptor);
    navigator.geolocation.getCurrentPosition = success => window.pendingPermission.push(success);
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => {};
  });
  await login(switching, '0599000710');
  await (await jobAccept(switching, switchId)).click();
  await switching.waitForFunction(() => window.pendingPermission.length > 0);
  await switching.getByRole('tab', { name: new RegExp(`^${c.account}(, \\d+)?$`) }).click(); // the name carries a count when one waits
  await button(switching, c.logout).click();
  await switching.waitForURL('**/auth');
  await field(switching, c.identifier).fill('0599000708');
  await field(switching, c.password).fill(password);
  await button(switching, c.signIn).click();
  await switching.waitForURL(url => !url.pathname.startsWith('/auth'));
  await switching.evaluate(() => window.pendingPermission.shift()({ coords: { latitude: 31.91, longitude: 35.21, accuracy: 10,
    altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }));
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(state(switchId).status, 'searching', 'A previous driver cannot accept under a new session');
  await call(`/orders/${switchId}/cancel`, { token: customerToken, body: {} });
  pass('late location permission cannot accept a job after a driver account switch');

  stage = 'map picker and recovery';
  // Playwright's fixed location keeps its original timestamp until explicitly refreshed.
  await customerPage.context().setGeolocation({ latitude: 31.9038, longitude: 35.2034, accuracy: 15 });
  await customerPage.goto(base + '/book?from=ramallah&to=nablus');
  await openPickupPin(customerPage);
  const confirmPin = button(customerPage, pinLabel(c, c.confirmPickupSpot));
  await until(() => confirmPin.isEnabled(), Boolean, 'Pin map did not become ready');
  const canvas = mapOf(customerPage).locator('canvas.maplibregl-canvas').last();
  const box = await canvas.boundingBox();
  await customerPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await customerPage.mouse.down();
  await customerPage.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 10 });
  await customerPage.mouse.up();
  const pinQuote = customerPage.waitForRequest(r => new URL(r.url()).pathname === '/api/price' && r.postDataJSON()?.pickupPoint);
  await confirmPin.click();
  const chosen = (await pinQuote).postDataJSON().pickupPoint;
  assert.ok(Math.abs(chosen.latitude - 31.9038) + Math.abs(chosen.longitude - 35.2034) > 0.0001,
    'Confirm immediately after dragging must save the moved pin, not the starting city centre');
  const missingDropoff = button(customerPage, c.need_dropoff);
  await missingDropoff.click();
  await bookingField(customerPage, c.dropoffNote).waitFor({ state: 'visible' });
  pass('map picker loads real tiles, pans and confirms an exact pickup');

  await customerPage.setViewportSize({ width: 600, height: 320 });
  await openPickupPin(customerPage);
  const landscapeConfirm = button(customerPage, pinLabel(c, c.confirmPickupSpot));
  await until(() => landscapeConfirm.isEnabled(), Boolean, 'Landscape pin map did not become ready');
  await landscapeConfirm.scrollIntoViewIfNeeded();
  const landscapeBox = await landscapeConfirm.boundingBox();
  assert.ok(landscapeBox && landscapeBox.y >= 0 && landscapeBox.y + landscapeBox.height <= 320, 'Pin confirmation must be reachable in landscape');
  await landscapeConfirm.click();
  await customerPage.setViewportSize({ width: 390, height: 844 });
  pass('pin confirmation remains reachable on a short landscape screen');

  await openPickupPin(customerPage);
  const typedPoint = { latitude: 31.9048, longitude: 35.2044 };
  // UX-03 + GEO-03: typed coordinates go through Search, which reopens the same pin at the point for the same confirm.
  await button(customerPage, c.searchLabel).click();
  await customerPage.getByRole('textbox', { name: new RegExp(`^${c.pickup}`) }).fill(`${typedPoint.latitude}, ${typedPoint.longitude}`);
  await customerPage.getByRole('button', { name: new RegExp(`^${c.sharedLocationUse}`) }).click();
  const typedQuote = customerPage.waitForRequest(r => new URL(r.url()).pathname === '/api/price' && r.postDataJSON()?.pickupPoint?.latitude === typedPoint.latitude);
  await confirmPin.click();
  assert.deepEqual((await typedQuote).postDataJSON().pickupPoint, typedPoint, 'The typed coordinates reach the quote exactly');
  pass('pin tools allow placement without a drag gesture');

  stage = 'map download recovery';
  const recovery = await newPage();
  // Attach the abort on the context before login so sw.js intercepts it and cannot cache maplibre-gl.mjs first.
  await recovery.context().route('**/vendor/maplibre-*/maplibre-gl.mjs', route => route.abort());
  await login(recovery, '0599000701');
  await recovery.goto(base + '/book?from=ramallah&to=nablus');
  const bookingRetry = button(recovery, `${c.mapLoadFailed} — ${c.retry}`);
  await bookingRetry.waitFor();
  await recovery.setViewportSize({ width: 600, height: 320 });
  await doubleText(recovery);
  await bookingRetry.click({ trial: true });
  const retryBox = await bookingRetry.boundingBox();
  assert.ok(retryBox && retryBox.width >= 48 && retryBox.height >= 48, 'Booking recovery keeps a full touch target at 200%');
  await recovery.context().unroute('**/vendor/maplibre-*/maplibre-gl.mjs');
  await bookingRetry.click();
  await mapOf(recovery).locator('.maplibregl-marker').first().waitFor();
  pass('failed map library download shows fallback and recovers with Retry');

  // An open order puts its sheet over the map, so the fallback has only the strip between the top bar and the sheet.
  stage = 'map download recovery under the order sheet';
  const coveredId = await booking(customerPage);
  const short = await newPage('en', { width: 320, height: 620 }); // narrow, so the shortened screen below stays portrait
  await short.context().route('**/vendor/maplibre-*/maplibre-gl.mjs', route => route.abort());
  await login(short, '0599000701');
  await short.goto(`${base}/order/${coveredId}`);
  await short.getByText(c.findingTitle, { exact: true }).waitFor();
  // The top card names the service under the order number, also on a short window, unless Accept says it.
  const topCard = page => page.getByText(visibleText(orderCode(coveredId))).locator('xpath=..');
  await topCard(short).getByText(c.parcel, { exact: true }).waitFor();
  const { column, columnRetry, between, placed, retryNow, wheel } = fallbackOn(short);
  await columnRetry.waitFor();
  const first = await until(between, placed, 'The fallback column never settled between the top bar and the order sheet');
  // The sheet shrinks with the viewport (45% cap), so subtracting the original
  // column height does not predict the new gap. Enlarged text on a short portrait
  // viewport leaves about 72px, enough for Retry only after scrolling past the stops.
  const title = short.getByText(c.findingTitle, { exact: true });
  await short.setViewportSize({ width: 320, height: 360 });
  await until(between, state => placed(state) && state.height < first.height - 100,
    `The fallback column did not resize for 320x360 from ${first.height}px`);
  // Wait for OrderDetail's tightSearch (viewportHeight < 440 -> caption 14px vs label 15px) to commit before doubleText mutates inline styles.
  await until(() => title.evaluate(el => parseFloat(getComputedStyle(el).fontSize)), size => size <= 14.5,
    'The compact searching title did not settle before doubling text');
  await doubleText(short);
  let lastBetween = null;
  await until(async () => (lastBetween = await between()), state => placed(state) && Math.abs(state.height - 72) <= 4,
    `The enlarged fallback did not shrink to the narrow slot from ${first.height}px`).catch(err => {
      throw new Error(`${err.message} (last: ${JSON.stringify(lastBetween)})`);
    });
  const cancel = button(short, c.cancelOrder);
  const grip = await button(short, c.sheetExpand).boundingBox();
  assert.ok(grip.y >= 360 * 0.55 - 1, 'The collapsed sheet must leave at least 55% above the grip');
  assert.ok(await title.evaluate(el => {
    const box = el.getBoundingClientRect();
    return [box.top + 1, box.bottom - 1].every(y => el.contains(document.elementFromPoint(box.x + box.width / 2, y)));
  }), 'The entire order status must be visible above Cancel at 200% text');
  const action = await cancel.boundingBox();
  assert.ok(action.height >= 48 && action.y + action.height <= 360, 'Cancel stays fully visible with a 48px target');
  const before = await retryNow();
  assert.ok(before.top >= before.columnBottom - 0.5, `All of Retry must start below the visible column, or this stage proves nothing about scrolling: ${JSON.stringify(before)}`);
  await wheel();
  const reached = await until(retryNow, state => state.scrolled > before.scrolled && state.clear, 'The wheel did not scroll the whole Retry clear of the order sheet');
  assert.ok(reached.width >= 48 && reached.height >= 48, `The full-screen Retry keeps a 48px target: ${JSON.stringify(reached)}`);
  await short.screenshot({ path: join(output, 'order-retry-large-text.png') });
  await short.context().unroute('**/vendor/maplibre-*/maplibre-gl.mjs');
  await columnRetry.click();
  await mapOf(short).locator('.maplibregl-marker').first().waitFor();
  // At a split-screen height the captain's money and Accept lead an open sheet; closed, it leaves the map room for Retry.
  const captain = await newPage('en', { width: 320, height: 350 });
  await captain.context().route('**/vendor/maplibre-*/maplibre-gl.mjs', route => route.abort());
  await login(captain, '0599000708');
  await captain.goto(`${base}/order/${coveredId}`);
  await button(captain, c.sheetCollapse).waitFor();
  await button(captain, c.accept).click({ trial: true });
  assert.equal(await topCard(captain).getByText(c.parcel, { exact: true }).count(), 0, 'A short waiting job leaves the service line to its Accept block');
  await button(captain, c.sheetCollapse).click();
  const held = fallbackOn(captain);
  await held.columnRetry.waitFor();
  await until(held.between, held.placed, 'The captain fallback column never settled between the top bar and the order sheet');
  await held.wheel();
  const heldClear = what => until(held.retryNow, state => state.clear && state.width >= 48 && state.height >= 48, what)
    .catch(async error => assert.fail(`${error.message}: ${JSON.stringify(await held.retryNow())}`));
  await heldClear('A captain on a short screen cannot reach Retry');
  // The tightest case: a booked job, whose time stays in the closed sheet, at 200% text (SRS A11Y-03).
  db.prepare('UPDATE orders SET scheduled_for = ? WHERE id = ?').run(Date.now() + 20 * 60_000, coveredId);
  await captain.reload();
  await button(captain, c.sheetCollapse).click();
  await captain.getByText(new RegExp(`^${c.scheduledFor.split('{')[0]}`)).first().waitFor();
  await doubleText(captain);
  await until(held.between, held.placed, 'The doubled-text fallback column never settled between the top bar and the order sheet');
  await held.wheel();
  await heldClear('A captain with a booked job at 200% text cannot reach Retry');
  // The same job at the shortest height that docks the money and Accept under the map.
  await captain.setViewportSize({ width: 320, height: 640 });
  await captain.reload();
  await button(captain, c.accept).click({ trial: true });
  assert.equal(await button(captain, c.sheetCollapse).count(), 0, 'A taller window docks Accept under a closed sheet');
  await captain.getByText(new RegExp(`^${c.scheduledFor.split('{')[0]}`)).first().waitFor();
  await doubleText(captain);
  await until(held.between, held.placed, 'The docked fallback column never settled between the top bar and the order sheet');
  await held.wheel();
  await heldClear('A captain with a docked footer, a booked job and 200% text cannot reach Retry');
  await captain.context().close();
  await call(`/orders/${coveredId}/cancel`, { token: customerToken, body: {} });
  await short.context().close();
  pass('failed map on a short open order scrolls Retry clear of the sheet and recovers');

  stage = 'Android map bridge';
  const androidMap = await newPage('ar');
  await androidMap.emulateMedia({ reducedMotion: 'no-preference' });
  await androidMap.context().addInitScript(() => {
    window.mapMessages = [];
    window.ReactNativeWebView = { postMessage: json => window.mapMessages.push(JSON.parse(json)) };
  });
  const pickup = { latitude: 31.9038, longitude: 35.2034 }, dropoff = { latitude: 32.2211, longitude: 35.2544 };
  // Expose the test page's map instance through the intercepted HTML only; production stays unchanged.
  await androidMap.route('**/map.html', async route => {
    const response = await route.fetch({ headers: { ...route.request().headers(), 'accept-encoding': 'identity' } });
    const html = (await response.text()).replace('const map = new ml.Map({', 'const map = window.testMap = new ml.Map({')
      .replace('marker = new ml.Marker({', 'marker = window.testMarker = new ml.Marker({');
    const module = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
    assert.ok(module, 'map page has an inline module');
    const hash = createHash('sha256').update(module.replace(/\r\n?/g, '\n')).digest('base64');
    const instrumented = html.replace(/'sha256-[^']+'/u, `'sha256-${hash}'`);
    const headers = { ...response.headers() };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'content-security-policy') {
        headers[key] = headers[key].replace(/'sha256-[^']+'/u, `'sha256-${hash}'`);
      }
    }
    delete headers['content-encoding'];
    delete headers['content-length'];
    await route.fulfill({ status: response.status(), headers, body: instrumented });
  });
  let releaseTiles;
  const tilesReady = new Promise(resolve => { releaseTiles = resolve; });
  // The style can reference a separate TileJSON document. Only hold actual tiles so style.load can fire.
  const basemapTile = new RegExp(`^${escapeRegExp(base)}/tiles/.*(?:pmtiles|pbf|png)(?:\\?.*)?$`);
  await androidMap.route(basemapTile, async route => {
    await tilesReady;
    await route.continue();
  });
  const firstTile = androidMap.waitForRequest(basemapTile);
  const bridgeUrl = `${base}/map/v1/map.html#${encodeURIComponent(JSON.stringify({ mode: 'route', language: 'ar', pickup, dropoff, driver: { latitude: 31.9145, longitude: 35.2044, accuracy: 10, heading: 90 }, padding: 40, recenter: copy.ar.recenter }))}`;
  try {
    await Promise.all([androidMap.goto(bridgeUrl), firstTile]);
    const prematureReady = await androidMap.evaluate(() => window.mapMessages.some(m => m.type === 'ready'));
    assert.equal(prematureReady, false, 'Android must not enable pin confirmation before its map tiles load');
  } finally { releaseTiles(); }
  await androidMap.waitForFunction(() => window.mapMessages.some(m => m.type === 'ready'));
  await androidMap.locator('.maplibregl-marker').nth(2).waitFor(); // initial fragment driver needs no host injection
  await androidMap.evaluate(driver => window.wind({ driver, focus: 'pickup' }), { latitude: 31.9145, longitude: 35.2044, accuracy: 10, heading: 90 });
  await androidMap.locator('.maplibregl-marker').nth(2).waitFor();
  await androidMap.evaluate(() => window.wind({ approach: [[35.2044, 31.9145], [35.2034, 31.9038]], stale: true }));
  await androidMap.waitForFunction(() => window.testMap.getSource('approach').serialize().data.features?.length === 0);
  await androidMap.evaluate(() => window.wind({ stale: false }));
  await androidMap.waitForFunction(() => window.testMap.getSource('approach').serialize().data.geometry?.type === 'LineString');
  // Recenter brings a driver's follow camera back to the car, street-level and a little below the middle.
  await androidMap.evaluate(() => window.wind({ follow: true }));
  await androidMap.evaluate(() => { window.testMap.fire('dragstart'); window.testMap.jumpTo({ center: [35.3, 32.0] }); });
  await androidMap.locator('#recenter').click();
  await androidMap.waitForFunction(() => {
    const p = window.testMap.project([35.2044, 31.9145]);
    return Math.abs(p.x - innerWidth / 2) < 20 && Math.abs(p.y - (innerHeight / 2 - 40)) < 20;
  });
  await new Promise(resolve => setTimeout(resolve, 1300));
  // Every drawn frame of the glide, not one lucky mid-glide poll (a loaded machine can skip straight to the end): the halo sits on the marker.
  const glide = await androidMap.evaluate(() => new Promise(resolve => {
    window.wind({ driver: { latitude: 31.9155, longitude: 35.2054, accuracy: 10, heading: 90 } });
    const end = performance.now() + 7000, frames = []; // a glide lasts the gap between fixes, up to 6 s (glideMs)
    const sample = () => {
      const marker = window.testMarker.getLngLat(), halo = window.testMap.getSource('accuracy').serialize().data.geometry?.coordinates;
      frames.push({ lat: marker.lat, lng: marker.lng, aligned: !!halo && Math.abs(marker.lat - halo[1]) < 0.00015 && Math.abs(marker.lng - halo[0]) < 0.00015 });
      if (performance.now() < end) requestAnimationFrame(sample); else resolve(frames);
    };
    requestAnimationFrame(sample);
  }));
  assert.ok(glide.every(f => f.aligned), `accuracy halo left the marker on ${glide.filter(f => !f.aligned).length} of ${glide.length} frames`);
  assert.ok(Math.abs(glide.at(-1).lat - 31.9155) < 0.00002 && Math.abs(glide.at(-1).lng - 35.2054) < 0.00002, `marker reached the new fix: ${JSON.stringify(glide.at(-1))}`);
  pass('Android accuracy halo follows the moving marker while the approach line is active');
  await androidMap.waitForLoadState('networkidle');
  // Maps Item 4 & Item 6 live WebGL checks: stop-guard covers both route stops, nearby GPS snaps onto the road with true halo, and a >40 m wrong turn stays raw.
  const guardCount = await androidMap.evaluate(() => window.testMap.getSource('stop-guard').serialize().data.features?.length ?? 0);
  assert.equal(guardCount, 2, 'Both route stops reserve collision space above base city/town labels');
  await androidMap.evaluate(() => {
    window.wind({
      approach: [[35.2034, 31.9100], [35.2134, 31.9100]],
      driver: { latitude: 31.91018, longitude: 35.2084, accuracy: 22, heading: 90 },
      stale: false,
    });
  });
  await androidMap.waitForFunction(() => {
    const m = window.testMarker.getLngLat();
    return Math.abs(m.lng - 35.2084) < 0.00005 && Math.abs(m.lat - 31.9100) < 0.00005;
  });
  const trueHaloRadius = await androidMap.evaluate(() => window.testMap.getPaintProperty('accuracy', 'circle-radius'));
  assert.equal(Array.isArray(trueHaloRadius) && trueHaloRadius[0] === 'interpolate', true, 'Accuracy halo retains true radius expression while car projects onto road');
  await androidMap.evaluate(() => {
    window.wind({ driver: { latitude: 31.91065, longitude: 35.2084, accuracy: 22, heading: 0 } }); // ~72 m north: real wrong turn
  });
  await androidMap.waitForFunction(() => Math.abs(window.testMarker.getLngLat().lat - 31.91065) < 0.00005);
  pass('Android car marker snaps within 40 m of approach road with true accuracy halo and preserves real wrong turns');
  await androidMap.screenshot({ path: join(output, 'android-map-bridge.png') });
  await androidMap.evaluate(() => window.wind({ driver: null }));
  await until(() => androidMap.locator('.maplibregl-marker').count(), n => n === 2, 'Android bridge did not remove ended GPS');
  pass('Android map waits for tiles, restores stale approach, recenters immediately, and updates driver marker');

  stage = 'live map beside a landscape sheet';
  const nearbyCar = { latitude: 32.309, longitude: 35.025, heading: 90 };
  const jerichoCar = { latitude: 31.8611, longitude: 35.4618, heading: 300 };
  const stop = { latitude: 32.311, longitude: 35.034 };
  for (const [language, theme] of [['ar', 'night'], ['en', 'day'], ['ar', 'day'], ['en', 'night']]) {
    const passengerMap = await newPage(language);
    const rtl = language === 'ar';
    const name = rtl ? 'المدخل الرئيسي لمستشفى طولكرم' : 'Tulkarm hospital main entrance';
    const eta = rtl ? ROUTE_BUDGET_ETA_LABEL : '7 min';
    const driver = theme === 'night' ? jerichoCar : nearbyCar;
    const config = { mode: 'route', language, theme, driver, pickup: stop, dropoff, padding: 40 };
    await passengerMap.goto(`${base}/map/v1/map.html#${encodeURIComponent(JSON.stringify(config))}`);
    await passengerMap.waitForFunction(() => !!window.windMap?.getSource('accuracy'));
    await passengerMap.evaluate(({ name, eta }) => window.wind({ focus: 'pickup', labels: { pickup: name, dropoff: 'B' }, eta }), { name, eta });
    const checkFrame = (left, right, expectedEta = eta) => passengerMap.waitForFunction(({ left, right, name, eta }) => {
      const chips = [...document.querySelectorAll('.stop-label')].filter(el => el.getClientRects().length);
      const chip = chips.find(el => el.querySelector('b'));
      if (innerWidth === 516 && chips.length !== 1) return false;
      if (!chip || getComputedStyle(chip).visibility !== 'visible' || chip.querySelector('span')?.textContent !== name || chip.querySelector('b')?.textContent !== eta) return false;
      const badge = chip.querySelector('b');
      const box = chip.getBoundingClientRect();
      if (innerWidth === 516 && (box.width > 152 || badge.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(badge).lineHeight) + 1)) return false; // two lines at most
      const range = document.createRange();
      range.selectNodeContents(badge);
      if (![...range.getClientRects()].every(r => r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom)) return false;
      const nodes = [chip, chip.parentElement, badge, document.querySelector('.driver-marker')];
      return !window.windMap.isMoving() && nodes.every(node => {
        const rect = node?.getBoundingClientRect();
        return rect && rect.width > 0 && rect.left >= left + 3 && rect.right <= right - 3 && rect.top >= 0 && rect.bottom <= innerHeight;
      });
    }, { left, right, name, eta: expectedEta }, { timeout: 10_000 });
    await checkFrame(0, 390);
    await passengerMap.evaluate(() => document.fonts.ready.then(() => true));
    for (const status of [eta, copy[language].minutesShort.replace('{m}', '8–12'), copy[language].etaLessShort.replace('{n}', '5'), copy[language].arrivingPickup, copy[language].arrivingDropoff]) {
      await passengerMap.setViewportSize({ width: 390, height: 844 });
      await passengerMap.evaluate(eta => window.wind({ eta, insets: { top: 0, bottom: 0, left: 0, right: 0 } }), status);
      await checkFrame(0, 390, status);
      await passengerMap.setViewportSize({ width: 516, height: 420 });
      await passengerMap.evaluate(rtl => window.wind({ insets: { top: 0, bottom: 0, left: rtl ? 340 : 0, right: rtl ? 0 : 340 } }), rtl);
      await checkFrame(rtl ? 340 : 0, rtl ? 516 : 176, status);
      await passengerMap.evaluate(() => {
        window.windMap.fire('dragstart');
        window.windMap.jumpTo({ center: [35.3, 32.0] });
      });
      await passengerMap.locator('#recenter').click();
      await checkFrame(rtl ? 340 : 0, rtl ? 516 : 176, status);
    }
    if (theme === 'night') {
      // Booking reuses this instance for the pin picker and the intercity preview.
      for (const mode of ['browse', 'pin']) {
        const freeZoom = await passengerMap.evaluate(({ mode, center }) => {
          window.wind({ mode, center, driver: null });
          window.windMap.jumpTo({ zoom: 6 });
          return window.windMap.getZoom();
        }, { mode, center: stop });
        assert.equal(freeZoom, 7);
        await passengerMap.evaluate(({ pickup, dropoff }) => window.wind({
          mode: 'route', pickup, dropoff, focus: null, eta: null,
        }), { pickup: { latitude: 31.5017, longitude: 34.4668 }, dropoff: jerichoCar });
        await passengerMap.waitForFunction(({ left, right }) => {
          const markers = [...document.querySelectorAll('.maplibregl-marker')];
          return !window.windMap.isMoving() && window.windMap.getZoom() < 7 && markers.length === 2
            && markers.every(el => { const r = el.getBoundingClientRect(); return r.left >= left && r.right <= right && r.top >= 0 && r.bottom <= innerHeight; });
        }, { left: rtl ? 340 : 0, right: rtl ? 516 : 176 }, { timeout: 10_000 });
      }
    }
    await passengerMap.context().close();
  }
  pass('Nearby and intercity cars, next stop and ETA stay visible after landscape rotation and Recenter on either side of the sheet');

  stage = 'missing Arabic glyph range';
  await checkMissingGlyphRange(await newPage(), base, pickup);
  pass('Arabic presentation forms draw locally when their range is unavailable');

  stage = 'cold map weight budget and warm HTTP cache';
  await checkMapTransfer(pickup, dropoff);

  stage = 'map tile failure';
  const badTiles = await newPage();
  await badTiles.addInitScript(() => {
    window.mapMessages = [];
    window.ReactNativeWebView = { postMessage: json => window.mapMessages.push(JSON.parse(json)) };
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 20_000 ? 5_000 : ms, ...args);
  });
  await badTiles.route(basemapTile, route => route.abort());
  await badTiles.goto(`${base}/map/v1/map.html#${encodeURIComponent(JSON.stringify({ mode: 'route', language: 'en', pickup, dropoff, padding: 40 }))}`);
  await badTiles.waitForFunction(() => window.mapMessages.some(m => m.type === 'drawing'));
  await badTiles.waitForFunction(() => window.mapMessages.some(m => m.type === 'failed'), null, { timeout: 12_000 });
  assert.equal(await badTiles.evaluate(() => window.mapMessages.some(m => m.type === 'ready')), false,
    'A parsed style with failed basemap tiles is not a usable map');
  pass('Android map reports failure when the style loads but basemap tiles fail');

  const webBadTiles = await newPage();
  await webBadTiles.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 25_000 || ms === 20_000 ? 5_000 : ms, ...args);
  });
  await login(webBadTiles, '0599000701');
  await webBadTiles.route(basemapTile, route => route.abort());
  await webBadTiles.goto(base + '/book?from=ramallah&to=nablus');
  await openPickupPin(webBadTiles);
  await webBadTiles.getByText(c.pinUnavailable, { exact: true }).waitFor();
  assert.equal(await button(webBadTiles, pinLabel(c, c.confirmPickupSpot)).count(), 0, 'A blank web map cannot confirm a pin');
  await webBadTiles.unroute(basemapTile);
  await button(webBadTiles, c.retry).click();
  await until(() => button(webBadTiles, pinLabel(c, c.confirmPickupSpot)).isEnabled(), Boolean, 'The web pin picker did not recover after tile service returned');
  pass('web pin picker refuses blank tiles and recovers after Retry');

  stage = 'responsive role screens';
  for (const [width, height] of [[360, 780], [768, 1024], [1440, 1000]]) {
    await adminPage.setViewportSize({ width, height });
    await adminPage.goto(base + '/admin');
    await adminPage.getByRole('tab', { name: c.dashboardTab, exact: true }).waitFor();
    assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Admin overflow at ${width}`);
  }
  // A short desktop window: every page stays reachable in the side rail, by wheel and by keyboard.
  await adminPage.setViewportSize({ width: 1100, height: 400 });
  await adminPage.goto(base + '/admin');
  const lastTab = adminPage.getByRole('tab', { name: c.placeSuggestTitle, exact: true });
  const inWindow = () => lastTab.evaluate(tab => { const box = tab.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight && tab.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); });
  await adminPage.getByRole('tab', { name: c.supportTab, exact: true }).waitFor(); // it joins the rail once the stats arrive
  await lastTab.waitFor();
  assert.equal(await inWindow(), false, 'the short window must start with the last page below the fold');
  await adminPage.getByRole('tab', { name: c.dashboardTab, exact: true }).hover();
  await adminPage.mouse.wheel(0, 1000);
  await until(inWindow, Boolean, 'The admin rail does not scroll to its last page');
  await adminPage.mouse.wheel(0, -1000);
  await until(inWindow, shown => !shown, 'The admin rail does not scroll back');
  await lastTab.focus();
  await until(inWindow, Boolean, 'Keyboard focus does not reveal the last admin page');
  await adminPage.keyboard.press('Enter');
  await adminPage.waitForURL(url => url.pathname === '/admin/places');
  pass('short desktop window scrolls the admin rail to every page');
  await driverPage.goto(base + '/driver/earnings');
  await driverPage.getByText(c.cashSettlement, { exact: true }).waitFor();
  await customerPage.goto(base + '/account');
  await button(customerPage, `${c.languageTitle}: ${copy.ar.language}`).click();
  await until(() => customerPage.evaluate(() => document.documentElement.lang), lang => lang === 'ar', 'Arabic language did not apply');
  await customerPage.goto(base + `/order/${id}`);
  await button(customerPage, copy.ar.viewReceipt).waitFor();
  await customerPage.screenshot({ path: join(output, 'arabic-completed.png'), fullPage: true });
  stage = 'booking recovery';
  // A saved booking that cannot be read fails closed, and can be asked again.
  const unreadable = await newPage();
  await login(unreadable, '0599000701');
  await unreadable.addInitScript(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (String(key).startsWith('booking.') && !window.bookingStorageBack) throw new Error('storage blocked');
      return read.call(this, key);
    };
  });
  await unreadable.goto(base + '/book');
  await unreadable.getByText(c.bookingStorageError).waitFor();
  await unreadable.evaluate(() => { window.bookingStorageBack = true; });
  await button(unreadable, c.retry).click();
  await unreadable.getByText(c.bookingStorageError).waitFor({ state: 'hidden' });
  // Order again with the old order out of reach says so, rather than look like its route was copied.
  const unreachable = await newPage();
  await login(unreachable, '0599000701');
  await unreachable.route(apiRoute('/api/orders/424242'), route => route.abort());
  await unreachable.goto(base + '/book?again=424242');
  await unreachable.getByText(c.orderAgainFailed).waitFor();
  pass('booking storage retry and a failed order-again both say what happened');

  stage = 'booking price failure and missed pickup';
  const pricePage = await newPage();
  await login(pricePage, '0599000701');
  const pricePath = apiRoute('/api/price');
  await pricePage.route(pricePath, route => route.fulfill({ status: 409, json: { error: 'route_prohibited' } }));
  await pricePage.goto(base + '/book?from=ramallah&to=nablus');
  await pricePage.getByText(c.err_route_prohibited, { exact: true }).waitFor();
  assert.equal(await button(pricePage, new RegExp(`^${c.request}`)).count(), 0, 'A prohibited route cannot be requested');
  assert.equal(await button(pricePage, c.retry).count(), 0, 'A permanent refusal must not offer a blind retry');
  await button(pricePage, c.routeChangeDestination).click();
  await pricePage.getByRole('textbox', { name: `${c.dropoff}: Nablus`, exact: true }).waitFor();
  await pricePage.unroute(pricePath);
  await pricePage.route(pricePath, route => route.abort());
  await pricePage.goto(base + '/book?from=ramallah&to=nablus');
  await pricePage.getByText(c.quote_failed, { exact: true }).waitFor();
  assert.equal(await button(pricePage, new RegExp(`^${c.request}`)).count(), 0, 'A failed price offers Retry and cannot be requested');
  assert.equal(await button(pricePage, c.retry).isEnabled(), true);
  await pricePage.unroute(pricePath);
  for (const status of [401, 408, 429, 500]) {
    await pricePage.route(pricePath, route => route.fulfill({ status, json: { error: 'route_prohibited' } }));
    const response = pricePage.waitForResponse(r => new URL(r.url()).pathname === '/api/price' && r.status() === status);
    await button(pricePage, c.retry).click();
    // The response proves Retry asked again. A wait for the sentence to hide raced it: a click can outlast the
    // 300 ms quote debounce plus a mocked reply, and the sentence was already back (seen at 429 on the test PC).
    await response;
    await pricePage.getByText(c.quote_failed, { exact: true }).waitFor();
    assert.equal(await button(pricePage, new RegExp(`^${c.request}`)).count(), 0, `${status} must leave Request unavailable`);
    assert.equal(await button(pricePage, c.routeChangeDestination).count(), 0, `${status} must not block the route`);
    assert.equal(await button(pricePage, c.retry).isEnabled(), true);
    await pricePage.unroute(pricePath);
  }

  await pricePage.goto(base + '/book?from=ramallah&to=nablus');
  await button(pricePage, c.sheetExpand).click();
  await bookingField(pricePage, c.pickupNote).fill('QA pickup: shop entrance');
  await bookingField(pricePage, c.dropoffNote).fill('QA dropoff: office reception');
  await bookingField(pricePage, c.parcelDetail).fill('Sealed documents');
  await bookingField(pricePage, c.recipientPhone).fill('0599000707');
  await bookingField(pricePage, c.recipientName).fill('QA Recipient');
  const prohibited = pricePage.getByRole('checkbox', { name: c.prohibitedConfirm, exact: true });
  if (!(await prohibited.isChecked())) await prohibited.click();
  const requestButton = button(pricePage, new RegExp(`^${c.request}`));
  await until(() => requestButton.isEnabled(), Boolean, 'Initial price was not ready');
  const bookingPath = apiRoute('/api/orders');
  let bookingError = 'itinerary_changed';
  await pricePage.route(bookingPath, route => route.fulfill({ status: bookingError === 'quote_not_found' ? 404 : 409, json: { error: bookingError } })); // the statuses the server sends
  for (const code of ['itinerary_changed', 'quote_not_found']) {
    bookingError = code;
    // A refused booking refetches anyway; what matters is that the old price cannot be requested while the new one loads.
    await pricePage.route(pricePath, async route => { await new Promise(resolve => setTimeout(resolve, 2000)); await route.continue(); });
    const refreshed = pricePage.waitForResponse(r => new URL(r.url()).pathname === '/api/price' && r.status() === 200);
    refreshed.catch(() => undefined); // a failure below closes the page; this must not crash the run before the failure prints
    await requestButton.click();
    await pricePage.getByText(c[`err_${code}`], { exact: true }).waitFor();
    await pricePage.waitForTimeout(700);
    assert.equal(await requestButton.isDisabled(), true, `${code}: the old price must not be requestable while the new one loads`);
    await refreshed;
    await pricePage.unroute(pricePath);
    await until(() => requestButton.isEnabled(), Boolean, `The price was not refreshed after ${code}`);
  }
  await pricePage.unroute(bookingPath);

  const orderPath = apiRoute(`/api/orders/${scheduledId}`);
  // The order dates from early in the run; without a fresh time a slow run shows the unanswered search instead (searchUnanswered).
  let orderFixture = { ...scheduledSnapshot, updatedAt: Date.now(), scheduledFor: Date.now() - 60_000, dispatch: null };
  await pricePage.route(orderPath, route => route.fulfill({ json: orderFixture }));
  await pricePage.goto(`${base}/order/${scheduledId}`);
  await pricePage.getByText(c.scheduledMissed, { exact: true }).waitFor();
  await button(pricePage, c.cancelOrder).waitFor();
  orderFixture = { ...orderFixture, dispatch: { roundId: '0b8c5e1e-4a7b-4d2a-9c3e-2f1a6b7c8d9e', state: 'exhausted', deadlineAt: Date.now() } };
  await pricePage.reload();
  await pricePage.getByText(c.dispatchExhausted, { exact: true }).waitFor();
  orderFixture = { ...orderFixture, scheduledFor: Date.now() + 60_000, dispatch: null };
  await pricePage.reload();
  await pricePage.getByText(c.findingTitle, { exact: true }).waitFor();
  assert.equal(await pricePage.getByText(c.dispatchExhausted, { exact: true }).count(), 0);
  assert.equal(await pricePage.getByText(c.scheduledMissed, { exact: true }).count(), 0, 'no overdue warning before the pickup time');
  orderFixture = { ...orderFixture, scheduledFor: null };
  await pricePage.reload();
  await pricePage.getByText(c.findingTitle, { exact: true }).waitFor();
  assert.equal(await pricePage.getByText(c.dispatchExhausted, { exact: true }).count(), 0);
  assert.equal(await pricePage.getByText(c.scheduledMissed, { exact: true }).count(), 0, 'no overdue warning on an order that was never scheduled');
  await pricePage.unroute(orderPath);
  pass('price refusals and missed scheduled pickups show the right guidance');
  assert.deepEqual(errors, [], 'Unhandled browser errors');
  pass('driver earnings, admin mobile/tablet/desktop, Arabic order, zero unhandled browser errors');
}

try {
  if (parcelOnly) await parcelMatrix();
  else await fullScenario();
} catch (error) {
  console.error('Location diagnostics', db.prepare('SELECT driver_id, updated_at FROM driver_locations').all(),
    db.prepare('SELECT id, driver_id, assigned_at, status FROM orders').all(), Date.now());
  console.error('Location requests', requests.filter(r => r.path === '/api/location'));
  for (const [i, page] of pages.entries()) {
    if (page.isClosed()) continue;
    await page.screenshot({ path: join(output, `failure-${i}.png`), fullPage: true }).catch(() => {});
    writeFileSync(join(output, `failure-${i}.txt`), await page.locator('body').ariaSnapshot().catch(() => 'Page unavailable'));
    console.error('Page', i, await page.evaluate(async () => ({ path: location.pathname, visibility: document.visibilityState,
      permission: (await navigator.permissions.query({ name: 'geolocation' })).state, watches: window.scenarioWatches.size,
      fixAge: window.scenarioFixAge, geoError: window.scenarioGeoError })).catch(() => ({})));
  }
  console.error(`FAILED at ${stage}`);
  throw error;
} finally {
  writeFileSync(join(output, 'results.json'), JSON.stringify({ checks, errors, stage, requests, parcelLifecycle }, null, 2));
  await browser.close();
  await shutdown();
  await new Promise(r => osrm.close(r));
}
