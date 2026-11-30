# Map exploration task notes

Job: a customer looking at the West Bank map should quickly learn which useful public places are nearby and choose a trustworthy destination without opening a large control.

Primary action: tap a compact nearby-place row to reuse its exact pin in booking.

Inventory: map camera and labels, current-location control, saved/recent places, active-order card, service selector, booking entry, nearby-car text, road status, refresh, loading/error states, and offline behavior. Keep all existing controls. Add a small expanded-sheet nearby-place section only when a fresh location exists. Rows keep the existing list-row treatment and call/website affordances.

Constraints: use the existing Wind design system, Arabic-first copy, compact rows, no new provider, no service-area expansion, and keep all place selection behind explicit booking confirmation.
