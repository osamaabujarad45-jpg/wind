// The chat "messages only" choice, remembered per account on this device (no server profile column).
export const messagesOnlyKey = (accountId: number) => `wind.messagesOnly.v1.${accountId}`;

export type MessagesOnlyStorage = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string | null) => Promise<void>;
};

const validAccount = (accountId: number) => Number.isSafeInteger(accountId) && accountId > 0;

async function resolveStorage(store?: MessagesOnlyStorage): Promise<MessagesOnlyStorage> {
  if (store) return store;
  const mod = await import('./storage.ts');
  return mod.storage;
}

/** Read the signed-in account's remembered choice; anything missing or unreadable is off. */
export async function loadMessagesOnly(accountId: number, store?: MessagesOnlyStorage): Promise<boolean> {
  if (!validAccount(accountId)) return false;
  const io = await resolveStorage(store);
  return (await io.get(messagesOnlyKey(accountId)).catch(() => null)) === 'on';
}

/** Remember the choice under the owning account's key. The key is not cleared on sign-out. */
export async function saveMessagesOnly(accountId: number, on: boolean, store?: MessagesOnlyStorage): Promise<void> {
  if (!validAccount(accountId)) return;
  const io = await resolveStorage(store);
  await io.set(messagesOnlyKey(accountId), on ? 'on' : 'off').catch(() => undefined);
}
