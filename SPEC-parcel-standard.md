# SPEC: parcel-standard (fixed local and intercity parcel prices)

Status: owner instruction, 6 Oct 2026: "for طرود the driver may have 100 or more, for example, and every one can cost the
customer 20 ILS, the standard price for it. Fill any gaps or wrong logic in the app."

On 28 Nov the owner set the same-city fare to ₪10, including Tulkarm.

## Wrong logic found (measured in code, 6 Oct 2026)

1. **One job per driver.** `/api/jobs/:id/accept` and `/offer` refuse any driver with an active order
   (`vehicle_busy`), new-job alerts skip them, and the driver app disables Accept while one job is active
   (`useDriverWork().order`, a single order). A parcel courier works a route with dozens to hundreds of parcels.
2. **Parcels priced like taxi trips.** `parcelBase + parcelPerKm × km` (₪12 + ₪0.8/km: Ramallah→Nablus ₪49–55) plus
   minutes, night and checkpoint terms. The owner's standard is a flat ₪20 per parcel, as local parcel companies charge.
3. **Driver offers on parcels.** With a standard price there is nothing to bargain; a driver offering on 100 parcels
   one by one is noise for customers.
4. Accepting a job deletes the driver's last location (`driver_locations`), which would blank the live map of every
   other parcel the driver is carrying.

## Design

- Same-city parcels cost ₪10 before discounts when both stops are pinned and both pins resolve to the same declared
  served city. The intercity tariff applies when either pin is missing or the cities differ. It defaults to
  `parcelPrice` ₪20 and `parcelLarge` ₪10 extra for a large parcel.
  Plus still applies. Both `quote()` (Souq partner orders, old apps) and `smartPrice()` (booking, `/api/price`) use the
  same tariff and size rules.
- Parcel orders are fixed-price: `recommended_price` stays null, so drivers Accept (no offers); the road km is still
  stored for the job card.
- `canTake(active, service)` in `src/model.ts`, shared by server and app:
  - parcel job: allowed while every active order is a parcel and there are fewer than `PARCEL_LOAD` (200, a
    `ponytail:` knob, the owner said 100+);
  - ride / freight job: only with no active order (a passenger or a truckload is exclusive).
- Server: accept and offer use `canTake`; job alerts reach parcel drivers below the load limit; accepting keeps the
  driver's location when they already carry other orders.
- App: the driver holds a list of active orders; Accept on a job card follows `canTake`; the jobs screen shows
  "N parcels in your care" linking to Trips instead of a single current order.
- Booking shows "Standard parcel price" instead of the distance/time breakdown for parcels.

## Acceptance criteria

1. Same-city parcels pinned at both ends are ₪10 small/medium and ₪20 large. The intercity defaults are ₪20 small/medium
   and ₪30 large. A large parcel adds ₪10 on either tier (`parcelLarge`), the way other apps add a separate cost line
   (owner decision, 11 December 2026). Plus is 15% off by default. Booking and Souq quotes agree. Adding both pins to an unpinned quote
   requires a fresh quote if the fare category changes.
2. A driver with 3 active parcels can accept a 4th; with an active ride can accept nothing; with active parcels cannot
   accept a ride; at 200 parcels cannot accept a 201st.
3. Parcel orders have no driver offers (`fixed_price`); rides and freight keep offers.
4. Accepting a second parcel keeps the driver's live location on the first one.
5. Job alerts reach a driver carrying parcels for a new parcel job, not for a ride.
6. Tests: model unit tests for the price and `canTake`; API test for multi-accept, limits, offers refused, location
   kept, alerts; mutation-checked. Phone check: driver accepts two parcels and both appear in Trips. The customer sees
   the price that was shown at booking.

## Compatibility

Apps ≤ 1.0.7 compute their own quote and will be asked to re-confirm (409 `price_changed`) until updated; 1.0.8 gets
its price from the server. Admin-saved `parcelBase`/`parcelPerKm` values are ignored from now on.
