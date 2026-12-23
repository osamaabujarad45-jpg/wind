# Wind design system — canonical entry (6 December 2026)

One place that tells any agent (Claude, Codex/GPT, Gemini/Neon, Copilot, Kimi) or person what the Wind design system is, where each part lives, and how to change the UI without breaking it. It links to the detailed sources; it does not copy them. **This system is the source of truth for the UI (owner rule, 6 December 2026; see `AGENTS.md`).** Code that differs from it is a bug, unless the same PR changes the system. Audits, skill checklists and older boards are proposals until they are written into it. When two sources disagree: **the SRS decides behaviour; `.agents/skills/wind-design/SKILL.md` decides words, required text and verification; this file and `system-2026-12/` decide layout and components; a shipped token or kit value in `src/theme.ts` or `src/wind-kit.tsx` stands until the slice that changes it ships; older reviews come last**.

- Machine-readable tokens: [`design/tokens.json`](../../design/tokens.json) (generated from `src/theme.ts` by `node scripts/export-design-tokens.mjs`; `tests/design-tokens.test.mjs` fails if it drifts).
- Visual boards: Design canvas "Wind Design System 4 (canonical)" on claude.ai (artifact `AGVVwx6eJTXJJRV7hwrL8R`, private to the owner account). Older boards: design system `RStqwTQ9eqkKgo5k5i7Y6u`, canvas `WnPQQhPMucVDXmipsSCuhJ`.
- Look is **Wind 5, "the sign"** (23 December 2026): the road signs, the cobalt of Hebron glass and the yellow of the shared taxis, on a cool white ground, in IBM Plex Sans Arabic. The waw mark keeps its Wind 4 geometry in the new colours. It replaces the limestone and clay look; [`brand-4/README.md`](brand-4/README.md) is history. The visual boards above show Wind 4 and are out of date.

## 1. Quick start for an agent

1. Read this file, then `.agents/skills/wind-design/SKILL.md` (rules for words, layout, Arabic, verification).
2. For a screen, read its entry in [`system-2026-12/SCREENS.md`](system-2026-12/SCREENS.md). For a map screen, also [`MAP.md`](system-2026-12/MAP.md). For a new component, check [§6](#6-components) first.
3. Use tokens from `src/theme.ts` through `useTheme()` / `themedStyles` (never import the static Day `palette` in a screen), and primitives from `src/ui.tsx` and `src/wind-kit.tsx`.
4. Verify with [§10](#10-verification-checklist). A change is not done until the checklist is true, in Arabic and English.

## 2. Principles

1. **A road sign, not a brochure.** One hero (ETA, fare, the decision), one primary action pinned at the bottom, few words.
2. **Transparent by layout.** Price, who pays, "cash only", the breakdown, what happens next and when a countdown ends are visible before the person commits (the SKILL's "never cut" table). Honesty comes from layout and required facts, not extra sentences; the text budget only goes down.
3. **State is a mark and a word.** Five journey states (wait, live, attention, problem, done), each a fixed word plus an icon; colour is the third signal.
4. **Accessible by default.** 44 px touch targets (48 for primary controls), 200% text, TalkBack, RTL, reduced motion and contrast are part of done.
5. **Arabic first.** Compose in Arabic, then check English. IBM Plex Sans Arabic draws both scripts, the arrows and ₪.
6. **Nothing floats alone.** Buttons over a map live in one joined strip (`ControlStrip`, `MapControls`) placed from the sheet's real top edge; a screen adds a button to the strip, never beside it.
7. **Feels good.** Crisp plates, one calm motion language, skeletons instead of spinners, immediate press feedback, no animation just to be seen.

## 3. Colour

Source: `src/theme.ts` (`colors` v2 roles, `palettes` v1 keys screens use, `lines`, `stateLook`). Day and Night; Night is automatic for captains after sunset (`resolveTheme`).

| Role | Day | Use |
| --- | --- | --- |
| ground / surface | `#F3F5FA` / `#FFFFFF` | page and sheet / cards, fields, lists |
| ink / inkSecondary / inkFaint | `#0D1730` / `#46526C` / `#56617B` | text (all AA on ground, surface and muted) |
| action (`forest`) | cobalt `#143FC4` fill, white label (Night: `#8FB0FF` fill, ink label) | the one primary button, links, selected choices, the route, both stop marks |
| sign, onSign, onSignSoft | `#143FC4`, `#FFFFFF`, `#D5DFFB` (Night sign `#1B3694`) | `SignPanel`: the one fact of a journey |
| yellow (`lime`, `clay`) | `#FFC72C` | the vehicle and whatever is live now: a fill under ink, or a mark on cobalt; never text, never a button |
| lines | Ride `#0A5F9E`, Send `#17703F`, Shop `#94286A` | service icons and badges only; Ride blue also marks safety (`SafetyRow`, verified) |
| states | wait grey outline, live yellow with ink, attention `#8A4600` on `#FFE8CC`, problem `#BE1E2D`, done grey | badges and dots |

Rules: one cobalt fill area per screen at rest (the sign panel or the primary button carries the eye); yellow means moving now; service hues only on service icons; amber waits on a person; solid red is a real problem. Contrast is computed for every key pair in `design/tokens.json` (`contrast`) and enforced by `tests/design-theme.test.mjs` and `tests/design-tokens.test.mjs`.

## 4. Type

IBM Plex Sans Arabic, one file per weight (`face.regular|medium|semibold|bold`); never `fontWeight`. Roles in `src/theme.ts` `type` (mirrors `src/ui.tsx`): display 30/52, h1 24/41, h2 19/33, title 17/29, body 16/28, label 15/26, caption 14/24, micro 13/23. The web uses small subsets of it named Wind Sans (`scripts/subset-web-fonts.mjs`). **Line height is at least 1.7× the size** (Arabic dots under a final ي). Nothing under 13. Money and times use tabular figures. Android 14+ non-linear text scaling is handled in `src/text-scale.ts` and `theme-context.tsx`.

## 5. Space, shape, depth, motion

- **Space** 4-px scale `space` {4, 8, 12, 16, 20, 24, 32, 48}: 8 inside a group, 16–24 between groups. Off-scale 6/10/14 are drift; new code uses the scale.
- **Radius** `radius` {8, 12, 16, 20, pill}: 12 = buttons, fields, chips; 16 = plates over the map, option rows, lists; 20 = cards and the sign panel; 24 = the sheet. Pill only for the switch and progress marks: controls are rounded squares, not circles.
- **Sizes** `sizes`: touch 44, control 48, large control 56, row 56 (tall 64), tab bar 64, pin panel 196, content max 640.
- **Depth** `shadows.{day,night}`: `card`, `float` (controls over the map), `sheet`; Night uses a 1-px edge instead of a shadow. `sheetDepth` is the dim and rim of an open sheet.
- **Motion** `motion`: press scale .97 / 120 ms, choice 160, appear 240 with 40 stagger (max 8), sheet spring 26/240/.9, pin lift 14 px / 160, camera fit 600, live pulse 900. Ease `cubic-bezier(.23,1,.32,1)`. A change of state is explained, never performed; every use respects `useReducedMotion`.
- **Layers** `layers`: map 0 … toast 8 (see `theme.ts`).
- **Pictures** `src/art.tsx`: flat objects in the brand colours with one hard-edged shade, drawn from `scripts/art/flat/`. They mark a service, a shop or a finished moment, and never carry a fact alone.

## 6. Components

Primitives live in `src/ui.tsx`: `Screen, Header, Row, Section, Card, ListGroup, Txt, Button, IconButton, Press, Check, Choices, Stepper, FilterChips, Field, CodeField, Badge, Pulse, Radar, Empty, Loading, ErrorText, Reason, Avatar, Logo, ListRow, TabBar, SideRail`. Map and flow components: `src/map-sheet.tsx` (`MapSheet`), `src/scene-map.tsx`, `src/parts.tsx` (`RouteLine`, `OrderRow`, `AccountScreen`), `src/shop-ui.tsx`. The design-system-3 kit is `src/wind-kit.tsx`: `MapControls, MapChip, ServiceTiles, SearchPill, StateMark, LiveStrip, OptionRow, PersonRow, JourneyRail, Countdown, Banner, Note, Skeleton, CodeCells, ProfileChip`. 3D objects: `src/art.tsx`, `src/art-scene.tsx`. Shop pictures: `src/shop-pictures.tsx`, `src/photo-field.tsx`, `src/merchant-starters.tsx`. Profile switch: `src/profile-dock.tsx` (specs in [`system-2026-12/COMPONENTS.md`](system-2026-12/COMPONENTS.md)). Use a kit component where one exists, and never draw a local copy; a new shared component goes in the kit with anatomy, states and accessibility written in COMPONENTS.md.

## 7. The map contract

**What it looks like** (`public/map.html`, one `THEMES` table for Day and Night): cool grey land, white roads with a firm edge on the main ones, soft green parks, town names in ink; municipal lines, road-number shields and park outlines are off. The route is a 6 px cobalt line in a white case. The start is an open ring, the end a solid pin (`StopMark` draws the same two in lists). A stop's name sits on the outer side of its stop (north above, south below) and slides sideways to stay whole, so it never lies on the route. The vehicle is yellow. The page's own buttons (3D, recentre) share one strip above the sheet, opposite the credits. The tile host is named once (`STYLE_URL`), plus the Content-Security-Policy and preconnect at the top of the page.

Four rules ([`MAP.md`](system-2026-12/MAP.md)): padding is the resting peek; nothing moves under a finger; the pin panel has one height; the camera has one owner. Edits to `public/map.html` need a new CSP `sha256` for the inline script (`tests/booking-map-feedback.test.mjs`), or every map goes blank. Two more rules from device QA (16 December; [`MAP.md`](system-2026-12/MAP.md) rules 5 and 6): **map labels speak the UI language at every zoom** (Arabic UI: the Arabic name or no label, never the `name:en`/`name:latin` fallback `map.html` coalesces to today), and **every icon the style references loads** — a sprite that logs missing images (`addImage` failures) ships broken.

## 7.5 Screen frame: scroll, footers, dead ends (16 December 2026)

Device QA on iPhone Safari and the Tab S4 found whole classes of failure the older sections did not name. These rules are part of the system from today; gaps are tracked as V1–V8 in [`AUDIT-2026-12-06.md`](AUDIT-2026-12-06.md).

- **A screen scrolls.** A scroll container never sets `overflow: 'hidden'`; content taller than the viewport scrolls under the user's finger on web and natively on Android. A container may clip its *painted* edges, never its scrolling.
- **The primary action survives the keyboard and the sheet.** The pinned footer button is visible with the details sheet open or collapsed, and while a field is focused. If the keyboard covers it, the focused field scrolls into view and the button returns when the keyboard closes. A flow where the submit button is unreachable is a bug, not a state.
- **Reachability without anchors.** Free scrolling is the primary way to reach content. Anchor CTAs (a footer button that scrolls to the next required field) may *add* a path, never replace scrolling: if any field below the fold is reachable only through an anchor chain, the screen is broken.
- **A row names its field.** A `ListRow` (or any settings/booking row) label names the thing it controls ("Pickup time" / موعد الاستلام); the value slot holds its current choice. The service or screen name is not a row label.
- **No dead ends.** Every list page has an empty state (`Empty`) that names the next step; every error page (order not found, expired track link, deleted account) keeps the tab bar or a labelled way back; a screen with zero controls is a bug. Unknown routes render the Wind not-found screen (Arabic first, kit styled) — never the framework's development 404.
- **The frame takes the theme.** The web page background (html/body, including the overscroll rubber-band area) is `ground` in both themes; a browser-default colour may never show.
- **Tablet and wide viewports.** Controls floating over the map or a sheet never overlap text, captions or map labels at any width — check 390, 320 and 711 dp wide. Side-sheet and centred-sheet layouts keep the same rule.
- **The installed web app is a real app frame.** On the installed Home-Screen web app `navigator.standalone` is true and `env(safe-area-inset-*)` are honoured (top chrome clears the status bar, bottom clears the home indicator). Verifying a phone build without standalone true and non-zero insets does not verify the frame.

## 8. Accessibility contract

- Every interactive element has a role, a name that adds to (never replaces) visible text, and its state (`selected`, `disabled`, `busy`, `expanded`).
- Spinners and status changes are announced (`accessibilityLiveRegion="polite"` or `AccessibilityInfo.announceForAccessibility`); a countdown states what happens when it ends.
- Fixed heights never clip text at 200%: use `minHeight`; check at 390 and 320 wide.
- Text pairs ≥ 4.5:1, non-text marks (control edges, grips, focus) ≥ 3:1; `focus` colour is visible on web.
- Reduced motion: nothing moves, the state still reads. RTL: Wind does not force the OS direction, so take `rtl`/`row`/`align` from `useCopy()` and write explicit `rtl ?` edges (never `start`/`end`, which follow the device locale), mirrored directional icons, numbers/codes/plates/phones left-to-right, user text wrapped with `isolate()`.
- The map is never the only way to know a status: the route card and status text carry it.

## 9. Flows

[`system-2026-12/FLOWS.md`](system-2026-12/FLOWS.md) draws the scenarios with tap budgets (ride to a saved place = 2 taps). [`FLOWS-2026-11-26-one-app-profiles.md`](FLOWS-2026-11-26-one-app-profiles.md) is the behaviour; the SRS (`docs/requirements/`) wins on facts.

## 10. Verification checklist

1. `node scripts/design-check.mjs` (text budget only ratchets down), `node tests/design-tokens.test.mjs`, `tests/design-theme.test.mjs`, `tests/type-face.test.mjs`.
2. `npx tsc --noEmit`, `npx expo lint`, affected tests — run in the Docker cloud sandbox (`AGENTS.md`), one job at a time.
3. `npm run screens` in the sandbox; open the Arabic and English PNGs and read the Arabic for lost dots; check 390 and 320 wide, 200% text, Night. A screen with map chrome, a sheet or a side-by-side layout is also checked at 711 dp wide (Tab S4) for control-over-text overlap.
4. A web frame change is verified on the installed Home-Screen web app (`navigator.standalone === true`, non-zero safe-area insets), not only in a browser tab.
5. Physical OPPO `CPH2127` (verify current device ID each time; never an emulator; Galaxy A53 is historical): the affected flow at 200% text with TalkBack.
6. Walk the screen's inventory again; every "never cut" row that applies is still visible.
7. Independent review with the SKILL and the inventory in the brief.

## 11. Decision log

| Date | Decision |
| --- | --- |
| 2026-11-27 | Skill rules override the older design system on words and boxes (`DIRECTION-2026-11-27.md`). |
| 2026-12-03 | Design system 3: map contract, kit, SCREENS for every mode (`system-2026-12/`). |
| 2026-12-06 | Canonical entry + `design/tokens.json` + cross-agent entry files. Day olive darkened; sheet grip uses `field`. Every screen is in scope; one PR per slice. |
| 2026-12-07 | Owner approved adopting **Wind 4** brand (`brand-4/`): limestone `#F5EFE5`, warm ink `#1A1612`, clay `#E05A2B`, night ember `#FF9466`, Safety Sky `#2A5FBF`, clay-ring waw mark, and one-screen Dusk Welcome, keeping post-Dec-3 focus rings, map ground parity, and safety contracts intact. |
| 2026-12-16 | §7.5 screen-frame contracts (scroll, footer CTA, no dead ends, row naming, themed frame, tablet widths, installed-web-app frame) and two map rules (label language, sprite completeness), from iPhone + Tab S4 device QA. Gaps V1–V8 in the audit file; fixes are implementation slices that keep doc, kit and screens together. |
| 2026-12-23 | **Wind 5, "the sign"**: cobalt, taxi yellow and cool white replace limestone and clay; IBM Plex Sans Arabic replaces Readex Pro (which has no ₪ or arrows); sign panel, joined control strips, stop marks, new map style, flat pictures. Requested by the owner: "make it like never before", "many overlapping in the UI", "look like AI generated". |

## 12. Known gaps (tracked in [`AUDIT-2026-12-06.md`](AUDIT-2026-12-06.md))

**From device QA, 16 December (§7, §7.5) — reconciled on `1.1.18`:**
- **Fixed in code:** **V1** scroll containers no longer clip scrolling on web (`src/ui.tsx:185,207` sets `overflow: 'visible'` on `KeyboardAvoidingView` and shared `screenScrollStyle` `overflow: 'scroll'` on `ScrollView` / `FlatList` for web); **V2** `src/map-sheet.tsx:101,184,207` disables web `KeyboardAvoidingView` padding and lifts the pinned footer while `src/app/book.tsx:100-133` tracks `visualViewport` `webKeyboardInset` with focus/zoom guards; **V3** Book schedule row is labelled with `c.whenTitle` (`src/app/book.tsx:1123`); **V4** `/places` empty state leads to `/book` (`src/app/places.tsx:125-126`), `/track/[token]` offers recovery actions (`src/app/track/[token].tsx:90-93`), and `src/app/+not-found.tsx` replaces the framework 404; **V5** `src/theme-context.tsx:87-103` syncs `documentElement`, `body`, and all `meta[name="theme-color"]` tags to `value.palette.paper`; **V6** Arabic map `labelField` uses `['coalesce', ['get', 'name:ar'], '']` (`public/map.html:196-201`) and `styleimagemissing` resolves missing icons cleanly (`public/map.html:283-286`).
- **Open / device-gated:** **V7** tablet overlaps — driver-jobs caption behind "شغّل الموقع", map stop-label under the sheet header (Tab S4, 711 dp visual re-check); **V8** installed-web-app frame unverified (`navigator.standalone === true` + non-zero `env(safe-area-inset-*)`). Tracked in [`AUDIT-2026-12-06.md`](AUDIT-2026-12-06.md); fix slices keep doc, kit and screens together, one PR per slice.

Scales exist (`space`, `radius`, `sizes`, `motion`, `layers`) and `wind-kit.tsx`, `map-sheet.tsx`, `support.tsx`, `admin/support.tsx`, `admin-layout.tsx`, `admin/settings.tsx`, `(customer)/orders.tsx`, `shop/index.tsx`, `(customer)/index.tsx`, `driver/index.tsx` and `order/[id].tsx` (top chrome) adopt them, while older screens still carry literal spacing/radii (A18, A19, S4, S5); kit adoption on remaining screens (remaining `PersonRow`, `Banner`, `Note` captions, `Countdown`, `Skeleton` loads) continues slice by slice. Closed since 6 Dec: map colours (`mapColors` + `tests/map-ground-parity.test.mjs`), RTL/reduced-motion/spoken-marks guards (`tests/design-rtl-motion.test.mjs`), web keyboard focus rings (`A16`), full-screen pin (`#188`), `Button` `secondary`/`lg` (`COMPONENTS.md §3`), canonical `MapSheet` tokens (`0.92 / 24 / 36` + `Skeleton` shimmer in R2.1), R2.2 kit adoption (`Skeleton`/`SkeletonList`/`SkeletonCard` on Home/Orders/Shop/Earnings/Order Live, `JourneyRail` + `Note` on Order Live, and `Choices tabs="underline"` on Shop), R2.3 (`PersonRow` with Safety Sky verification on Order Live, `MapChip` + `Banner` + `SkeletonList` on Captain Jobs, and token cleanup on `driver/index.tsx` & `order/[id].tsx`), R2.4c (`Banner` alert + `SkeletonList` on Captain Earnings cash settlement, `Countdown` on the server clock + `Note` + `SkeletonList` on the office hold, kit `Skeleton` on the Book pin step, and token cleanup on `driver/earnings.tsx`, `office-ui.tsx` & `book.tsx`), W1-T4 (all building extrusion layers with Wind 4 Day/Night directional light, neutral viewport light in 2D, and a hidden no-op-free tilt control with `aria-pressed` in `public/map.html`; Send size `OptionRow` rows and presence command-error `Banner` / background-location `Note` adoption with token spacing), and viewport/frame fixes V1–V6 (`src/ui.tsx:185,207`, `src/map-sheet.tsx:101,184,207` + `src/app/book.tsx:100-133`, `src/app/book.tsx:1123`, `src/app/places.tsx:125-126` + `src/app/track/[token].tsx:90-93` + `src/app/+not-found.tsx`, `src/theme-context.tsx:87-103`, `public/map.html:196-201,283-286`); V7 (711 dp Tab S4 overlap re-check) and V8 (installed Home-Screen web app standalone/safe-area check) remain device-gated. The office hold `Countdown` shows minutes, then hours, rather than mm:ss, because holds run for 1–7 days.
