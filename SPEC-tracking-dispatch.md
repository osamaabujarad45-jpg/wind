# Spec: tracking-dispatch

## Objective

Make active-job location, driver presence, dispatch eligibility, push updates,
reconnect and public tracking reliable, private and battery-aware.

## Fit with Wind

Age the existing marker and suppress expired estimates so a recipient can judge a delay without opening a second tracking view.

## Tech stack

Expo location and task manager, foreground service, presence and live endpoints,
push providers, dispatch eligibility and public tracking tokens.

## Commands

```text
npm run typecheck
npm test -- --filter=location
npm run test:location
npm run test:android-browser
npm run phone:check
```

## Project structure

Location and presence helpers live in `src/background-location.ts`,
`src/driver-presence.ts`, `src/location-delivery.ts` and matching server
domains. Public tracking is under `src/app/track/` and server routes.

## Code style

Every fix carries timestamp, accuracy, heading and source. Freshness is a
single contract. A terminal order stops collection and delivery. Public views
use a separate allowlist and never reuse private payloads.

## Testing strategy

Test permission denial, stale fixes, outliers, mock locations, background and
locked-screen behavior, reconnect, duplicate updates, assignment changes and
post-completion shutdown on the physical device.

## Boundaries

- Always expose stale or paused tracking honestly and enforce active-job scope.
- Ask first before changing location retention, telecom relay or provider use.
- Never expose exact private pins, phones, notes, codes or customer identity in
  public tracking.

## Success criteria

- One authoritative cadence and stale threshold is used by private and public
  tracking.
- No stale fix is rendered as fresh movement.
- Battery and network budgets are measured on the OPPO CPH2127.
- A driver cannot update another order or continue after terminal completion.

## Field validation

- Measure actual intervals against [the timing rules](docs/quality/contracts.md).
- Decide whether a second physical device is required for simultaneous field
  position testing.
