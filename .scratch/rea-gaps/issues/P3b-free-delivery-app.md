# P3b · Free-delivery offer (app)

Status: ready-for-agent
Blocked by: P3a
Spec: `SPEC-free-delivery-progress.md` ("UI sketch" and "Build spec")
Size: M · Gates: design → Codex Hub `gpt-6.2-astra` implements or reviews (Kimi as fallback), A53 check

## Acceptance criteria

- [ ] Cart: the cue joins the existing minimum caption (`shopFreeDeliveryShort`, one string pair); once reached, the
      Delivery row uses `MoneyLine` `strikeValue`; the lower-fee note is hidden when delivery is free. No new row,
      no progress bar, no banner.
- [ ] The cart, total, Place order amount, consent panel (`src/shop-ui.tsx` delivery line and total), order screen and
      receipt delivery line show the server's figure (`deliveryWaived`); the captain's "collect from customer" figure
      excludes a waived fee; the lowered-fee card claims no customer saving when delivery is waived.
- [ ] Kit `MoneyLine`: the accessible label includes the struck amount ("Delivery free, was ₪ 10"), localized; the
      components doc entry and a test for every existing `strikeValue` caller change in the same PR.
- [ ] Merchant settings: set or clear the threshold inside the admin range. Admin settings: the range, entered in
      shekels and stored in raw agorot (the two new settings are agorot, unlike their shekel neighbours).
- [ ] `node scripts/design-check.mjs` budget does not rise; `npm run screens` refreshed; A53 in Arabic and English.

## Files likely touched (M, about 9)

src/app/shop/cart.tsx, src/shop-cart.ts (cart carrier and reorder), src/shop-pricing-views.tsx, src/shop-ui.tsx, src/app/receipt/[id].tsx, src/wind-kit.tsx
(+ its entry in `docs/design/system-2026-12/COMPONENTS.md`), src/copy.ts, the merchant settings screen
(`src/app/merchant/shop.tsx`), the admin settings screen (`src/app/admin/settings.tsx`)
