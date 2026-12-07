# Wind 1.1.14 against design system 3

Audit of `feat/wind-approved-slices-1203` at `78218a99` (version 1.1.14, client build 10114), 3 December 2026. Evidence: the branch's own captures in `docs/screens/` (regenerated on `e10313cf`) and the code lines named below. Board names refer to the canvas (claude.ai/artifact/WnPQQhPMucVDXmipsSCuhJ), whose page **1.1.14 now** shows these captures beside their boards; the layout of each board is in `SCREENS.md`.

## 1. Already matching the system (keep)

| Board | 1.1.14 | Evidence |
| --- | --- | --- |
| P-Home | Map-first Home: Ride · Send · Shop tabs, one "Where to?" pill, Home · Orders · Account bar | `docs/screens/en/home.png` |
| P-Search | Two-field search, recents with town, "Set on map" docked | `docs/screens/en/book-ride.png` |
| MapPin | Pickup ring and destination teardrop drawn by kind; zoom syncs back to React; zoom and locate as end-corner buttons | `public/map.html` `drawPin`, `zoomend`; `book.tsx` `pinKind={pinFor}` |
| MapSheet rule 1 | DOT-R5: the closed sheet reports its resting peek only, never a drag height | `src/map-sheet.tsx` (reported peek) |
| P-OnTheWay | Route with ETA chip, state pill, step bar, trip code cells, driver row with chat and call | `docs/screens/en/order-live.png` |
| C-ToPickup (part) | The current stop is named on the Jobs map sheet | `docs/screens/en/driver-jobs.png` |

## 2. Landed with this branch (`feat/wind-map-contract-1203`)

| Rule | Change | Files |
| --- | --- | --- |
| MAP-3 the pin panel has one height | Panel height is `188 + 80 × (text scale − 1) + safe area`, never measured. The coordinates/link field and its toggle are gone from the pin (Search already takes coordinates, map links and Plus Codes and reopens the same pin, GEO-03). Moving and locating hold the address slot with skeletons. A location error floats under the top chip with Open settings, outside the map's padding. Coordinates stay in the address's spoken label (UX-03). | `src/app/book.tsx`, `src/copy.ts` (−`pinTypedLabel`, −`pinTypedMove`), `scripts/check-scenarios.mjs` (typed point goes through Search) |
| MAP-2 nothing moves under a finger | Padding that arrives during a gesture (or any camera move) waits for `moveend` and eases in 240 ms; the drawn pin follows with the same curve; reduced motion jumps. An untouched pin or a new centre still jumps with its padding. | `public/map.html` (new CSP hash) |
| M4 web gestures | The Google web route map takes one-finger drag and wheel (`greedy`); no "ctrl + scroll" overlay | `src/google-map.web.tsx` |
| Tests | MAP-3 structure; MAP-2 listeners executed against a fake map (gesture, interrupted ease, reduced motion) | `tests/booking-map-feedback.test.mjs` |

## 3. Gaps, most harmful first

| # | Screen | What a person meets in 1.1.14 | Evidence | Board and fix | Files |
| --- | --- | --- | --- | --- | --- |
| G1 | Captain Jobs, offline | A full job card with "Your share ₪ 56.95", cash, car, "Your offer ₪ 64", Details, then "Go online to accept jobs." over two greyed buttons (Accept job, Offer your price), then Heading to, another job, and Go online at the bottom. Two dead buttons per job and the only live action last. | `docs/screens/en/driver-idle.png`; `driver/index.tsx:120` (`offline ? c.accept_go_online`) | **C-Offline**: sheet = "You're offline" + Heading to + Today; Go online is the docked primary. Jobs near you show only as a count on the map chip; the job list and its Accept/Offer appear from **C-Online**. | `driver/index.tsx`, `driver-work.tsx` |
| G2 | Finding a driver, with offers | The sheet opens near full when an offer arrives. Above the offer: a car tile in rings, "Help with this order" (full-width outline), "Cancel order", "Driver offers" heading; under it the trip code and its sentence, though no captain is assigned yet. The map is a 230 px strip. | `docs/screens/en/order-searching.png`; `order/[id].tsx:403` (`chooseOffer` opens the sheet), `:182` (`live` includes `searching`) and `:358-361` (code shown when `live`) | **P-Searching**: rings on the map at the pickup; sheet at peek with offers first (avatar, name ★, vehicle, price, Accept); Help as a chip in the top bar; Cancel as the footer outline with its caption. The trip code appears from **P-Matched** (`assigned`). | `order/[id].tsx` |
| G3 | Home with a live order | The live order is a large card: two-line route, service, amber sentence, date and code, price; then "Other current orders (5)". Help sits in the top row. | `docs/screens/en/home.png`; `(customer)/index.tsx:188` (Help IconButton) | **P-HomeActive**: one `LiveStrip` per order (state word + one number; who · plate · where), "N more current orders" link. **P-Home**: top row = `ProfileChip` + Roads; Help moves to Account › Help and the order's Help chip. *Built (R3.1):* Home's shared `SceneMap` now displays the first strip's live car (`driver={primaryDriver}`) in `browse` mode without moving the camera. | `(customer)/index.tsx`, `public/map.html`, `parts.tsx` |
| G4 | Captain Jobs, current order | The stop name is the hero, but its action is a "Your current order ›" row; below, an amber GPS sentence and a docked "Use my current location". | `docs/screens/en/driver-jobs.png` | **C-ToPickup / C-InTrip**: minutes + distance, landmark, cash to collect, rider row; footer Navigate (secondary) + "I've arrived" (primary). Location off becomes the primary's label ("Turn on location") until granted. | `driver/index.tsx`, `driver-work.tsx` |
| G5 | Live order sheet | Trip code card, its sentence, driver row and "Captain approved by Wind" all sit in the peek; the map keeps ~55% of the screen. | `docs/screens/en/order-live.png` | **P-OnTheWay**: peek = state + ETA + `JourneyRail` + `PersonRow`; the code shows at peek only from **P-Arrived** (or when the captain asks), otherwise one tap. *Built (1.1.14):* SCREENS P-OnTheWay wins, so the code stays at peek after the hero with one caption ("Pay ₪ 34 cash, then give it"). | `order/[id].tsx` |
| G6 | Map screens | Each screen boots its own MapLibre page; Home → Book → Order flashes grey. | `SceneMap` per screen | **FLOWS D7**: one map host under the customer stack. Measure on the A53 before and after. | `scene-map.tsx`, layouts |

G1 and G2 change what a person can do and should go first; G3–G5 are layout within the same data; G6 is engineering with a device measurement.

## 4. How to build each gap

Each gap is one slice. Before it: read the board and the screen's inventory in `SCREENS.md`, check `git worktree list` for another writer on the same files. After it: `npx tsc --noEmit`, `npx expo lint`, the screen's tests, `node scripts/design-check.mjs` (budget may only fall), `npm run screens -- --only=<ids>` in Arabic and English, and open the captures.
