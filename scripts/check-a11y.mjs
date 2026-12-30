// node scripts/check-a11y.mjs [--only=home,account] [--no-build]
// Run the screenshot fixtures in their own process: the fixture owns the temporary DB and servers.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copy } from '../src/copy.ts';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./screens.mjs', import.meta.url)), '--a11y', ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}

const checked = new Set();
let failures = 0;

export async function ready(page) {
  await page.locator('[role=button]:visible, [role=tab]:visible, input:visible').first().waitFor({ timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400); // allow the seeded API response to replace loading placeholders
}

export async function activate(page, target) {
  await target.waitFor({ timeout: 6000 });
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate(e => e === document.activeElement)) return page.keyboard.press('Enter');
  }
  throw new Error(`Keyboard cannot reach ${target}`);
}

function inspect({ language, theme, large, intro, route, fallbacks, keep, needs }) {
  const errors = [];
  // A page that never loaded, or sent the reader elsewhere, is not evidence for this screen.
  if (route && location.pathname !== new URL(route, location.href).pathname) errors.push(`wrong page ${location.pathname}`);
  for (const text of fallbacks ?? []) if (document.body.innerText.includes(text)) errors.push(`fallback page: ${text}`);
  if (needs && !document.querySelector(needs)) errors.push(`missing ${needs}`);
  const root = document.documentElement;
  const modal = document.querySelector('[aria-modal=true],[role=dialog]');
  const visible = e => (!modal || modal.contains(e)) && !e.closest('[inert],[aria-hidden=true]') && e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const describe = e => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 32);
  if (root.scrollWidth > innerWidth + 1) errors.push('horizontal page scroll');
  if (!large) {
    if (getComputedStyle(root).backgroundColor !== (theme === 'night' ? 'rgb(12, 14, 18)' : 'rgb(245, 246, 248)')) errors.push('wrong theme');
    if (!document.querySelector('[aria-live=polite]')) errors.push('missing announcement region');
    if (root.lang !== language || root.dir !== (language === 'ar' ? 'rtl' : 'ltr')) errors.push(`lang/dir ${root.lang}/${root.dir}`);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) errors.push('motion preference');
    for (const a of document.getAnimations()) if (a.playState === 'running' && a.effect.getTiming().iterations === Infinity) errors.push(`motion loop ${a.animationName} ${a.effect.target.outerHTML.slice(0, 100)}`);
    for (const region of document.querySelectorAll('[aria-live],[role=alert],[role=status]')) {
      if (visible(region) && region.hasAttribute('aria-live') && !['polite', 'assertive', 'off'].includes(region.getAttribute('aria-live'))) errors.push('invalid live region');
    }
    const controls = [...document.querySelectorAll('button,input,textarea,select,a[href],[role=button],[role=tab],[role=radio],[role=switch],[role=checkbox],[role=link],[role=slider]')].filter(visible);
    if (!controls.length && !intro) errors.push('no controls');
    for (const e of controls) {
      const name = e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ') || e.labels?.[0]?.innerText || e.innerText || e.title;
      if (!name?.replace(/[\s\uE000-\uF8FF\u2066-\u2069]/gu, '')) errors.push(`unnamed ${e.outerHTML.slice(0, 45)}`);
      const { width, height } = e.getBoundingClientRect();
      if (width < 43.99 || height < 43.99) errors.push(`target ${describe(e)} ${Math.round(width)}x${Math.round(height)}`);
      if (e.tabIndex > 0 || (e.tabIndex < 0 && !e.matches(':disabled,[aria-disabled=true]'))) errors.push(`tabindex ${describe(e)}`);
    }
    window.auditOrder = controls.filter(e => e.tabIndex === 0 && !e.matches(':disabled'));
  }
  const cuts = overflow => overflow === 'hidden' || overflow === 'clip';
  if (keep) {
    const shown = [...document.querySelectorAll('button,[role=button]')].filter(visible).filter(e => (e.getAttribute('aria-label') || e.innerText).trim() === keep).map(e => e.getBoundingClientRect());
    if (!shown.some(r => r.top >= 0 && r.bottom <= innerHeight)) errors.push(`${keep} is off the screen`);
  }
  const rgba = color => color.match(/[\d.]+/g).map(Number);
  const luminance = rgb => rgb.slice(0, 3).reduce((sum, channel, i) => {
    const v = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0.05);
  const text = [...document.querySelectorAll('div,span,p,label,h1,h2,h3,input,textarea')].filter(e => visible(e) &&
    ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || (e.matches('input:not([type=checkbox]):not([type=radio]),textarea') && (e.value || e.placeholder))) && !/ionicons/i.test(getComputedStyle(e).fontFamily));
  for (const e of text) {
    const style = getComputedStyle(e);
    if (large) {
      if (e.clientWidth && !e.matches('input,textarea') && ((cuts(style.overflowX) && e.scrollWidth > e.clientWidth + 1) || (cuts(style.overflowY) && e.scrollHeight > e.clientHeight + 1))) errors.push(`clipped ${describe(e)}`);
      continue;
    }
    const fg = rgba(getComputedStyle(e, e.matches(':placeholder-shown') ? '::placeholder' : null).color);
    let bg = [255, 255, 255];
    const layers = [];
    for (let p = e; p; p = p.parentElement) {
      const color = rgba(getComputedStyle(p).backgroundColor);
      layers.unshift(color);
      if (color.length === 3) break;
    }
    const mix = (front, back) => back.map((v, i) => v + (front[i] - v) * (front[3] ?? 1));
    for (const layer of layers) bg = mix(layer, bg);
    const ratio = luminance(mix(fg, bg)) / luminance(bg);
    if (Math.max(ratio, 1 / ratio) < 4.5) errors.push(`contrast ${describe(e)} ${fg} on ${bg}`);
  }
  return [...new Set(errors)];
}

export async function check(page, screen, language, theme) {
  const key = `${screen.id}/${language}/${theme}`;
  const errors = await page.evaluate(inspect, { language, theme, large: false, intro: screen.holdSession, route: screen.lands ?? screen.route, fallbacks: [copy[language].offline, copy[language].err_network, copy[language].updateRequired, copy[language].updateRequiredWeb], needs: screen.needs });
  const count = await page.evaluate(() => window.auditOrder.length);
  const seen = new Set();
  // A text field shows focus as a visible 2px edge on its frame (Field, `inputFocused`), up to two boxes above the input.
  // It counts only when it differs from the same frame at rest, so a transparent or constant edge is not a ring.
  await page.evaluate(() => {
    window.auditFrames = e => !e.matches('input:not([type=checkbox]):not([type=radio]),textarea') ? [] : [e.parentElement, e.parentElement?.parentElement].filter(Boolean).map(box => {
      const { borderTopWidth: width, borderTopStyle: style, borderTopColor: color } = getComputedStyle(box);
      const alpha = Number(/rgba\((?:[^,]+,){3}\s*([\d.]+)\)/.exec(color)?.[1] ?? 1);
      return { look: `${width} ${style} ${color}`, seen: parseFloat(width) >= 2 && !['none', 'hidden'].includes(style) && alpha > 0.5 };
    });
    window.auditRest = new Map();
    window.auditRestFrames = () => { for (const e of window.auditOrder) if (e !== document.activeElement && e.isConnected) window.auditRest.set(e, window.auditFrames(e)); };
    window.auditRestFrames();
  });
  let wraps = 0, previous = -1;
  for (let i = 0; i < count * 2 + 4 && seen.size < count; i++) {
    await page.keyboard.press('Tab');
    const { index, ring, name } = await page.evaluate(() => {
      const el = document.activeElement;
      const outlined = e => getComputedStyle(e).outlineStyle !== 'none' && parseFloat(getComputedStyle(e).outlineWidth) > 0;
      const framed = e => window.auditFrames(e).some((now, i) => now.seen && now.look !== window.auditRest.get(e)?.[i]?.look);
      return { index: window.auditOrder.indexOf(el), ring: framed(el) || [el, ...el.children].some(outlined),
        name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40) };
    });
    await page.evaluate(() => window.auditRestFrames());
    if (index < 0) continue;
    if (index <= previous) wraps++;
    if (seen.has(index) || wraps > 1) { errors.push(`focus order at ${name}`); break; }
    if (!ring) errors.push(`focus ring ${name}`);
    previous = index;
    seen.add(index);
  }
  if (seen.size !== count) {
    const missed = await page.evaluate(got => window.auditOrder.filter((_, i) => !got.includes(i)).map(e => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 40)), [...seen]);
    errors.push(`Tab reached ${seen.size}/${count}, missed ${missed.join(', ')}`);
  }
  // RN Web uses px. Snapshot metrics before writing, so nested Text doesn't compound its parent's scale.
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll('div,span,p,label,h1,h2,h3,input,textarea')].filter(e => e.matches('input,textarea') || [...e.childNodes].some(n => n.nodeType === 3)).map(e => {
      const s = getComputedStyle(e);
      return [e, parseFloat(s.fontSize), parseFloat(s.lineHeight), s.fontFamily];
    });
    for (const [e, size, height, font] of sizes) if (!/ionicons/i.test(font)) {
      e.style.fontSize = `${size * 2}px`;
      if (height) e.style.lineHeight = `${height * 2}px`;
    }
  });
  // The app measures the larger text and lays out again: judge the page once two looks 400 ms apart agree (a busy machine is slow).
  for (let i = 0, last; i < 10; i++) {
    await page.waitForTimeout(400);
    const now = await page.evaluate(() => [...document.querySelectorAll('body *')].reduce((sum, e) => sum + e.scrollHeight + e.clientHeight, 0));
    if (now === last) break;
    last = now;
  }
  errors.push(...await page.evaluate(inspect, { language, large: true, keep: copy[language][screen.keep] }));
  checked.add(key);
  failures += errors.length;
  console.log(key, count, errors.join('; ') || 'PASS');
}

export function finish(screens, variants, only) {
  console.log(`${checked.size} views, ${failures} findings`);
  return Number(!checked.size || failures > 0 || checked.size !== screens.length * variants.length || Boolean(only?.some(id => !screens.some(s => s.id === id))));
}
