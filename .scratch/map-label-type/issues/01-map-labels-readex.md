# Map stop labels use the system font

Status: resolved

`public/map.html` draws the pickup, dropoff and ETA labels in `system-ui` at 12px/18px. The app's screens use Readex Pro
with line height at least 1.7x (`.agents/skills/wind-design/SKILL.md`). `origin/master` has the same label styles, so
the redesign (PR #125) did not change them. `tests/type-face.test.mjs` reads `src/` only.

## To do

- Serve the two Readex Pro faces the labels need to the map page (same origin; the CSP already allows `font-src 'self'`),
  for the web build and the Android WebView, and check the offline and cold-load budgets in `scripts/check-scenarios.mjs`.
- Set the labels to Readex Pro with line height 1.7x and check the label offsets against the markers in Arabic and English.
- Extend `tests/type-face.test.mjs` to read the map page's styles.

## Implementation and verification

The shared page uses Readex Pro Semibold for stop names and Bold for ETA, at 12px/21px. The 6px gap above each marker
stays fixed, and route framing reserves room for the taller chip. Expo copies the fonts from `public/vendor/readex-pro-v1/`
into the web export, and the Wind server serves the same versioned URLs to the Android WebView.

The WOFF2 files come from the matching TTFs in `assets/fonts` using FontTools 4.63.0. Semibold keeps the full character map.
Bold keeps printable ASCII, nonbreaking space, the Arabic block, general punctuation and the minus sign
(`U+0020-007E,U+00A0,U+0600-06FF,U+2000-206F,U+2212`), with the shaping features and license retained.
The versioned URLs use the server's one-week immutable cache. The browser requests the faces only as the labels use
them. System fonts remain available during a slow or failed download, and map readiness depends on the basemap.

The HTML adds 132 Brotli payload bytes. A cold route rendering both faces adds another 57,788 WOFF2 payload bytes
(38,916 Semibold and 18,872 Bold), before headers. Browse and pin modes incur zero font requests. The browse gate's
330,000-byte cold ceiling and zero-byte warm target remain in place. The computed browse payload is 275,444 bytes,
or 308,439 bytes if MapLibre requests its lazy RTL plugin. A route using both faces has a computed 333,232-byte
payload before the lazy RTL plugin and HTTP headers.

Focused Node suites passed, including the served font bytes and cache headers. In desktop Chromium, the browse
map fetched no fonts, Arabic route labels rendered with both custom faces, and the chips kept their 6px gap and
horizontal centering in both languages. With font requests aborted or answered with HTTP 404, fallback text rendered
and the basemap still reported ready.

Lead acceptance on the deployed web export and SM-A5360 WebView should check the Arabic dots under final ي, Arabic and
English ellipsis with long stop names, both ETA directions, and the marker gap beside the sheet in landscape. Check a
cold open and warm reopen on the phone, plus a font-only failure with tiles available.
