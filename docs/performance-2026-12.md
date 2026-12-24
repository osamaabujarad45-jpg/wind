# API speed, December 2026

`node scripts/perf-bench.mjs` makes 5,000 people, 300 captains, 60 shops and 60,000 orders with synthetic data, then plays a busy 15 seconds: 200 people watching a trip, captains sending places, and the owner's dashboard open. It never touches a configured database.

Measured on 24 December on 4 cores, two runs each on the same rows, against master `0c614f49`:

| Busy evening, milliseconds | Before | After |
|---|---|---|
| Middle answer | 2,298 and 2,000 | 6 and 3 |
| 95 of 100 answers within | 6,642 and 5,737 | 13 and 11 |
| Slowest answer | 10,954 and 6,464 | 64 and 66 |
| A captain's place reaches the customer, middle | 2,344 and 2,100 | 3 and 3 |

- **Cause:** SQLite answers on the one thread that serves everybody. The dashboard's totals read every order, so each look at it stopped all other requests for seconds.
- **Change:** six read indexes, a captain's activity written every half minute, notices settled in one write, and room for 1,000 live watchers.
- **Same answers:** both versions said the same on every read, apart from fields that are new.
- **At the first start:** making the indexes took 0.14 seconds on this 107 MB database.
- **Not measured:** the live server's own disk and processor, and a real phone network. A bigger wait there is not covered by these numbers.
