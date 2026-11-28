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

The shared page uses Readex Pro Semibold for stop names and the ETA, at 12px/21px. The 6px gap above each marker
stays fixed, and route framing reserves room for the taller chip. Expo copies the font from `public/vendor/readex-pro-v1/`
into the web export, and the Wind server serves the same versioned URL to the Android WebView. The versioned URL uses the
server's one-week immutable cache; the browser asks for the face only when a label uses it, and system fonts remain
available during a slow or failed download. Map readiness depends on the basemap.

The WOFF2 file (17,200 bytes) is built from `assets/fonts/ReadexPro-SemiBold.ttf` with FontTools 4.63.0, without
hinting, keeping the source font's characters within:

    pyftsubset assets/fonts/ReadexPro-SemiBold.ttf --flavor=woff2 --no-hinting --desubroutinize \
      --unicodes=U+0020-007E,U+00A0,U+00AB,U+00B0,U+00B7,U+00BB,U+060C,U+061B,U+061F,U+0621-063A,U+0640-0655,U+0660-066C,U+0670-0671,U+067E,U+0686,U+0698,U+06A4,U+06A9,U+06AF,U+06CC,U+06F0-06F9,U+200C-200F,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+202A-202E,U+2066-2069,U+2212

The default shaping features (Arabic joining forms, ligatures, mark positioning) and the license are retained. Any other
character in a user-written place name falls back to the system font.

Budget: two faces put a first labelled route over the 330,000-byte cold budget, which the gate measured only on the
label-free browse map. A review then found that the gate also missed MapLibre's right-to-left plugin, fetched by its
worker. The gate now measures a labelled Arabic route including that plugin and checks that the face really downloads.

Verification: the focused Node suites run on the PC; the labelled-route byte count is the sandbox gate's
`labelled cold route wire weight` line. Desktop Chromium rendering checks (label offsets in both languages, fallback with
the font aborted or answered 404) were made on the earlier two-face revision; the final subset is checked from the new
screen captures.

Lead acceptance on the deployed web export and SM-A5360 WebView should check the Arabic dots under final ي, Arabic and
English ellipsis with long stop names, both ETA directions, and the marker gap beside the sheet in landscape. Check a
cold open and warm reopen on the phone, plus a font-only failure with tiles available.
