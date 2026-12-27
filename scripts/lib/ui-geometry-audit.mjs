// Shared real-user DOM geometry, hit-test obstruction, cross-frame map-chrome overlap,
// and unobstructed map-visibility auditor for both Playwright cloud QA and physical Galaxy A53 CDP runs.
import assert from 'node:assert/strict';
import { join } from 'node:path';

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
      if (el.dataset.windQaScaled || ![...el.childNodes].some(node => node.nodeType === 3 && node.textContent?.trim())) continue;
      el.dataset.windQaScaled = '1';
      const computed = getComputedStyle(el);
      el.style.fontSize = `${parseFloat(computed.fontSize) * 2}px`;
      if (computed.lineHeight !== 'normal') el.style.lineHeight = `${parseFloat(computed.lineHeight) * 2}px`;
    }
  });
  await page.waitForTimeout(350);
}

/**
 * Lines of text and map labels a person cannot read whole. A line counts when part of it shows and
 * more than 4px of its height is cut off, or when something unrelated sits on it; a line scrolled
 * fully out of view does not. A map label counts as soon as anything outside the map covers it.
 */
export function readingFindings({ lines, labels }) {
  return [
    ...lines.flatMap(({ text, line, seen, covered }) => {
      const cut = Math.round((line.bottom - line.top) - Math.max(0, seen.bottom - seen.top));
      return seen.bottom - seen.top > 2 && seen.right - seen.left > 2 && (cut > 4 || covered.length)
        ? [{ kind: 'CUT_TEXT', text, line, cutPx: cut > 4 ? cut : 0, coveredBy: covered }] : [];
    }),
    ...labels.flatMap(({ text, rect, points, covered }) => covered.length
      ? [{ kind: 'MAP_LABEL_COVERED', text, rect, coveredPoints: `${covered.length}/${points}`, coveredBy: [...new Set(covered)] }] : []),
  ];
}

/** Read every visible line and stop label of the settled page. Boxes are CSS pixels of the outer page. */
export async function measureReading(page) {
  return page.evaluate(() => {
    const box = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const name = el => (el?.getAttribute?.('data-testid') || el?.getAttribute?.('aria-label') || el?.textContent || el?.tagName || 'nothing').trim().slice(0, 60);
    const lines = [], labels = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !el || el.closest('iframe, script, style, svg, [aria-hidden="true"], [inert]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || style.pointerEvents === 'none' || parseFloat(style.opacity) < 0.05) continue;
      const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      for (let p = el; p; p = p.parentElement) {
        const s = getComputedStyle(p), r = p.getBoundingClientRect();
        // The text's own box may be a little shorter than its glyph box; only an outer box cuts it.
        if (p !== el && /(hidden|scroll|auto|clip)/.test(s.overflowY)) { clip.top = Math.max(clip.top, r.top); clip.bottom = Math.min(clip.bottom, r.bottom); }
        if (/(hidden|scroll|auto|clip)/.test(s.overflowX)) { clip.left = Math.max(clip.left, r.left); clip.right = Math.min(clip.right, r.right); }
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width < 3 || line.height < 3) continue;
        const seen = { left: Math.max(line.left, clip.left), top: Math.max(line.top, clip.top), right: Math.min(line.right, clip.right), bottom: Math.min(line.bottom, clip.bottom) };
        const covered = [];
        if (seen.right - seen.left > 2 && seen.bottom - seen.top > 2) for (const at of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const hit = document.elementFromPoint(seen.left + (seen.right - seen.left) * at, (seen.top + seen.bottom) / 2);
          if (hit && !hit.contains(el) && !el.contains(hit)) covered.push(name(hit));
        }
        lines.push({ text: node.textContent.trim().slice(0, 60), line: box(line), seen, covered: [...new Set(covered)] });
      }
    }
    for (const frame of document.querySelectorAll('iframe[data-wind-map]')) {
      if (frame.closest('[aria-hidden="true"], [inert]')) continue;
      const at = frame.getBoundingClientRect();
      for (const el of frame.contentDocument?.querySelectorAll('.stop-label') ?? []) {
        const style = frame.contentWindow.getComputedStyle(el), r = el.getBoundingClientRect();
        if (el.hidden || style.display === 'none' || style.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
        const rect = { left: at.left + r.left, top: at.top + r.top, right: at.left + r.right, bottom: at.top + r.bottom };
        const covered = [];
        let points = 0;
        for (const across of [0.1, 0.5, 0.9]) for (const down of [0.2, 0.8]) {
          const x = rect.left + r.width * across, y = rect.top + r.height * down;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue; // outside the screen is not covered
          points++;
          const hit = document.elementFromPoint(x, y);
          if (hit !== frame) covered.push(name(hit));
        }
        labels.push({ text: el.textContent.trim(), rect, points, covered });
      }
    }
    return { lines, labels };
  });
}

/**
 * Audit the currently rendered page for real-user visual and interactive defects:
 * - OVERLAP_INTERACTIVE: two visible sibling interactive controls overlap (>6px both axes)
 * - OBSTRUCTED_CONTROL: center of a visible enabled control is hit-blocked by an unrelated element
 * - OVERLAP_TEXT_CONTROL: visible text node overlaps an unrelated interactive control
 * - MAP_CHROME_OVERLAP: MapLibre iframe chrome (#tilt, #recenter, .stop-label) overlaps an outer control
 * - CLIPPED_X: visible control clips outside horizontal viewport (excluding intentional horizontal scrollers)
 * - CUT_TEXT, MAP_LABEL_COVERED: only with checkReading, see readingFindings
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
  if (checkReading) report.findings.push(...readingFindings(await measureReading(page)));

  const key = `${lang}-${stage}`.replace(/[^a-z0-9_-]/gi, '_');
  if (outDir && (alwaysShot || (saveShot && report.findings.length > 0))) {
    await page.screenshot({ path: join(outDir, 'shots', `${key}.png`) }).catch(() => {});
  }
  return {
    stage, lang,
    controlCount: report.controlCount,
    disabledControls: report.disabledControls,
    findings: report.findings,
    mapFrames: report.mapFrames,
  };
}
