# Spec: scheduled shop delivery (Wind)

Status: **approved by the owner on 11 Dec 2026: build as recommended** (every Q1–Q7 recommendation below). The
flag stays off in production until the owner turns it on. PostgreSQL version: the next free one when this is built
(57 went to the resend request in #259; 58 to 61 are taken in order by REA tickets 01b, 08a, 04a and 03; this spec takes the next free one).
Origin: REA ledger C4 (HAAT client `ComponentOrderForLater`, a pattern only) and C12
(the shop domain has no `scheduled_for` handling). Requirement: SRS BOOK-05 ("scheduling
MUST be available per service: … shop delivery window", status P).

## Objective

A customer can place a shop order now for delivery at a chosen later time, for example
breakfast groceries ordered at night. Rides and parcels already have this
(`SPEC-scheduled-booking.md`). Shop orders follow a different path: the shop accepts the
order, prepares it, then releases it to captains. Scheduling has to fit that path.
It is not a toggle on the booking screen.

## Today (current code, `93d082ff`)

| Step | Where | Behaviour |
|---|---|---|
| Place | `server/domain/shop.ts:486` `place()` | Refuses a closed shop (`shop_closed`). Prices the lines from current item prices. Stores fees in `shop_orders`. Sets `accept_deadline = now + shopAcceptMinutes`. Status `requested`. |
| Entry | `server/main.ts:2692` | Takes the shop branch before any quote logic. `body.scheduledFor` is **silently ignored**: the order is placed for now. |
| Accept | `shop.ts:704` | The shop gives prep minutes. `dispatch_at = now + max(0, prep − shopDispatchLeadMinutes)` (DLV-12). |
| Release | `shop.ts:889` `release()` + sweep `shop.ts:922`; ready handler `shop.ts:839` | At `dispatch_at` the order moves `requested → searching` and dispatch starts. Marking the order **ready** also calls `release()` at once ("ready early"), whatever `dispatch_at` says. |
| Board and claim | `main.ts:3678` (jobs), `server/domain/eligibility.ts:65`, `server/domain/driver-refusal.ts:32` | A `searching` order with `scheduled_for > now + RELEASE_BEFORE` is hidden from the board and refused on claim. |
| Prep and fees | `shop.ts:541` (basket edit), `shop.ts:738` (`preparing`), `main.ts:3789` (captain fee) | Before accept, a customer basket edit reprices its lines and recomputes the cap. The shop can mark `preparing` at any time after accept. A captain may lower the stored delivery fee (D-ShopFee). |
| Expiry | sweep `shop.ts:903` | An unaccepted order past `accept_deadline` is cancelled with `accept_expired`. |
| Caps | `main.ts:2690` / `main.ts:2661` | `SEARCHING_LIMIT` counts orders where `scheduled_for IS NULL`. `guardScheduledCap` (10) counts scheduled ones. |
| Driver visibility | `main.ts:582`, `main.ts:2140` | Hidden while `scheduled_for > now + RELEASE_BEFORE` (30 min). |

## Proposed design

Behind a server flag `shopScheduling`, off in production until the owner turns it on. With
the flag off, a shop order with `scheduledFor` is refused: 400 `schedule_unavailable`,
instead of the silent "now".

1. **Slot.** `scheduledFor` is the start of the delivery window, an epoch-ms integer on a
   30-minute grid. It must be at least *lead* ahead (Q1) and inside the shop's opening
   hours. Opening hours are checked at the planned prep start (`scheduledFor − prep −
   delivery leg`), not at placement, so a closed shop can take orders for later only if
   the shop has opted in (Q6). It is stored in the existing `orders.scheduled_for` column.
2. **Prices: exactly today's rules, no more.**
   - A merchant catalogue edit after placement does not touch the order (lines are
     snapshotted).
   - Before accept, a customer basket edit still reprices from current items and
     recomputes the cap (`shop.ts:541`), as for an immediate order.
   - Weight and substitution changes still go through consent (`shop_changes`).
   - A captain may still lower the delivery fee (D-ShopFee).
   - **No new money rule** (Q4 confirms that these four stay as they are).
3. **Shop accept deadline and feasibility** (Q2).
   - The deadline is `opening + shopAcceptMinutes`. `opening` is the placement time
     when the shop is open, and its next opening when it is closed.
   - `ready_target = scheduledFor − deliveryLegMinutes`: when the order must be ready.
     The planned prep start is `ready_target − prep`, using the shop's `prep_minutes`.
   - The shop must be open from the planned prep start until the later of
     `ready_target` and `release_at` (when `prep` is shorter than
     `shopDispatchLeadMinutes`, release comes before prep starts; today's accept
     handler floors that gap at zero, `shop.ts:716`). The deadline must fall before the
     prep start. Otherwise the slot is refused at
     placement: 400 `slot_closed` or `slot_too_soon`.
   - **After placement:**
     - Accept is feasible only if `accept time + prep ≤ ready_target` and the shop is
       open from the accept time until `ready_target`. Otherwise it is refused with 409
       `slot_infeasible`, and the shop can still reject. (A longer prep moves the prep
       start earlier, so it is checked from the actual accept time.)
     - The existing accept-deadline extension may not move the deadline past the
       planned prep start (`ready_target − prep`); if it would, it is refused with 409
       `slot_infeasible`.
     - A consent pause (`shop.ts:620`) that runs past `release_at` delays release
       until consent is resolved. The customer sees the order is late, as today; it is
       never cancelled automatically.
   - Expiry stays the existing sweep (`accept_expired`, the customer pays nothing).
4. **One release rule.** For a scheduled shop order, the release time is
   `release_at = scheduledFor − deliveryLegMinutes − shopDispatchLeadMinutes`. Here
   `deliveryLegMinutes` is a new owner setting (Q7; proposed default 20, in-town
   only), **snapshotted on the order at placement** so a later settings change does not
   move an accepted slot. `release_at` is stored once, at placement. Two things follow:
   - Nothing reaches captains before `release_at`. The sweep, ready-early
     (`shop.ts:839`), dispatch, job alerts, the board and claim all apply it.
   - From `release_at` on, nothing hides the order. One shared predicate replaces
     `scheduled_for − RELEASE_BEFORE` for scheduled shop orders in every place that
     reads it today: the jobs board (`main.ts:3678`), the direct order read for a
     released captain, the profile-notification resolver for job notices
     (`main.ts:2141`), eligibility (`eligibility.ts:65`), claim
     (`driver-refusal.ts:32`), and the push worker's job/offer check
     (`server/worker.ts:96`, which otherwise drops a job push for an order scheduled
     more than 30 minutes ahead). `release()` sets `job_alerted_at`, so the generic
     scheduled-alert sweep (`main.ts:2451-2459`) never sends a second alert.

   Ready-early on a scheduled order keeps the order ready and leaves it unreleased
   until `release_at`. Immediate shop orders keep today's behaviour exactly.
5. **Shop reminder.** At `ready_target − prep`, the shop gets one push: "start
   preparing". This needs one additive column (Q5).
6. **Customer cancel: already decided (DLV-11, DLV-23, D-2), no new rule.** Free and
   direct until the shop accepts (`customer_before_accept`). While the shop's state is
   `accepted`, free only through support (`customer_via_support_accepted`); an assigned
   captain is paid the distance driven from operating expenses. From `preparing` on it
   is refused. For a scheduled order, `accepted` can last hours, and these rules apply
   unchanged. A support cancel and `preparing` that race are settled by one
   compare-and-set on `merchant_state = 'accepted'`: whichever commits first wins, and
   the loser gets 409.
7. **Money guards kept.**
   - The cash ceiling (`over_cash_ceiling`), the goods cap and the PAY-09 cash pause are
     all checked at placement, as today.
   - `guardScheduledCap` applies to scheduled shop orders.
   - Shop pause or licence expiry after accept does not cancel the order (MER-02). If the
     licence has expired by prep start, the order goes to support; no automatic money
     movement.
8. **Client.** A Now / Later choice in shop checkout, using kit components only. The order
   card shows "Scheduled for <day, time>". Copy and layout come from the Wind design system
   and go through design review (Codex Hub `gpt-6.2-astra`). It must stay inside the
   design-check budget.

## API / data

- `POST /api/orders` (service `shop`): optional `scheduledFor`. New errors:
  `schedule_unavailable` (flag off), `invalid_schedule` (bounds or grid), `slot_closed`
  (outside opening hours at prep start), `slot_too_soon` (accept cannot happen in time),
  `slot_infeasible` (accept or deadline extension cannot meet `ready_target` or opening-hours
  conditions, 409).
- Order view: `scheduledFor` (already exposed at `main.ts:419`).
- Schema (Q5, Q6, Q7): `shop_orders.prep_alerted_at INTEGER NULL`,
  `shop_orders.delivery_leg_minutes INTEGER NULL` (the Q7 setting snapshotted at
  placement; null on immediate orders) and `merchants.accepts_later INTEGER NOT NULL
  DEFAULT 0` (per-shop opt-in, off by default). `release_at` needs no new column: it is
  stored in the existing `shop_orders.dispatch_at`, set at placement for a scheduled
  order instead of at accept.
  SQLite additive; the next free PostgreSQL migration and the fresh schema. `schema.json`
  re-recorded.

## Testing (`tests/shop-schedule.test.mjs`, SQLite and PostgreSQL)

1. Flag off: refused with `schedule_unavailable`; immediate shop orders unchanged.
2. Bounds and grid; outside opening hours; `slot_too_soon`.
3. Fees and lines are frozen: a merchant price edit after placement does not change the
   order.
4. Accept deadline from the next opening; expiry cancels with no money movement.
5. `release_at` comes from the slot, not from accept time. Covered for the sweep with a
   chosen `now`, for ready-early (it stays unreleased until `release_at`), for dispatch
   and for job alerts.
6. Hidden from captains before `release_at`, visible and claimable from `release_at`
   (including more than 30 minutes before `scheduledFor`), tested separately for each
   reader: the board, the direct order read, the profile-notification resolver, the push
   worker's job/offer check, eligibility and claim. Immediate shop orders are unchanged.
7. The prep reminder fires once, and is idempotent across sweeps.
8. Caps in both directions:
   - a scheduled order does not consume `SEARCHING_LIMIT`;
   - a full immediate queue does not block a scheduled placement (today
     `main.ts:2685` checks the immediate cap before the shop branch; the scheduled path
     checks only `guardScheduledCap`);
   - concurrent placements at the scheduled cap admit exactly one.
9. An already-open shop; a slot near closing (prep would run past closing gets
   `slot_closed`); a prep override or extension that would miss the slot gets
   `slot_infeasible`; a consent pause past `release_at`.
10. The cash ceiling and PAY-09 are checked at placement.
11. Customer cancel per DLV-11/DLV-23, including the cancel-versus-`preparing` race.

Gates: both typechecks, expo lint, design-check, the affected suites plus parity in the
Docker cloud sandbox, an A53 walk of Now / Later. This is a money and persistence change:
two reviews from two different routes, neither of them the writer.

## Owner decisions (money / schema, per AGENTS.md): every recommendation approved, 11 Dec 2026

| # | Question | Recommendation |
|---|---|---|
| Q1 | Slot horizon and lead | Today plus 2 days, 30-minute windows, at least 60 minutes ahead (groceries; rides use 7 days). |
| Q2 | Shop accept deadline | `max(placement, next opening) + shopAcceptMinutes`; refuse a slot the shop could not accept before prep start. |
| Q3 | *(Answered by the SRS: DLV-11, DLV-23, D-2. See §6.)* Confirm no extra free-cancel window is wanted for orders scheduled far ahead. | No extra window: support can still cancel for free while `accepted`. |
| Q4 | Keep today's price rules unchanged for scheduled orders: lines snapshotted at placement, basket edit before accept reprices, consent for weights and substitutions, captain may lower the fee? | Yes. Nothing new. |
| Q5 | Add `shop_orders.prep_alerted_at` (SQLite additive + the next free PG migration)? | Yes. |
| Q6 | Per-shop opt-in `merchants.accepts_later`, default off (same migration)? | Yes. Shops with perishables or short hours can stay off. |
| Q7 | A `deliveryLegMinutes` setting for the in-town ride from shop to door, snapshotted per order in `shop_orders.delivery_leg_minutes` (same migration)? | Yes, default 20, owner-editable like the other shop timers. |

## Rollback

The previous build's shop domain ignores `scheduled_for`, while its board, push worker
and claim guards still read it with the 30-minute rule. A scheduled shop order left
under that build could be released at the wrong time, hidden from the board, or lose
its job push.
1. Turn the flag off: new scheduled placements are refused, and the timers keep running
   for the orders already placed.
2. Drain: wait until no **nonterminal** scheduled shop order remains. That means
   `requested`, `searching`, `assigned` and onward with `scheduled_for` set, including
   overdue ones, not only future slots.
3. Before rolling back, confirm the previous build's schema compatibility: the
   additive columns are ignored by the old tree, and the new PostgreSQL version is checked against
   the old `POSTGRES_SCHEMA_VERSION` gate.
