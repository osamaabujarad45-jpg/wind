# REA gap catalogue: what Wind lacks compared with Uber, HAAT and Shiply

Status: **draft for review** (second revision, after the Codex Hub review of `46600983`).
Spec: `.scratch/rea-gaps/spec.md`. Wind code is pinned at master `93d082ff` (clean checkout `C:/w/wind-c17-93d0`);
PRs #255 and #256, merged since, do not touch any anchor below.
Every verdict follows the AGENTS.md rule "Competitor patterns: take the good, leave the bad" (owner, 11 Dec 2026): one
3-in-1 app with no added complexity, no complex UI and no lower quality. When in doubt, leave it out.

The full research reports are committed in `research/`. Each row there has its competitor anchor, evidence tag, Wind
`file:line`, SRS status, user value, gates, size and the researcher's verdict. This file records the **lead's**
verdicts, which may differ from the researcher's (the simplicity rule decides), and the lead verification.

**Evidence tags.** A class, component or permission name is an observed identifier; the capability read from it is
inferred. So nearly every capability below is **[I]**. **[O]** is used only where the identifier itself is the
capability (an intent filter, a permission). **[U]** means no anchor in the current evidence.

## Coverage record

| App | Package and version | Read | Walked vs present | Not read, and why | Researcher (route) |
|---|---|---|---|---|---|
| Uber | `com.ubercab` 4.660.10000 (vc 331525, 11 Dec); 4.654.10002 (31 Oct deep pass) | 11 Dec summary, raw report, package and component page 0; the 31 Oct deep-pass files listed at the end of `research/uber-kimi.md`; November study, spec, gap fix, ledger, cross-app analysis; Wind SRS, capability map, ledger | 109 components walked, inventory **partial** (one page of the raw component listing); 21 of 21 probe families; 51 permissions; 150,795 classes listed, not walked | Further component pages, split APK internals, compressed method inventories; the Uber Driver and merchant apps (no artifact supplied), so no driver or merchant gap is claimed; server behaviour; runtime | Kimi K3.1 Pro max (NVIDIA), allowed route. An earlier run on the personal `codex` instance (T3 silent failover, not allowed) is **not used** |
| Shiply | `com.shiplypalestinemobileapp` 1.8533 (vc 318, Dec); 1.8530 (Nov study) | Dec summary, raw report, package, components; `docs/REA/shiply.md`; November STUDY, SPEC, REA-GAP-FIX, VERIFY-PARCEL, REA-SHIPLY-EVIDENCE, LEDGER, CROSS-APP | 58 of 58 components (inventory complete); 21 of 21 probes; 28 permissions | The React Native JS bundle (not in the Dec evidence: sender home, courier board, chat, ratings, earnings), split APKs | Ember 1.1 max (OpenRouter), fallback after SubQ returned no result |
| HAAT | client 21.0.5 (vc 316), driver 9.72 (vc 132), courier 1.2.0 (vc 9), all 11 Dec | All three summaries; all nine raw files; `docs/REA/haat.md`, `2026-11-16-SHOP-LINE.md`, LEDGER; November STUDY, SPEC, REA-GAP-FIX, REA-VERIFY-HAAT; cross-app analysis | 97, 77 and 70 components (inventories complete); 21 of 21 probes each | Native split contents, method bodies, runtime, HAAT server; no HAAT merchant or back-office package exists | Kimi K3.1 Pro max (NVIDIA), allowed route |

"No gap found" is only claimed for areas the record says were read.

## Kept: gaps that pass the simplicity rule

Every Wind anchor here is **lead-verified** in code at `93d082ff`.

| id | Capability | Competitor evidence | Wind today (lead-verified) | SRS | User value here | Gates | Size | Simplicity | Verdict | Ticket |
|---|---|---|---|---|---|---|---|---|---|---|
| G-U-53 | A rider whose scheduled ride nobody has accepted hears it before pickup time | Nov study UB-F F13 (historical lead) [U]; not re-observed in 4.660 | partial: the order screen shows `scheduledMissed` only once the time has passed (`src/app/order/[id].tsx:944`); no push before it. Release at T−30 min (`src/model.ts:96-98`); push queue `server/main.ts:2039` | RIDE-12 P (line 298: notice N) | A rider waiting at a door or a checkpoint learns in time to make another plan | schema (one timestamp) | S | One push kind on the existing queue; no new screen; the existing caption stays | **adopt** (the SRS already requires it) | 01a, 01b |
| G-U-11 | Report a lost item on a finished order; captain told, support mediates | 4.654 `LostAndFoundDestinationEditorRouter`, `OrderSelectionLostAndFoundSecondLineProvider` [I] | missing: support posts free text only (`server/domain/support.ts:97`) and checks the order is the caller's (`:110`) but not that it is finished; the receipt has a generic report action (`src/receipt-actions.ts:9-15`) | TRK-11 N | Phones, keys and IDs left in a car are urgent | none (reuses the thread's staff tags, `server/domain/support.ts:38`) | S | One choice on the existing receipt report path; the support thread carries the conversation | **adapt** | 02a, 02b |
| G-U-01 + G-H-11 | Account → Saved places: see, relabel and re-note saved places outside booking | Uber 4.654 `SavedPlacesGrpcApi`, `UpsertSavedPlaceRequest` [I]; HAAT client `AddEditLocationActivity` [I] | partial: the design system lists the row (`docs/design/system-2026-12/SCREENS.md:118`); Account has none (`src/parts.tsx:591-619`). Re-saving the same note updates label and pin (`server/main.ts:1891-1894`), but a note cannot change without delete and recreate | ADDR-02 P, ADDR-03 P | Addressless areas live on landmark notes; fixing one should not lose the pin | design | S | Implements a row the system already specifies; the screen reuses the place rows and save fields | **adopt** (closes design-system drift) | 09 |
| G-U-32 + G-H-13 | Per-event Android notification channels, so job and order alerts are not muted with routine ones | Uber 4.660 `PushNotificationSettingsMetadata`, `NotificationBlockStateReceiver` [I]; HAAT typed courier payloads [I] | partial: one channel `default` (`src/native-push.ts:148-150`; server `server/push.ts:90-92`). Server mutes and quiet hours exist (`server/domain/native-push.ts:23-24`, route `:168`); no client calls them | NTF-01 P (line 536: six versioned channels) | A captain's job alert must ring even when routine updates are silenced | native, schema (token channel set) | M (three S tickets) | Android's own settings carry the controls; no in-app settings screen | **adopt** (the SRS already requires it) | 08a, 08b, 08c |
| G-U-52 | Share a map pin from WhatsApp or Maps into Wind to start a booking | 4.660 `ShareToRideAlias` with `android.intent.action.SEND` [O] | partial: pasted text and links resolve (`src/shared-location.ts:185`, `server/domain/place-link.ts:41-77`); no Android share target in `app.json`/`app.config.js` | ADDR-06 E (in-app only) | Families send locations over WhatsApp; retyping a landmark is the slowest step | native (new runtime, after P5) | S | Reuses the parser and the pin-confirm step; nothing new on screen | **adopt** | 07 |
| G-U-54 | Keep "messages only" on for every trip, per account | 4.660 `CommPreferencesSectionRouter`, `HearingSettingsRouter` [I] | partial: the toggle is screen state only (`src/app/order/[id].tsx:146,399`) | none specific | A deaf or hard-of-hearing rider sets it once | none (device storage, account-keyed) | XS | Remembers an existing toggle; no new control | **adapt** | 06 |

## Owner questions before a ticket

Answered by the owner on 11 Dec 2026: G-U-04, G-U-03, G-U-55 and G-S-01 **approved as recommended** (tickets 11,
10a/10b, 04a/04b and 03). G-H-03 was not asked again and stays not for the pilot, as recommended.

| id | Capability | Question | Recommendation |
|---|---|---|---|
| G-U-04 | Book a ride for another person | Who consents, who sees the rider's phone, who gets the trip code | The booker confirms the rider agreed; only the captain sees the phone, during the trip; the code goes by SMS once SMS is live. The form already has contact fields for other services (`src/app/book.tsx:653`) |
| G-U-03 | Correct the pickup pin after booking, before the captain arrives | May the pickup move, how far, and may the fare change | Within about 150 m, same fare, the captain accepts it like a destination change (`server/domain/destination-change.ts:154-198`); anything larger is cancel and rebook |
| G-U-55 | Declare how many pieces a parcel has (tickets 04a, 04b) | Does the count ever change the price | Never: information for the captain only; size still sets the price (`src/parcel-pricing-views.tsx:48-52`). Evidence: 4.660 `PackageTypeCountRouter` [I] |
| G-S-01 | Pick a past recipient in one tap (ticket 03) | The API hides a recipient's phone one day after the order (`server/main.ts:389,408`). May the sender's own typed recipients be offered back later, and for how long | Offer name and phone from the sender's own orders of the last 30 days, with "remove"; the contact window keeps governing what captains see. Evidence: Shiply 1.8530 `additional-name` [I]; UI [U] |
| G-H-03 | Promo codes on shop orders | Placement refuses every promo on purpose (`server/domain/shop.ts:486-489`) | Not for the pilot: it needs a funder, goods and fee caps, and settlement rules |

## Uber: lead verdicts for every researcher row (`research/uber-kimi.md`)

| ids | Researcher said | Lead verdict and reason |
|---|---|---|
| G-U-01, G-U-11, G-U-32, G-U-52 | adapt / adopt | **Kept** (table above) |
| G-U-03, G-U-04 | adapt | **Approved 11 Dec** as recommended: tickets 10a, 10b (pickup correction) and 11 (ride for someone) |
| G-U-09 | adapt | Specced: `SPEC-scheduled-shop-delivery.md` (P2), approved 11 Dec as recommended |
| G-U-02 | adapt | Skip: venue entrances need curated venue data; landmark, pin and pickup note cover it |
| G-U-05 | adapt | Skip for the pilot: a 50-user pilot cannot promise women captains, and offering it then failing is worse. Revisit with supply |
| G-U-06 | adapt | Skip: the pickup note carries needs today; matching needs supply data |
| G-U-07 | adopt | Not a REA gap: text scale reaches 2.0, and only fixed-size chrome keeps a lower cap, on purpose (`src/text-scale.ts:1-3`); A11Y-03 belongs to the design system |
| G-U-08 | adapt | Skip: portrait is locked on purpose (`app.json:7`); a native change for small gain |
| G-U-10 | adopt | Skip: fare parts exist only in the price response and are never stored (`server/main.ts:2542-2544`); parcels have one standard price; checkout already shows the breakdown |
| G-U-12 | adapt | Skip: a tax invoice is G-LEGAL. The in-flight parcel **statement** is specced (P4) |
| G-U-13 | adapt | Skip until captain checks are real |
| G-U-14 | adopt | Skip for the pilot: stars plus "report a problem" cover it; tags add a row and an admin reading task. Revisit with pilot feedback |
| G-U-24 | adapt | Skip for the pilot: merchants would have to read and honour free text; the substitution choice exists |
| G-U-25, G-U-30, G-U-51 | adapt | Skip until G-STORAGE (photos, attachments, document capture) |
| G-U-31 | adapt | Skip: native reply actions for little gain; the tap opens the order chat |
| G-U-33 | adapt | Skip: a callback queue needs staffed phone hours; the support inbox answers |
| G-U-34 | adapt | Skip: the system share sheet already offers recent contacts; SOS exists |
| G-U-39 | adopt | Skip: WhatsApp OTP delivery is off (ACC-02 E-off); generic one-time-code autofill exists (`src/ui.tsx:536-557`) |
| G-U-49 | adapt | Skip: availability is already remote (`WIND_ENABLED_SERVICES`, `server/main.ts:113`); the order rarely changes |
| G-U-15 to G-U-23, G-U-26 to G-U-29, G-U-35 to G-U-38, G-U-40 to G-U-48, G-U-50 | skip | Skip, for the researcher's reasons |

Three rows were added by the lead after Kimi's G-U-01 to G-U-52, so they continue the numbering: G-U-53, the RIDE-12
push (an SRS requirement, not re-observed in 4.660); G-U-54, messages-only remembered (the researcher lists hearing mode
as present, which it is, but not its persistence); G-U-55, the parcel piece count (4.660 `PackageTypeCountRouter`).

The researcher's 41 "already in Wind" rows are in `research/uber-kimi.md`, each with its Wind `file:line`. The lead
checked these against code: scheduled booking and the late caption (`src/app/order/[id].tsx:643-646,944`), order
search (`src/app/(customer)/orders.tsx:31-38`), the handover-code lockouts (pickup `server/main.ts:4025-4029`, delivery `:3991-3997`), the
reattempt cap (`server/main.ts:4132-4133`), and hearing mode (`src/app/order/[id].tsx:399`).

## Shiply: lead verdicts (`research/shiply-ember.md`)

| id | Lead verdict and reason |
|---|---|
| G-S-01 | **Approved 11 Dec** as recommended: ticket 03 |
| G-S-04 | **False gap**: a fourth reattempt is refused (`server/main.ts:4132-4133`, `reattempt_limit`), and the sender sees the attempt number (`src/custody.tsx:35`). After the cap, the existing return and hold resolutions are the only ways on; an automatic return would add a rule for nothing |
| G-S-16 | **False gap**: the sender's custody chain is on the order screen (`src/custody.tsx:1-12`, `src/app/order/[id].tsx:851`) |
| G-S-02 | Skip: a native camera module and label printing for a pilot that works with numeric codes; revisit at merchant scale |
| G-S-03 | Skip: short codes are guessable; the revocable token link shares status (`server/main.ts:3295-3321`) |
| G-S-05, G-S-08 | Skip while goods COD is off (`WIND_GOODS_COD`, `server/domain/payments.ts:68`) |
| G-S-06 | The in-flight statement is specced (P4); a tax invoice is G-LEGAL |
| G-S-07, G-S-09 | Skip: cash pilot (D-1), G-PAY |
| G-S-10 | Skip: phone sign-up is the account; a second identity path adds auth risk |
| G-S-11 | Skip: low value |
| G-S-12 | Skip: typed reasons exist (SHIP-07 E); more typing for captains |
| G-S-13 | Skip: low value; native |
| G-S-14, G-S-15 | Skip: unverified meaning; the owner rule freezes the fare (`server/domain/destination-change.ts:10,132`) |

Shiply's other false gaps, each lead-checked: in-flight recipient edit (`server/domain/order-recipient.ts:25`); return
request (`server/domain/order-recipient.ts:40-46`); order search and counts (`src/app/(customer)/orders.tsx:31-38`);
same-day refused when scheduled (`server/domain/priority.ts:10`); public tracking token (`server/main.ts:3321`);
pickup and delivery codes with lockout (pickup `server/main.ts:4025-4029`, delivery `:3991-3997`).

## HAAT: lead verdicts (`research/haat-kimi.md`)

Kept: G-H-11 (with G-U-01, ticket 09) and G-H-13 (with G-U-32, tickets 08a to 08c). Already specced: G-H-01 scheduled shop
delivery (P2) and G-H-02 free-delivery progress (P3), both approved 11 Dec as recommended (P3 shop-funded). G-H-03:
not for the pilot.

| id | Lead verdict and reason |
|---|---|
| G-H-04 | Skip: adds a screen; referral credits are listed in Account (`src/parts.tsx:331-335`) |
| G-H-05 | Skip: a second currency |
| G-H-06 | Skip for the pilot: few shops; in-shop item search exists (`src/app/shop/[id].tsx:69-79`) |
| G-H-07 | Skip: merchandising complexity |
| G-H-08, G-H-09 | Skip for the pilot: money and schema, L; merchants list sizes as separate items |
| G-H-10 | Skip until G-STORAGE |
| G-H-12 | Skip: a new screen and table; order screens hold the state |
| G-H-14 | Skip: offers last about 20 s (`server/domain/dispatch.ts:200,316`); a reminder inside that is noise |
| G-H-15 | Skip until terms change; `consent_version` is stored; legal gate |
| G-H-16, G-H-17 | Skip: auth burden; G-PAY |
| G-H-18 | Skip: the code share works over WhatsApp |
| G-H-19 | Skip: eight help topics need no search |
| G-H-20 | Skip for the pilot: today and week cover the daily cash handover |
| G-H-21, G-H-22 | Skip: the heading-to filter exists; booked shifts are forbidden (DRV-15) |
| G-H-23 | Skip: disputes (TRK-09) and support handle corrections |
| G-H-24 | Skip: DRV-15 forbids penalties |
| G-H-25 | Skip: parcel batching covers it |
| G-H-26 | Skip until G-STORAGE |
| G-H-27 | Skip: friction without gain |
| G-H-28 | Skip: NFR-04 forbids ad and engagement SDKs |
| G-H-29 | Skip: false positives on budget phones |
| G-H-30 | Skip: data cost and lock-screen leakage |

HAAT's 26 "already in Wind" rows are in `research/haat-kimi.md`, each with its Wind `file:line`. The lead sampled
the shop promo refusal (`server/domain/shop.ts:486-489`), in-shop item search and referral credits above.

## Candidates from the completeness audit (`docs/REA/COMPLETENESS.md`), lead verdicts 11 Dec 2026

The audit listed these as candidates that #257 had not ruled. Each verdict follows the owner rule.

| Candidate | Lead verdict and reason |
|---|---|
| Merge or split an order, with a captain refund request | Skip: it changes custody and money mid-trip for a rare case; parcel batching already carries several parcels in one run (G-H-25) |
| Package guidelines at checkout | **False gap**: SHIP-16 already asks the sender to confirm the parcel holds nothing prohibited, with the list shown (`src/app/book.tsx:118,1034-1036`); a captain can refuse at pickup (`src/model.ts:46`) |
| Structured delivery and pickup instruction presets | Skip: the free-text pickup and drop-off notes carry them (G-U-06), and presets add a control to every booking |
| Saved search presets; pending count; resend request | Shipped in #259 (resend request, pending count, saved presets) |
| A ticket workflow per parcel in transit | Skip: a support thread already links the order (`src/app/support.tsx:27,54-56`); lost items after delivery are tickets 02a and 02b |
| Voice notes on parcels | Skip until G-STORAGE, like G-U-30 |
| Full package size, type and weight details | Skip: two size options set one standard price (G-U-10); the piece count (04a/04b) is the kept slice |
| More accessibility preferences (simple mode, easy entrance, service animal) | Skip for the pilot: the pickup note carries needs (G-U-06); text scale already reaches 2.0 (G-U-07) |
