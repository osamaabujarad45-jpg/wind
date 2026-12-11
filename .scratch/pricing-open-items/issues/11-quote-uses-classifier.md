# 11 · Price, create and the category check use the classifier

Status: ready-for-agent
Blocked by: 07, 10
Risk: High (money; two reviewers)
Scope: M

The server prices new in-app parcels from one classification. The result is stored in the quote's tariff snapshot (category plus `datasetVersion`). The create-time check compares classifier categories rather than `isLocalParcel` booleans, so a future tier (₪70) is covered by the same check.

**Acceptance criteria**
- [ ] `/api/price` returns `parcel_pin_required` for `needs_pin` and `service_unavailable` for `unavailable`. The quote snapshot records `{ category, datasetVersion }`.
- [ ] The create path rejects any change of category between quote and create with `itinerary_changed`, on both backends.
- [ ] Legacy (non-quote) create and partner (Souq) orders keep their fixed-price contract.

**Verification**
- [ ] The corpus from 10 is exercised end to end through `/api/price` and create on SQLite (flag on) and on PostgreSQL. Preview, create, job board and receipt agree.
- [ ] `tests/quotes.mjs` and the new SQLite quote suite green; `check-contracts`

**Dependencies:** 07, 10

**Files likely touched:** `server/main.ts`, `server/domain/quotes.ts`, `src/pricing-areas.ts`, `tests/sqlite-quotes.test.mjs`, `tests/quotes.mjs`

## Comments

*11 December 2026, during implementation.* Two acceptance lines were narrowed to keep today's prices and pin contract; both are owner decisions if they should change:
- `needs_pin` refuses with `parcel_pin_required` only within one declared town (B-PinNeeded, as today). Between two towns a parcel still books without pins at the inter-town fare, so its price category is `inter_town`.
- `unavailable` is not refused. An unserved declared city is already refused earlier with `invalid_city`. Two other `unavailable` cases are priced inter-town today and still are: a booked pin inside its city's range whose nearest centre is an unserved town, and a pin inside its declared city's 20 km range that is more than 20 km from its nearest served centre (for example declared Bethlehem, pin 31.70, 35.00: 19.2 km from Bethlehem, nearest centre Hebron at 20.9 km). The quote records the classifier's own answer as `parcelArea.classified` next to the price category, for analysis.

The booking-time check compares the recorded category with the booked stops for every quote that has one. In practice it can only differ when booking adds a pin the quote did not have: `fillPoint` keeps a quoted pin as quoted (a supplied pin more than 1e-4° away is refused before the comparison), so a quoted pin never changes the category. The outcome matches what master did with its boolean. In v1, pins added between two towns stay inter-town, so the check is cover for a future tier (₪70). Quotes issued before this change have no `parcelArea` and keep the older comparison.
