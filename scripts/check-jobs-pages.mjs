// Browser coverage for the driver job queue against an isolated API and fresh web build.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { copy } from '../src/copy.ts';

const base = 'http://127.0.0.1:4198';
const dir = mkdtempSync(join(tmpdir(), 'wind-jobs-ui-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.WEB_ROOT = resolve('.expo/jobs-pages-web');
process.env.WIND_LOCAL_TEST = '1';
process.env.WIND_IDENTITY_MODE = 'self-service';
process.env.WIND_ENABLED_SERVICES = 'parcel';
process.env.WIND_DRIVER_PRESENCE = 'off'; // Pilot direct acceptance. Offline is covered by check-scenarios.
if (!process.argv.includes('--no-build')) {
  const build = spawnSync(process.execPath, [resolve('node_modules/expo/bin/cli'), 'export', '-p', 'web', '--max-workers', '1', '--clear', '--output-dir', process.env.WEB_ROOT], {
    cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, EXPO_PUBLIC_API_URL: base,
      EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH: '1', EXPO_UNSTABLE_TREE_SHAKING: '1' },
  });
  assert.equal(build.status, 0, `Job-page web export failed: ${(build.stderr || build.stdout).slice(-3000)}`);
}
const { db, server, shutdown, promote } = await import('../server/main.ts');
let browser, page;
const errors = [];
async function post(path, body, token) {
  const response = await fetch(`${base}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  const value = await response.json();
  assert.equal(response.status, 200, `${path}: ${JSON.stringify(value)}`);
  return value;
}
try {
  await new Promise((listen, reject) => { server.once('error', reject); server.listen(4198, '127.0.0.1', listen); });
  const password = 'Jobs_Ui_Test_Password_2026';
  await post('/auth/register', { phone: '0599800801', email: 'admin@example.test', name: 'Test admin', password, consent: true });
  await promote('0599800801');
  const admin = await post('/auth/login', { identifier: '0599800801', password });
  const customer = await post('/auth/register', { phone: '0599800802', email: 'customer@example.test', name: 'Test customer', password, consent: true });
  const driver = await post('/auth/register', { phone: '0599800803', email: 'driver@example.test', name: 'Test driver', password, consent: true, role: 'driver', vehicle: 'car' });
  await post(`/admin/users/${driver.user.id}/approve`, {}, admin.token);
  const signedDriver = await post('/auth/login', { identifier: '0599800803', password });
  const insert = db.prepare(`INSERT INTO orders(customer_id,service,shared,pickup_city,dropoff_city,pickup_note,dropoff_note,contact,detail,option,loading_help,price,status,created_at,updated_at)
    VALUES(?,'parcel',0,'ramallah','nablus','Shop','Home','0599800802',?,'small',0,?,'searching',?,?)`);
  const at = Date.now() - 60_000;
  for (let i = 1; i <= 105; i++) insert.run(customer.user.id, `Test parcel ${String(i).padStart(3, '0')}`, i <= 20 ? 20 : i <= 40 ? 40 : 60, at, at);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(token => {
    localStorage.setItem('token', token);
    localStorage.setItem('language', localStorage.getItem('language') || 'en');
    localStorage.setItem('onboarded', '1');
  }, signedDriver.token);
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/driver`, { waitUntil: 'domcontentloaded' });
  // Count distinct orders, not repeated earnings in the selected summary and sticky footer.
  const cards = page.locator('[data-testid^="captain-job-choice-"], [data-testid^="captain-job-decision-"]');
  const band = amount => cards.filter({ has: page.getByText(new RegExp('^[\\u2066-\\u2069]*₪[\\s\\u2066-\\u2069]*' + amount + '[\\u2066-\\u2069]*$')) });
  async function checkPage(amount, expectedDecisions = 0) {
    await band(amount).first().waitFor({ timeout: 30000 });
    const ids = await band(amount).evaluateAll(rows => rows.map(row => row.dataset.testid));
    assert.equal(ids.filter(id => id.startsWith('captain-job-decision-')).length, expectedDecisions);
    assert.equal(ids.length, 20);
    assert.equal(new Set(ids.map(id => id.split('-').at(-1))).size, 20);
    assert.equal(await cards.count(), 20, 'no other price band leaks onto this page');
  }
  await checkPage(17, 0);
  // C-Online is row-first: tapping a choice row opens its decision card while keeping all 20 distinct orders on the page.
  await band(17).first().getByRole('button').click();
  await page.locator('[data-testid^="captain-job-decision-"]').first().waitFor({ timeout: 10000 });
  await checkPage(17, 1);
  await page.getByRole('button', { name: 'Show next jobs', exact: true }).click();
  await checkPage(34);
  await page.getByRole('button', { name: 'Show next jobs', exact: true }).click();
  await checkPage(51);
  assert.equal(await page.getByRole('button', { name: 'Show next jobs', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Previous jobs', exact: true }).click();
  await checkPage(34);
  await page.getByRole('button', { name: 'Previous jobs', exact: true }).click();
  await checkPage(17);
  await page.getByRole('button', { name: 'Show next jobs', exact: true }).click();
  await checkPage(34);
  // An old or rolled-back API ignores `page=1` and returns the old array shape.
  const isJobs = url => url.pathname === '/api/jobs';
  await page.route(isJobs, async route => {
    const legacy = await route.fetch({ url: `${base}/api/jobs` });
    await route.fulfill({ response: legacy });
  });
  await page.getByRole('button', { name: 'Show next jobs', exact: true }).click();
  await page.getByText(copy.en.jobsPagingUnavailable, { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await band(17).count(), 0, 'rollback must not relabel page one as a later page');
  await page.unroute(isJobs);
  await page.getByRole('button', { name: 'Previous jobs', exact: true }).click();
  await checkPage(34);
  await page.getByRole('button', { name: 'Previous jobs', exact: true }).click();
  await checkPage(17);
  await page.route(isJobs, async route => {
    const legacy = await route.fetch({ url: `${base}/api/jobs` });
    await route.fulfill({ response: legacy });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText(copy.en.jobsPagingUnavailable, { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(await page.getByRole('button', { name: 'Show next jobs', exact: true }).count(), 0, 'old API must not offer a silent repeated page');
  await page.unroute(isJobs);
  // 360 × 756 is the OPPO viewport above the system buttons. Check both ends of Accept
  // before a trial click can scroll a partially covered button out from behind the tabs.
  await page.setViewportSize({ width: 360, height: 756 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const language of ['ar', 'en']) {
    await page.evaluate(lang => {
      localStorage.setItem('language', lang);
      localStorage.setItem('theme', 'night');
    }, language);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid^="captain-job-choice-"]').first().getByRole('button').click();
    const decision = page.locator('[data-testid^="captain-job-decision-"]');
    const accept = decision.getByRole('button', { name: copy[language].accept });
    await accept.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `.expo/jobs-${language}.png` });
    const hit = await accept.evaluate(button => {
      const { x, width, top, bottom, height } = button.getBoundingClientRect();
      return { top, bottom, height, clear: [top + 1, bottom - 1].every(y => button.contains(document.elementFromPoint(x + width / 2, y))) };
    });
    assert.ok(hit.height >= 48 && hit.clear, `${language} Accept must be fully tappable without scrolling: ${JSON.stringify(hit)}`);
  }
  assert.deepEqual(errors, [], 'no unhandled browser errors');
  console.log('Driver UI navigates three pages and reports an old API without repeating a page');
} catch (error) {
  if (page) console.error('Job UI diagnostics:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 2500), errors);
  throw error;
} finally {
  await browser?.close();
  await shutdown();
  rmSync(dir, { recursive: true, force: true });
}
