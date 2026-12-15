# Plan: closing the REA gaps that pass the simplicity rule

Spec: `spec.md`. Catalogue: `catalogue.md`. Research: `research/`. Tickets: `issues/NN-*.md` (local tracker,
`docs/agents/issue-tracker.md`).
Rule: AGENTS.md "Competitor patterns: take the good, leave the bad" (owner, 11 Dec 2026). Every ticket reuses an existing
screen or flow and adds at most a few rows or strings.

**Status: draft for review** (second revision, after the Codex Hub review). P2–P5 from `REA-HANDOFF.md` are tracked by
their own specs and PRs, not here. HAAT's two biggest gaps (scheduled shop delivery, free-delivery progress) are the
P2 and P3 specs, and Uber's G-U-09 is the same P2 spec.

## Order and dependencies

```
Phase 1 (server first, no native change)
  01a push kind and wording ──► 01b RIDE-12 send once before pickup (schema)
  02a TRK-11 lost-item case, tag and inbox ──► 02b lost item on the receipt (app)
  08a channel-set column (schema) + 01a push kind ──► 08b store it, name the channel only for new phones (server)
Checkpoint A: both typechecks, lint, design-check, cloud gate, A53 walk (scheduled ride + finished order)

Phase 2 (existing screens)
  09 Account → Saved places (ADDR-03, design-system drift) ─ independent
  06 messages-only remembered                               ─ independent
Checkpoint B: same gates; design review (Codex Hub gpt-6.2-astra) of 02b and 09

Phase 3 (one native version, 1.1.17, after a 1.1.16 build from P5 is on the A53)
  07 share a pin into Wind ──► 08c notification channels (same native version; needs 08b)
Checkpoint C: new APK on the A53; native-runtime record updated; OTA reaches 1.1.17 only

Phase 4 (owner answers of 11 Dec 2026: every recommendation approved)
  03 recent recipients (30 days, own orders, remove)          ─ independent
  04a piece count (never prices) ──► 04b piece count in booking
  10a pickup correction ≤150 m, same fare ──► 10b app
  11 ride for someone else (consent, existing pickupContact)  ─ independent
Checkpoint D: same gates; design review of 04b, 10b, 11; A53 walk

05 is withdrawn (false gap).
```

Phase 1 goes first because it closes SRS requirements that already exist (RIDE-12, TRK-11) with the least UI.
Phase 3 is last because a native change costs an EAS build and needs P5's runtime guard.

## Reviews per ticket

| Ticket | Persisted state | Reviews |
|---|---|---|
| 01b, 08a | schema (nullable column, new PG migration) | two routes, neither the writer |
| 08b | writes 08a's column | two routes, neither the writer |
| 02a | thread tag (no schema); ownership and finished-order checks | two routes, neither the writer |
| 09 | a new write route | two: design (Astra) + persistence (another route) |
| 06 | device storage | two routes, neither the writer |
| 01a, 07, 08c | none | one route, not the writer |
| 02b, 04b | none | one: design review by Astra |
| 03, 04a, 10a | schema or order state | two routes, neither the writer |
| 10b | none | one: design review by Astra |
| 11 | another person's phone | two: design (Astra or Kimi) + another route |

## Routing

- Implementation: Codex Hub `gpt-6.2-sol` for the schema and server tickets (01b, 02a, 08a), SubQ for the bounded
  slices (01a, 06, 07, 08b, 08c), Codex Hub `gpt-6.2-astra` for the UI tickets (02b, 09, later 04b). Kimi is Astra's fallback.
- Reviews: never the writer's route; two routes where the table above says so.
- After every Codex Hub run, check `providerInstanceId` is `codex_hub`: T3 can rerun a failed child on the personal
  instance (11 Dec), and that output does not count.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| A new push in 01 annoys riders | Med | One notice per order, stored timestamp, never repeated |
| 02a exposes the captain's number | High | Support mediates; no phone in any payload; finished orders only |
| 08b breaks pushes on old builds | High | 08b names a per-event channel only for tokens that registered `channels: 1`; others keep `default` |
| 07/08 native version breaks OTA | Med | P5 guard refuses a native change under the same version; A53 walk before rollout |
| Design budget rises | Low | Each ticket is capped at one or two string pairs; design-check in CI |

## Owner questions

**Answered 11 Dec 2026:** G-U-04, G-U-03, G-U-55 and G-S-01 approved as recommended; P2 build as recommended; P3
shop-funded as recommended; P4 build with no return fare. G-H-03 stays not for the pilot. The questions as asked:

- **G-U-04 book a ride for another person:** who consents, who sees the rider's phone, who gets the trip code.
  Recommendation: the booker confirms the rider agreed; only the captain sees the phone, during the trip; the code
  goes by SMS once SMS is live.
- **G-U-03 correct the pickup after booking:** may it move, how far, may the fare change. Recommendation: about 150 m,
  same fare, the captain accepts it like a destination change.
- **G-U-55 piece count (tickets 04a, 04b):** does the count ever change the price. Recommendation: never.
- **G-S-01 past recipients (ticket 03):** may the sender's own typed recipients be offered back after the one-day
  contact window, and for how long. Recommendation: 30 days, the sender's own orders only, with "remove".
- **G-H-03 promo codes on shop orders:** recommendation: not for the pilot.
- P2 Q1–Q7, P3 Q1–Q7 and P4 Q1–Q4 stay in their specs.
- Tickets (11 Dec 2026): P2a/P2b (`SPEC-scheduled-shop-delivery.md`), P3a/P3b (`SPEC-free-delivery-progress.md`,
  build spec added), P4 is one app ticket (`SPEC-parcel-inflight-statement.md`, no server change).

## Not planned

Everything the catalogue marks skip or false gap, each with its reason.
