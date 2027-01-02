import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api } from './api';
import { apiSessionRevision, apiSessionSigningOut, subscribeApiSessionRevision } from './api-client';
import { useSession } from './session';
import { acknowledgeShopMoney, knownRefundTotal, pendingShopMoney, rememberShopReceipt, sendShopMoney, type ShopMoneyCommand, type ShopMoneyDraft, type ShopMoneyKind, type ShopMoneyResult } from './shop-money-command';
import { storage } from './storage';
import { useOnce } from './use-once';

type Book = {
  key: string;
  visit: number;
  pending: ShopMoneyCommand[];
  busy?: number;
  problem?: string;
  result?: ShopMoneyResult;
};

async function readBook(actorId: number | undefined, kind: ShopMoneyKind): Promise<Pick<Book, 'pending' | 'problem'>> {
  if (!actorId) return { pending: [], problem: 'forbidden' };
  const locks = (globalThis.navigator as unknown as { locks?: unknown } | undefined)?.locks;
  if (Platform.OS === 'web' && !locks) return { pending: [], problem: 'cash_browser_unsupported' };
  try { return { pending: await pendingShopMoney(storage, actorId, kind) }; }
  catch { return { pending: [], problem: 'shop_money_wait' }; }
}

function useFinanceActor() {
  const { me } = useSession();
  const signingOut = useSyncExternalStore(subscribeApiSessionRevision, apiSessionSigningOut, apiSessionSigningOut);
  return signingOut ? undefined : me?.user.id;
}

function useMoneySession(kind: ShopMoneyKind) {
  const actorId = useFinanceActor();
  const revision = useSyncExternalStore(subscribeApiSessionRevision, apiSessionRevision, apiSessionRevision);
  const key = `${actorId}.${revision}.${kind}`;
  const visitRef = useRef(0);
  const active = useCallback((id: number) =>
    visitRef.current === id && apiSessionRevision() === revision && !apiSessionSigningOut(), [revision]);
  const beginVisit = useCallback(() => ++visitRef.current, []);
  const endVisit = useCallback(() => { visitRef.current += 1; }, []);
  return { actorId, key, active, beginVisit, endVisit };
}

function useMoneyBook(kind: ShopMoneyKind) {
  const { actorId, key, active, beginVisit, endVisit } = useMoneySession(kind);
  const [book, setBook] = useState<Book>();
  const reload = useCallback(async () => {
    const id = beginVisit();
    setBook(undefined);
    const entries = await readBook(actorId, kind);
    if (active(id)) setBook({ key, visit: id, ...entries });
  }, [active, actorId, beginVisit, key, kind]);

  useFocusEffect(useCallback(() => {
    void reload();
    return endVisit;
  }, [endVisit, reload]));

  const current = book?.key === key ? book : undefined;
  const writable = writableBook(actorId, current);
  return { key, active, current, writable, setBook, reload };
}

function writableBook(actorId?: number, book?: Book) {
  if (!actorId || !book) return;
  if (book.problem) return;
  return { actorId, book };
}

function visibleEntries(current?: Book) {
  const { pending = [], problem, result, busy } = current ?? {};
  const locked = new Set(pending.map(command => command.targetId));
  if (result?.state === 'recorded') locked.add(result.command.targetId);
  return {
    pending, problem, busy, result,
    needsRecovery: (targetId: number) => !!problem || locked.has(targetId),
  };
}

function useReceiptAcknowledgement({ current, active, setBook }: ReturnType<typeof useMoneyBook>) {
  return useCallback(async (command: ShopMoneyCommand) => {
    if (!current || !active(current.visit)) return;
    const { key, visit } = current;
    setBook({ ...current, busy: command.targetId });
    const pending = await acknowledgeShopMoney(storage, command, () => active(visit)).catch(() => null);
    if (!active(visit)) return;
    setBook(pending ? { key, visit, pending } : { ...current, problem: 'shop_money_cleanup' });
  }, [active, current, setBook]);
}

function storageProblem(draft: ShopMoneyDraft | ShopMoneyCommand) {
  return 'requestId' in draft ? 'shop_money_wait' : 'storage_unavailable';
}

function submitted(book: Book, result: ShopMoneyResult): Book {
  const problem = result.cleanupFailed ? 'shop_money_cleanup' : undefined;
  return { key: book.key, visit: book.visit, pending: result.pending, result, problem };
}

/** A tab can stay mounted while another screen settles its entries. Read again
 * on focus, and fence old dialogs, storage callbacks and responses by visit and session. */
export function useShopMoney(kind: ShopMoneyKind) {
  const session = useMoneyBook(kind);
  const { key, active, current, writable, setBook, reload } = session;
  const once = useOnce();
  const closeReceipt = useReceiptAcknowledgement(session);
  const acknowledge = (command: ShopMoneyCommand) => once(() => closeReceipt(command));
  const submit = (draft: ShopMoneyDraft | ShopMoneyCommand) => once(async () => {
    if (!writable || draft.kind !== kind) return;
    const { actorId, book } = writable;
    const alive = () => active(book.visit);
    if (!alive()) return;
    setBook({ ...book, busy: draft.targetId, result: undefined });
    try {
      const result = await sendShopMoney({ store: storage, alive, send: api, receipt: api }, actorId, draft);
      if (!alive()) return;
      rememberShopReceipt(storage, key, result);
      setBook(submitted(book, result));
      return result;
    } catch {
      if (alive()) setBook({ ...book, problem: storageProblem(draft) });
    }
  });
  const refunded = (orderId: number, cached: number) => knownRefundTotal(storage, key, orderId, cached);
  return { key, ready: !!writable, ...visibleEntries(current), submit, reload, acknowledge, refunded };
}

export type ShopMoneyBook = ReturnType<typeof useShopMoney>;
