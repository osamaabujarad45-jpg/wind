# Completeness audit — every REA pattern mapped (2026-12-11)

Method: distinctive (non-library) class families from `evidence/*-summary.json`
probes + exported components, plus Shiply's Hermes JS bundle identifiers,
reproducibly extracted by `scripts/rea/bundle-identifiers.mjs` into
`evidence/shiply-bundle-identifiers.json` (member `assets/index.android.bundle`,
12,406,620 bytes inside base.apk SHA `c2f761ae…`; identifiers only, no code
reproduced). Each pattern is verdict-tagged:
**SHIPPED** (this programme) · **IN-WIND** (pre-existing, anchor) · **DEFERRED**
(reason recorded) · **MISSED→SPEC** (new finding for the lead thread).
Server-side rules remain [U] everywhere (ledger C14).

## Uber rider (`com.ubercab` v4.660.10000)

| Pattern [O] | Verdict |
|---|---|
| Order cards / activity home | IN-WIND — orders list + live order screen |
| Bid-segmentation order selection, driver counter-offers | IN-WIND — `SPEC-driver-offers.md` (accept or offer 50–200%) |
| Connect checkout review (parcel send) | PARTIAL — Wind has booking review + quote lock, but only `small\|medium\|large` tiers (`src/model.ts` `optionsFor`), no structured size details (`ConnectCheckoutDeliveryItemSizeDetails*` in evidence). Gap recorded as net-new #11 |
| In-trip chat | IN-WIND — `SPEC-in-app-chat.md` |
| Post-trip rating (driver + price separately) | IN-WIND — rate endpoint, two columns |
| Saved/address entry + location upsell | IN-WIND — `SPEC-saved-places.md`, pin flow |
| Scheduled booking | IN-WIND — `SPEC-scheduled-booking.md` |
| Wallet / spender wallet / add-payment / switch-payment / payment-failure sheet | DEFERRED — digital-payments provider gate (PMA licence + contract, CAPABILITY-MAP `digital-payments`) |
| Connect package protection (declared-value cover) | DEFERRED→SPEC — Wind `declaredScope` is freight vehicle-fit (dimensions), not goods-value cover; insurance product needs owner/provider decision |
| Connect package guidelines (prohibited/restricted items at checkout) | MISSED→SPEC (small) — Wind booking takes a free-text detail with no prohibited-items guidance; static text candidate, design-budget gated |
| Connect package details + returns flow | PARTIAL — returns IN-WIND (exception returns `SPEC-delivery-exceptions.md`, shipped return-request); structured package type/count (`PackageTypeCount*`) NOT in Wind (free-text `detail` only, `src/app/book.tsx`). Structured details fold into net-new #11 |
| Invoicer business invoice actions (`MobileInvoiceService`, invoice actions/status) | PARTIAL/DEFERRED — customer receipts shipped (`src/app/receipt/[id].tsx` with share actions); business tax-invoice issuance needs tax rules (folds into P4 invoices spec) |
| Structured delivery/pickup instructions (`ConnectMobileInstruction`, `DeliveryInstruction`, pickup-instructions settings, wayfinding) | PARTIAL→SPEC (small) — Wind carries free-text pickup/dropoff landmark notes; structured preset instructions (meet/leave/access) are the gap |
| App-store rating prompts (`app.rating.*`) | SKIP by design — Wind rates driver and price per trip; no store-rating solicitation (annoyance, no product value at pilot scale) |
| Car-rental order selection | SKIP — Wind has no rental service |
| Driver profile / spotlight | PARTIAL/SKIP — captain profile + earnings screens exist in Wind; spotlight marketing surfaces skipped (no product function) |
| Smart-trip agent (voice/conversation agent) | SKIP→covered — same family as voice booking MISSED→SPEC row above; no separate verdict |
| Courier-partnership landing | SKIP — B2B recruitment marketing, not product functionality (captain signup exists in Wind) |
| Trip sharing / recipient item-delivery tracking (`LaunchRiderItemDeliveryShareTrip*`, `RiderItemDeliveryLaunchInfoStream*`) | IN-WIND — `SPEC-trip-share-link.md` shipped (rotating no-account link, CAPABILITY-MAP `trip-share-link`) |
| Accessibility settings (hearing, vision, simple mode, easy-entrance, service animal, pickup assistant, communication prefs, flash-for-requests) | PARTIAL→SPEC — Wind ships screen-reader announcements and a hearing (messages-only) mode on the order screen; a dedicated accessibility settings surface does not exist. Spec item #14 |
| Trip advertising + ad tracking (`ads.foundation.AdTrackingScope`, `TripAdInterstitial*`) | SKIP by design — no advertising surface in Wind; ad tracking rejected on privacy grounds |
| Voice booking (`booking_agent.voice_api`, mic accessory) | MISSED→SPEC — Wind has no voice input (VoiceOver announcements only). Accessibility value; medium cost (speech dep + fallback). |
| Autonomous-vehicle location refinement | SKIP — no AV fleet; irrelevant |
| Exported sensitive components (SSO/device-sessions/params-override/WhatsApp OTP) | IN-WIND posture — no exported providers; recipient/phone gated owner/captain/admin |

## HAAT client (v21.0.5)

| Pattern [O] | Verdict |
|---|---|
| My locations / add-edit location | IN-WIND — `SPEC-saved-places.md` |
| Order-for-later checkout component | DEFERRED→P2 spec — shop domain has zero `scheduled_for` handling (ledger C12) |
| Order note at checkout | IN-WIND — landmark note in shop checkout |
| Promo apply code (10Bis) | PARTIAL — promo codes work for parcels/rides (`/api/promos/check`, `SPEC-promo-codes.md`); shop checkout rejects promo codes today (`promo_wrong_service`, CON-06 in `server/domain/shop.ts`) |
| Payment summary/methods | DEFERRED — cash-only; provider gate as above |
| Delivery fee progress (free-delivery threshold) | DEFERRED→P3 — needs owner fee policy (no threshold invented) |
| Separate business review | IN-WIND — `merchant_rating` server column + shop rate route |
| Restaurant/market venue + search | IN-WIND — shop list + `c.shopSearch` field |
| Local cart persistence (Room cart DB) | IN-WIND — persisted per-shop cart |
| In-app notifications inbox + notification settings/remote-config | MISSED→SPEC — Wind has push + support thread + profile notices, no unified customer notifications inbox. Needs list endpoint + screen spec (design budget full). |
| Referral ids from notification (deep-link attribution) | PARTIAL — manual referral codes shipped (`SPEC-referral.md`); notification-based attribution is not implemented |
| Braze marketing/in-app messages | SKIP — third-party marketing platform; promo codes + push cover the need at pilot scale |

## HAAT courier + driver (v1.2.0 / v9.72, shared codebase)

| Pattern [O] | Verdict |
|---|---|
| Foreground location service / GPS tracker | IN-WIND — foreground GPS during active job |
| FCM/MQTT lifecycle payloads (assigned/cancelled/done/ready) | IN-WIND — live wake + push per transition |
| Current-tasks / route sheet | IN-WIND — `SPEC-run-sheet.md` |
| Courier status on/off, shift body, shift eject | PARTIAL — captain availability heartbeat + idle expiry exist (`server/domain/session-mode.ts`); HAAT-style shift-end ejection semantics are not established by that code |
| Accept reminder / auto-reject unanswered offers | IN-WIND — offer accept deadlines + shop accept deadline suites |
| Merge two orders / split order info | MISSED→SPEC — Wind batches parcels into courier runs but cannot merge/split one order's items mid-flight. Medium; needs custody/money review. |
| Item refund info + refund approved/denied payloads | PARTIAL — shop refund route exists but notifies the customer (`server/domain/shop.ts` refund push), not a captain payload flow; captain-initiated refund request folds into merge/split spec |
| Deal/meal combos, product colors/sizes/features, weight updates | MISSED→SPEC — `MerchantItem` has no variants or combo groups (section/name/price/weight only). Fold into P2 shop spec. |
| Intercom support chat | IN-WIND — support inbox (SPEC-support-inbox) |
| Refund/status push to courier | IN-WIND — exception push (`SPEC-exception-push.md`) |

## Shiply Palestine (v1.8533; bundle identifiers [O])

| Pattern [O] | Verdict |
|---|---|
| Sender dashboard counts (pending/arriving/returned) | PARTIAL — counts strip ships in-transit + returned only (loaded-history scope); no pending/open count segment yet |
| In-flight recipient edit | SHIPPED — `POST /api/orders/:id/recipient` |
| In-flight package-price edit | DEFERRED (money-adjacent owner decision) — Shiply listing records it; Wind fares are quote-locked (destination change has its own accept dance). Needs explicit owner decision before any spec |
| Return/resend request during delivery | PARTIAL — return shipped (`POST /api/orders/:id/return-request`); sender-initiated resend after a failed attempt is not shipped (admin reattempt exists via exceptions) |
| Parcel search + classification | PARTIAL — search shipped (name/phone/city/code); classification today is current/past + service filter, not Shiply's by-state classification (counts strip covers part) |
| Wallet with debts, wallet summary/settings/request confirmation | DEFERRED — prepaid-balance model conflicts with Wind cash settlement; provider/owner decision (ledger C13) |
| Invoices (search, regions, exceptions) | DEFERRED→P4 spec — money-adjacent, needs invoicing rules |
| Saved search presets (parcels/invoices/recipients/admin) | MISSED→SPEC — small client feature (local presets on orders search); design text budget currently full (16887/16888) so needs budget room or reuse |
| Parcel tickets / ticket details | PARTIAL→SPEC — Wind support threads can attach an active parcel and disputes exist post-completion; a dedicated per-parcel ticket workflow (states/updates) is the remaining gap |
| Voice notes on parcels (`SimpleVoiceRecorderButton`, `VoiceNote`) | MISSED→SPEC — Wind chat is text-only; medium (storage+moderation) |
| QR/barcode parcel code handling | MISSED→SPEC — Wind types the 4-digit handover code; scan entry is a captain UX gap (camera dep decision) |
| Print parcel label | MISSED→SPEC — no label printing in Wind (merchant/captain workflow) |
| Configurable product options (store) | MISSED→SPEC — same gap as HAAT variants; one shared shop-options spec |
| Mercure/Pusher realtime | IN-WIND — SSE live + push |
| Multi-employee / salesman roles, geo distribution KPIs | PARTIAL — admin staff roles + merchant statement exist; geo-KPI dashboard deferred (analytics, low priority) |
| User documents (KYC) | DEFERRED — owner decision 6 Oct (ID scans are a privacy liability, CAPABILITY-MAP `driver-documents`) |

## Net new field for the lead thread

Reconciled 2026-12-11 with PR #257's catalogue (`.scratch/rea-gaps/catalogue.md`,
owner rule "take the good, leave the bad"): items already ruled there are marked
with their catalogue verdict — this list is candidates, not decided work, and
#257's kept tickets 01a–09 are the decided queue.

**Update 11 Dec 2026:** the owner approved P2–P4 and the four catalogue owner questions (tickets 03, 04a/04b, 10a/10b,
11). The lead ruled every remaining candidate in `.scratch/rea-gaps/catalogue.md` ("Candidates from the completeness
audit"): merge/split skip, package guidelines a false gap (SHIP-16), instruction presets skip, parcel tickets skip,
voice notes skip until G-STORAGE; saved presets, pending count and resend request shipped in #259.

1. **Shop options platform** (variants + combos/deals) — catalogue **G-H-08/09 SKIP for pilot** (merchants list sizes as separate items; money+schema L). Revisit post-pilot.
2. **Merge/split + captain refund request** — **lead: SKIP** (11 Dec; custody and money mid-trip for a rare case; parcel batching covers multi-parcel runs).
3. **Customer notifications inbox** — catalogue **G-H-12 SKIP** (new screen+table; order screens hold the state). #257 instead keeps notification-channel plumbing (tickets 08a–c).
4. **Saved search presets** — **shipped in #259** (device presets on the orders search).
5. **Structured delivery instructions + package guidelines text** — catalogue **G-U-06 adapt** for pickup-assistant needs (pickup note carries needs today); package guidelines **false gap** (11 Dec: SHIP-16 prohibited-goods confirmation); instruction presets **SKIP**.
6. **Parcel tickets in-transit + voice notes** — parcel ticket workflow **SKIP** (11 Dec: the support thread links the order; lost items are tickets 02a/02b); voice notes **SKIP until G-STORAGE**.
7. **Captain scan entry** (QR/barcode → handover code) — catalogue **G-S-02 SKIP for pilot** (native camera cost; revisit at merchant scale).
8. **Package protection** (declared-value cover) — catalogue **G-U-26 SKIP**.
9. **Label printing** — catalogue **G-S-02 SKIP for pilot** (revisit at merchant scale).
10. **Voice booking input** (Uber) — catalogue **G-U-50 SKIP**.
11. **Structured package size/type/count details** — catalogue keeps the narrower **piece-count** slice as tickets 04a/04b (`PackageTypeCount`; owner 11 Dec: the count never changes the price; ready-for-agent); full size details **SKIP** (11 Dec: two size options set one standard price, G-U-10).
12. **Pending-count segment + sender resend request** (Shiply dashboard parity) — **shipped in #259**.
13. **In-flight price edit** — catalogue **G-S-15 SKIP** (owner rule freezes the fare). Closed unless the owner reopens it.
14. **Accessibility settings surface** — catalogue **G-U-06 adapt / G-U-07 not a gap** (text scale to 2.0 already; A11Y-03 belongs to the design system). Remaining prefs (simple mode/easy-entrance/service-animal) **SKIP for the pilot** (11 Dec: the pickup note carries needs, G-U-06).
