import assert from 'node:assert/strict';

// A loaded iframe can still be visually and interactively dead when a web navigation layer paints above it.
// Inspect the actual element and its ancestors in Playwright's page context.
function visibleMapFrame() {
  return [...document.querySelectorAll('iframe')].find(candidate => {
    if (!candidate.src.includes('/map.html')) return false;
    const rect = candidate.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    for (let node = candidate; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (Number(style.opacity) === 0 || node.getAttribute('aria-hidden') === 'true') return false;
    }
    return true;
  });
}

function inspectMapStrip(iframe) {
  const rect = iframe.getBoundingClientRect();
  const describe = node => {
    if (!(node instanceof Element)) return null;
    const style = getComputedStyle(node), box = node.getBoundingClientRect();
    return {
      tag: node.tagName,
      topClass: node.getAttribute('class'),
      topBg: style.backgroundColor,
      topPe: style.pointerEvents,
      topZ: style.zIndex,
      topTestId: node.getAttribute('data-testid') || node.getAttribute('testID'),
      topRect: { x: Math.round(box.x * 10) / 10, y: Math.round(box.y * 10) / 10, width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10 },
    };
  };
  const samples = [];
  for (const yRatio of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) for (const xRatio of [0.2, 0.5, 0.8]) {
    const x = rect.left + rect.width * xRatio, y = rect.top + rect.height * yRatio;
    const stack = document.elementsFromPoint(x, y);
    const iframeIndex = stack.indexOf(iframe);
    const top = describe(stack[0]);
    samples.push({ x, y, top: top?.tag ?? null, iframeIndex, ...(iframeIndex > 0 && top ? top : {}),
      ...(iframeIndex > 0 ? { chain: stack.slice(0, Math.min(3, iframeIndex)).map(describe) } : {}) });
  }
  return { open: samples.some(sample => sample.iframeIndex === 0), samples, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
}

export async function assertVisibleMapNotOccluded(page, where) {
  const frame = await page.evaluateHandle(visibleMapFrame);
  try {
    if (!frame.asElement()) return;
    const result = await frame.evaluate(inspectMapStrip);
    assert.ok(result.open, `${where}: visible map iframe is occluded or touch-blocked at every open map sample (${JSON.stringify(result)})`);
  } finally {
    await frame.dispose();
  }
}

// Playwright serializes this predicate into the real map iframe. An empty
// vector tile can be "loaded" while showing only the background.
export function renderedBasemap() {
  const map = window.windMap;
  if (window.windBaseTile !== true || window.windTileFailed !== false) return false;
  if (!map?.areTilesLoaded()) return false;
  const needsRoad = map.getZoom() >= 12;
  return map.queryRenderedFeatures().some(feature => feature.source === 'openmaptiles'
    && (!needsRoad || feature.sourceLayer === 'transportation'));
}

export const ARABIC_INDIC_SEVEN = '\u0667';
export const MISSING_GLYPH_FALLBACK_PROBE = ['\uFE8E', '\uFEFB', ARABIC_INDIC_SEVEN, '5'];

// Block the presentation-forms request while preserving both digit ranges.
// Test the actual renderer so a fallback that merely swallows a 404 fails.
export async function checkMissingGlyphRange(missingRange, base, pickup) {
  let blockedRanges = 0;
  await missingRange.route('**/tiles/fonts/*/65024-65279.pbf', route => {
    blockedRanges++;
    return route.fulfill({ status: 404 });
  });
  await missingRange.goto(`${base}/map/v1/map.html#${encodeURIComponent(JSON.stringify({ mode: 'browse', language: 'ar', center: pickup }))}`);
  await missingRange.waitForFunction(renderedBasemap);
  await missingRange.waitForFunction(() => window.windMap.loaded() && window.windMap.queryRenderedFeatures().some(feature => {
    if (feature.source !== 'openmaptiles' || feature.layer.type !== 'symbol') return false;
    const properties = feature.properties;
    return /[\u0621-\u064a]/.test(properties['name:ar'] ?? properties.name);
  }));
  const fallback = await missingRange.evaluate(async label => {
    const stack = 'Noto Sans Regular';
    const glyphs = await window.windMap.style.glyphManager.getGlyphs({ [stack]: { default: label } });
    return label.map(id => {
      const glyph = glyphs[stack].default[id];
      return { visible: !!glyph?.bitmap.data.some(Boolean), local: !!glyph?.metrics.isDoubleResolution };
    });
  }, MISSING_GLYPH_FALLBACK_PROBE);
  assert.ok(blockedRanges > 0, 'presentation forms must exercise the failed request');
  assert.ok(fallback.every(glyph => glyph.visible), 'missing range cannot blank a mixed label');
  assert.deepEqual(fallback.map(glyph => glyph.local), [true, true, false, false]);
  await missingRange.context().close();
}
