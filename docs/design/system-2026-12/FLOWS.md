# Flows

Board **Flows** (page "Start here") draws these. Scenario numbers follow `docs/design/FLOWS-2026-11-26-one-app-profiles.md` §5. Taps exclude typing; *target* = a budget to measure, not a measurement.

## Personal

**F1 · Ride to a saved place (S2)** — Home (Ride remembered) → tap a shortcut row → Review → Request ₪ 34. *Target: 2 taps.* With search: Home → pill → result → Review → Request (3 taps). A new exact spot adds Set on map → Confirm (+1).

**F2 · Ride to a new spot** — Home → pill → "Set on map" → drag (pin lifts, panel holds its height) → Confirm destination → Review → Request. If the pickup is not where GPS says: tap the pickup line in the route card → Search → Set on map → Confirm pickup.

**F3 · Live ride** — Finding a driver (offers may arrive: Accept one, or wait for an Accept at the recommended price) → Driver heading to pickup (call/message, share) → Driver at pickup (free-waiting countdown) → On the way (trip code shown, Safety in reach) → Arrived (pay cash, give the code) → Receipt and rating (driver ★ and price ★, report window).

**F4 · Parcel to someone without Wind (S4)** — Home → Send → pill "Where are you sending it?" → place → Review shows sizes → Send details (what, recipient, who pays) → Request delivery → share the tracking link and code with the recipient → On the way → Delivered (recipient gives the code to the captain).

**F5 · Shop order (S5)** — Home → Shop → Shops → a shop → items → View cart → Cart (address pin set, breakdown, cash) → Place order → Home with a live strip (the shop has 5 min) → if an item runs out: The shop asks (countdown) → accept or remove → Preparing → captain on the way → Delivered.

**F6 · First launch (S1)** — Home works signed out (search, pin, review). At Request: Sign up sheet over the review; on success the draft is requested. A registered phone opens Sign in and keeps the draft.

**F7 · Switching profiles (S8, S9)** — Home → ProfileChip → Switch profile → Captain (offline Jobs) or the shop (Orders). Online captain → one confirm "Go offline and switch?". A job in hand → "Finish your current job to switch" with Resume job.

## Captain

**F8 · Take a job** — Jobs offline → Go online (location asked here if missing) → job board → tap a job (or an incoming offer opens itself) → Accept ₪ X, or Offer your price → To pickup → I've arrived (starts the waiting clock) → Start trip (parcel: pickup code) → At destination → Collect cash (variance if any) → trip code → Earnings updates.

**F9 · Road blocked (S11)** — Report (top chip) → checkpoint → Slow / Closed → Send. The customer's order shows the delay; support may reroute (A-Orders).

**F10 · Become a captain (S6)** — Account → Switch → Become a captain → vehicle → Submit (papers step off until the owner makes papers a rule: `CAPTAIN_PAPERS_AT_SIGNUP`, 22 Dec 2026) → status in Personal until approved → Captain mode offline.

## Shop owner

**F11 · Accept an order** — Orders (New, with deadline) → the order → Ready in 15 min → Accept → Preparing → Ready (captain gives the pickup code) → Done. Or Decline with a reason, or time out (no charge). An item missing → Ask about an item → the customer's consent screen.

**F12 · Open a shop (S7)** — Account → Switch → Open a shop → shop → hours and licence → review → catalogue drafting while pending → approved → Taking new orders.

## Wind Control

**F13 · Decide an on-hold order** — Dashboard Needs you → Support/Orders → the order with custody and timeline → note → Reattempt / Return / Cancel.

**F14 · Review a place suggestion** — Approvals → Places → Waiting → check duplicates on the map → Approve / Edit then approve / Reject with reason. Approved places can later be hidden from the Approved tab.

**F15 · Record a cash handover** — Cash → captain row → Record a handover (finance only) → amount and receipt number → Record.

## Exceptions, everywhere

| Moment | What the person sees | Way forward |
| --- | --- | --- |
| No driver after the search window | "No driver has accepted yet" | Keep looking · Schedule · Cancel |
| Captain cancels | Problem badge, who and why, "not charged" | Find another driver (same price) |
| Road closed mid-trip | Attention badge, custody line, when support calls | Message support |
| Price changed at Request (409) | New price in the button + toast | Request again or go back |
| Shop declines / times out | Problem badge with the shop's reason (DLV-07), no charge | Order from another shop |
| Consent countdown ends | The stated outcome happens; toast says so | — |
| Offline | Toast with the last update time, faded car, server actions disabled with "waiting for connection" | Automatic on reconnect |
| Location off | Neutral banner with Turn on | Search and pin still work |
| Map failed | Text route with Retry | Booking and tracking continue |
| Outside the service area (pin) | "That spot is outside our service area…" | Search a place |
| Captain over the cash limit | Primary becomes "Pay Wind ₪ X" | Pay at the office or agent |
| Account blocked / captain paused | One line with the reason and who to contact | Help |
