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
3. **Fixed-height pin panel with constant clearance (Wind 5).** The pin screen keeps the map unobstructed above one fixed, unmeasured bottom panel (`src/pin-layout.ts`: `ADDRESS` 54 × scale, `slot` `max(48, 28 × scale)`, `confirm` ≥ 52, plus safe area; inline side-by-side on short landscape phones) and one top `ControlStrip` plate. Every pin state (resolved, moving, resolving, slow, outside, map failed, location error) keeps that exact panel height so the map never jumps under a finger. Map controls (locate, zoom, aerial, mapped-place phone/website) live in a vertical `ControlStrip` above the panel and recede during drag. Only text size, viewport, and safe-area insets change the panel height.
4. **The camera has one owner.** Priority: the user's finger, then a search or locate result, then follow (live car), then fit (route). A gesture keeps the camera until Recenter or a new step.
   - On the Android and web baseline, focus the active leg automatically when the captain has a fresh fix on the remaining road. Keep north up and shift the car into the space opposite the next stretch of road, within the visible area above or beside the sheet. Reduce the shift as the stop approaches. The customer keeps the car and next stop in frame together.
   - Show the remaining line, active stop name, street names, both pins and checkpoint warnings. Hide unrelated POIs, the other stop name and the full trip trace during focus. Panning or zooming restores context until Recenter. Restore it too when the fix expires, the car leaves the route or the trip pauses. Keep the trip sheet, navigation, safety and contact actions in place.

Gestures: one-finger drag, pinch and wheel always work (`greedy`); rotate and tilt are off; a tap in pin mode moves the pin there; a tap on a place opens Place details without moving the map; the cursor is `grab`/`grabbing`; every overlay is `pointerEvents="box-none"` outside its own hit area.

Detents (`MapSheet`): **peek** = grip + header + footer, never more than `PEEK_MAX` (45%) of the window — past that the header scrolls (`scrollHeader`); **full** = `FULL_RATIO` (92%), capped below `topClearance` so expanded sheets never cover top map bars. On the order screen (`openHeaderScrolls`), opening the sheet scrolls the summary with the body as one while keeping notices pinned above it. A customer decision that peek would cut (an offer whose Accept sits below the peek budget, a reassigned higher-offer card, or a parcel captain at the sender's door) opens the sheet once; if the customer closes it afterwards, it stays closed, and map padding always stays at the resting peek. At full, the map is dimmed 24% (`sheetDepth.dim`), portrait floating map controls recede so they never collide with the sheet, and a tap on the dim collapses the sheet.

Map credits use MapLibre’s own information button with a 44 × 44 touch target. On pin screens it sits just below the address at the right, clear of Confirm. Elsewhere it sits at the bottom right below Recenter. Opening the credits puts the source links below the top controls inside the visible map. Opening or closing credits keeps the same camera and pin.

### Two asset rules (16 December, from device QA; gaps V6)

5. **Labels speak the UI language at every zoom (V6, G8).** In the Arabic UI a place label is `name:ar`, else a `name` with an Arabic letter and no Hebrew letter (`شارع 60`, `مطعم KFC`), else no label; never a Latin-only fallback ("RESHIT", "OZ TSION"). The English UI keeps `name:en` → `name:latin` → non-Hebrew `name`. A tapped place may open under its Latin name when it has no Arabic one.
6. **Every icon the style references loads (V6, implemented).** `public/map.html` registers a `styleimagemissing` resolver so missing style sprite icons never log unhandled `addImage` failures or leave holes on the map.

**Vehicles** (Wind 5). The captain's marker is the vehicle they drive (taxi-yellow `#FFC72C` for the active captain; muted grey/slate for nearby cars so your own captain is the only yellow car on the map). An old fix fades to 45% as before.

## 3. Pin states (Wind 5 fixed-height pin panel)

| State | Pin | Bottom panel — line 1 (`title`, 1 line) | Bottom panel — line 2 (`caption`, 1 line) | Primary action |
| --- | --- | --- | --- | --- |
| Resolved | rests | place name, or the saved landmark | category · hours · phone, or the street | Confirm pickup / Confirm destination |
| Moving | lifts 14 px, scales 1.04× (suppressed under reduced motion) | kit `Skeleton` 62% × 16 | kit `Skeleton` 38% × 11 | Confirm disabled; vertical `ControlStrip` fades out (`opacity: 0`, `pointerEvents: 'none'`) |
| Resolving (100 ms after drop until the answer) | rests | the town ("Tulkarm"), replaced by the place name when it arrives | empty | enabled: the point is the pickup, the words follow |
| Locating (locate pressed) | rests | kit `Skeleton` | kit `Skeleton` | disabled |
| Outside the area | rests | `pinOutsideArea` label | — | Confirm disabled; Search icon in top `ControlStrip` |
| Map failed | hidden | `pinUnavailable` expanded across address + slot height | — | Primary Search button (top Search icon hidden so Search is shown once) |
| Location error | rests | as above | as above | Confirm stays; `PinLocationNotice` floats between top plate and bottom panel with Open settings on native when it helps |

Search sits as a trailing icon button inside the top `ControlStrip` (hidden when `mapFailed`, where the bottom panel owns Search so it is shown once). Phone and website quick actions for a resolved place live in the vertical end-corner `ControlStrip` (receding during drag) so the `48 dp` postcode/coach slot keeps full width at 320 dp. Nothing in the bottom panel changes height between states.

When the pin settles inside coverage, `<PostcodeLine>` (`src/postcode-line.tsx`) renders inside the fixed `48 dp` `pin.slot` row directly beneath the address (rendering nothing while moving, loading, or unavailable so nothing shifts). The vertical `ControlStrip` also carries an optional aerial Photo toggle (`IconButton` with pressed state, off by default and remembered on the device) that renders GeoMOLG 2024 orthophoto tiles (`GET /api/map/aerial/{z}/{x}/{y}.jpg`, z 15–19) beneath roads and labels and falls back silently to the vector map if tiles fail.

Coordinates are read aloud (`pinCoordinatesSpoken` as the address block's accessibility label). Typed coordinates, map links and Plus Codes are entered in Search (GEO-03, `trip-search.tsx`, `sharedPoint` → `onMap`), which opens the pin at that point — no text field sits over the map. Zoom and locate keep 48 dp hit areas in a scrollable column between the address and Confirm. On short screens the column stays on the left, opposite map credits. Respect both landscape safe edges. Below 520 dp in height, put Ask Wind beside Confirm when 480 dp of safe width is available. Keep the applicable price on Confirm. Compare both area rates in the booking review. Never draw a circle to represent a town boundary or overlay base prices on the map. The first drag hint sits by the help action below Confirm. Omit it in short windows and at large text sizes. It leaves on drag, dismissal, opening credits or a location error. Limit location errors to the space above the pin or beside it in short landscape windows and put the native settings action on its own line. Opening map credits temporarily hides the notice.

The [Uber pickup flow](https://www.uber.com/us/en/ride/how-it-works/change-location/) offers search or direct map adjustment followed by confirmation. Both help users identify an entrance without a street address. Wind keeps these actions in its existing pin step without adding another screen or implying a circular service boundary.

## 4. Where each rule lives (1.1.14 + `feat/wind-map-contract-1203`)

| Rule | Where | Since |
| --- | --- | --- |
| 1. Padding is the resting peek | `src/map-sheet.tsx`: the closed sheet reports its peek only at rest and only when it grows or the sheet opens (DOT-R5); `book.tsx` trip step passes it as the map's bottom inset (`onPeek={setSheetPeek}`) | 1.1.14 |
| 2. Nothing moves under a finger | `public/map.html`: `gesture` is set by a user `movestart` and cleared on `moveend`. `window.wind` applies new free-mode padding with `padTo()` (240 ms ease-out cubic `easeTo`), or sets `padLater` when a gesture or camera move is running; `moveend` then eases to `freePadding()` if the map's padding differs, which also finishes an ease a finger interrupted. An untouched pin or a new centre jumps with its padding. `#pin` and `#pin-base` move with the same 240 ms curve; reduced motion jumps. | branch |
| 3. Fixed-height pin panel with constant clearance | `src/pin-layout.ts`, `src/app/book.tsx`, `src/pin-sheet.tsx`: unmeasured `pinPanel({ scale, width, height, bottom, horizontal, labels })` computes fixed `address` (`54 × scale`), `slot` (`max(48, 28 × scale)`), and `confirm` heights, switching to an inline side-by-side row on short landscape phones (`height < 520 && width > height && safeWidth >= 480`). `mapFailed` expands the inner address `ScrollView` into `address + slot` while keeping the total panel height identical. Search lives in the top `ControlStrip` (or once as primary button on `mapFailed`); mapped-place phone/website live in the vertical end-corner `ControlStrip`. While dragging (`pinMoving` / `positioning === 'gesture'`), vertical controls fade out (`opacity: 0`, `pointerEvents: 'none'`) without altering map insets. Location error floats in `PinLocationNotice` between the top plate and bottom panel. | Wind 5 |
| 4. One camera owner | `map.html`: a drag or pinch sets `pinDragged` in pin mode and `moved` in route mode (Recenter appears); search/locate send a new `center`; follow and fit only run when nothing above them holds the camera | 1.1.14 + branch |
| Web gestures | `src/google-map.web.tsx`: both Google maps use `gestureHandling: 'greedy'` | branch |
| 5. Labels speak the UI language | `public/map.html` `labelField` and `placeName`, label mirror in `src/map-math.ts`: Arabic `name:ar` → Arabic-script `name` → blank; English `name:en` → `name:latin` → non-Hebrew `name` | implemented (V6, G8) |
| 6. Every icon loads | `public/map.html`: `styleimagemissing` registers a 1×1 transparent placeholder image | implemented (V6) |

The CSP `script-src` hash in `public/map.html` must match the inline module after any edit (`tests/map-security.test.mjs`):
```sh
node -e "const s=require('fs').readFileSync('public/map.html','utf8');const m=s.match(/<script type=\"module\">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g,'\n');console.log(require('crypto').createHash('sha256').update(m).digest('base64'))"
```

## 5. Still to do on map screens

| Screen | File | Work |
| --- | --- | --- |
| Home | `(customer)/index.tsx` | Add the tab bar height to the measured peek only when the shared map extends behind the tabs. Keep empty sheets collapsed. Hide the tilt button under an expanded portrait sheet without changing the pitch. Move Help out of the top row (Account › Help); top row is identity chip + Roads only (board P-Home). |
| Live order | `order/[id].tsx` | Already uses `onPeek`. Recenter button (48 px, end corner, above the sheet) appears only after a user gesture — `map.html` does this for MapLibre; check the Google native renderer does the same. |
| Captain Jobs | `driver/index.tsx` | `DriverMap bottom={peek}`; give the map the screen (board C-Offline/C-Online): no presence card, no diagnostics card, no background-location card above the jobs. See `SCREENS.md` C-Online inventory. |
| Pin sheet modal | `src/pin-sheet.tsx`, `src/place-suggestion.tsx` | Done: fixed-height `pinPanel` (`src/pin-layout.ts`) shared across Roads, Shop checkout, Merchant pin, Destination change, and Place suggestions. |
| One map host | `scene-map.tsx`, layouts | FLOWS D7: keep one `SceneMap` mounted under Home → Book → Order so steps never reboot MapLibre. Separate slice; measure on the physical OPPO `CPH2127` before and after. |

## 6. Tests

In `tests/booking-map-feedback.test.mjs`, `tests/map-host-3d.test.mjs`, and `tests/ui-scale-ux-w4.test.mjs`: bottom clearance comes from unmeasured `pinPanel()` (`src/pin-layout.ts`, `ADDRESS = 54`, `SLOT = 48`), the address `ScrollView` keeps one fixed height (reclaiming `pin.slot` on `mapFailed`), phone/website actions stay in the vertical `ControlStrip` so 320 dp screens keep full address and postcode width, `mapFailed` shows `pinUnavailable` and Search once, controls recede during drag without changing insets, coordinates stay in the spoken label, and the error notice sits outside the measured top bar. The MAP-2 listeners run against a fake map: a programmatic move changes nothing, a gesture's `moveend` eases to the wanted padding in 240 ms, matching padding is left alone, reduced motion sets padding without an ease.

Manual, on the physical OPPO `CPH2127` and in Chrome:
1. Set on map: drag slowly for 5 s, release, repeat 10 times. The streets never move except under the finger; the pin never shifts after release.
2. Booking review: touch and drag the sheet up and down without letting it settle. The route never re-frames.
3. Web with a Google key: move the cursor over the map and scroll. No overlay; the wheel zooms.
4. Large text (200%): the pin panel is taller but the same in every state.
