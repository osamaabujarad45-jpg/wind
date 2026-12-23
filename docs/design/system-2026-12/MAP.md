# The map contract

Boards: **MapContract**, **MapPin**, **MapSheet** (page "Map behaviour").

## 1. Why the map felt bad — evidence from the code (before 1.1.14 and the map-contract branch)

| # | What the person feels | Cause | Where |
| --- | --- | --- | --- |
| M1 | While dragging to choose a spot, the streets jump under the finger; after letting go the pin "slides" | The pin panel changed height on every drag: a spinner while moving, then a two-line `h1` address, a caption, a coordinates line, a landmark field and a Move button. That height was the map's bottom inset; `map.html` applied it with `map.setPadding()` immediately, during the gesture, so the visible centre moved and MapLibre re-reported a new centre, which re-geocoded and changed the panel height again | `src/app/book.tsx` pin step (`onLayout={e => setPinPanel(…)}`, `insets={{ bottom: pinPanel + keyboardInset }}`); `public/map.html` `window.wind` (`if (refit_ && free()) { map.setPadding(freePadding()); … }`) |
| M2 | Touching the booking sheet makes the map zoom out and back | `MapSheet` called `onInset(expanded)` in `onPanResponderGrant` and again on release; `book.tsx` passed that as the map's bottom inset, so `map.html` re-framed the route for an 86% sheet, then for the peek, on every touch | `src/map-sheet.tsx` (uncommitted `onInset`), `book.tsx` `onInset={setSheetInset}` |
| M3 | "A slide covers the map when I choose a location" | The pin panel could grow to 66% of the screen (`maxHeight: height * 0.66`) on the one step whose job is to see the map | `book.tsx` pin panel |
| M4 | On the web, moving the cursor over the map shows "Use ctrl + scroll to zoom" and one-finger drags do nothing | `gestureHandling: 'cooperative'` on the Google web route map | `src/google-map.web.tsx` `RouteMap` |
| M5 | A dark pill sits in the middle of the home map | "Use my current location" was a centred pill until a fix existed | `src/app/(customer)/index.tsx` |
| M6 | Grey flashes between Home, Book, Order and Jobs | Each screen boots its own MapLibre page | FLOWS §1 D7; `SceneMap` per screen |

## 2. The contract (four rules)

1. **Padding is the resting peek.** The map's bottom padding is the sheet's height at rest in its peek detent. On Home the shared Android map also extends beneath the tabs, so it adds the measured height below the tab scene. It is never the live drag position and never the full detent. Landscape side sheets use start/end padding instead.
2. **Nothing moves under a finger.** While a gesture is on the map, padding changes wait (`padLater`) and are applied with a 240 ms ease when the gesture ends. A route the user has moved is not refitted until Recenter.
3. **Full-screen pin with constant clearance.** No opaque bottom or side slide covers the map while choosing a pin. Resolved address and Search sit in a fixed-height floating top pill (`PIN_ADDRESS` / `PIN_SHEET_ADDRESS` × scale) so every pin state (resolved, moving, resolving, slow, outside, map failed, location error) keeps one height, while Confirm floats directly over the map with fixed unmeasured clearance (`PIN_FLOAT` / `PIN_SHEET_FLOAT`, plus one fixed `PIN_ASK` row in the parcel step, where the Ask Wind pill stands under Confirm) and recedes with map controls during drag. Only the OS text size changes those heights.
4. **The camera has one owner.** Priority: the user's finger, then a search or locate result, then follow (live car), then fit (route). A gesture keeps the camera until Recenter or a new step.

Gestures: one-finger drag, pinch and wheel always work (`greedy`); rotate and tilt are off; a tap in pin mode moves the pin there; a tap on a place opens Place details without moving the map; the cursor is `grab`/`grabbing`; every overlay is `pointerEvents="box-none"` outside its own hit area.

Detents (`MapSheet`): **peek** = grip + header + footer, never more than `PEEK_MAX` (45%) of the window — past that the header scrolls (`scrollHeader`); **full** = `FULL_RATIO` (92%), capped below `topClearance` so expanded sheets never cover top map bars. At full, the map is dimmed 18%, portrait floating map controls recede so they never collide with the sheet, and a tap on the dim collapses the sheet.

Map credits use MapLibre’s own information button with a 44 × 44 touch target. On pin screens it sits just below the address at the right, clear of Confirm. Elsewhere it sits at the bottom right below Recenter. Opening the credits puts the source links below the top controls inside the visible map. Opening or closing credits keeps the same camera and pin.

### Two asset rules (16 December, from device QA; gaps V6)

5. **Labels speak the UI language at every zoom.** In the Arabic UI a place label is its Arabic name or no label; a Latin label ("RESHIT", "OZ TSION") is a bug. Today `labelField` in `public/map.html` coalesces `name:ar` → `name:en` → `name:latin` → a Hebrew-filtered local name, so any town the tiles carry without `name:ar` falls back to Latin. The English UI keeps `name:en` → `name:latin`.
6. **Every icon the style references loads.** A sprite image the style asks for that is missing (`office`, `sports_centre`, `gate`) is logged as `addImage` failures on every load and ships a hole in the map. Ship the full sprite, or register a `styleimagemissing` resolver (none exists in `map.html` today).

**Vehicles** (23 December). The captain's marker is the vehicle they drive (car, van, truck or motorcycle), a rendered 3D object 68 px wide that turns through 36 drawn headings as it moves. A bicycle, an unknown vehicle or a sheet that has not arrived keeps the drawn arrow, and a captain with no heading keeps the dot: the map never shows a direction it does not know. Nearby cars are limestone, never clay, so your own captain is the only clay car on the map. An old fix fades to 45% as before. The sheets are `public/art/turn-*.webp`, made by `scripts/art/render.mjs --turn`.

## 3. Pin states (full-screen Uber-style floating pin)

| State | Pin | Top floating pill — line 1 (`label`, 1 line) | Top floating pill — line 2 (`caption`, 1 line) | Bottom floating control |
| --- | --- | --- | --- | --- |
| Resolved | rests | place name, or the saved landmark | category · hours · phone, or the street | Floating Confirm pickup / Confirm destination pill (no bottom sheet) |
| Moving | lifts 14 px, scales 1.04× (suppressed under reduced motion) | skeleton 62% × 16 | skeleton 38% × 11 | Confirm and map controls fade out (`opacity: 0`, `pointerEvents: 'none'`) so 100% of the map is open |
| Resolving (100 ms after drop until the answer) | rests | the town ("Tulkarm"), replaced by the place name when it arrives | empty | enabled: the point is the pickup, the words follow |
| Locating (locate pressed) | rests | skeleton | skeleton | disabled |
| Outside the area | rests | `pinOutsideArea` as a two-line label | — | Confirm disabled; Search icon in top pill |
| Map failed | hidden | stop title (`Set pickup` / `Set destination`); top Search icon hidden | — | Floating card with `pinUnavailable` + primary Search button (shown once) |
| Location error | rests | as above | as above | Confirm stays; the error floats under the top pill with Open settings on native when it helps |

Search sits as a trailing icon button inside the top floating pill (hidden when `mapFailed`, where the bottom card owns Search so it is shown once). Phone and website quick actions for a resolved place live in the end-corner floating control stack (receding during drag) so the address column keeps full width at 320 dp. Nothing in the top pill or bottom clearance changes height between states.

When the pin settles inside coverage, `<PostcodeLine>` (`src/postcode-line.tsx`) tucks as a compact pill directly beneath the top address pill (outside the measured top inset, receding during drag, rendering nothing while loading or when unavailable so nothing shifts). The end-corner control stack also carries an optional aerial Photo toggle (`IconButton` with pressed state, off by default and remembered on the device) that renders GeoMOLG 2024 orthophoto tiles (`GET /api/map/aerial/{z}/{x}/{y}.jpg`, z 15–19) beneath roads and labels and falls back silently to the vector map if tiles fail.

Coordinates are read aloud (`pinCoordinatesSpoken` as the address block's accessibility label). Typed coordinates, map links and Plus Codes are entered in Search (GEO-03, `trip-search.tsx`, `sharedPoint` → `onMap`), which opens the pin at that point — no text field sits over the map. Zoom and locate keep 48 dp hit areas in a scrollable column between the address and Confirm. On short screens the column stays on the left, opposite map credits. Respect both landscape safe edges. Below 520 dp in height, put Ask Wind beside Confirm when 480 dp of safe width is available. Keep the applicable price on Confirm. Compare both area rates in the booking review. Never draw a circle to represent a town boundary or overlay base prices on the map. The first drag hint sits by the help action below Confirm. Omit it in short windows and at large text sizes. It leaves on drag, dismissal, opening credits or a location error. Limit location errors to the space above the pin or beside it in short landscape windows and put the native settings action on its own line. Opening map credits temporarily hides the notice.

The [Uber pickup flow](https://www.uber.com/us/en/ride/how-it-works/change-location/) offers search or direct map adjustment followed by confirmation. Both help users identify an entrance without a street address. Wind keeps these actions in its existing pin step without adding another screen or implying a circular service boundary.

## 4. Where each rule lives (1.1.14 + `feat/wind-map-contract-1203`)

| Rule | Where | Since |
| --- | --- | --- |
| 1. Padding is the resting peek | `src/map-sheet.tsx`: the closed sheet reports its peek only at rest and only when it grows or the sheet opens (DOT-R5); `book.tsx` trip step passes it as the map's bottom inset (`onPeek={setSheetPeek}`) | 1.1.14 |
| 2. Nothing moves under a finger | `public/map.html`: `gesture` is set by a user `movestart` and cleared on `moveend`. `window.wind` applies new free-mode padding with `padTo()` (240 ms ease-out cubic `easeTo`), or sets `padLater` when a gesture or camera move is running; `moveend` then eases to `freePadding()` if the map's padding differs, which also finishes an ease a finger interrupted. An untouched pin or a new centre jumps with its padding. `#pin` and `#pin-base` move with the same 240 ms curve; reduced motion jumps. | branch |
| 3. Full-screen pin with constant clearance | `src/app/book.tsx` & `src/pin-sheet.tsx`: no opaque bottom or landscape side slide. Bottom clearance is unmeasured `pinFloat = Math.round(PIN_FLOAT + PIN_FLOAT_GROWTH × (scale − 1)) + safe.bottom` (`PIN_FLOAT = 76`, `PIN_FLOAT_GROWTH = 18`; same in `pin-sheet.tsx` via `PIN_SHEET_FLOAT`). Map insets use `pinTopHeight`, `pinFloat` (`pinClear` = + `PIN_ASK` 52 for a parcel outside short landscape) and the horizontal safe edges. The floating top pill locks its address `ScrollView` to fixed height `PIN_ADDRESS` (`54` × scale in `book.tsx`, `PIN_SHEET_ADDRESS = 48` × scale in `pin-sheet.tsx`), holding 1-line name + 1-line caption, skeletons while moving/locating, or 2-line outside-area notice. Search lives in the top pill (or once in the bottom card on `mapFailed`); mapped-place phone/website sit in the end-corner control stack (`styles.locate`). While dragging (`pinMoving` / `positioning === 'gesture'`), floating controls and Confirm fade out (`opacity: 0`, `pointerEvents: 'none'`) without altering map insets. Location error floats under the top pill (`styles.pinNotice`), with Open settings on native when it helps. | 1.1.14+ |
| 4. One camera owner | `map.html`: a drag or pinch sets `pinDragged` in pin mode and `moved` in route mode (Recenter appears); search/locate send a new `center`; follow and fit only run when nothing above them holds the camera | 1.1.14 + branch |
| Web gestures | `src/google-map.web.tsx`: both Google maps use `gestureHandling: 'greedy'` | branch |
| 5. Labels speak the UI language | `public/map.html` `labelField` (line ~174) and the `text-field` loop in `restyle()` (line ~437); Arabic still coalesces `name:en`, `name:latin`, then the local name today; dropping them for place layers is the open V6 fix | open (V6) |
| 6. Every icon loads | `public/map.html` style sprite; no `styleimagemissing` handler yet | open (V6) |

The CSP `script-src` hash in `public/map.html` must match the inline module after any edit (`tests/map-security.test.mjs`):
```sh
node -e "const s=require('fs').readFileSync('public/map.html','utf8');const m=s.match(/<script type=\"module\">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g,'\n');console.log(require('crypto').createHash('sha256').update(m).digest('base64'))"
```

## 5. Still to do on map screens

| Screen | File | Work |
| --- | --- | --- |
| Home | `(customer)/index.tsx` | Add the tab bar height to the measured peek only when the shared map extends behind the tabs. Keep empty sheets collapsed. Hide the tilt button under an expanded portrait sheet without changing the pitch. Move Help out of the top row (Account › Help); top row is identity chip + Roads only (board P-Home). |
| Live order | `order/[id].tsx:770-792` | Already uses `onPeek`. Recenter button (44, end corner, above the sheet) appears only after a user gesture — `map.html` does this for MapLibre; check the Google native renderer does the same. |
| Captain Jobs | `driver/index.tsx:231-243` | `DriverMap bottom={peek}`; give the map the screen (board C-Offline/C-Online): no presence card, no diagnostics card, no background-location card above the jobs. See `SCREENS.md` C-Online inventory. |
| Pin sheet modal | `src/pin-sheet.tsx`, `src/place-suggestion.tsx` | Done: full-screen floating pin with no bottom slide (shared contract across Roads, Shop checkout, Merchant pin, Destination change, and Place suggestions). |
| One map host | `scene-map.tsx`, layouts | FLOWS D7: keep one `SceneMap` mounted under Home → Book → Order so steps never reboot MapLibre. Separate slice; measure on the A53 before and after. |

## 6. Tests

In `tests/booking-map-feedback.test.mjs` and `tests/map-host-3d.test.mjs`: no bottom or side slide covers the map while pinning, bottom clearance comes from unmeasured `PIN_FLOAT` / `PIN_SHEET_FLOAT`, the top pill locks its address `ScrollView` height to `PIN_ADDRESS` / `PIN_SHEET_ADDRESS`, phone/website actions stay out of the top address row so 320 dp screens keep full address width, `mapFailed` shows `pinUnavailable` and Search once, controls and Confirm recede during drag without changing insets, coordinates stay in the spoken label, and the error notice sits outside the measured top bar. The MAP-2 listeners run against a fake map: a programmatic move changes nothing, a gesture's `moveend` eases to the wanted padding in 240 ms, matching padding is left alone, reduced motion sets padding without an ease.

Manual, on the A53 and in Chrome:
1. Set on map: drag slowly for 5 s, release, repeat 10 times. The streets never move except under the finger; the pin never shifts after release.
2. Booking review: touch and drag the sheet up and down without letting it settle. The route never re-frames.
3. Web with a Google key: move the cursor over the map and scroll. No overlay; the wheel zooms.
4. Large text (200%): the pin panel is taller but the same in every state.
