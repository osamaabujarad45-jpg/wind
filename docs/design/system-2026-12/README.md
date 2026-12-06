# Wind design system 3 — implementation pack (3 December 2026)

This folder is the build spec for every Wind screen. It is written for an implementing agent (Claude, GPT, Gemini or a person) who has the repo but not the conversation that produced it.

- **Part of the source of truth** for the UI (owner rule, `AGENTS.md`), entered from `docs/design/SYSTEM.md`. Boards: the canvas "Wind Design System 4 (canonical)" (claude.ai/artifact/AGVVwx6eJTXJJRV7hwrL8R, private to the owner); screens keep their board names (`P-Home`, `C-Offer`, `A-Cash`…). The 3 Dec canvas WnPQQhPMucVDXmipsSCuhJ is history.
- **Tokens:** `src/theme.ts` (source) and `design/tokens.json` (generated). `COMPONENTS.md §1` lists planned additions; a shipped value stands until its slice ships.
- **Rules for words and verification:** `.agents/skills/wind-design/SKILL.md`. Conflicts follow the order in `docs/design/SYSTEM.md`: this pack decides layout and components, the skill decides words and required text (its §2 "never cut" table).
- **Behaviour:** `docs/requirements/SRS-2026-11-16-wind-one-app.md`, `docs/design/FLOWS-2026-11-26-one-app-profiles.md`, and the SPEC-*.md files at the repo root (driver offers, parcel standard, safety SOS, place suggestions in `docs/implementation/WP18-place-details.md`).

| File | What it holds |
| --- | --- |
| `DELTA-1.1.14.md` | 1.1.14 against this pack: what matches, what the map-contract branch adds, the gaps ranked |
| `MAP.md` | Why the map felt bad (evidence from the code), the map contract (padding, camera, gestures, pin), what was already changed in this tree, and what remains for each map screen |
| `COMPONENTS.md` | Token additions and every component: anatomy, props, states, accessibility, React Native code for the new ones |
| `SCREENS.md` | Every screen of every mode: route, job, hero, primary action, layout top to bottom, every state, the inventory of what moved where, and the strings |
| `FLOWS.md` | The scenarios end to end (book, live trip, parcel, shop, captain, shop owner, admin), exceptions, and tap targets |
| `../../.scratch/design-system-2026-12/map-contract.patch` | The map fixes as one patch against the 3 December working tree (already applied, see below) |

## Status (3 December 2026, 1.1.14)

The live code is `feat/wind-approved-slices-1203` (1.1.14). `DELTA-1.1.14.md` lists what it already matches, what this pack's branch adds, and the gaps left, most harmful first.

Branch **`feat/wind-map-contract-1203`** (from `78218a99`) carries the map contract for 1.1.14: MAP-2 (padding waits for the finger), MAP-3 (one pin-panel height), greedy gestures on the Google web route map, and tests for both rules. Checked: `tsc --noEmit` clean; `expo lint` clean on the changed files; 176 of 182 suites pass, and the other 6 (`subscription-migration`, `url-decoder`, `dependency-security`, `audit-gate`, `database-logging`, `azure-infra`) fail the same way on unmodified `78218a99` in the same Linux copy (no Postgres, a `node_modules` from another lockfile); `scripts/design-check.mjs` passes; `npm run screens -- --only=book-pin,home,order-live,order-searching` ran and `book-pin` was recaptured in both languages.

**Not yet checked:** the feel on the Samsung A53 (MAP.md §6 manual steps).

The older edits in the `fix/verified-review-hardening` working tree (`.scratch/design-system-2026-12/map-contract.patch`) were written before 1.1.14 and are superseded by this branch; do not commit them.

## Order of work

Each slice is one reviewable change. One writer per file (check `git status` and other worktrees first). Each slice ends with the skill's §7 verification and the screen's inventory walked again.

| # | Slice | Files | Boards |
| --- | --- | --- | --- |
| 1 | **Map contract** — on `feat/wind-map-contract-1203`; A53 check, then merge | `book.tsx` (pin step), `public/map.html`, `google-map.web.tsx` (`map-sheet.tsx` already holds rule 1 in 1.1.14) | MapContract, MapPin, MapSheet |
| 2 | Shared components (`COMPONENTS.md §3`) | `src/ui.tsx`, new `src/map-chrome.tsx`, `src/parts.tsx` | Components |
| 3 | Home and booking | `(customer)/index.tsx`, `trip-search.tsx`, `book.tsx`, `place-suggestion.tsx` | P-Home … P-SendDetails, P-Place, P-SuggestPlace |
| 4 | Live trip and order | `order/[id].tsx`, `track/[token].tsx`, `receipt/[id].tsx` | P-Searching … P-Chat, P-TripExceptions, P-SystemStates |
| 5 | Captain | `driver/index.tsx`, `driver-work.tsx`, `driver-presence-card.tsx`, `driver/trips.tsx`, `driver/earnings.tsx` | C-* |
| 6 | Shop as customer | `shop/index.tsx`, `shop/[id].tsx`, `shop/cart.tsx`, `shop-ui.tsx` | P-ShopList … P-Consent |
| 7 | Shop mode | `merchant/*` | S-* |
| 8 | Account, switcher, roads, help, sign-in | `parts.tsx` (AccountScreen), `profiles.tsx`, `roads.tsx`, `help.tsx`, `support.tsx`, `auth.tsx` | P-SignIn … P-Help |
| 9 | Wind Control | `admin/*` | A-* |
| 10 | Arabic pass on every slice's captures | all | AR-* |

## Done means

1. The screen matches its board in Arabic and English, Day and (captain screens) Night, at 390 and 320 wide and at 200% text.
2. Every line of the screen's inventory in `SCREENS.md` is kept, moved where it says, or removed for the reason it says. A redesign that loses a function is rejected.
3. Every applicable row of the skill's "never cut" table is still visible.
4. `node scripts/design-check.mjs` passes without raising `docs/design/text-budget.json`.
5. `npx tsc --noEmit`, `npx expo lint`, the affected tests and `npm run screens` pass; the new captures were opened and the Arabic read.
6. For any map screen: the four map rules in `MAP.md §2` hold, checked by dragging the map and the sheet on the A53.
