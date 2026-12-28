// Signing in while someone else guesses: a stranger who knows a phone number must not be able to keep its owner out, and guessing
// spread over many addresses must still stop. Runs the server as production does, behind the proxy.
import assert from 'node:assert/strict';
import { addressBlock } from '../server/domain/client-address.ts';
import { productionServer } from './support/production.mjs';

assert.equal(addressBlock('203.0.113.7'), '203.0.113.7');
assert.equal(addressBlock('::ffff:203.0.113.7'), '203.0.113.7');
assert.equal(addressBlock('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
assert.equal(addressBlock('2001:0db8:1:2::9'), addressBlock('2001:db8:1:2:ffff::1'), 'one line, one caller');
assert.notEqual(addressBlock('2001:db8:1:3::9'), addressBlock('2001:db8:1:2::9'));
assert.equal(addressBlock('::1'), '0:0:0:0::/64');
assert.equal(addressBlock('unknown'), 'unknown');

const wind = await productionServer('sign-in-limits', { WIND_TRUST_PROXY: '1' });
const { persistence, password } = wind;
const send = (path, body, address, token) => fetch(`${wind.origin}/api${path}`, { method: body ? 'POST' : 'GET',
  headers: { 'Content-Type': 'application/json', 'X-Wind-Client': '10120', 'X-Forwarded-For': address, ...(token && { Authorization: `Bearer ${token}` }) },
  ...(body && { body: JSON.stringify(body) }) }).then(async response => ({ status: response.status, body: await response.json() }));
const signIn = (phone, secret, address) => send('/auth/login', { identifier: phone, password: secret }, address);
const guesses = async (phone, address, count) => { const seen = []; for (let i = 0; i < count; i++) seen.push((await signIn(phone, `Wrong_guess_${i}_x`, address)).status); return seen; };

try {
  const victim = '0599330001', home = '198.51.100.10', stranger = '203.0.113.66';
  const { token } = await wind.register(victim, 'Synthetic Victim');
  assert.equal((await signIn(victim, password, home)).status, 200, 'the owner signs in at home');

  // 1. One stranger hammering the account locks only themselves.
  assert.deepEqual(await guesses(victim, stranger, 7), [401, 401, 401, 401, 401, 429, 429], 'an address gets five tries');
  assert.equal((await signIn(victim, password, stranger)).status, 429, 'even the right password waits there');
  assert.equal((await signIn(victim, password, home)).status, 200, 'the owner still signs in');
  assert.equal((await signIn(victim, password, '198.51.100.77')).status, 200, 'also from an address never seen before');

  // 2. Guessing from many addresses stops at the account's ceiling, and refused tries do not fill it.
  let checked = 0, last;
  for (let i = 0; i < 20 && last !== 429; i++) for (const status of await guesses(victim, `203.0.113.${100 + i}`, 5)) { last = status; if (status === 401) checked++; }
  assert.equal(last, 429, 'spread guessing is stopped');
  assert.ok(checked >= 25 && checked <= 40, `the ceiling is higher than one address, and bounded: ${checked}`);
  assert.equal((await signIn(victim, password, '192.0.2.5')).status, 429, 'a new address waits while the attack runs');
  assert.equal((await signIn(victim, password, home)).status, 200, 'an address the owner used before does not');
  assert.equal((await send('/me', null, '192.0.2.5', token)).status, 200, 'a phone already signed in never notices, wherever it is');

  // 3. A known address is no way around the limit.
  assert.deepEqual(await guesses(victim, home, 6), [401, 401, 401, 401, 401, 429], 'the known address still gets five tries');

  // 4. Parallel guesses cannot pass together.
  const racer = '0599330002';
  await wind.register(racer, 'Synthetic Racer');
  const race = await Promise.all(Array.from({ length: 12 }, (_, i) => signIn(racer, `Parallel_guess_${i}`, '203.0.113.9')));
  assert.equal(race.filter(answer => answer.status === 401).length, 5, 'five of twelve parallel guesses were checked');

  // 5. Accounts that do not exist answer the same way.
  assert.deepEqual(await guesses('0599330099', '203.0.113.10', 6), [401, 401, 401, 401, 401, 429]);

  // 6. A whole town behind one carrier address can sign in: only failures use up the address.
  const crowd = '198.51.100.200';
  for (let i = 0; i < 60; i++) assert.equal((await signIn(racer, password, crowd)).status, 200, `sign-in ${i + 1} from one shared address`);

  // 7. Support's new password works at once, although the person had locked themselves out trying.
  const admin = await wind.owner();
  assert.equal((await guesses(racer, '198.51.100.31', 6)).at(-1), 429);
  const { id } = await persistence.one('SELECT id FROM users WHERE phone = ?', racer);
  const reset = await wind.call(`/admin/users/${id}/password`, admin, { attestation: 'Called back and confirmed the last two trips' });
  const { createHash } = await import('node:crypto');
  const known = () => persistence.all('SELECT key FROM request_limits WHERE key LIKE ?', `login-known:${createHash('sha256').update(racer).digest('hex')}:%`);
  assert.equal((await known()).length, 0, 'a support reset forgets previous addresses');
  const temporary = await signIn(racer, reset.password, '198.51.100.31');
  assert.equal(temporary.status, 200, 'the temporary password signs in straight away');
  assert.equal((await known()).length, 1);
  await wind.call('/me/password', { token: temporary.body.token, revision: temporary.body.accountProfile?.revision }, { current: reset.password, password: 'New-Synthetic-Password1' });
  assert.equal((await known()).length, 0, 'changing the password forgets previous addresses');

  // 8. A deleted account leaves none of these marks behind.
  await wind.call('/me/delete', { token }, { password });
  const marks = await persistence.all("SELECT key FROM request_limits WHERE key LIKE 'login%'");
  assert.ok(!marks.some(row => row.key.includes(createHash('sha256').update(victim).digest('hex'))));
  console.log('sign-in limits: strangers cannot lock an owner out, and spread guessing still stops');
} finally { await wind.close(); }
