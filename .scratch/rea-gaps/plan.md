# Plan: closing the REA gaps that pass the simplicity rule

Spec: `spec.md`. Catalogue: `catalogue.md`. Tickets: `issues/NN-*.md` (local tracker, `docs/agents/issue-tracker.md`).
Rule: AGENTS.md "Competitor patterns: take the good, leave the bad" (owner, 11 Dec 2026). Every ticket reuses an existing
screen or flow and adds at most a few rows or strings.

**Status: draft for review.** Uber, HAAT and Shiply are in. P2–P5 from `REA-HANDOFF.md` are tracked by their own specs
and PRs, not here; HAAT's two biggest gaps (scheduled shop delivery, free-delivery progress) are those P2 and P3 specs.

## Order and dependencies

```
Phase 1 (server + one line of UI, no native change)
  01 RIDE-12 no-captain notice ─┐
  02 TRK-11 lost item           ├─ independent; any order
  05 SHIP-08 attempt cap        ┘
Checkpoint A: both typechecks, lint, design-check, cloud gate, A53 walk (ride + parcel)

Phase 2 (booking form, small schema)
  03 SHIP-02 recent recipients  ─ independent
  04 SHIP-01 piece count        ─ independent
  06 messages-only remembered   ─ independent
  09 edit a saved place         ─ independent
Checkpoint B: same gates; design review (Codex Hub gpt-6.2-astra) of the 03, 04, 06 and 09 screens

Phase 3 (one native version, after P5 expo-updates is merged and shipped as 1.1.16)
  07 share a pin into Wind ──► 08 notification channels (same native version, 1.1.17)
Checkpoint C: new APK on the A53; native-runtime record updated; OTA still reaches 1.1.17 only
```

Phase 1 goes first because those tickets close SRS requirements that already exist (RIDE-12, TRK-11, SHIP-08) with
the least UI. Phase 3 is last because native changes cost an EAS build (free builds are scarce) and need P5's
runtime guard.

## Routing

- Implementation: Codex Hub `gpt-6.2-sol` (schema tickets 01, 02, 04), SubQ for the bounded slices (03, 05, 06, 09),
  Codex Hub for 07 and 08. Design and UI review: Codex Hub `gpt-6.2-astra`, Kimi as fallback.
- Reviews: never the writer's route; two routes for schema tickets.
- After every Codex Hub run, check `providerInstanceId` is `codex_hub`: T3 can rerun a failed child on the personal
  instance (11 Dec), and that output does not count.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| A new push in 01 annoys riders | Med | One notice per order, stored timestamp, never repeated |
| 02 exposes the captain's number | High | Support mediates; no phone fields in the case |
| 03 shows another person's recipients | High | Built from the caller's own orders only; access test |
| 05 strands a parcel at attempt 4 | Med | The refusal moves it into the existing return flow in the same transaction |
| 07/08 native version breaks OTA | Med | P5 guard refuses a native change under the same version; A53 walk before rollout |
| Design budget rises | Low | Each ticket is capped at one or two string pairs; design-check in CI |

## Owner questions

- **G-U-14 book a ride for another person:** who consents, who sees the rider's phone, who gets the trip code.
  Recommendation: the booker confirms the rider agreed; only the captain sees the phone, during the trip; the rider gets
  the code by SMS once SMS is live. No ticket until decided.
- **G-H-03 promo codes on shop orders:** placement refuses promos on purpose (`server/domain/shop.ts:486-489`). Allowing
  them needs a funder, goods and fee caps, and settlement rules. Recommendation: not for the pilot.
- P2 Q1–Q7, P3 Q1–Q6 and P4 Q1–Q4 stay in their specs.

## Not planned

Everything under "Left out" in `catalogue.md`, each with its reason.
