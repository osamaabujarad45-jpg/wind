import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addressBlock } from '../server/domain/client-address.ts';
import { orderLiveStateTag } from '../src/order-live-state.ts';

const main = readFileSync(new URL('../server/main.ts', import.meta.url), 'utf8');
const lifecycle = readFileSync(new URL('../server/domain/ride-lifecycle.ts', import.meta.url), 'utf8');
const sqliteSchema = readFileSync(new URL('../server/db/sqlite-schema.ts', import.meta.url), 'utf8');
const ledger = readFileSync(new URL('../server/domain/ledger.ts', import.meta.url), 'utf8');

// BE-11.5: email, tracking and realtime buckets use the trusted IPv6 /64 identity.
assert.equal(addressBlock('2001:db8:abcd:1234::1'), addressBlock('2001:db8:abcd:1234::ffff'), 'IPv6 hosts in one /64 share a rate-limit key');
assert.notEqual(addressBlock('2001:db8:abcd:1234::1'), addressBlock('2001:db8:abcd:5678::1'), 'different IPv6 /64s remain separate');
assert.match(main, /identityKey\(kind, addressBlock\(clientAddress\(req\)\)\)/, 'tracking limits use the /64 key');
assert.match(main, /identityKey\(`recovery-\$\{purpose\}-address`, addressBlock\(address\)\)/, 'email limits use the /64 key');

// BE-11.1, BE-11.2 and BE-11.3. These are wiring regressions. The same handler is
// exercised by both Persistence backends in the integration suites.
assert.match(main, /if \(shippingOrder\(offered\)\) await recordAssignedFrom\(offered\.id, user\.id, user\.id, body\.position\);/, 'dispatch accept keeps DRV-18 assignment-origin evidence');
assert.match(main, /const \{ effectivePrice \} = resolveShopAcceptFee\(work, body\.deliveryFee\);[\s\S]*?guardCashCap\(current\.id, effectivePrice/, 'PG preflight prices a lowered shop fee before the cash-cap guard');
assert.match(main, /const send = await writeTransaction\(async \(\) => \{[\s\S]*?return reserveEmailCode\(target, 'support'\);[\s\S]*?if \(!await send\(\)\)/, 'identity-code commits the reservation before external email I/O');
assert.match(main, /admin\\\/users\\\/\\d\+\\\/\(\?:password\|identity-code\)/, 'identity-code is outside the long HTTP transaction envelope');

// BE-11.4: the additive SQLite schema accepts the same ride block review as PG.
assert.match(sqliteSchema, /service TEXT NOT NULL CHECK \(service IN \('ride','parcel','freight','shop'\)\)/, 'SQLite courier block reviews include ride');
assert.match(main, /if \(await blockReviewsAvailable\(\)\) await run\(`INSERT INTO courier_block_reviews[\s\S]*?'ride'/, 'ride block reviews are written on both backends');
assert.doesNotMatch(main, /persistence\.backend === 'postgres' && await blockReviewsAvailable\(\).*courier_block_reviews/s, 'ride block review creation has no PostgreSQL-only gate');

// BE-02 self-review: correction lookup SQL is selected per backend. SQLite must
// never receive PostgreSQL's IS JSON / cast syntax, and malformed audit detail
// must remain a non-match on both backends.
assert.match(ledger, /const reversalId = this\.db\.backend === 'postgres'/, 'cash correction lookup branches by backend');
assert.match(ledger, /detail::jsonb ->> 'reversalId'/, 'PostgreSQL correction lookup uses JSONB extraction');
assert.match(ledger, /json_valid\(detail\).*json_extract\(detail, '\$\.reversalId'\)/, 'SQLite correction lookup uses guarded JSON extraction');
assert.doesNotMatch(ledger, /AND CASE WHEN detail IS JSON OBJECT THEN detail::json->>'reversalId'/, 'SQLite cannot receive the old PostgreSQL-only correction predicate');

// BE-12: every ride lifecycle field that changes independently of orders.updated_at
// participates in the state tag used by the long-poll watcher.
const base = { status: 'assigned', updatedAt: 1, driverId: 7, assignmentEpoch: 1, ride: { arrivedAt: null, graceUntil: null, graceExtended: false } };
assert.notEqual(orderLiveStateTag(base), orderLiveStateTag({ ...base, ride: { ...base.ride, arrivedAt: 2, graceUntil: 300002 } }), 'arrival changes the live state tag');
assert.notEqual(orderLiveStateTag(base), orderLiveStateTag({ ...base, ride: { ...base.ride, graceExtended: true, graceUntil: 420002 } }), 'grace extension changes the live state tag');
// Installed apps build the tag themselves, so without stateV=2 the server must compare with the exact tag they send.
assert.equal(orderLiveStateTag({ ...base, ride: { ...base.ride, arrivedAt: 2, graceUntil: 300002 } }, false), '["assigned",1,7,1,0,"","",0,"","",""]', 'an installed app keeps the tag it builds, through arrival and the whole ride');
assert.equal(orderLiveStateTag({ ...base, ride: undefined }), orderLiveStateTag(base, false), 'an order without ride data has one tag');
assert.ok(!orderLiveStateTag({ ...base, ride: { ...base.ride, boardingCode: '4321' } }).includes('4321'), 'the tag travels in the address, so it never carries the boarding code');
assert.match(lifecycle, /BOARDING_RESET[^]*?UPDATE orders SET updated_at=\?[^]*?this\.wake/, 'a boarding reset changes the live state tag');
assert.match(main, /query\.get\('stateV'\) === '2' \? snapshot\.stateTag : snapshot\.installedStateTag/, 'only an app that says so is compared with the ride part');
for (const method of ['RIDE_ARRIVED', 'RIDE_GRACE_EXTENDED', 'RIDE_ARRIVAL_OVERRIDE', 'BOARDING_RESET']) {
  assert.match(lifecycle, new RegExp(`this\\.wake\\?\\.\\(orderId\\)`), `${method} wakes live watchers`);
}

console.log('BE-11/BE-12 regressions: address buckets, parity wiring and ride live-state wakeups passed');
