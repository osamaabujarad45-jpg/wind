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

1. **Shop options platform** (variants + combos/deals): one spec covering HAAT deal/meal/product shapes and Shiply configurable options; prerequisite for scheduled shop delivery pricing sanity.
2. **Merge/split + captain refund request**: custody/money implications — prioritise above convenience items (Astra review).
3. **Customer notifications inbox**: list endpoint over existing notice/push records + one screen; design-budget headroom required.
4. **Saved search presets**: client-only, small; needs copy budget.
5. **Structured delivery instructions + package guidelines text**: small booking-surface additions; copy-budget gated.
6. **Parcel tickets in-transit + voice notes**: chat-adjacent; moderation/storage design needed.
7. **Captain scan entry** (QR/barcode → handover code): camera dependency decision.
8. **Package protection** (declared-value cover): insurance/provider decision.
9. **Label printing**: merchant/captain workflow spec.
10. **Voice booking input** (Uber): accessibility; evaluate platform speech support cost.
11. **Structured package size/type/count details** (Uber Connect size details + `PackageTypeCount`): Wind has tiers + free-text detail only; structured per-package dims/count/declaration. Owner decision on whether it earns its booking-friction cost.
12. **Pending-count segment + sender resend request** (Shiply dashboard parity): small completions of the shipped PARTIAL rows — open-parcel count on the orders strip (reuse existing labels; design budget) and a sender-initiated resend ask mirroring return-request semantics.
13. **In-flight price edit**: owner decision only (money-adjacent); do not spec until decided.
14. **Accessibility settings surface**: hearing mode exists in-trip; vision/simple-mode/easy-entrance/service-animal/pickup-assistant prefs are the gap. Accessibility-first spec, reuse announcements infrastructure.
