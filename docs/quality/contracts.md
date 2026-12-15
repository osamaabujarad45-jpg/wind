# Wind quality contracts

These rules resolve conflicting historical descriptions for the parcel pilot.
Use the [SRS](../requirements/SRS-2026-11-16-wind-one-app.md) and preserve
installed clients’ response shapes. A rule here is a test requirement.
The [checklist](../../tasks/quality-todo.md) records implementation progress.

## Location and ETA

| Boundary | Rule | Source and verification |
|---|---|---|
| Capture | Request samples at 3 s only in the authorized tracking context. Measure collection cost independently of uploads. | `src/background-location.ts`, Q10 and Q13 locked-screen trials |
| Transmission | NFR-03 sets a 2 s floor. Use 5 s when speed exceeds 2.5 m/s with valid accuracy up to 50 m, otherwise 15 s. Bound failed sends too. | `src/location-delivery.ts`, `tests/background-location.test.mjs` |
| Local sharing status | Only a successful receipt for this context under 60 s old indicates sharing. | `src/background-location.ts`, Q10 restart and permission cases |
| Marker | Use server time and elapsed time. Below 30 s is current, 30–59 s is reconnecting, from 60 s show stale or paused. Retain a last known public fix through 120 s at most. End tracking immediately on loss of authorization or terminal state. | TRK-01, `src/location-state.ts`, `tests/shared-location.test.mjs`, `tests/share.test.mjs` |
| Public ETA | Require the same authorized driver, stage, cities and current fix, with a known stop order. Reject future times and expire at the earlier of 30 s after the fix or 30 s after calculation. Recheck after routing. | TRK-02, `server/domain/journey.ts`, `tests/route.test.mjs`, `tests/journey-contracts.test.mjs` |

The 120 s display limit in earlier map material does not extend ETA validity.
Both installed and versioned callers get null minutes and no driver approach
when the estimate is invalid. Only `journeyProtocol=1` adds the valid range.
A city-to-city road can remain visible without a driver estimate.

## Other boundaries

- **Maps (Q08–Q09).** MAP-10 and MAP-11 require a text equivalent and real
  road geometry. A routing failure leaves pins and text. A renderer failure
  can use the diagram fallback with verified geometry only. The
  [map design](../design/system-2026-12/MAP.md) specifies the failed pin
  panel. Test missing routes separately from missing tiles, gestures and CSP
  in `tests/map-security.test.mjs`, `tests/booking-map-feedback.test.mjs`
  and physical acceptance.
- **Public tracking (Q06/Q11).** Use the explicit `trackView` projection in
  `server/main.ts`. Never include exact private endpoints, contact details,
  codes, notes, prices or account IDs. A closed order permits a final status
  for up to 24 h from its last update. Revocation takes effect immediately.
  Compare HTTP and realtime behavior with `tests/share.test.mjs` and
  `server/domain/realtime.ts`.
- **Push (Q05/Q17).** NTF-01 records historical Android delivery.
  Verify provider configuration, recipient scope, token removal and
  post-commit delivery with `tests/push-server.test.mjs` and the signed APK.
  Keep iOS evidence separate.
- **Storage (Q07/Q15).** SQLite remains the pilot runtime. Exercise the
  supported subset on both dialects. Verify unsupported operations fail
  closed. Run PG18 persistence, PG16 parity and the [restore drill](../operations/restore.md)
  independently. A parity pass does not authorize a cutover.
