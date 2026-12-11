# Spec: free-delivery progress cue (Wind shop cart)

Status: **approved by the owner on 11 Dec 2026: shop-funded, as recommended** (every Q1–Q7 recommendation
below). No threshold is invented here: each shop sets its own within the admin's range, and the offer is off until it
does.
Origin: REA ledger C4. HAAT client has a `DeliveryFeeProgressView` class; this is a pattern
reading only, with no code, assets or values taken from it.

## Today

- The delivery fee is set per shop: `merchants.delivery_fee_agorot`, default ₪10
  (`IN_CITY_DELIVERY_FARE`, `src/model.ts:128`). It is frozen at placement in
  `shop_orders` (`server/domain/shop.ts:522`).
- The captain is paid from the delivery fee. The captain may lower it down to ₪7, never
  up (`SHOP_DELIVERY_MIN_FARE`, `src/model.ts:129`; D-ShopFee).
- The cart already shows one progress-style line, for the shop minimum:
  `shopBelowMinimum` "Add {r} more" (`src/app/shop/cart.tsx:197,260`).
- **Wind has no free-delivery rule.** Waiving the fee means someone else pays the captain.
  That is a money rule, so it needs the owner.

## Owner policy (every recommendation approved, 11 Dec 2026)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Who pays the captain when the customer's delivery is free? | (a) the shop: a merchant-ledger debit at settlement; (b) Wind operating expenses; (c) split | (a) shop-funded. Each shop decides whether it wants the offer; Wind's margin is unchanged. |
| Q2 | Who sets the threshold? | per shop (merchant, within admin bounds); one global value; admin per shop | Per shop, set by the merchant. The admin sets the allowed range. Off by default. |
| Q3 | Is the service fee waived too? | yes / no | No, only the delivery fee. |
| Q4 | When is eligibility judged? (a) A shop-caused drop after placement (sold-out removal, weighed item lighter). (b) A customer basket edit before the shop accepts (`shop.ts:541` reprices). | frozen at placement; re-judged on every change | (a) Judged on the placement estimate and frozen, because the customer did not cause the drop. (b) Re-judged on the edited basket, like the minimum. |
| Q5 | When the customer's delivery is free and the order **completes**, is the captain's pay unchanged? And if the captain lowers the fee (D-ShopFee, `main.ts:3789`)? | yes / reduced | The captain gets the full stored fee from the Q1 funder. A captain's lowering reduces what the funder pays, not the customer, who already pays ₪0. Ledger tests. |
| Q6 | When an order does **not** complete, does the shop reimburse Wind? Today the customer pays nothing and the captain is paid from Wind operating expenses: support cancel while `accepted` (DLV-23; `shop.ts:1092-1101`), and failed delivery, return or reattempt (DLV-25; `shop.ts:1069-1084`). This is a separate, per-reason decision, not derived from what the customer would have paid. | never / per reason / always | Never: noncompletion stays on Wind operating expenses as today, so a free-delivery offer costs the shop only on completed orders. The funder's debit posts at completion with the delivery transfer. |
| Q7 | A free-delivery order that **completes after an approved reattempt**: today the captain gets one extra delivery fee from Wind operating expenses (`shop.ts:1066`, `payTrip` at `:1081-1084`). Does the Q1 funder pay that extra fee? | Wind / funder | Wind, as today: the funder pays the stored delivery fee once, never the reattempt. Ledger test for a completed reattempted free-delivery order. |

The answers decide the server rule, the ledger transfer (Q1) and the receipt line. Only
then is a full spec written. Its content is conditional on the answers: a per-shop
threshold column only if Q2 picks per shop, a placement snapshot, ledger tests, and
receipt rendering reused from the existing breakdown.

**One price everywhere (required in that spec).** The server is the only judge of
eligibility. It returns the waived fee in the quote or cart response, and the client
renders that value; the client never computes eligibility itself. The cart breakdown,
the total, the Place order button amount, the placement request, the order screen and
the receipt then show the same delivery figure. A test asserts all six agree for a basket
just below and just above the threshold.

**The lower-fee note.** Today the cart says a captain may lower the delivery fee
(`src/shop-pricing-views.tsx:10-19`, rendered in `src/app/shop/cart.tsx:304`). It is hidden when delivery is free, because the customer pays nothing to
lower. Showing both would contradict each other.

## UI sketch (proposal; the design system decides)

It joins the existing minimum caption (`src/app/shop/cart.tsx:259`, "Minimum ₪ 30"), so the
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

## Build spec (lead, 11 Dec 2026, from the approved answers)

Tickets: `.scratch/rea-gaps/issues/P3a-free-delivery-server.md` (server, money + schema) and
`P3b-free-delivery-app.md` (merchant setting, admin range, cart cue, receipts, kit `MoneyLine` label).

**Data (additive; SQLite and the next free PostgreSQL migration at build time).**
- `merchants.free_delivery_from_agorot INTEGER NULL`: the shop's threshold on the goods estimate. NULL = no offer
  (the default for every shop).
- `shop_orders.delivery_waived INTEGER NOT NULL DEFAULT 0` (0 or 1): what the customer was promised, frozen at
  placement (Q4a) and re-judged only by a customer basket edit before accept (Q4b).
- Two admin settings beside the other shop settings (`src/model.ts` defaults and bounds):
  `shopFreeDeliveryMinAgorot` and `shopFreeDeliveryMaxAgorot`, both 0 by default. While the maximum is 0 the offer is
  unavailable to every shop; no threshold is invented in code.

**Meaning of the stored fee does not change.** `shop_orders.delivery_fee_agorot` and `orders.price` stay the
captain's delivery pay (D-ShopFee still lowers them). The customer's delivery charge becomes
`delivery_waived ? 0 : delivery_fee_agorot`. Every place that adds the delivery fee to what the customer pays uses
that one helper: the cash cap and ceiling at placement and basket edit, consent repricing, door cash (`doorCash`,
`afterFinish`'s at-door split) and the order/receipt view. The captain-facing fee chips and earnings keep reading the
stored fee.

**Rule (server only).** `delivery_waived = threshold != null && goods estimate >= threshold`, judged in `place()`
and in the customer basket edit before accept. A shop-caused drop later (sold-out removal, a lighter weighed item)
never un-waives (Q4a). The service fee is never waived (Q3). The same pure function lives in a shared module the server
and the app both import, and the placement request carries `expectedDeliveryFeeAgorot` as the customer saw it: a
client that disagrees with the server gets the existing 409 `price_changed` instead of a different total. The six
places named under "One price everywhere" read the server's `deliveryWaived` once the order exists.

**Money at completion (Q1, Q5, Q6, Q7).** For a completed order with `delivery_waived = 1`, in the same transaction
as today's goods and commission rows, with idempotent refs:
- merchant book: `free_delivery`, minus the stored fee (after any captain lowering), "Free delivery for the customer";
- captain book: `trip_pay`, plus the same amount, because the customer handed over no delivery cash.
Wind's commission on delivery is unchanged. A reattempt's extra fee stays Wind's operating expense (`payTrip` retry,
unchanged). Cancellations, failed deliveries and returns post exactly what they post today (Q6): the shop pays only
for completed orders.

**Merchant and admin.** `POST /api/merchant/settings` accepts `freeDeliveryFromAgorot` (an integer inside the admin
range, or null to stop the offer; 409 `free_delivery_unavailable` while the maximum is 0). Changing the range later
does not touch a shop's stored value; a value outside the new range is ignored by placement until the shop saves a
valid one. The merchant view and the shop listing return the threshold.

**Tests (SQLite and PostgreSQL).** Just below and just above the threshold: the cart response, the placement total,
door cash, the order view and the receipt agree. Basket edit across the threshold both ways. A shop-caused drop keeps
the waiver. Ledger at completion: merchant debit = captain credit = stored fee, also after a captain lowering;
reattempt adds only Wind's opex row; cancel, fail and return post today's rows and no `free_delivery` row. Admin range
0 refuses the merchant setting. Two reviews from two routes, neither the writer (money).
