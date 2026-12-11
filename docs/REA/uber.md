# Uber (rider) — REA gap knowledge vs Wind

Provenance: REA `inspect-android-package` + class probes on the phone's
`com.ubercab` **v4.660.10000** (base.apk SHA-256 `7b7ccdf9…` in
`evidence/com.ubercab-summary.json`), 2026-12-11; deep pass of
2026-10-31 (v4.654.10002) in
`research_notes/REA Uber app reverse engineering/uber-app-analysis.md`
reused, not redone. Patterns only — see README legal frame.

## Observations [O]

- 109 declared components; REA inventory coverage **partial**; 25
  exported-true declarations (18 unknown). Exported set includes the
  same sensitive quartet as 2026-10-31 by name: `DeviceSessionsContentProvider`,
  `SSOContentProvider`, `SSOEligibilityContentProvider` (providers),
  `ParametersOverrideRequestBroadcastReceiver` (receiver), plus
  `WhatsAppOtpCodeReceiver` OTP path. 2026-10-31 code-level verdicts:
  parameters receiver exported with no permission (findings register
  §5.1 there); device-sessions provider validated in code; SSO provider
  gated and validated. Name-level continuity only this pass (ledger C3).
- Class-count floor 150,795 (REA summary); probes hit the 256-row cap on
  most queries — counts are floors with library noise, not product facts.
- Probe families confirm the expected RIBs-era shape (activityhome
  order cards, communications chat, spender wallet, rating dialog):
  order cards, in-app chat, wallet, post-trip rating all present.

## Inferences [I]

- Wind's exposure discipline already matches the safe pattern: no
  exported providers of its own surface; recipient/phone data gated to
  owner/assigned/admin in the order payload (`server/main.ts` getOrder
  payload: `recipientName` owner||assigned, `recipientPhone` partyPhones).
- Uber-scale machinery to **skip** at Wind's scale: spender wallet and
  financial products (provider-gated here anyway, ledger C13), surge
  (forbidden by product rule in `CAPABILITY-MAP.md`), pooling.

## Unknowns [U]

- Whether the four exported components' *code* changed between
  4.654.10002 and 4.660.10000 (needs class/method re-reads).
- Server pricing/dispatch rules (ledger C14); split/native code (C16).

## Wind today (anchors)

Scheduled booking/reschedule (`SPEC-scheduled-booking.md`), saved places
(`SPEC-saved-places.md`), trip-share link (`SPEC-trip-share-link.md`),
SOS (`SPEC-safety-sos.md`), in-trip chat (`SPEC-in-app-chat.md`),
two-way + price ratings (`SPEC-driver-offers.md`, `SPEC-customer-rating.md`),
destination filter/change (`SPEC-driver-destination.md`,
`SPEC-change-destination.md`), order-again/send-another
(`SPEC-order-again.md`, `SPEC-send-another.md`). Full matrix:
`CAPABILITY-MAP.md`.

## Adopt / skip

| Pattern | Verdict |
|---|---|
| Exported-component hygiene (explicit exported=false everywhere) | Adopt as audit rule (already Wind's posture [I]) |
| Wallet / stored payment methods | Skip until PMA provider contracted |
| Surge, pooling, multi-stop rider routes | Skip (product rules) |
| Post-trip help/dispute flow | Adopted already (`SPEC-dispute-credit.md`) |

## Not checked

Uber driver app (`com.ubercab.driver`) — not installed on the phone.
Deep-link census refresh; runtime behaviour (by design, static only).
