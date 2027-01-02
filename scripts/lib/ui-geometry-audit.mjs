// Shared real-user DOM geometry, hit-test obstruction, cross-frame map-chrome overlap,
// and unobstructed map-visibility auditor for both Playwright cloud QA and physical Galaxy A53 CDP runs.
import assert from 'node:assert/strict';
import { join } from 'node:path';

// Measure words, not whole lines. A name or filter may wrap between words.
export async function checkWholeWords(locator, description) {
  const splits = await locator.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const words = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.textContent.matchAll(/[\p{L}\p{M}]+/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        if (new Set([...range.getClientRects()].map(r => r.top)).size !== 1) words.push(match[0]);
      }
    }
    return words;
  });
  assert.deepEqual(splits, [], description);
}

// Help leaves the form mounted. Back must preserve typing without revealing the password.
export async function checkPasswordAfterHelp(page, c) {
  const input = page.getByLabel(c.password, { exact: true });
  await input.fill('private-test-value');
  await page.getByRole('button', { name: c.showPassword, exact: true }).click();
  assert.equal(await input.evaluate(el => el.type), 'text');
  await page.getByRole('link', { name: c.help, exact: true }).click();
  await page.waitForURL('**/help');
  await page.goBack();
  await page.getByRole('button', { name: c.signIn, exact: true }).waitFor();
  assert.equal(await input.evaluate(el => el.type), 'password');
  assert.equal(await input.inputValue(), 'private-test-value');
}
/** Decode the installed-app icons from the same origin and URLs the browser uses. */
export async function checkInstallIcons(page) {
  const icons = await page.evaluate(async () => {
    const response = await fetch(document.querySelector('link[rel="manifest"]').href);
    if (!response.ok) throw new Error(`Install manifest returned ${response.status}`);
    const manifest = await response.json();
    const apple = document.querySelector('link[rel="apple-touch-icon"]');
    return Promise.all([...manifest.icons, { src: apple.href, sizes: apple.sizes.value, purpose: 'apple' }].map(async icon => {
      const img = new Image();
      img.src = new URL(icon.src, response.url).href;
      await img.decode();
      const size = `${img.naturalWidth}x${img.naturalHeight}`;
      if (icon.sizes !== size) throw new Error(`Incorrect install icon size: ${icon.src} (${size})`);
      return { url: img.src, kind: `${icon.purpose ?? 'any'} ${size}` };
    }));
  });
  assert.deepEqual(icons.map(icon => icon.kind).sort(), ['any 192x192', 'any 512x512', 'apple 180x180', 'maskable 512x512']);
  assert.equal(new Set(icons.map(icon => icon.url)).size, 4, 'Maskable artwork must have its own URL');
}

/**
 * Simulate Android 200% font scale (same mechanism as scripts/check-scenarios.mjs) so geometry & overlap audits
 * catch accessibility text-scale collisions in both Arabic (RTL) and English (LTR).
 */
export async function applyFontScale200(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('body *')) {
      const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
      if (el.dataset.windQaScaled || (!isInput && ![...el.childNodes].some(node => node.nodeType === 3 && node.textContent?.trim()))) continue;
      el.dataset.windQaScaled = '1';
      const computed = getComputedStyle(el);
      // Read both computed values before writing either: getComputedStyle is live, so mutating fontSize first can double unitless/em line-height.
      const fontSize = parseFloat(computed.fontSize);
      const lineHeight = computed.lineHeight === 'normal' ? null : parseFloat(computed.lineHeight);
      el.style.fontSize = `${fontSize * 2}px`;
      if (lineHeight !== null && Number.isFinite(lineHeight)) el.style.lineHeight = `${lineHeight * 2}px`;
    }
  });
  await page.waitForTimeout(350);
}

const visibleLine = ({ seen }) => seen.bottom - seen.top > 2 && seen.right - seen.left > 2;
const plain = text => text.replace(/\s+/g, ' ').trim().toLowerCase(); // as Playwright's hasText compares
const sampledLabel = ({ text, points }, expected = '') => points > 0 && plain(text).length > 0 && plain(text).includes(plain(expected));

/** A partially visible line loses at most 4 CSS pixels on either axis. Ignore lines scrolled out of view. */
export function readingFindings({ lines, labels }, { expectStopLabel = true, expectedText } = {}) {
  const visible = lines.filter(visibleLine);
  // Private-use icon glyphs, or an unrelated row that happened to render first, cannot stand in for the caption.
  const measured = visible.some(({ text }) => expectedText ? text.includes(expectedText) : /[\p{L}\p{N}]/u.test(text));
  return [
    ...(!measured ? [{ kind: 'MISSING_TEXT', expectedText }] : []),
    ...(expectStopLabel && !labels.some(label => sampledLabel(label, expectedText)) ? [{ kind: 'MISSING_STOP_LABEL', expectedText }] : []),
    ...visible.flatMap(({ text, line, seen, covered, omittedHeight = 0 }) => {
      const cutXPx = Math.round((seen.left - line.left) + (line.right - seen.right));
      const cutYPx = Math.round(Math.max(omittedHeight, (seen.top - line.top) + (line.bottom - seen.bottom)));
      const cut = Math.max(cutXPx, cutYPx);
      return cut > 4 || covered.length
        ? [{ kind: 'CUT_TEXT', text, line, seen, cutXPx, cutYPx, cutPx: cut > 4 ? cut : 0, coveredBy: covered }] : [];
    }),
    ...labels.flatMap(({ text, rect, points, covered }) => covered.length
      ? [{ kind: 'MAP_LABEL_COVERED', text, rect, coveredPoints: `${covered.length}/${points}`, coveredBy: [...new Set(covered)] }] : []),
  ];
}

/** Read every visible line and stop label of the settled page. Boxes are CSS pixels of the outer page. */
export async function measureReading(page, { routeLabels } = {}) {
  return page.evaluate(routeLabels => {
    const box = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const name = el => (el?.getAttribute?.('data-testid') || el?.getAttribute?.('aria-label') || el?.textContent || el?.tagName || 'nothing').trim().slice(0, 60);
    const clips = value => /^(hidden|scroll|auto|clip)$/.test(value);
    const clamped = style => parseInt(style.webkitLineClamp, 10) > 0;
    // SCREENS.md P-Review: only the two named, editable, single-line stops may elide the
    // trailing edge. The captain's screens grant no exception, even when RN sets ellipsis.
    const routeStop = (el, style, text) => {
      if (!routeLabels || style.textOverflow !== 'ellipsis' || style.whiteSpace !== 'nowrap' || !clips(style.overflowX)) return false;
      const label = el.closest('[role="button"],button')?.getAttribute('aria-label');
      return label && (label === routeLabels.pickup || label === routeLabels.dropoff)
        && label.endsWith(': ' + text.replace(/[\u2066-\u2069]/g, ''));
    };
    const covering = (el, seen, passive) => {
      // Hit-testing a passive caption normally returns whatever is *behind* it. Make only
      // that caption hit-testable for the synchronous probes, preserving the stacking order.
      const original = el.getAttribute('style');
      const covered = new Set();
      try {
        if (passive) el.style.setProperty('pointer-events', 'auto', 'important');
        for (const down of [0.2, 0.5, 0.8]) for (const at of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const hit = document.elementFromPoint(seen.left + (seen.right - seen.left) * at, seen.top + (seen.bottom - seen.top) * down);
          if (hit && !hit.contains(el) && !el.contains(hit)) covered.add(name(hit));
        }
      } finally {
        if (passive) {
          if (original === null) el.removeAttribute('style');
          else el.setAttribute('style', original);
        }
      }
      return [...covered];
    };
    const lines = [], labels = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    nodes: for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = node.textContent.trim();
      if (!text || !el || el.closest('iframe, script, style, svg, [aria-hidden="true"], [inert]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility !== 'visible') continue;
      const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      // The lowest edge nobody can scroll past, and the part of it set by a line clamp.
      let hard = Infinity, clamp = Infinity, scrolls = false;
      for (let p = el; p; p = p.parentElement) {
        const s = getComputedStyle(p), r = p.getBoundingClientRect();
        if (s.display === 'none' || parseFloat(s.opacity) < 0.05) continue nodes;
        if (s.display === 'inline') continue; // overflow does not clip a non-replaced inline
        const left = r.left + p.clientLeft, top = r.top + p.clientTop;
        scrolls ||= /^(auto|scroll)$/.test(s.overflowY);
        if (!scrolls && clamped(s)) clamp = Math.min(clamp, top + p.clientHeight);
        if (!scrolls && (clamped(s) || clips(s.overflowY))) hard = Math.min(hard, top + p.clientHeight);
        if (clips(s.overflowY) || clamped(s)) { clip.top = Math.max(clip.top, top); clip.bottom = Math.min(clip.bottom, top + p.clientHeight); }
        if (clips(s.overflowX)) { clip.left = Math.max(clip.left, left); clip.right = Math.min(clip.right, left + p.clientWidth); }
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      // A box can end between two lines, leaving no partly visible rect. Count those lost lines once, on the
      // first line of the same text that shows. Text that is all below a closed panel is not on the screen.
      const rects = [...range.getClientRects()];
      const lost = rects.filter(r => r.width >= 3 && r.height >= 3 && hard - r.top <= 2);
      let omittedHeight = lost.reduce((sum, r) => sum + r.height, 0);
      const ellipsis = routeStop(el, style, text);
      for (const r of rects) {
        if (r.width < 3 || r.height < 3) continue;
        const line = box(r);
        if (ellipsis) {
          const left = el.getBoundingClientRect().left + el.clientLeft;
          if (style.direction === 'rtl') line.left = Math.max(line.left, left);
          else line.right = Math.min(line.right, left + el.clientWidth);
        }
        const seen = { left: Math.max(line.left, clip.left), top: Math.max(line.top, clip.top), right: Math.min(line.right, clip.right), bottom: Math.min(line.bottom, clip.bottom) };
        if (seen.right - seen.left <= 2 || seen.bottom - seen.top <= 2) continue;
        const covered = covering(el, seen, style.pointerEvents === 'none');
        lines.push({ text, line, seen, covered, omittedHeight });
        omittedHeight = 0;
      }
      // A clamp cuts one text made of several parts: a part that is lost whole still counts while the clamp shows.
      if (omittedHeight && lost.length === rects.length && clamp === clip.bottom && clip.bottom - clip.top > 2 && clip.right - clip.left > 2) {
        lines.push({ text, line: box(lost[0]), seen: clip, covered: [], omittedHeight });
      }
    }
    for (const frame of document.querySelectorAll('iframe[data-wind-map]')) {
      if (frame.closest('[aria-hidden="true"], [inert]') || !frame.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const at = frame.getBoundingClientRect();
      for (const el of frame.contentDocument?.querySelectorAll('.stop-label') ?? []) {
        const r = el.getBoundingClientRect();
        if (el.hidden || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || r.width < 2 || r.height < 2) continue;
        const rect = { left: at.left + r.left, top: at.top + r.top, right: at.left + r.right, bottom: at.top + r.bottom };
        const covered = [];
        let points = 0;
        for (const across of [0.1, 0.5, 0.9]) for (const down of [0.2, 0.8]) {
          const x = rect.left + r.width * across, y = rect.top + r.height * down;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || x < at.left || y < at.top || x >= at.right || y >= at.bottom) continue;
          points++;
          const hit = document.elementFromPoint(x, y);
          if (hit !== frame) covered.push(name(hit));
        }
        if (points && el.innerText.trim()) labels.push({ text: el.innerText.trim(), rect, points, covered });
      }
    }
    return { lines, labels };
  }, routeLabels);
}

/**
 * Audit the currently rendered page for real-user visual and interactive defects:
 * - OVERLAP_INTERACTIVE: two visible sibling interactive controls overlap (>6px both axes)
 * - OBSTRUCTED_CONTROL: center of a visible enabled control is hit-blocked by an unrelated element
 * - OVERLAP_TEXT_CONTROL: visible text node overlaps an unrelated interactive control
 * - MAP_CHROME_OVERLAP: MapLibre iframe chrome (#tilt, #recenter, .stop-label) overlaps an outer control
 * - CLIPPED_X: visible control clips outside horizontal viewport (excluding intentional horizontal scrollers)
 * - MISSING_TEXT, MISSING_STOP_LABEL, CUT_TEXT, MAP_LABEL_COVERED: only with checkReading
 * - MAP_CRUSHED: full-screen map peek screen leaves less than minMapPct% unobstructed map height
 */
export async function auditPage(page, stage, lang, {
  outDir,
  saveShot = false,
  alwaysShot = false,
  minMapPct = null,
  expectMapOpen = false,
  checkMapChrome = true,
  checkReading = false,
  settleMs = 350,
} = {}) {
  if (settleMs > 0) await page.waitForTimeout(settleMs);
  const report = await page.evaluate(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const isHidden = el => {
      if (getComputedStyle(el).pointerEvents === 'none') return true;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const s = getComputedStyle(cur);
        if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return true;
        if (cur.getAttribute('aria-hidden') === 'true' || cur.hasAttribute('inert')) return true;
      }
      return false;
    };
    const visibleRect = el => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
      for (let p = el.parentElement; p && p.nodeType === 1; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(hidden|scroll|auto|clip)/.test(`${s.overflowX} ${s.overflowY}`)) {
          const pr = p.getBoundingClientRect();
          left = Math.max(left, pr.left);
          top = Math.max(top, pr.top);
          right = Math.min(right, pr.right);
          bottom = Math.min(bottom, pr.bottom);
        }
      }
      left = Math.max(0, left); top = Math.max(0, top);
      right = Math.min(vw, right); bottom = Math.min(vh, bottom);
      if (right - left < 2 || bottom - top < 2) return null;
      return {
        left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom),
        width: Math.round(right - left), height: Math.round(bottom - top),
        raw: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) },
      };
    };
    const labelOf = el => ((el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim()).slice(0, 80);
    const interSel = 'button, a[href], input, textarea, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="link"]';
    const rawInter = [...document.querySelectorAll(interSel)].filter(el => !isHidden(el));
    const controls = [];
    for (const el of rawInter) {
      const rect = visibleRect(el);
      if (!rect) continue;
      const tid = el.getAttribute('data-testid') || '';
      if (tid === 'map-sheet-dim' || (rect.width >= vw - 2 && rect.height >= vh - 2)) continue;
      controls.push({
        el,
        label: labelOf(el),
        role: el.getAttribute('role') || el.tagName.toLowerCase(),
        tid,
        disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
        rect,
      });
    }

    const findings = [];
    const disabledControls = controls.filter(c => c.disabled).map(c => ({
      label: c.label, role: c.role, tid: c.tid,
      rect: { left: c.rect.left, top: c.rect.top, width: c.rect.width, height: c.rect.height },
    }));

    // 1. Pairwise overlap between visible interactive controls (excluding ancestor-descendant pairs)
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i], b = controls[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
        const oy = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
        if (ox > 6 && oy > 6) {
          findings.push({
            kind: 'OVERLAP_INTERACTIVE',
            a: { label: a.label, role: a.role, tid: a.tid, disabled: a.disabled, rect: a.rect },
            b: { label: b.label, role: b.role, tid: b.tid, disabled: b.disabled, rect: b.rect },
            overlap: { ox, oy, area: ox * oy },
          });
        }
      }
    }

    // 2. Hit-test obstruction: center of every visible enabled control must resolve to itself or a descendant/ancestor
    for (const c of controls) {
      if (c.disabled || c.rect.width < 12 || c.rect.height < 12) continue;
      const cx = c.rect.left + c.rect.width / 2;
      const cy = c.rect.top + c.rect.height / 2;
      const top = document.elementFromPoint(cx, cy);
      if (top && !c.el.contains(top) && !top.contains(c.el)) {
        const topRect = top.getBoundingClientRect();
        findings.push({
          kind: 'OBSTRUCTED_CONTROL',
          control: { label: c.label, role: c.role, tid: c.tid, rect: c.rect },
          blocker: {
            tag: top.tagName.toLowerCase(),
            role: top.getAttribute('role') || '',
            tid: top.getAttribute('data-testid') || '',
            label: labelOf(top),
            rect: { left: Math.round(topRect.left), top: Math.round(topRect.top), right: Math.round(topRect.right), bottom: Math.round(topRect.bottom) },
          },
        });
      }
    }

    // 3. Visible text overlapping unrelated interactive controls
    const textEls = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent || !node.textContent.trim()) continue;
      const parent = node.parentElement;
      if (!parent || isHidden(parent)) continue;
      if (parent.closest('iframe, script, style, svg')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width < 3 || r.height < 3) continue;
      const pr = visibleRect(parent);
      if (!pr) continue;
      const left = Math.max(r.left, pr.left), top = Math.max(r.top, pr.top);
      const right = Math.min(r.right, pr.right), bottom = Math.min(r.bottom, pr.bottom);
      if (right - left < 3 || bottom - top < 3) continue;
      textEls.push({
        el: parent,
        text: node.textContent.trim().slice(0, 60),
        rect: { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom), width: Math.round(right - left), height: Math.round(bottom - top) },
      });
    }
    for (const t of textEls) {
      for (const c of controls) {
        if (c.el.contains(t.el) || t.el.contains(c.el)) continue;
        const ox = Math.min(t.rect.right, c.rect.right) - Math.max(t.rect.left, c.rect.left);
        const oy = Math.min(t.rect.bottom, c.rect.bottom) - Math.max(t.rect.top, c.rect.top);
        if (ox > 8 && oy > 8) {
          findings.push({
            kind: 'OVERLAP_TEXT_CONTROL',
            text: { text: t.text, rect: t.rect },
            control: { label: c.label, role: c.role, rect: c.rect },
            overlap: { ox, oy, area: ox * oy },
          });
        }
      }
    }

    // 4. Horizontal clipping outside viewport (excluding horizontal ScrollViews)
    for (const c of controls) {
      if (c.rect.raw.left < -4 || c.rect.raw.right > vw + 4) {
        let inHorizScroll = false;
        for (let p = c.el.parentElement; p && p.nodeType === 1; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (/(scroll|auto)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 4) { inHorizScroll = true; break; }
        }
        if (!inHorizScroll) {
          findings.push({ kind: 'CLIPPED_X', control: { label: c.label, role: c.role, raw: c.rect.raw, vw } });
        }
      }
    }

    // 5. Map iframe rect + unobstructed map height sampling
    const mapFrames = [...document.querySelectorAll('iframe[data-wind-map]')].filter(f => !isHidden(f)).map(f => {
      const r = f.getBoundingClientRect();
      let visibleRows = 0, totalRows = 0, firstVisY = null, lastVisY = null;
      const sampleX = Math.max(8, Math.min(vw - 8, Math.round(r.left + r.width / 2)));
      for (let y = Math.max(4, Math.round(r.top + 8)); y < Math.min(vh - 4, Math.round(r.bottom - 8)); y += 12) {
        totalRows++;
        const hit = document.elementFromPoint(sampleX, y);
        if (hit === f || (hit && f.contains(hit))) {
          visibleRows++;
          if (firstVisY === null) firstVisY = y;
          lastVisY = y;
        }
      }
      const unobstructedPx = firstVisY !== null && lastVisY !== null ? (lastVisY - firstVisY + 12) : 0;
      const fullScreen = r.width >= vw - 4 && r.height >= vh - 80;
      const unobstructedPct = totalRows ? Math.round((visibleRows / totalRows) * 100) : 0;
      let canvasReady = false;
      try {
        const doc = f.contentDocument;
        const canvas = doc?.querySelector('canvas');
        if (canvas) {
          const cr = canvas.getBoundingClientRect();
          canvasReady = cr.width > 10 && cr.height > 10;
        }
      } catch { /* cross-origin iframe fallback */ }
      return {
        left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom),
        width: Math.round(r.width), height: Math.round(r.height),
        fullScreen, unobstructedPx, unobstructedPct, firstVisY, lastVisY, canvasReady,
      };
    });

    return {
      vw, vh,
      controlCount: controls.length,
      disabledControls,
      findings,
      mapFrames,
      outerControls: controls.map(c => ({ label: c.label, role: c.role, rect: c.rect })),
    };
  });

  // 6. Cross-frame map chrome overlap (#tilt, #recenter, .stop-label vs outer RN controls)
  // Note: when a portrait sheet is intentionally expanded (expectMapOpen === true), the sheet sits over the dimmed map
  // covering stop labels on purpose, so only check stop-label collisions when the map is in peek/pin state!
  if (checkMapChrome && !expectMapOpen) {
    for (const frame of page.frames().filter(f => f.url().includes('/map.html'))) {
      const frameEl = await frame.frameElement().catch(() => null);
      if (!frameEl || !(await frameEl.isVisible())) continue;
      const fBox = await frameEl.boundingBox().catch(() => null);
      if (!fBox || fBox.width < 10 || fBox.height < 10) continue;
      const mapItems = await frame.evaluate(() => {
        const items = [];
        for (const sel of ['#pin', '#tilt', '#recenter', '.stop-label', '.maplibregl-ctrl-attrib-button', '.maplibregl-ctrl-attrib-inner']) {
          for (const el of document.querySelectorAll(sel)) {
            const s = getComputedStyle(el);
            if (el.hidden || s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            items.push({ sel, text: (el.textContent || el.getAttribute('aria-label') || '').trim(), left: r.left, top: r.top, right: r.right, bottom: r.bottom });
          }
        }
        return items;
      }).catch(() => []);
      const pin = mapItems.find(i => i.sel === '#pin');
      const credits = mapItems.find(i => i.sel === '.maplibregl-ctrl-attrib-inner');
      if (pin && credits && pin.left < credits.right && pin.right > credits.left && pin.top < credits.bottom && pin.bottom > credits.top) {
        report.findings.push({ kind: 'MAP_CHROME_OVERLAP', pin, credits });
      }
      for (const mi of mapItems) {
        const mr = { left: fBox.x + mi.left, top: fBox.y + mi.top, right: fBox.x + mi.right, bottom: fBox.y + mi.bottom };
        for (const oc of report.outerControls) {
          const ox = Math.min(mr.right, oc.rect.right) - Math.max(mr.left, oc.rect.left);
          const oy = Math.min(mr.bottom, oc.rect.bottom) - Math.max(mr.top, oc.rect.top);
          if (ox > 6 && oy > 6) {
            report.findings.push({
              kind: 'MAP_CHROME_OVERLAP',
              mapItem: { sel: mi.sel, text: mi.text, rect: mr },
              outerControl: { label: oc.label, role: oc.role, rect: oc.rect },
              overlap: { ox: Math.round(ox), oy: Math.round(oy) },
            });
          }
        }
      }
    }
  }

  // 7. Minimum visible map area check for closed/peek map screens
  if (minMapPct !== null) {
    const primaryMap = report.mapFrames.find(m => m.fullScreen) ?? report.mapFrames[0];
    if (!primaryMap || primaryMap.unobstructedPct < minMapPct) {
      report.findings.push({
        kind: 'MAP_CRUSHED',
        requiredPct: minMapPct,
        actual: primaryMap ?? null,
      });
    }
  }

  // 8. Opt-in: whole lines and uncovered stop labels (V7, the 711px captain screens)
  if (checkReading) {
    const sample = await measureReading(page, checkReading);
    report.reading = { lines: sample.lines.length, labels: sample.labels.length };
    report.findings.push(...readingFindings(sample, checkReading));
  }

  const key = `${lang}-${stage}`.replace(/[^a-z0-9_-]/gi, '_');
  if (outDir && (alwaysShot || (saveShot && report.findings.length > 0))) {
    await page.screenshot({ path: join(outDir, 'shots', `${key}.png`) }).catch(() => {});
  }
  return {
    stage, lang,
    ...(checkReading && { reading: report.reading }),
    controlCount: report.controlCount,
    disabledControls: report.disabledControls,
    findings: report.findings,
    mapFrames: report.mapFrames,
  };
}
