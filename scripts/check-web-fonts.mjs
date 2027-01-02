// Render both faces with the same Chromium rasterizer. Compare pixels, not just advances.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// subset-web-fonts removes TrueType hinting. Rasterize the original outlines
// without grid fitting too, keeping the byte-for-byte screenshot comparison.
const browser = await chromium.launch({ args: ['--font-render-hinting=none'] });
try {
  const page = await browser.newPage();
  const shell = readFileSync('public/index.html', 'utf8');
  await page.route('http://localhost/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: shell });
    if (path.startsWith('/fonts/')) return route.fulfill({ path: 'public' + path });
    return route.abort();
  });
  await page.goto('http://localhost/');
  const failures = [];
  for (const weight of ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    const family = 'IBMPlexSansArabic-' + weight;
    const ttf = readFileSync('assets/fonts/' + family + '.ttf').toString('base64');
    await page.evaluate(async ({ family, ttf }) => {
      const text = 'حسابي يبتث خُطى ٠١٢٣٤ 56789 ₪ Wind, 12.50!';
      const ref = new FontFace('Ref' + family, 'url(data:font/ttf;base64,' + ttf + ')');
      document.fonts.add(await ref.load());
      if (!(await document.fonts.load('28px ' + family, text)).length) throw new Error('Face missing');
      document.body.innerHTML = '';
      const sample = document.createElement('div');
      sample.textContent = text;
      sample.style.cssText = 'width:790px;height:48px;background:white;font-size:28px;line-height:48px;color:black;white-space:nowrap';
      document.body.append(sample);
    }, { family, ttf });
    const sample = page.locator('body > div');
    const render = async name => {
      const height = await sample.evaluate((el, name) => {
        el.style.fontFamily = name;
        return getComputedStyle(el).lineHeight;
      }, name);
      assert.equal(height, '48px');
      return sample.screenshot();
    };
    const same = (await render(family)).equals(await render('Ref' + family));
    console.log(family, '48px line, identical pixels:', same);
    if (!same) failures.push(weight);
  }
  assert.deepEqual(failures, []);
} finally { await browser.close(); }
