// How many wrong passwords one account takes, and from whom. Anyone can know a phone number, so a stranger's guesses must not
// decide whether its owner gets in:
//  - each address gets a few tries at one account;
//  - the account has a higher ceiling over all addresses, for guessing spread across many of them;
//  - an address this account signed in from before is not held to that ceiling, only to its own few tries. A phone behind a carrier's
//    shared address keeps this too, because it is remembered for the pair, never for the address alone.
// Every try is counted before the password is checked, so parallel guesses cannot pass together.
import { createHash } from 'node:crypto';

export const LOGIN_TRIES = 5;
export const LOGIN_CEILING = 40;
export const LOGIN_WINDOW_MS = 10 * 60_000;
const REMEMBER_MS = 90 * 86_400_000;

type Row = Record<string, unknown>;
type Deps = {
  one: (sql: string, ...args: (string | number)[]) => Promise<Row | undefined>;
  run: (sql: string, ...args: (string | number)[]) => Promise<unknown>;
  /** Counts one use of the key and refuses with 429 above the maximum. */
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
};
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

/** Every count of tries at one account, from every address. The addresses it remembers stay. */
export async function clearLoginTries(run: Deps['run'], account: string) {
  const key = `login:${sha(account)}`;
  await run('DELETE FROM request_limits WHERE key = ? OR key LIKE ?', key, `${key}:%`); // hashes hold no wildcard
}

export async function forgetLogin(run: Deps['run'], account: string) {
  await clearLoginTries(run, account);
  await run('DELETE FROM request_limits WHERE key LIKE ?', `login-known:${sha(account)}:%`);
}

export function loginLimits({ one, run, limit }: Deps) {
  const everyone = (account: string) => `login:${sha(account)}`;
  const pair = (account: string, address: string) => `${everyone(account)}:${sha(address)}`;
  const known = (account: string, address: string) => `login-known:${sha(account)}:${sha(address)}`;
  return {
    /** Count one try. The address goes first: its refused tries never fill the account's ceiling. */
    async attempt(account: string, address: string) {
      await limit(pair(account, address), LOGIN_TRIES, LOGIN_WINDOW_MS);
      if (await one('SELECT 1 AS known FROM request_limits WHERE key = ? AND until > ?', known(account, address), Date.now())) return;
      await limit(everyone(account), LOGIN_CEILING, LOGIN_WINDOW_MS);
    },
    /** A session was issued. Other addresses keep their counts. */
    async succeeded(account: string, address: string) {
      await run('DELETE FROM request_limits WHERE key = ?', pair(account, address));
      await run('INSERT INTO request_limits (key, count, until) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET until = excluded.until',
        known(account, address), Date.now() + REMEMBER_MS);
    },
    /** A new password was set by its owner or by support: nobody waits out an earlier lock. */
    async clear(...accounts: (string | null | undefined)[]) {
      for (const account of accounts) if (account) await clearLoginTries(run, account);
    },
    async forget(...accounts: (string | null | undefined)[]) {
      for (const account of accounts) if (account) await forgetLogin(run, account);
    },
  };
}
