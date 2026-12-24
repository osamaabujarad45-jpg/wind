# Captain papers: how to make them a rule

Papers are optional by the owner's decision of 22 December 2026. Nothing here changes that. This page says what happens the day the
owner wants them.

## What works today, with the rule off

- **Users**, open a captain, **Captain papers**: staff record that they saw the licence, the registration and the inspection, each
  with its end date and a reference (`WIND-2026-014`). Wind keeps no picture. A recorded paper that ends stops that captain's offers.
- **Dashboard** counts the captains without valid papers and opens the **No papers** list in Users. It also names papers that end
  within 30 days.

## Switching the rule on

1. Record papers until the **No papers** list is empty. Everyone left on it stops getting work in step 2.
2. Set `WIND_SQLITE_DRIVER_DOCS=required` for the API and restart it. A captain without valid papers then sees why the board is
   empty, with a button to support, and can finish work in hand. Recording the papers opens the board at once. Bicycles are not held
   to the rule.
3. Optional: set `CAPTAIN_PAPERS_AT_SIGNUP` to `true` in `src/captain-signup.ts` and ship the app. Sign-up then asks for the licence
   and registration numbers, which staff see beside the application.

To go back, remove the setting and restart.

Pictures of papers are not collected. That would need private storage, a retention period and new privacy wording first.
