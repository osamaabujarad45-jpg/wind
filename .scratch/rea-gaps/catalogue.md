# REA gap catalogue: what Wind lacks compared with Uber, HAAT and Shiply

Status: **draft for review**. All three apps are in; every Wind anchor behind a kept gap is lead-verified.
Spec: `.scratch/rea-gaps/spec.md`. Wind code is pinned at master `93d082ff`.
Every verdict follows the AGENTS.md rule "Competitor patterns: take the good, leave the bad" (owner, 11 Dec 2026): one
3-in-1 app with no added complexity, no complex UI and no lower quality. When in doubt, leave it out.

## Coverage record

| App | Package and version | Read | Not read, and why | Researcher (route) |
|---|---|---|---|---|
| Uber | `com.ubercab` 4.660.10000 (11 Dec); 4.654.10002 (31 Oct) | 11 Dec summary, report, package and component page (all 21 probe families); 31 Oct class list and analysis; November WindRide study, spec, gap fix, ledger, cross-app analysis | Later October artifacts, split APK internals, the driver APK, server behaviour, runtime | Research ran on the **personal `codex` instance after a T3 silent failover (not an allowed route)**, so it is a lead only. Kimi K3.1 Pro (NVIDIA) is re-running it; every Uber anchor below was checked by the lead in code |
| Shiply | Dec package (summary, raw report, package, components) | Dec evidence; `docs/REA/shiply.md`; November STUDY, SPEC, REA-GAP-FIX, VERIFY-PARCEL, REA-SHIPLY-EVIDENCE, LEDGER, CROSS-APP | The React Native JS bundle (not in the Dec evidence), split APKs | Ember 1.1 (fallback from SubQ, which returned no result) |
| HAAT | client 21.0.5, driver 9.72, courier 1.2.0 (11 Dec) | All three summaries; all nine raw files (97/77/70 components, every probe); `docs/REA/haat.md`, `2026-11-16-SHOP-LINE.md`, LEDGER; November STUDY, SPEC, REA-GAP-FIX, REA-VERIFY-HAAT; cross-app analysis | Native split contents, method bodies, runtime, HAAT server; no HAAT merchant or back-office package exists | Kimi K3.1 Pro (NVIDIA), allowed route |

"No gap found" is only claimed for areas the record says were read.

## Kept: gaps that pass the simplicity rule (tickets in `issues/`)

Each one reuses an existing screen or flow and adds at most a few rows or strings.

| id | Capability | Competitor evidence | Wind today (lead-verified) | SRS | Gates | Size | Simplicity | Verdict |
|---|---|---|---|---|---|---|---|---|
| G-U-02 | Rider is told when nobody has accepted a scheduled ride near pickup time | Uber Oct [O] `ScheduledRidesMessage`, `ScheduledTripBanner`; [U] Uber's exact timing | partial: release and job alert exist (`server/main.ts:2451-2457`); no rider notice. SRS line 298 marks the notice N | RIDE-12 P | none | S | Uses the existing push plus one order-screen line; no new screen | **adopt** |
| G-U-04 | Report a lost item on a finished order; captain notified, support mediates | Uber Oct [O] `LostItemSpecification`; Dec [O] help and ticket activities | missing: support pushes only `support_reply`/`attention` (`server/domain/support.ts:24`); SRS line 274 N | TRK-11 N | schema (case type) | S | One action on the existing receipt/support path; support composer reused | **adopt** |
| G-S-01 | Pick a past recipient in one tap when sending a parcel | Shiply v1.8530 [O] `additional-name`; Dec UI [U] | missing: `Places` has saved and recent places only (`src/model.ts:75-77`); grep `recentRecipients\|recipientHistory\|lastRecipient` none | SHIP-02 N | none | S | Suggestions under the existing recipient fields, from the sender's own past orders; no new screen | **adapt** |
| G-U-18 | Declare how many pieces a parcel is, so the captain knows it fits | Uber Dec [O] `PackageTypeCountRouter`, `ConnectPackageGuidelinesRouter` | missing: grep `parcelCount\|pieces\|itemCount\|packageCount` in `src/app/book.tsx`, `server/main.ts` none; size options only (`src/app/book.tsx:1016`) | SHIP-01 P | schema | S | One stepper beside the existing size choice; no guidance pages | **adapt** |
| G-S-04 | Delivery attempts stop after a set number and the parcel returns | Shiply Nov [O] `attempttodeliver_three_step`; cap [I] | partial: the sender already sees the attempt number (`src/custody.tsx:35`; counted in `server/domain/custody.ts:70-75`); no cap | SHIP-08 N ("up to three attempts") | schema | S | No UI beyond the existing custody line; a server rule. The cap (3) is already in the SRS; a failed parcel's return leg is DRV-17 | **adopt** |
| G-U-06 + G-H-11 | Edit a saved place's landmark note and label without deleting it | Uber Oct [O] `EditSavedPlaceRouter`; HAAT client [O] `AddEditLocationActivity` | partial: create and delete only (`server/main.ts:1884-1907`); a note change means delete and recreate, losing the pin | ADDR-02 P, ADDR-03 P | none | S | An edit action on the existing saved-place row; the same fields as saving | **adopt** (two apps; addressless areas depend on accurate landmarks) |
| G-U-08 | Keep "messages only" on for every trip | Uber Dec [O] `CommPreferencesSectionRouter`, `HearingSettingsRouter` | partial: per-screen state only (`src/app/order/[id].tsx:146,399`) | none | schema (one profile field) | XS | Remembers an existing toggle; no new control | **adapt** |
| G-U-32 | Start a booking by sharing a map pin from WhatsApp into Wind | Uber Dec [O] `ShareToRideAlias` with `android.intent.action.SEND` | missing: no intent filter in `app.json`/`app.config.js`; in-app link parser exists (`src/shared-location.ts:27`) | ADDR-06 E (in-app only) | native (new runtime, after P5) | M | Reuses the existing parser and pin-confirm step; nothing new on screen | **adapt** |
| G-U-12 + G-H-13 | Separate notification channels (jobs and order updates vs. routine) | Uber Dec [O] `PushNotificationSettingsMetadata`; HAAT [O] `NotificationSettingsConfig`, typed courier FCM payloads | partial: one Android channel `default` (`src/native-push.ts:149`). The server already has per-kind mutes and quiet hours (`server/domain/native-push.ts:23-24`, route `:168`) that no client calls | NTF-01 P | native | S | Android settings carry the controls; the unused server preferences stay unexposed (no in-app settings screen) | **adapt** |

## Owner questions before a ticket

| id | Capability | Why it waits |
|---|---|---|
| G-U-14 | Book a ride for another person (name and phone of the rider) | Contact consent, who sees the guest's number, who gets the trip code. The form already has recipient fields for non-ride services (`src/app/book.tsx:653`), so the UI cost is small once consent is decided |

## Left out (fails the rule, or gated)

| id | Capability | Reason |
|---|---|---|
| G-U-01 | Venue entrances with walking guidance | Needs curated venue data; landmark + pin + pickup note already cover it |
| G-U-03 | Reschedule a ride | Lead-verified: rides re-price by time of day, so Wind cancels and rebooks on purpose (`server/main.ts:3246-3247`). A repricing rule is money; cancel + rebook works |
| G-U-05 | Masked calls via a relay | Provider and legal (G-TELECOM); L |
| G-U-07 | Structured accessibility needs with matching | Matching needs supply data a 50-user pilot lacks; the pickup note carries needs today |
| G-U-09 | Fare parts on ride/parcel receipts | Lead-verified: parts exist only in the price response (`server/main.ts:2542-2544`), never stored; parcels have one standard price. Storing them is a schema change for little gain; checkout already shows the breakdown before booking |
| G-U-10 | Email receipt | Mail provider blocked (no sending domain) |
| G-U-11, G-S-06 | Tax invoice | G-LEGAL. The in-flight parcel **statement** is specced separately (P4) |
| G-U-13 | Reply from the notification | Native complexity for little gain |
| G-U-15 | Vehicle comfort tiers | Pricing and supply complexity |
| G-U-16 | Captain verification details | Wait until checks are real |
| G-U-17, G-U-26 | Photos on custody or support | G-STORAGE gate |
| G-U-19, G-U-20, G-U-21, G-U-23, G-U-24, G-S-07, G-S-09 | Protection, cards, wallet, tips, fees, prepaid balance, card commission | Cash pilot (D-1), G-PAY; each adds money rules |
| G-U-22 | Membership benefit view | Adds text against a budget that only goes down |
| G-U-25 | Several shop baskets | Single-shop cart bounds checkout and handover |
| G-U-27 | Trusted contacts | The system share sheet already offers recent contacts |
| G-U-28 | Automatic trip check-ins | Checkpoints and weak GPS make false alarms likely; revisit with pilot data |
| G-U-29, G-U-35 | Voice commands, audio recording | Provider, privacy; L |
| G-U-30, G-U-31 | Passkeys, WhatsApp OTP | Auth complexity; only if SMS delivery proves unreliable |
| G-U-33 | Intermediate stops | Fare and custody complexity |
| G-U-34 | Business profiles | Needs invoicing first |
| G-S-02 | Scan parcel QR/barcode | A native camera module and label printing for a pilot that works with numeric codes; revisit at merchant scale |
| G-S-03 | Short public code `/p/<code>` | Short codes are guessable; the revocable token link already shares status |
| G-S-05, G-S-08 | Sender view of goods-cash differences, sender COD order types | Goods COD is off (`WIND_GOODS_COD`); revisit when the owner turns it on |
| G-S-10 | Guest parcel without account | Phone sign-up already is the account; a second identity path adds auth risk |
| G-S-11 | Drafts and deleted-parcel recovery | Low value |
| G-S-12 | Free-text driver note on scans | Typed reasons exist (SHIP-07 E); more typing for captains |
| G-S-13 | Biometric lock | Low value; native |
| G-S-14, G-S-15 | Receive preferences, price edit in flight | Unverified meaning; owner rule freezes the fare |

## Rejected false gaps (already in Wind)

- Sender custody chain (Shiply G-S-16): `src/custody.tsx:1-12`, shown at `src/app/order/[id].tsx:851`.
- Shiply list: in-flight recipient edit `server/domain/order-recipient.ts:25`; return request `order-recipient.ts:40`; order search and counts `src/app/(customer)/orders.tsx:23`; same-day refused when scheduled `server/domain/priority.ts:10`; public tracking token `server/main.ts:3302`; pickup/delivery codes with lockout `server/main.ts:413-415`.
- Uber list (lead, spot-checked): map-first home with active orders; landmark + pin search; upfront fare breakdown; booking recovery after a lost reply; scheduled release; arrival grace, no-show, one extension; live tracking with stale state; revocable share links; order chat and calls; safety reports; push; ratings; history, receipts, order again; disputes and credit; Arabic/English; captain dispatch, earnings, cash cap, documents; handover codes; shop catalogue and prep. Anchors in `C:/w/wind-tools/rea-gaps/uber-codex-personal.md` (not committed: produced on a non-allowed route).

## HAAT (Kimi, lead-checked)

Kept: G-H-11 (merged with G-U-06, ticket 09) and G-H-13 (merged with G-U-12, ticket 08). Already specced in this
branch: G-H-01 scheduled shop delivery (`SPEC-scheduled-shop-delivery.md`) and G-H-02 free-delivery progress
(`SPEC-free-delivery-progress.md`), both waiting on owner questions.

| id | Capability | Verdict and reason |
|---|---|---|
| G-H-03 | Promo codes on shop orders | **Owner question.** Placement refuses every promo on purpose (`server/domain/shop.ts:486-489`); allowing it is a money rule (funder, goods/fee caps, settlement) |
| G-H-04 | Coupon wallet screen | Skip: adds a screen; referral credits are already listed in Account (`src/parts.tsx:331-335`) |
| G-H-05 | Loyalty coins | Skip: a second currency; referral credit covers it |
| G-H-06 | Search products across shops | Skip for pilot: few shops; in-shop item search exists (`src/app/shop/[id].tsx:69-79`) |
| G-H-07 | Curated collections and promo slots | Skip: merchandising complexity |
| G-H-08, G-H-09 | Item variants, deals and meals | Skip for pilot: money and schema, L; merchants list sizes as separate items |
| G-H-10 | Product photos | Skip until G-STORAGE |
| G-H-12 | Notification centre | Skip: a new screen and table; order screens already hold the state |
| G-H-14 | Reminder before an offer expires | Skip, lead-verified: offers last about 20 s by default (`server/domain/dispatch.ts:200,316`); a reminder inside that is noise |
| G-H-15 | Re-consent when terms change | Skip until terms change; `consent_version` is already stored; legal gate |
| G-H-16, G-H-17 | Google/Facebook sign-in; cards and 10Bis | Skip: auth burden; G-PAY |
| G-H-18 | Invite link instead of a code | Skip for a 50-user pilot; the code share works over WhatsApp |
| G-H-19 | FAQ search | Skip: eight topics need no search |
| G-H-20 | Earnings date filter | Skip for pilot: today/week cover the daily cash handover |
| G-H-21, G-H-22 | Working areas; shift history | Skip: the heading-to filter exists; booked shifts are forbidden (DRV-15) |
| G-H-23 | Refund request workflow | Skip: disputes (TRK-09) and support already handle corrections |
| G-H-24 | Rejection limits and ejection | Skip: DRV-15 forbids penalties |
| G-H-25 | Split and merge tasks | Skip: parcel batching covers it |
| G-H-26 | Captain document upload | Skip until G-STORAGE |
| G-H-27 | Forced password rotation | Skip: friction without gain |
| G-H-28 | Campaign content cards | Skip: NFR-04 forbids ad and engagement SDKs |
| G-H-29 | App licence and anti-tamper check | Skip: false positives on budget phones |
| G-H-30 | Image notifications | Skip: data cost and lock-screen leakage |

Rejected false gaps (Kimi, 26 rows): cart fee summary, restaurant and market ordering, persistent one-shop cart with
weights and substitution, saved places, scheduled rides and parcels, separate merchant and captain ratings, reorder,
referrals, support and FAQ, lifecycle push, captain background location, availability, earnings and cash cap, parcel
batching, door cash and variance, offer expiry, forced upgrade, password reset, captain paper capture, consent, Entra
sign-in, order history and receipts, server push preferences, merchant prep and stock, account deletion, cash-first
checkout. Anchors are in the research output, kept outside the repo with the other raw reports.
