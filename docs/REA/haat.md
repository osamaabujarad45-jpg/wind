# HAAT — REA gap knowledge vs Wind

Provenance: REA pass 2026-12-11 on the phone's three HAAT packages
(evidence JSONs in `evidence/`): client **v21.0.5** (97 components,
complete), driver **v9.72** (77), courier **v1.2.0** (70). Public
context: HAAT targets cities without street addresses, cash-first,
expanded into the Palestinian territories (see ledger C4–C6).

## Observations [O]

- **Client** checkout is componentized: later-ordering
  (`ComponentOrderForLater`), order note (`ComponentOrderNote`),
  payment methods incl. promo-apply (`ComponentPayment10BisApplyCode`),
  payment summary, delivery method, and a free-delivery progress view
  (`DeliveryFeeProgressView`); saved locations
  (`MyLocationsActivity`/`AddEditLocationActivity`); separate business
  review model (`OrderReviewBusinessDetails`); market venue activity.
- **Courier/driver** realtime is MQTT + FCM event payloads per lifecycle
  step (assigned/cancelled/done/location-changed), a foreground
  location service, and current-tasks order models.
- Courier and driver share one code base — courier classes live under
  `com.haat.haatdriver.*` (namespace) [O].

## Inferences [I]

- HAAT's edge for addressless cities is operational, not structural:
  order-for-later, fee-progress nudges, separate store/courier ratings.
  Wind already has: order note (landmark note in shop checkout),
  separate merchant rating (`server/domain/shop.ts` merchant_rating),
  saved places (`SPEC-saved-places.md`), scheduled parcels/rides.
- Genuine gaps: **scheduled shop delivery** (ledger C12 — shop domain
  has zero `scheduled_for` handling; needs dispatch/pricing work in
  `server/domain/shop.ts`, not a UI toggle) and a **free-delivery
  threshold progress** cue (needs a policy decision: Wind shop delivery
  fee is per-shop policy today).

## Shipped in this change

Nothing HAAT-specific beyond the shared sender tools (recipient edit +
return-request also serve shop-adjacent parcels); HAAT patterns above
are recorded for the shop-scheduling follow-up.

## Adopt / skip

| Pattern | Verdict |
|---|---|
| Order-for-later for shop | Adopt next (needs server dispatch design — spec first) |
| Free-delivery progress | Adopt when a threshold policy exists |
| Separate business + courier ratings | Already in Wind |
| MQTT/FCM split realtime | Skip — Wind's live/push stack covers it |

## Unknowns [U]

- Combo/item-group menu shapes (client probes show menu/cart families;
  item-level structure not extracted).
- Whether haat.ps “هات” is the same company's consumer brand (C15).
- Server pricing/fees (C14).
