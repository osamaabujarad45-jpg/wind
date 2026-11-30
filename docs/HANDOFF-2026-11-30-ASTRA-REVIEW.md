# Handoff 30 Nov 2026 — Claude Opus 5.5 lead → GPT 6.2 Astra reviewer/continuer

Claude updates this file as each step finishes. If a step below is not marked DONE with evidence, treat it as NOT done.

## Goal (owner, 30 Nov 02:31 Jerusalem)

Finish the map-data work started in thread dd48d1fe (OSM place enrichment + moderated public place suggestions, schema 46),
deliver it (review → Docker cloud gate → commit/push → PR → merge → deploy), build the newest APK, install it on the
physical A53 (`SM-A5360`, adb `R5CTB0FJP9Z`), and test every scenario (old and new) on the phone. Leave the newest release on the phone.

## Starting state (verified by Claude at 02:35)

- Branch `fix/verified-review-hardening` at `8af727a3` (= origin). Uncommitted map-data work in the main checkout (23 modified files + new
  `server/domain/place-contributions.ts`, `server/db/postgres-place-suggestions.sql`, `src/app/place-suggest.tsx`, `src/app/admin/places.tsx`,
  `src/place-detail.ts`, `src/place-suggestion.tsx`, `docs/implementation/WP18-place-details.md`).
- Production: APK 1.1.10 vc52 published; server release from the 29 Nov rollout (`docs/operations/deploy.md`).
- APK 1.1.11 vc57 (`C:/w/wind-tools/rollout-1129/wind-1.1.11-local.apk`, from `841d71a4`) is binary-verified but was never installed or published.
- Phone is on 1.1.10 vc52.

## Progress log

(Claude appends here: step, result, evidence path/SHA.)
