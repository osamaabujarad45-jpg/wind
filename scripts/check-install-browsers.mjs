// Desktop browser engines at a narrow viewport. Physical Safari installation is a separate check.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';

const origin = 'http://127.0.0.1:4188';
const assets = new Map([
  ['/install.html', 'text/html; charset=utf-8'], ['/install.js', 'text/javascript'], ['/install.css', 'text/css'],
  ['/icons/icon-192.png', 'image/png'], ['/icons/apple-touch-icon.png', 'image/png'],
  ['/manifest.webmanifest', 'application/manifest+json'],
  ...['Regular', 'SemiBold', 'Bold'].map(weight => [`/fonts/WindSans-${weight}.woff2`, 'font/woff2']),
]);
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ locale: 'ar', viewport: { width: 360, height: 740 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Only serve checked-in public files. Do not download the production APK or visit external links.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/download/latest.json') return route.fulfill({ json: { version: 'QA', bytes: 1048576 } });
      // Chromium, Firefox and WebKit request this conventional optional asset even without a link.
      if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204, body: '' });
      const contentType = assets.get(url.pathname);
      if (!contentType) {
        errors.push('Unexpected request: ' + url.pathname);
        return route.fulfill({ status: 404 });
      }
      const body = await readFile(new URL('../public' + url.pathname, import.meta.url));
      return route.fulfill({ contentType, body });
    });
    await page.goto(origin + '/install.html');
    await page.getByRole('button', { name: 'Read in English' }).waitFor();
    await page.locator('#apk-meta').filter({ hasText: 'QA' }).waitFor();
    const check = async (language, direction, title) => {
      assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.dir]), [language, direction]);
      assert.equal(await page.title(), title);
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      assert.equal(await page.locator('#steps li:visible').count(), 3);
      assert.equal(await page.locator('#how-to-use li:visible').count(), 4);
      assert.ok(await page.locator('#ios-updates').isVisible());
      assert.ok(await page.locator('#ios-push-guide').isVisible());
      assert.equal(await page.locator('#iphone a.action').getAttribute('href'), '/');
      assert.equal(await page.locator('#apk').getAttribute('href'), '/download/wind.apk');
      const rendered = await page.evaluate(async () => {
        await document.fonts.ready;
        return { fits: document.documentElement.scrollWidth <= innerWidth,
          wind: [...document.fonts].some(font => font.family === 'Wind' && font.status === 'loaded') };
      });
      assert.deepEqual(rendered, { fits: true, wind: true }, 'install guide width and shipped font');
    };
    await check('ar', 'rtl', 'حمّل تطبيق ويند');
    await page.getByRole('button', { name: 'Read in English' }).click();
    await check('en', 'ltr', 'Get the Wind app');
    await page.reload();
    await page.getByRole('button', { name: 'اقرأ بالعربية' }).waitFor();
    await check('en', 'ltr', 'Get the Wind app');
    const manifest = await page.evaluate(async () => {
      const file = document.querySelector('link[rel="manifest"]').href;
      const { start_url, display } = await (await fetch(file)).json();
      const icon = new Image();
      icon.src = document.querySelector('link[rel="apple-touch-icon"]').href;
      await icon.decode();
      return [start_url, display, icon.naturalWidth, icon.naturalHeight];
    });
    assert.deepEqual(manifest, ['/', 'standalone', 180, 180]);
    assert.deepEqual(errors, []);
    console.log(`PASS ${engine.name()} ${browser.version()} install guide AR/EN, reload, manifest and icon`);
  } finally {
    await browser.close();
  }
}
