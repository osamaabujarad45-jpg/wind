# P2b · Scheduled shop delivery (app)

Status: ready-for-agent
Blocked by: P2a
Spec: `SPEC-scheduled-shop-delivery.md` §8
Size: S · Gates: design → Codex Hub `gpt-6.2-astra` (Kimi as fallback), A53 walk of Now / Later

## Acceptance criteria

- [ ] Shop checkout: a Now / Later choice with kit components only, offered only when the server flag is on and the
      shop accepts later; slots on the 30-minute grid inside the horizon; each new error has its Arabic and English copy.
- [ ] The order card shows "Scheduled for <day, time>".
- [ ] Merchant settings: the `accepts_later` opt-in. Admin settings: `deliveryLegMinutes`.
- [ ] Design-check budget does not rise; `npm run screens` refreshed.

## Files likely touched (5)

src/app/shop/cart.tsx (checkout), the order card that already shows `scheduledFor` (src/parts.tsx), src/copy.ts,
the merchant settings screen (`src/app/merchant/shop.tsx`), the admin settings screen (`src/app/admin/settings.tsx`)
