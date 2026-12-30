// Which of the other side's messages this person has not opened yet, per account, session, order and assignment.
// ponytail: kept for the app session only. After a restart, what they wrote since this person's last message counts as new:
// showing a read message once more is harmless, hiding an unread one leaves a captain waiting at the wrong door.
type ChatLine = { id: number; mine: boolean };
const read = new Map<string, number>();

/** The newest message from the other side, or 0. */
export const lastTheirs = (messages: readonly ChatLine[]) => messages.reduce((newest, m) => m.mine ? newest : Math.max(newest, m.id), 0);

export function readUpTo(chat: string, id: number) { read.set(chat, Math.max(read.get(chat) ?? 0, id)); }

export function newFromThem(chat: string, messages: readonly ChatLine[]): number {
  // An answer says "read" only when nothing is on record: their message can land just before mine without being on screen.
  const since = read.get(chat) ?? messages.reduce((newest, m) => m.mine ? Math.max(newest, m.id) : newest, 0);
  return messages.filter(m => !m.mine && m.id > since).length;
}
