// F8: forged GPS is ordinary here. A false place must never look live, and the true one must come back quickly.
import assert from 'node:assert/strict';
import { createLocationJudge, nearServiceArea } from '../server/domain/location-judge.ts';

const RAMALLAH = [31.9038, 35.2034], NABLUS = [32.2211, 35.2544], HEBRON = [31.5326, 35.0998], BEIRUT = [33.8209, 35.4884], AMMAN = [31.7226, 35.9932], LYDDA = [32.0004, 34.8706];
const p = ([latitude, longitude]) => ({ latitude, longitude });
const between = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
const job = [{ from: p(RAMALLAH), to: p(NABLUS) }];
/** One captain: every fix goes through the judge and the row it would leave in the database. */
function trip(jobs = job) {
  const judge = createLocationJudge(); let row = null, at = 1_000_000_000;
  return { get marker() { return row?.displayed; }, get age() { return at - row.displayed.at; }, wait: ms => { at += ms; },
    async fix([lat, lng], accuracy = 8, step = 5_000) {
      at += step; const fix = { lat, lng, at, accuracy }, judged = await judge(1, fix, row, async () => jobs);
      if (judged.outcome !== 'reject') row = { displayed: fix, good: judged.outcome === 'ok' ? fix : row.good };
      return judged;
    } };
}
const drive = async (t, a, b, steps, from = 0) => { for (let i = 1; i <= steps; i++) assert.notEqual((await t.fix(between(a, b, (from + i) * 0.0025))).outcome, 'reject'); };

for (const place of [RAMALLAH, NABLUS, HEBRON, [32.4611, 35.3], [31.8667, 35.45]]) assert.ok(nearServiceArea(...place));
for (const place of [BEIRUT, AMMAN, [30.0444, 31.2357]]) assert.ok(!nearServiceArea(...place));

{ // Forged abroad from the first fix: nothing is shown, and the first true fix is.
  const t = trip();
  for (let i = 0; i < 24; i++) assert.deepEqual(await t.fix(BEIRUT, 5), { outcome: 'reject', reason: 'outside_area' });
  assert.equal(t.marker, undefined);
  assert.equal((await t.fix(RAMALLAH)).outcome, 'ok');
}
{ // Forged abroad mid trip, with a better accuracy: the last good place ages honestly, and the drive resumes at once.
  const t = trip(); await drive(t, RAMALLAH, NABLUS, 20); const last = t.marker;
  for (let i = 0; i < 360; i++) await t.fix(AMMAN, 3);
  assert.equal(t.marker, last); assert.equal(t.age, 1_800_000);
  assert.equal((await t.fix(between(RAMALLAH, NABLUS, 0.6))).outcome, 'ok');
}
{ // A false place inside the area as the first fix: three true fixes correct it.
  const t = trip(); await t.fix(LYDDA, 5); await t.fix(LYDDA, 5);
  const seen = []; for (let i = 0; i < 3; i++) seen.push((await t.fix(between(RAMALLAH, NABLUS, i * 0.0025))).outcome);
  assert.deepEqual(seen, ['reject', 'reject', 'ok']);
}
{ // The same false place mid trip never takes the marker while no vehicle could have reached it, and the captain is told.
  const t = trip(); await drive(t, RAMALLAH, NABLUS, 20); const last = t.marker; let judged;
  for (let i = 0; i < 60; i++) judged = await t.fix(LYDDA, 3);
  assert.deepEqual(judged, { outcome: 'reject', reason: 'jump' }); assert.equal(t.marker, last);
  assert.equal((await t.fix(between(RAMALLAH, NABLUS, 0.15))).outcome, 'ok');
}
{ // The truth can be farther from the job than the false place: a captain driving in from Hebron.
  const t = trip(); for (let i = 0; i < 5; i++) await t.fix(LYDDA, 5);
  let fixes = 0; while ((await t.fix(between(HEBRON, RAMALLAH, fixes * 0.004))).outcome === 'reject') assert.ok(++fixes < 8, 'a moving captain is believed within a minute');
}
{ // Really travelled while the app was closed: believed at once.
  const t = trip(); await t.fix(HEBRON); t.wait(45 * 60_000);
  assert.equal((await t.fix(NABLUS)).outcome, 'ok');
}
{ // One stray fix, then the road again; and two strays in different places never agree.
  const t = trip(); await drive(t, RAMALLAH, NABLUS, 4);
  assert.deepEqual(await t.fix([32.05, 35.0], 12), { outcome: 'reject' });
  assert.deepEqual(await t.fix([31.7, 35.2], 12), { outcome: 'reject' });
  assert.deepEqual(await t.fix([32.3, 35.0], 12), { outcome: 'reject' });
  await drive(t, RAMALLAH, NABLUS, 4, 7);
}
{ // A coarse network place, then GPS a few kilometres away: precision wins within a town, not across the country.
  const t = trip(); await t.fix(RAMALLAH, 60);
  assert.equal((await t.fix([31.945, 35.21], 8)).outcome, 'bypass');
  const far = trip(); await far.fix(RAMALLAH, 60); assert.equal((await far.fix(NABLUS, 5)).outcome, 'reject');
}
{ // A place stored by an older server in another country is not a yardstick.
  const judge = createLocationJudge(), at = 5_000_000, bad = { lat: BEIRUT[0], lng: BEIRUT[1], at: at - 1_000, accuracy: 5 };
  assert.equal((await judge(9, { lat: RAMALLAH[0], lng: RAMALLAH[1], at, accuracy: 9 }, { good: bad, displayed: bad }, async () => job)).outcome, 'ok');
}
console.log('Forged GPS: abroad, inside the area, first fix, mid trip, long travel and strays judged');
