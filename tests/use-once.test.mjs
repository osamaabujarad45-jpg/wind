// The double-tap guard: a second call while the first runs does nothing, and the guard always releases.
import assert from 'node:assert/strict';
import { makeOnce } from '../src/use-once.ts';

const flag = { current: false };
const once = makeOnce(flag);
let runs = 0, release;
const first = once(() => { runs++; return new Promise(resolve => { release = resolve; }); });
assert.equal(flag.current, true, 'the flag is set before the work awaits anything');
assert.equal(await once(async () => { runs++; return 'second'; }), undefined, 'a tap while the first runs is dropped');
release('first');
assert.equal(await first, 'first');
assert.equal(runs, 1);
assert.equal(flag.current, false, 'released after success');

await assert.rejects(once(async () => { throw new Error('refused'); }), /refused/);
assert.equal(flag.current, false, 'released after a rejection');
await assert.rejects(once(() => { throw new Error('sync'); }), /sync/);
assert.equal(flag.current, false, 'released after a synchronous throw');
assert.equal(await once(async () => 'again'), 'again', 'the next tap runs');
console.log('Double-tap guard: drops a tap while running and releases after success, rejection and a synchronous throw');
