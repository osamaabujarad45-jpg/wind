# Spec: free-delivery progress cue (Wind shop cart)

Status: **approved by the owner on 11 Dec 2026: shop-funded, as recommended** (every Q1–Q7 recommendation
below). No threshold is invented here: each shop sets its own within the admin's range, and the offer is off until it
does.
Origin: REA ledger C4. HAAT client has a `DeliveryFeeProgressView` class; this is a pattern
reading only, with no code, assets or values taken from it.

## Today

- The delivery fee is set per shop: `merchants.delivery_fee_agorot`, default ₪10
  (`IN_CITY_DELIVERY_FARE`, `src/model.ts:146`). It is frozen at placement in
  `shop_orders` (`server/domain/shop.ts:528-530`).
- The captain is paid from the delivery fee. The captain may lower it down to ₪7, never
  up (`SHOP_DELIVERY_MIN_FARE`, `src/model.ts:147`; D-ShopFee).
- The cart already shows one progress-style line, for the shop minimum:
  `shopBelowMinimum` "Add {r} to reach the minimum." (`src/app/shop/cart.tsx:207,271`).
- **Wind has no free-delivery rule.** Waiving the fee means someone else pays the captain.
  That is a money rule, so it needs the owner.

## Owner policy (every recommendation approved, 11 Dec 2026)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Who pays the captain when the customer's delivery is free? | (a) the shop: a merchant-ledger debit at settlement; (b) Wind operating expenses; (c) split | (a) shop-funded. Each shop decides whether it wants the offer; Wind's margin is unchanged. |
| Q2 | Who sets the threshold? | per shop (merchant, within admin bounds); one global value; admin per shop | Per shop, set by the merchant. The admin sets the allowed range. Off by default. |
| Q3 | Is the service fee waived too? | yes / no | No, only the delivery fee. |
| Q4 | When is eligibility judged? (a) A shop-caused drop after placement (sold-out removal, weighed item lighter). (b) A customer basket edit before the shop accepts (`shop.ts:548-562` reprices). | frozen at placement; re-judged on every change | (a) Judged on the placement estimate and frozen, because the customer did not cause the drop. (b) Re-judged on the edited basket, like the minimum. |
| Q5 | When the customer's delivery is free and the order **completes**, is the captain's pay unchanged? And if the captain lowers the fee (D-ShopFee, `main.ts:3884-3894`)? | yes / reduced | The captain gets the full stored fee from the Q1 funder. A captain's lowering reduces what the funder pays, not the customer, who already pays ₪0. Ledger tests. |
| Q6 | When an order does **not** complete, does the shop reimburse Wind? Today the customer pays nothing and the captain is paid from Wind operating expenses: support cancel while `accepted` (DLV-23; `shop.ts:1098-1109`), and failed delivery, return or reattempt (DLV-25; `shop.ts:1072-1084`). This is a separate, per-reason decision, not derived from what the customer would have paid. | never / per reason / always | Never: noncompletion stays on Wind operating expenses as today, so a free-delivery offer costs the shop only on completed orders. The funder's debit posts at completion with the delivery transfer. |
| Q7 | A free-delivery order that **completes after an approved reattempt**: today the captain gets one extra delivery fee from Wind operating expenses (`shop.ts:1072`, `payTrip` at `:1087-1091`). Does the Q1 funder pay that extra fee? | Wind / funder | Wind, as today: the funder pays the stored delivery fee once, never the reattempt. Ledger test for a completed reattempted free-delivery order. |

The answers decide the server rule, the ledger transfer (Q1) and the receipt line. Only
then is a full spec written. Its content is conditional on the answers: a per-shop
threshold column only if Q2 picks per shop, a placement snapshot, ledger tests, and
receipt rendering reused from the existing breakdown.

**One price everywhere (required in that spec).** The server is the only judge of
eligibility. It returns the waived fee in the quote or cart response, and the client
renders that value; the client never decides eligibility itself (the build spec below allows a preview the server
re-checks). The cart breakdown,
the total, the Place order button amount, the placement request, the order screen and
the receipt then show the same delivery figure. A test asserts all six agree for a basket
just below and just above the threshold.

**The lower-fee note.** Today the cart says a captain may lower the delivery fee
(`src/shop-pricing-views.tsx:10-19`, rendered in `src/app/shop/cart.tsx:316`). It is hidden when delivery is free, because the customer pays nothing to
lower. Showing both would contradict each other.

## UI sketch (proposal; the design system decides)

It joins the existing minimum caption (`src/app/shop/cart.tsx:270`, "Minimum ₪ 30"), so the
screen gains no new component and no new row. The minimum stays visible, as SRS DLV-03
requires before checkout. One new short string pair.

```
 Items                                   Section
 Minimum ₪ 30 · Add ₪ 6 for free delivery    the existing caption, cue appended
 ── lines ──
 Delivery                 ₪ 10   Free    MoneyLine with strikeValue once reached
```

- Text only. The kit has no progress bar (`src/wind-kit.tsx`). A HAAT-style bar would
  need a design-system change first: a doc, a kit component and the affected screens
  together, through design review. This spec does not propose one.
- New copy: `shopFreeDeliveryShort` "Add {r} for free delivery" / "أضف {r} لتوصيل مجاني".
  Once reached, the breakdown's Delivery row uses the existing `MoneyLine` `strikeValue`
  (₪ 10 struck through, "Free"); there is no banner and no celebration.
- Shown only when the shop has a threshold (Q2) and the minimum is met; below the minimum,
  today's shortage line (`shopBelowMinimum`) is unchanged.
- Accessibility: one sentence in the caption. Today `MoneyLine`'s accessible label omits
  `strikeValue` (COMPONENTS §5; wind-design skill §§4, 7.1), so a screen reader would
  say only "Delivery, Free". The kit's `MoneyLine` label must include the struck amount
  ("Delivery free, was ₪ 10"), with localized copy. That is a kit change: the
  `MoneyLine` API, its entry in the components doc, and a test for every existing
  `strikeValue` caller, under design review. The design system's Arabic line-height rule
  applies.
- Budget: the design-check counts only **explanatory** keys referenced in a file (8+ words,
  or a 4+-word sentence ending in a full stop; `scripts/design-check.mjs:18-27`). The cue
  is 5 words in English and 4 in Arabic with no full stop, so it is not explanatory and
  the cart's budget does not move. Keep it that short.
- Review: Codex Hub `gpt-6.2-astra` design review against `docs/design/SYSTEM.md`,
  `node scripts/design-check.mjs`, and an A53 check in Arabic and English.

## Build spec (lead, 11 Dec 2026, from the approved answers; revised after Ember's review)

Tickets: `.scratch/rea-gaps/issues/P3a-free-delivery-server.md` (server, money + schema) and
`P3b-free-delivery-app.md` (merchant setting, admin range, cart cue, order and receipt lines, kit `MoneyLine` label).

**Data (additive; SQLite and the next free PostgreSQL migration at build time).**
- `merchants.free_delivery_from_agorot INTEGER NULL`: the shop's threshold on the goods estimate. NULL = no offer
  (the default for every shop).
- `shop_orders.delivery_waived INTEGER NOT NULL DEFAULT 0` (0 or 1): what the customer was promised, frozen at
  placement (Q4a) and re-judged only by a customer basket edit before accept (Q4b).
- Two admin settings beside the other shop settings in `src/model.ts`: `shopFreeDeliveryMinAgorot` and
  `shopFreeDeliveryMaxAgorot`, in raw agorot (unlike the shekel-denominated money settings beside them), both 0 by
  default, both added to `zeroAllowedSettings` and given a ceiling of 100000 (₪1,000, the
  merchant minimum-order cap) in `settingCeilings`. While the maximum is 0 the offer is unavailable to every shop; no threshold is invented in code.

**Meaning of the stored fee does not change.** `shop_orders.delivery_fee_agorot` and `orders.price` stay the
captain's delivery pay (D-ShopFee still lowers them). The customer's delivery charge is
`customerDelivery = delivery_waived ? 0 : delivery_fee_agorot`, one helper in `src/model.ts` beside `goodsCapFor`.
Every customer total uses it:
- server, `server/domain/shop.ts`: placement cap and cash ceiling (`place()`), basket-edit cap and ceiling, consent
  repricing, the merchant-change evaluation fees (`evaluateChange` input), `doorCash`'s expected cash, the order view's
  `cashAgorot`, and the placement check: `expectedDeliveryFeeAgorot` is compared with the recomputed customer charge,
  not the merchant fee;
- app: the cart, the consent panel total and delivery line (`src/shop-ui.tsx`), the receipt delivery line, and the
  captain's "collect from customer" figure (`shopDeliveryBreakdown.collect`). `ShopView` gains `deliveryWaived`.
Captain pay figures (fee chips, earn, commission) keep reading the stored fee. The lowered-fee card shows no customer
saving when delivery is waived.

**Rule (server-judged).** `delivery_waived = threshold != null && goods estimate >= threshold`, computed server-side
in `place()` and the customer basket edit from the stored threshold and settings. The app may preview the same result
with the shared pure helper (as with `goodsCapFor`) and send `expectedDeliveryFeeAgorot`; the server recomputes the
customer charge and replies 409 `price_changed` on mismatch, so the client preview never decides eligibility or the
charged total. Once the order exists, all six places read the server's `deliveryWaived`. A shop-caused drop later
(sold-out removal, a lighter weighed item) never un-waives (Q4a). The service fee is never waived (Q3).

**Money at completion (Q1, Q5, Q6, Q7): the shop's goods money pays the captain at the door.** The captain keeps the
stored fee out of the door cash on every completed order, as today, so the settlement formula (`shopDue`,
`server/main.ts`) does not change and captain earnings (`/api/driver/earnings`) change only by one exclusion (below). On a waived order the customer hands over goods +
service only, so the fee the captain keeps comes out of the goods cash, and the shop funds it. With final goods G,
service S, stored fee F (after any captain lowering) and `fund = waived ? min(F, G) : 0`:
- `afterFinish`: the remittance due is `G + S - fund`; `atDoor = max(0, collected - F)` and `held = min(due, atDoor)`
  as today; `door_short` is `held - due` and `door_over` is `atDoor - held`, as today. An exact door posts neither.
  Cases, on an exact customer door (goods + service):
  (a) `G >= F`: the shop funds F; no door row.
  (b) `F - S <= G < F` (a shop-side drop; the waiver never un-waives, Q4a): the shop funds G; `door_short` is
      `-(F - G)`, so Wind pays what the shop cannot.
  (c) `G + S < F` (a drop removed almost every item): the shop funds G; `door_short` is `-S`; the captain keeps all the
      door cash and is still owed the gap, `max(0, F - collected)` (`F - G - S` on an exact door, zero once the door
      reached F, and larger on a short door: Wind absorbs a customer shortfall here as `door_short` does elsewhere, so
      the captain always ends with F; no row when the gap is zero; signs as `payTrip`: captain book `+gap`, Wind
      `opex_trip` `-gap`), which Wind pays once as a captain-book row of kind `free_delivery_gap`
      (ref `shop-free-delivery-gap-{id}`) with its Wind `opex_trip` row (ref `shop-free-delivery-gap-opex-{id}`) and,
      on PostgreSQL, its own trip journal (`businessRef` `order:{id}:shop_free_delivery_gap`, so it never collides with
      a reattempt's `order:{id}:shop_trip`; kind `adjustment`, reason "Captain delivery fee, shop free-delivery gap"). `shopDue` already subtracts every captain-book row, so it settles; the
      earnings trip sum excludes kind `free_delivery_gap`, because `orders.price` already counts F.
  When G < F, Wind's rows together carry `F - G` on an exact door (`door_short` alone in case (b), `door_short` plus
  the gap row in case (c)).
- merchant book: one `free_delivery` row of `-fund`, ref `shop-free-delivery-{id}`, beside today's `goods` and
  `commission` rows. The merchant balance can go below zero only if `fund` plus the goods commission exceeds G; the
  payout cap (`payableAgorot`, `shop.ts` MER-07) already refuses a payout above the balance, so a negative balance
  carries until later orders cover it.
- PostgreSQL collection journal (`deps.journal(..., 'collection', ...)` in `afterFinish`): the goods leg is
  `min(G - fund, held)`, the service leg `held - goodsLeg`, the over leg `atDoor - held`. Every leg is zero or more
  (the ledger refuses a negative one), the receivable debit equals their sum, and the shop goods payable is credited
  `G - fund` on an exact door.
- `unsettledGoods` (the merchant payout hold) keeps holding the full goods until the captain's cash clears; that is
  conservative and stays unchanged.
- In case (a), no captain-book row and no Wind row on an exact door: Wind's commission on delivery is unchanged, and Wind's net
  equals a normal order.
A reattempt's extra fee stays Wind's operating expense (`payTrip` retry, unchanged). Cancellations, failed deliveries
and returns post exactly what they post today (Q6): the shop pays only for completed orders. A later goods refund posts
what it posts today and leaves the `free_delivery` row alone (the delivery happened).
The merchant setting refuses a threshold below the shop's own delivery fee, so at placement the goods always cover it.

**Merchant and admin.** `POST /api/merchant/settings` accepts `freeDeliveryFromAgorot` (an integer inside the admin
range and not below the shop's delivery fee, or null to stop the offer; 409 `free_delivery_unavailable` while the maximum is 0). Changing the range later
does not touch a shop's stored value; a value outside the new range is ignored by placement until the shop saves a
valid one. The merchant view and the shop listing return the threshold.

**Tests (SQLite and PostgreSQL).** Just below and just above the threshold: the placement total, door cash, the order
view and the receipt agree. Basket edit across the threshold both ways. A shop-caused drop keeps the waiver. At
completion, exact door: the merchant `free_delivery` row is `-F` (also after a captain lowering); the captain's
earnings equal a normal order with the same stored fee; the captain's `shopDue` is the normal order's minus F (the
captain keeps F of the goods cash); no `door_short`; the merchant balance is `G - commission - F`; on PostgreSQL the
journal balances and the goods payable credit is `G - F`. Over- and under-collection post only the customer's excess
or shortfall. In cases (b) and (c) the shop funds G and no journal leg is negative.
Case (b): `door_short = -(F - G)`, no gap row. Case (c): `door_short = -S`, a `free_delivery_gap` row of `F - G - S`,
earnings gross F, and with an approved reattempt both trip journals post without an idempotency conflict; with
an over-collected door the gap shrinks to `max(0, F - collected)` and `shopDue` pays the fee once; on a short door
(collected `G + S - X`) the gap is `F - G - S + X` and the captain still nets F; a gap of zero posts no row.
Reattempt adds only Wind's opex row; cancel, fail and return post today's rows and no `free_delivery` row; a refund
leaves `free_delivery`. Admin maximum 0 refuses the merchant setting; a threshold below the shop's delivery fee is
refused. Two reviews from two routes, neither the writer (money).
