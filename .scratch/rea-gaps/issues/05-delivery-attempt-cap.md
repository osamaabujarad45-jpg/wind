# 05 · SHIP-08: delivery attempt cap — withdrawn

Status: wontfix
Gap: G-S-04 (catalogue.md: false gap)

The cap already exists. A fourth reattempt is refused with `reattempt_limit` (`server/main.ts:4132-4133`), and the
sender already sees the attempt number (`src/custody.tsx:35`). After the cap, the existing return and hold resolutions
are the only ways on. An automatic return would add a rule without a user gain, so nothing is built.
