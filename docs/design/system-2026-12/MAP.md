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

1. **Padding is the resting peek.** The map's bottom padding is the sheet's height at rest in its peek detent. It is never the live drag position and never the full detent. Landscape side sheets use start/end padding instead.
2. **Nothing moves under a finger.** While a gesture is on the map, padding changes wait (`padLater`) and are applied with a 240 ms ease when the gesture ends. A route the user has moved is not refitted until Recenter.
3. **The pin panel has one height.** Every pin state (resolved, moving, resolving, slow, outside, map failed, location error) fits the same box. Text that does not fit is clamped to one line. Only the OS text size changes its height.
4. **The camera has one owner.** Priority: the user's finger, then a search or locate result, then follow (live car), then fit (route). A gesture keeps the camera until Recenter or a new step.

Gestures: one-finger drag, pinch and wheel always work (`greedy`); rotate and tilt are off; a tap in pin mode moves the pin there; a tap on a place opens Place details without moving the map; the cursor is `grab`/`grabbing`; every overlay is `pointerEvents="box-none"` outside its own hit area.

Detents (`MapSheet`): **peek** = grip + header + footer, never more than `PEEK_MAX` (45%) of the window — past that the header scrolls (`scrollHeader`); **full** = `FULL_RATIO` (92%). At full, the map is dimmed 18% and still; a tap on the dim collapses the sheet.

## 3. Pin states (board MapPin, prototype P-Pin with the `state` tweak)

| State | Pin | Address line (`h2`, 1 line) | Area line (caption, 1 line) | Primary |
| --- | --- | --- | --- | --- |
| Resolved | rests | place name, or the saved landmark | category · hours · phone, or the street | Confirm pickup / Confirm destination |
| Moving | lifts 12 px | skeleton 62% × 20 | skeleton 38% × 12 | same label, disabled |
| Resolving (200 ms after drop until the answer) | rests | the town ("Tulkarm"), replaced by the place name when it arrives | empty | enabled: the point is the pickup, the words follow |
| Locating (locate pressed) | rests | skeleton | skeleton | disabled |
| Outside the area | rests | `pinOutsideArea` as a two-line label | — | Confirm disabled; Search in the footer |
| Map failed | hidden | — | `pinUnavailable` | Search in the footer |
| Location error | rests | as above | as above | Confirm stays; the error floats under the top chip with Open settings on native when it helps |

The footer is always one Search button (search icon + `searchLabel`). Nothing in the panel changes its height.

Coordinates are read aloud (`pinCoordinatesSpoken` as the address block's accessibility label). Typed coordinates, map links and Plus Codes are entered in Search (GEO-03, `trip-search.tsx`, `sharedPoint` → `onMap`), which opens the pin at that point — the panel no longer holds a field. Zoom in/out and locate stay as 44 px buttons in the end corner above the panel (UX-03).

## 4. Where each rule lives (1.1.14 + `feat/wind-map-contract-1203`)

| Rule | Where | Since |
| --- | --- | --- |
| 1. Padding is the resting peek | `src/map-sheet.tsx`: the closed sheet reports its peek only at rest and only when it grows or the sheet opens (DOT-R5); `book.tsx` trip step passes it as the map's bottom inset (`onPeek={setSheetPeek}`) | 1.1.14 |
| 2. Nothing moves under a finger | `public/map.html`: `gesture` is set by a user `movestart` and cleared on `moveend`. `window.wind` applies new free-mode padding with `padTo()` (240 ms ease-out cubic `easeTo`), or sets `padLater` when a gesture or camera move is running; `moveend` then eases to `freePadding()` if the map's padding differs, which also finishes an ease a finger interrupted. An untouched pin or a new centre jumps with its padding. `#pin` and `#pin-base` move with the same 240 ms curve; reduced motion jumps. | branch |
| 3. One pin-panel height | `src/app/book.tsx`: `pinPanel = Math.round(PIN_PANEL + PIN_PANEL_GROWTH × (min(fontScale, maxScale) − 1)) + safe.bottom` with `PIN_PANEL = 188`, `PIN_PANEL_GROWTH = 80`; 0 beside a landscape side sheet. The map's pin-step inset is `{ top: pinTopHeight, bottom: pinPanel }`. Address slot = one `h2` line + one caption line (`PIN_ADDRESS = 54` × scale), skeletons while moving or locating, `pinOutsideArea` as a two-line label. No field on the pin step: coordinates, links and Plus Codes go in Search (`trip-search.tsx`, GEO-03), which reopens this pin at the point. A location error is a floating notice under the top chip (`styles.pinNotice`), with Open settings on native when it helps. | branch |
| 4. One camera owner | `map.html`: a drag or pinch sets `pinDragged` in pin mode and `moved` in route mode (Recenter appears); search/locate send a new `center`; follow and fit only run when nothing above them holds the camera | 1.1.14 + branch |
| Web gestures | `src/google-map.web.tsx`: both Google maps use `gestureHandling: 'greedy'` | branch |

The CSP `script-src` hash in `public/map.html` must match the inline module after any edit (`tests/map-security.test.mjs`):
```sh
node -e "const s=require('fs').readFileSync('public/map.html','utf8');const m=s.match(/<script type=\"module\">([\s\S]*?)<\/script>/)[1].replace(/\r\n?/g,'\n');console.log(require('crypto').createHash('sha256').update(m).digest('base64'))"
```

## 5. Still to do on map screens

| Screen | File | Work |
| --- | --- | --- |
| Home | `(customer)/index.tsx` | Keep `onPeek` as the inset (already). Move Help out of the top row (Account › Help); top row is identity chip + Roads only (board P-Home). |
| Live order | `order/[id].tsx:770-792` | Already uses `onPeek`. Recenter button (44, end corner, above the sheet) appears only after a user gesture — `map.html` does this for MapLibre; check the Google native renderer does the same. |
| Captain Jobs | `driver/index.tsx:231-243` | `DriverMap bottom={peek}`; give the map the screen (board C-Offline/C-Online): no presence card, no diagnostics card, no background-location card above the jobs. See `SCREENS.md` C-Online inventory. |
| Pin sheet modal | `src/pin-sheet.tsx` (Roads checkpoint positions) | Replace the modal with a small map inside a scrolling sheet by the same full-screen pin step as booking (map full, fixed panel). It is the last "small map in a sheet" left. |
| One map host | `scene-map.tsx`, layouts | FLOWS D7: keep one `SceneMap` mounted under Home → Book → Order so steps never reboot MapLibre. Separate slice; measure on the A53 before and after. |

## 6. Tests

In `tests/booking-map-feedback.test.mjs` (branch): the pin panel is never measured, its height comes from `PIN_PANEL`, the pin-step inset is that height alone, the panel holds no field, keyboard lift or tools box, the address is one line with skeletons, coordinates stay in the spoken label, the error notice sits outside the measured top bar, and the typed-location strings are gone. The MAP-2 listeners run against a fake map: a programmatic move changes nothing, a gesture's `moveend` eases to the wanted padding in 240 ms, matching padding is left alone, reduced motion sets padding without an ease.

Manual, on the A53 and in Chrome:
1. Set on map: drag slowly for 5 s, release, repeat 10 times. The streets never move except under the finger; the pin never shifts after release.
2. Booking review: touch and drag the sheet up and down without letting it settle. The route never re-frames.
3. Web with a Google key: move the cursor over the map and scroll. No overlay; the wheel zooms.
4. Large text (200%): the pin panel is taller but the same in every state.
