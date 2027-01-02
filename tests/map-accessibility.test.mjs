import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const boundary = readFileSync(new URL('../src/map-provider-boundary.tsx', import.meta.url), 'utf8');
const scene = readFileSync(new URL('../src/scene-map.tsx', import.meta.url), 'utf8');

assert.match(boundary, /c\.mapLoadFailed/);
assert.match(boundary, /accessible accessibilityRole="alert" accessibilityLiveRegion="polite"/,
  'the exhausted pin-provider failure is announced as a live alert');
assert.match(boundary, /<Pressable[^>]*accessibilityLabel=\{aloud\(c\.retry\)\}/,
  'the provider Retry control keeps its localized action name');
assert.match(boundary, /<Text accessible[\s\S]*>\s*\{c\.mapLoadFailed\}\s*<\/Text>/,
  'the provider fallback keeps the localized failure visible beside Retry');

assert.match(scene, /function renderLoadingOverlay\([^)]*\)\s*\{[\s\S]*?accessibilityRole="progressbar" accessibilityLiveRegion="polite" accessibilityLabel=\{label\}/,
  'the map loading overlay announces its provided label');
assert.match(scene, /<ActivityIndicator[^>]*accessibilityElementsHidden[^>]*importantForAccessibility="no-hide-descendants"[^>]*aria-hidden/,
  'the loading spinner remains decorative');
assert.match(scene, /drawn !== run && renderLoadingOverlay\(ground, palette\.forest, aloud\(c\.loadingState\), styles\)/,
  'SceneMapView passes the localized loading state to renderLoadingOverlay');

// Exercise the map host at a small portrait size as a user moves a stop near the sheet.
const host = readFileSync(new URL('../public/map.html', import.meta.url), 'utf8');
const layout = host.slice(host.indexOf('function layLabels()'), host.indexOf("map.on('move', () => { if (state.mode === 'route') layLabels()"));
const label = { offsetHeight: 30, offsetWidth: 120, style: { setProperty() {} } };
let below, y = 200;
const marker = { querySelector: () => label, classList: { toggle: (_, value) => { below = value; } } };
const insets = { top: 60, bottom: 254 };
const place = runInNewContext(`${layout}; layLabels`, {
  startMarker: null, endMarker: { getElement: () => marker }, rail: null, validPoint: Boolean,
  state: { pickup: { latitude: 32 }, dropoff: { latitude: 31 }, insets },
  mapEl: { clientHeight: 568, clientWidth: 320 }, config: { language: 'ar' },
  map: { project: () => ({ x: 160, y }) },
});
place();
assert.equal(below, true, 'a southern stop normally shows its name below the pin');
y = 285;
place();
assert.equal(below, false, 'a name that would cross the sheet moves above its pin');
assert.equal(label.style.visibility, '');
insets.top = 240;
place();
assert.equal(label.style.visibility, 'hidden', 'no room on either side of the marker');
insets.bottom = 120;
place();
assert.equal(label.style.visibility, '', 'the label reappears as soon as it fits');
assert.equal(below, true);


// Two nearby markers must be laid out together. With 200% type, the two
// default 'above' positions overlap vertically by 24px even at identical latitude.
{
  const mk = (height, width) => {
    const label = { hidden: false, offsetHeight: height, offsetWidth: width, style: { setProperty() {} } };
    const row = { below: false, label };
    row.getElement = () => ({ querySelector: () => label, classList: { toggle: (_, value) => { row.below = value; } } });
    return row;
  };
  for (const language of ['ar', 'en']) {
    const start = mk(52, 120), end = mk(52, 160);
    const st = { pickup: { latitude: 31.5, longitude: 35 }, dropoff: { latitude: 31.5, longitude: 35.002 }, insets: { top: 40, bottom: 40 }, eta: '8' };
    let projectedY = 190;
    const layoutStops = runInNewContext(`${layout}; layLabels`, {
      startMarker: start, endMarker: end, state: st, rail: null, validPoint: Boolean, config: { language },
      mapEl: { clientWidth: 320, clientHeight: 400 }, map: { project: ([lon]) => ({ x: Math.round(100 + (lon - 35) * 5000), y: projectedY }) },
    });
    layoutStops();
    assert.notEqual(start.below, end.below, 'nearby aligned stop names occupy different sides');
    assert.equal(start.label.style.visibility, ''); assert.equal(end.label.style.visibility, '');
    // A short strip where only below fits at both stops. Keep the ETA, not an overlapping name.
    projectedY = 90; st.insets.top = 86; st.insets.bottom = 232;
    layoutStops();
    assert.equal(start.label.style.visibility, 'hidden'); assert.equal(end.label.style.visibility, '');
    st.driver = { latitude: 32 }; st.focus = 'pickup';
    layoutStops();
    assert.equal(start.label.style.visibility, ''); assert.equal(end.label.style.visibility, 'hidden');
    // Physically separated names both reappear without replacing either marker.
    st.pickup.longitude = 34.995; st.dropoff.longitude = 35.032; layoutStops();
    assert.equal(start.label.style.visibility, ''); assert.equal(end.label.style.visibility, '');
  }
}

// The two-label solver must not trade a stop-name collision for a rail/sheet collision.
// In a short side-sheet layout only the above positions can fit their full widths.
for (const language of ['ar', 'en']) {
  const left = language === 'ar' ? 340 : 0, right = 340 - left;
  const mk = () => {
    const row = { below: false, nudge: 0 };
    row.label = { offsetHeight: 52, offsetWidth: 230, style: { setProperty: (_, v) => { row.nudge = Number.parseFloat(v); } } };
    row.getElement = () => ({ querySelector: () => row.label, classList: { toggle: (_, v) => { row.below = v; } } });
    return row;
  };
  const start = mk(), end = mk(), state = { pickup: { latitude: 31.5 }, dropoff: { latitude: 31.5 }, eta: '8', insets: { top: 40, bottom: 0, left, right } };
  let x = left + 140, y = 272;
  const railLeft = language === 'ar' ? left + 12 : 620 - right - 60;
  const rail = { getBoundingClientRect: () => ({ left: railLeft, right: railLeft + 48, top: 282, bottom: 378, width: 48, height: 96 }) };
  const placeStops = runInNewContext(`${layout}; layLabels`, {
    startMarker: start, endMarker: end, state, rail, validPoint: Boolean,
    mapEl: { clientWidth: 620, clientHeight: 390 }, config: { language },
    map: { project: () => ({ x, y }) },
  });
  placeStops();
  assert.equal(start.label.style.visibility, 'hidden', 'no valid non-overlapping slot: yield the pickup name');
  assert.equal(end.label.style.visibility, '', 'preserve the destination ETA');
  assert.equal(end.below, false, 'ETA must remain above the rail');
  const center = x + end.nudge;
  assert.ok(center - 115 >= left + 8 && center + 115 <= 620 - right - 8, 'ETA stays wholly in the free map strip');
  state.driver = { latitude: 32 }; state.focus = 'pickup';
  placeStops();
  assert.equal(start.label.style.visibility, '', 'pickup ETA gets priority when approaching pickup');
  assert.equal(start.below, false);
  assert.equal(end.label.style.visibility, 'hidden');
  x = left - 21;
  placeStops();
  assert.equal(start.label.style.visibility, 'hidden', 'markers behind the sheet or off the usable strip do not drag labels back into view');
  assert.equal(end.label.style.visibility, 'hidden');
}
console.log('Map accessibility and label placement contracts passed');
