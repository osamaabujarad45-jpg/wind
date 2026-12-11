# Spec: free-delivery progress cue (Wind shop cart)

Status: **policy question only. Do not build** until the owner sets the fee-threshold
policy (Q1–Q5). No threshold is invented here.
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

## Owner policy questions

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Who pays the captain when the customer's delivery is free? | (a) the shop: a merchant-ledger debit at settlement; (b) Wind operating expenses; (c) split | (a) shop-funded. Each shop decides whether it wants the offer; Wind's margin is unchanged. |
| Q2 | Who sets the threshold? | per shop (merchant, within admin bounds); one global value; admin per shop | Per shop, set by the merchant. The admin sets the allowed range. Off by default. |
| Q3 | Is the service fee waived too? | yes / no | No, only the delivery fee. |
| Q4 | If goods fall below the threshold after placement (sold-out removal, weighed item lighter), does the fee come back? | judged on the placement estimate; re-judged on final goods | Judged on the placement estimate and frozen, because the customer did not cause the drop. |
| Q5 | Is the captain's pay unchanged? | yes / reduced | Yes. The captain gets the full delivery fee from the funder in Q1, and D-ShopFee lowering stays as it is. |

The answers decide the server rule, the ledger transfer (Q1) and the receipt line. Only
then is a full spec written: a `merchants.free_delivery_from_agorot` column, a placement
snapshot, ledger tests, and receipt rendering reused from the existing breakdown.

## UI sketch (proposal; the design system decides)

It reuses the minimum-shortage slot, so the screen gains no new component and almost no
new text. The design-check budget for `src/app/shop/cart.tsx` may only go down, so the cue
**replaces** the minimum line when the minimum is met; it is never added next to it. One
new string pair.

```
 Items                                   Section
 Add ₪ 6 for free delivery               caption (replaces "Minimum ₪ 30" once met)
 ── lines ──
 Delivery                 ₪ 10   Free    MoneyLine with strikeValue once reached
```

- Text only. The kit has no progress bar (`src/wind-kit.tsx`). A HAAT-style bar would
  need a design-system change first: a doc, a kit component and the affected screens
  together, through design review. This spec does not propose one.
- New copy: `shopFreeDeliveryShort` "Add {r} for free delivery" / "أضف {r} لتوصيل مجاني".
  Once reached, the breakdown's Delivery row uses the existing `MoneyLine` `strikeValue`
  (₪ 10 struck through, "Free"); there is no banner and no celebration.
- Shown only when the shop has a threshold (Q2) and the minimum is met.
- Accessibility: one sentence in the caption; the struck amount is read as
  "Delivery free, was ₪ 10". The design system's Arabic line-height rule applies.
- Review: Codex Hub `gpt-6.2-astra` design review against `docs/design/SYSTEM.md`,
  `node scripts/design-check.mjs`, and an A53 check in Arabic and English.
