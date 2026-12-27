---
name: wind-real-user-qa
description: Wind real-user UI, geometry, touch-obstruction, and end-to-end scenario QA methodology. Use whenever testing or auditing Wind screens, maps, sheets, cancel/remake flows, disabled controls, or running real-user acceptance on the physical OPPO CPH2127 (Galaxy A53 is historical).
---

# Wind Real-User QA

Automated checks that only assert `status === 200` or "button exists in DOM" miss visual overlaps, clipped sheets, crushed maps, obstructed tap targets, stale disabled buttons, and cross-screen transition regressions. This skill defines how to discover and prevent every real-user UI and workflow bug across Wind — in the cloud Docker sandbox (Playwright) and on the physical **OPPO `CPH2127`** (verify current device ID each time; Samsung Galaxy A53 `SM-A5360` / `R5CTB0FJP9Z` is historical).

## 1. Automated Geometry & Interaction Invariants (run on every screen and state)

Run `npm run test:real-user-ui` (Playwright, `scripts/check-real-user-ui.mjs`) and `npm run test:phone-real-user` (physical Galaxy A53, `scripts/check-phone-real-user.mjs`). Every captured state must pass **all seven** invariants in both **Arabic (RTL)** and **English (LTR)**:

1. **Zero interactive overlaps (`OVERLAP_INTERACTIVE`):** No two visible sibling interactive controls (`button`, `a`, `input`, `[role="button"|"radio"|"checkbox"|"tab"]`) overlap by `> 6px` in both axes.
2. **Zero obstructed controls (`OBSTRUCTED_CONTROL`):** Hit-testing (`document.elementFromPoint`) the center of every visible enabled control must resolve to that control (or a descendant/ancestor inside it) — never an expanded sheet, floating overlay, or map control sitting on top of it.
3. **Zero cross-frame map chrome collisions (`MAP_CHROME_OVERLAP`):** Inside `iframe[data-wind-map]` (`public/map.html`), `#tilt`, `#recenter`, and `.stop-label` chips must not overlap outer React Native controls (e.g. sheet grip, option rows, top bar, or action buttons).
4. **Visible map guarantee (`MAP_CRUSHED`):** On every full-screen map screen with a closed sheet (`Home`, `Book trip`, `Order again`, `Order searching/assigned/in_transit`, `Driver jobs`), the unobstructed map strip must stay usable:
   - `>= 32%` of viewport height unobstructed at `390×844` (or `>= 40%` on pin screens)
   - `>= 25%` of viewport height unobstructed at narrow `320×568`
   - Closed `MapSheet` height stays bounded by `sheet.peekMax` (`45%` of available height, per `docs/design/system-2026-12/MAP.md` §1 and `COMPONENTS.md` §4).
   - Expanded `MapSheet` stops cleanly below `topClearance` so Back, Order pill, Safety, Help, `ProfileChip`, and `Roads` remain visible and tappable.
5. **Focused decision panels (`DUPLICATE_CANCEL` / panel isolation):** While `CancelOrderCard`, `ProblemSheetCard`, `NoShowDecisionCard`, or `Safety` is open, no duplicate footer Cancel/Advance button or competing offers header may render simultaneously; tapping Keep/Back or collapsing the sheet restores the prior sheet state and clears the panel.
6. **Zero unexplained or stuck disabled controls:** Every disabled primary/action control must either have a visible reason/hint or represent a clear live boundary (e.g. expired offer, today's date in chart, form busy with spinner). Never leave both buttons silently greyed without progress feedback.
7. **Zero runtime errors & horizontal clips (`CLIPPED_X`):** Zero `pageerror`, `console.error`, HTTP `5xx`, or non-scrollable horizontal clipping across `390×844`, `320×568`, `200%` text scale, and Night theme.

## 2. Master Real-User Scenario Coverage

Every comprehensive QA sweep must cover all roles and exception paths (not only happy paths):

- **Guest:** First launch / Welcome (portrait + short landscape), Tour swipe LTR/RTL, Auth (Sign in / Sign up), Help & Support signed-out, public `/track/<token>` (fresh, stale, revoked, and **uppercase hex token**), public place-suggest deep link.
- **Customer — Maps, Booking & Cancel/Remake (highest priority):**
  - `Home` peek (with 0, 1, and 2+ live strips) + expanded sheet + **200% font scale** + map pan/POI tap (`PlaceSheet`).
  - `Book` search → `Pin` step (fresh user with a clear centre pin, conditional drag hint, calculated price on Confirm, map credits, and locate/zoom controls at `390dp` and `320dp` in AR & EN) → confirm pin → `Trip` review (portrait `390dp`, narrow `320dp`, and **landscape `844×390` side-sheet header check**).
  - `Order searching` (plain + **with multiple captain offers**) → tap Cancel → verify clean `CancelOrderCard` with zero overlap and zero duplicate footer Cancel → tap **Keep** → verify sheet collapses back to map peek → tap Cancel again → pick reason → confirm cancel → verify busy spinner + transition to cancelled order.
  - **Cancel → Remake (`Order again` `/book?again=<id>&service=...`) & Receipt → Order Again:** Verify full-screen map is visible (`>= 34%`), zero duplicate route in closed footer, zero sliced markers, same-day cutoff normalized after 12:00, and editing stops works cleanly.
  - `Order assigned` / `at_pickup` / `in_transit`: expand sheet → Cancel, Safety panel open/close, Fix pickup `PinSheet`, Chat, Destination change.
  - `Orders` (empty vs filtered-empty Clear action), `Account`, `Profile`, `Profiles` (switch lock while busy, work-in-hand update lock), `Captain Apply`, `Support`, `Place Suggest`, `Places` (edit + Android HW Back guard), `Roads`, `Wallet`, `Receipt` (signed-in + signed-out 401 Sign-in CTA), `Shop` list / store / `Cart` (controls locked while placing order).
- **Captain:** `Jobs` offline/online, Night theme, measured top-bar map inset, job board selection, counter-offer live range validation & disabled hints, `Active order` + `ProblemSheetCard` / `NoShowDecisionCard` (no competing advance footer), `Trips`, `Earnings`, `Account`.
- **Merchant:** `Inbox`, `Order detail` (state reset + in-flight request isolation across order navigation, busy locks), `Catalogue` (per-item toggle lock), `Shop` settings, `Account`.
- **Admin:** `Dashboard`, `Orders`, `Approvals`, `Cash`, `Merchants` (non-empty commission validation + payout cap error on field), `Places`, `Settings`, `Subscriptions`, `Support` (draft preserved across thread switches + phone HW Back to list), `Users` (role-tab switch never leaks previous tab's rows), `More`.

## 3. Running Real-User Simulation on the Physical OPPO `CPH2127`

Never use an Android emulator (`AGENTS.md`). All device testing runs on the connected physical **OPPO `CPH2127`** (verify the current adb device ID each time; Samsung Galaxy A53 `SM-A5360` / `R5CTB0FJP9Z` is historical):

### A. Android Chrome with the cloud Docker sandbox
```bash
npm run test:phone-real-user
```
- Set `PHONE_QA_SSH` to the sandbox SSH target and `PHONE_QA_WORKSPACE` to the synced `wind-…` checkout name. The runner builds the web app and serves isolated SQLite fixtures there. SSH and `adb reverse` connect the phone to this test server on loopback. Only the device controller runs on the USB host.
- Never clears Chrome's profile or touches live production data in `ps.wind.app`.
- Check the install icons, loaded map tiles, road geometry, touch drag, map credits and cancel/remake in Arabic and English. Inspect the screenshots under `.expo/phone-real-user/`. Keep browser results and installed native app results separate.
- Always open the captured PNG screenshots and inspect Arabic text, RTL alignment, dots/diacritics, and map framing before signing off.

### B. Native Android Window Hierarchy Audit (`--native-audit`)
Set `WIND_PHONE_SERIAL` or `ANDROID_SERIAL` to the current physical OPPO. Use `WIND_PHONE_MANIFEST` for the candidate build and `WIND_EXPECTED_QA_SIGNER_SHA256` for the independently verified QA certificate. The audit checks the installed package, revision, version, digest and signer before capturing an isolated QA role. The remote request counters for `phone:check` use the same `PHONE_QA_SSH` and `PHONE_QA_WORKSPACE` as the Chrome controller, with a loopback tunnel from local 4191 to the selected remote QA server port.

```bash
node scripts/check-phone-real-user.mjs --native-audit
```
- Captures `adb shell uiautomator dump` and `screencap` of the currently visible native Android screen on the physical OPPO `CPH2127` (e.g. an isolated test build like `ps.wind.app.testcustomer`).
- Parses every clickable/enabled/disabled Android View node's `[left,top][right,bottom]` bounds and reports:
  - Overlapping sibling clickable bounds (`> 6px` both axes)
  - Undersized touch targets (either dimension below 48dp at the active display density)
  - Off-screen clipped interactive nodes
  - Disabled buttons inventory for manual review

### C. Cloud Sandbox Gate
Always run `npm run test:real-user-ui` plus `npm run screens` in the Docker cloud sandbox (one job at a time), download key Arabic & English PNGs, and inspect them directly.
