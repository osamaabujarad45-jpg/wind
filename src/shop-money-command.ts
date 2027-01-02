import { payoutChannels, type PayoutChannel } from './merchant-payout-rules.ts';
import { newRequestId } from './command-id.ts';
import { serverNow } from './api-clock.ts';
import { isRefundSettlementMethod, moneyDetail, moneyDetailKey, validMoneyDetail, type RefundSettlementMethod } from './shop-money-rules.ts';

// One unresolved entry per shop or order. The slot is discoverable without enumerating
// SecureStore keys or looking up a shop/order that may no longer appear in the current list.
// Recovery ALWAYS checks the read-only server receipt first and never blindly re-POSTs,
// so even a total keychain write failure followed by a restart cannot resurrect a refused debit.
export type ShopMoneyDraft = { targetId: number; amountAgorot: number; detail: string } & (
  | { kind: 'payout'; shopName: string; expectedTermsVersion?: number }
  | { kind: 'refund'; refundedAgorot: number; additional?: true; settlementMethod?: RefundSettlementMethod }
);
export type ShopMoneySettled = 'refused' | 'recorded';
export type ShopMoneyCommand = ShopMoneyDraft & { actorId: number; requestId: string; guarded?: true; acceptUntil?: number; settled?: ShopMoneySettled };
export type ShopMoneyKind = ShopMoneyDraft['kind'];
export type ShopMoneyStore = {
  get(key: string, required: true): Promise<string | null>;
  set(key: string, value: string | null, required: true): Promise<void>;
  exclusive<T>(work: () => Promise<T>, lock: string): Promise<T>;
};
type IO = {
  store: ShopMoneyStore;
  alive: () => boolean;
  send: (path: string, body: object) => Promise<unknown>;
  receipt: (path: string) => Promise<unknown>;
};
export type ShopMoneyResult = { pending: ShopMoneyCommand[]; cleanupFailed?: boolean } & (
  | { state: 'recorded'; command: ShopMoneyCommand; refundAgorot?: number; payoutChannel?: PayoutChannel; reference?: string; settlementMethod?: RefundSettlementMethod }
  | { state: 'refused'; command: ShopMoneyCommand; error: unknown }
  | { state: 'pending'; command?: ShopMoneyCommand; error?: unknown }
);
type SettledResult = Exclude<ShopMoneyResult, { state: 'pending' }>;
type ReceiptEntry = { targetId: number; actorId: number; amountAgorot: number; detail: string; payoutChannel?: PayoutChannel | null; reference?: string; settlementMethod?: RefundSettlementMethod | null };

// A receipt recovered from the orders list can be newer than the detail
// screen's offline snapshot. Refunds are append-only. Keep only amounts,
// scoped to this storage instance, actor and session revision.
const refundTotals = new WeakMap<ShopMoneyStore, { session: string; totals: Map<number, number> }>();

export function knownRefundTotal(store: ShopMoneyStore, session: string, orderId: number, cached: number) {
  const prior = refundTotals.get(store);
  if (prior?.session !== session) return cached;
  return Math.max(cached, prior.totals.get(orderId) ?? 0);
}

export function rememberShopReceipt(store: ShopMoneyStore, session: string, result: ShopMoneyResult) {
  if (result.state !== 'recorded' || result.refundAgorot === undefined) return;
  const orderId = result.command.targetId;
  const prior = refundTotals.get(store);
  const totals = prior?.session === session ? prior.totals : new Map<number, number>();
  totals.set(orderId, Math.max(result.refundAgorot, totals.get(orderId) ?? 0));
  refundTotals.set(store, { session, totals });
}

const slot = (actorId: number, kind: ShopMoneyKind) => `adminShopMoney.v1.${actorId}.${kind}`;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const validSettlement = (method: unknown) => method === undefined || isRefundSettlementMethod(method);

function validRefund(draft: RefundDraft) {
  const hasValidBase = [undefined, true].includes(draft.additional) && validSettlement(draft.settlementMethod);
  const validTotal = Number.isSafeInteger(draft.refundedAgorot) && draft.refundedAgorot >= 0;
  return hasValidBase && validTotal && draft.detail === draft.detail.trim() && draft.detail.length <= 500;
}

function validDraft(draft: ShopMoneyDraft) {
  if (![draft.targetId, draft.amountAgorot].every(positive)) return false;
  if (typeof draft.detail !== 'string' || !validMoneyDetail(draft.detail, draft.kind)) return false;
  if (draft.kind === 'refund') return validRefund(draft);
  return typeof draft.shopName === 'string' && draft.detail === moneyDetail(draft.detail);
}

function owns(item: ShopMoneyCommand, actorId: number, kind: ShopMoneyKind) {
  if (item.acceptUntil !== undefined && !positive(item.acceptUntil)) return false;
  if (![undefined, 'refused', 'recorded'].includes(item.settled)) return false;
  if (item.actorId !== actorId || item.kind !== kind) return false;
  return typeof item.requestId === 'string' && uuid.test(item.requestId);
}

// Older payout forms stored a pasted reference verbatim. Normalize only
// those saved references for display and GET matching, never a new draft.
function restoredCommand(item: ShopMoneyCommand): ShopMoneyCommand {
  if (item.kind !== 'payout' || item.guarded !== undefined) return item;
  if (typeof item.detail !== 'string') return item;
  return { ...item, detail: moneyDetail(item.detail) };
}

function validateList(list: ShopMoneyCommand[], actorId: number, kind: ShopMoneyKind) {
  if (!Array.isArray(list)) throw new Error('invalid_recovery_command');
  const commands = list.map(restoredCommand);
  if (!commands.every(item => owns(item, actorId, kind) && validDraft(item))) throw new Error('invalid_recovery_command');
  if (new Set(commands.map(item => item.targetId)).size !== commands.length) throw new Error('invalid_recovery_command');
  return commands;
}

async function read(store: ShopMoneyStore, actorId: number, kind: ShopMoneyKind) {
  const raw = await store.get(slot(actorId, kind), true);
  return raw === null ? [] : validateList(JSON.parse(raw), actorId, kind);
}

export function pendingShopMoney(store: ShopMoneyStore, actorId: number, kind: ShopMoneyKind) {
  return store.exclusive(() => read(store, actorId, kind), slot(actorId, kind));
}

async function write(store: ShopMoneyStore, key: string, value: string | null) {
  await store.set(key, value, true);
  if (await store.get(key, true) !== value) throw new Error('storage_unavailable');
}

async function save(store: ShopMoneyStore, key: string, items: ShopMoneyCommand[]) {
  if (items.length) return write(store, key, JSON.stringify(items));
  // Some keychains refuse deletion but can replace the last record.
  try { await write(store, key, null); }
  catch { await write(store, key, '[]'); }
}

function refundFields(draft: RefundDraft) {
  const base = { amountAgorot: draft.amountAgorot, reason: draft.detail, expectedRefundAgorot: draft.refundedAgorot, additionalRefund: draft.additional };
  return draft.settlementMethod === undefined ? base : { ...base, settlementMethod: draft.settlementMethod };
}

// Compare the same fields that will be posted. The display name of the shop can
// change, while the target, reference, amount and refund preconditions cannot.
function moneyFields(draft: ShopMoneyDraft) {
  if (draft.kind === 'payout') return { amountAgorot: draft.amountAgorot, reference: draft.detail, expectedTermsVersion: draft.expectedTermsVersion };
  return refundFields(draft);
}

function comparableFields(draft: ShopMoneyDraft) {
  if (draft.kind === 'payout') return { ...moneyFields(draft), reference: moneyDetailKey(draft.detail) };
  return moneyFields(draft);
}

function sameIntent(saved: ShopMoneyCommand, draft: ShopMoneyDraft) {
  return saved.targetId === draft.targetId && JSON.stringify(comparableFields(saved)) === JSON.stringify(comparableFields(draft));
}

function receiptPath(command: ShopMoneyCommand) {
  if (command.kind === 'payout') return `/admin/merchants/${command.targetId}/payout/${command.requestId}`;
  return `/admin/orders/${command.targetId}/shop/refund/${command.requestId}`;
}

function matchesPayout(entry: ReceiptEntry, command: Extract<ShopMoneyCommand, { kind: 'payout' }>) {
  if (moneyDetailKey(entry.detail) !== moneyDetailKey(command.detail)) return false;
  // An installed command may recover a historical payout that predates channel capture.
  if (command.expectedTermsVersion === undefined && entry.payoutChannel == null) return true;
  if (!entry.payoutChannel || !payoutChannels.includes(entry.payoutChannel)) return false;
  return entry.reference === entry.detail;
}

function matchesRefund(entry: ReceiptEntry, command: Extract<ShopMoneyCommand, { kind: 'refund' }>) {
  if (entry.detail !== command.detail) return false;
  // Historical or pre-#07 methodless commands may recover NULL or server-defaulted cash receipts.
  if (command.settlementMethod === undefined) return entry.settlementMethod == null || entry.settlementMethod === 'cash';
  return entry.settlementMethod === command.settlementMethod;
}

function entryMatches(entry: ReceiptEntry, command: ShopMoneyCommand) {
  if (entry.targetId !== command.targetId) return false;
  if (entry.actorId !== command.actorId) return false;
  if (entry.amountAgorot !== command.amountAgorot) return false;
  if (command.kind === 'payout') return matchesPayout(entry, command);
  return matchesRefund(entry, command);
}

function requestIdField(command: ShopMoneyCommand) {
  return command.kind === 'refund' && command.settlementMethod !== undefined
    ? { refundRequestId: command.requestId }
    : { moneyRequestId: command.requestId };
}

async function post(send: IO['send'], command: ShopMoneyCommand) {
  const { targetId, actorId: expectedActorId } = command;
  // Older servers require requestId (or moneyRequestId) and reject refundRequestId with 400 before moving money.
  const body = { ...requestIdField(command), expectedActorId, acceptUntil: command.acceptUntil, ...moneyFields(command) };
  const path = command.kind === 'payout' ? `/admin/merchants/${targetId}/payout` : `/admin/orders/${targetId}/shop/refund`;
  const receipt = readReceipt(await send(path, body), command);
  if (!receipt.entry || !entryMatches(receipt.entry, command)) throw new Error('invalid_response');
  return receiptFields(receipt);
}

function receiptFields(receipt: Receipt) {
  if (receipt.kind === 'payout') return { payoutChannel: receipt.entry?.payoutChannel ?? undefined, reference: receipt.entry?.reference };
  return { refundAgorot: receipt.refundAgorot, settlementMethod: receipt.entry?.settlementMethod ?? undefined };
}

// Only an explicit refusal from the money handler spends the intent. A proxy,
// expired session or temporary service gate says nothing about the first send.
const refusals = new Map([
  [400, ['invalid_input', 'invalid_request_id', 'invalid_amount']],
  [404, ['not_found']],
  [409, ['terms_missing', 'terms_stale', 'payout_under_minimum', 'not_due', 'command_expired', 'insufficient_balance', 'idempotency_conflict', 'order_changed', 'payout_already_recorded',
    'refund_already_recorded', 'settlement_method_unavailable', 'shop_state', 'fault_required']],
]);

type ApiFailure = { status?: number; message?: string; servedStatus?: number; servedError?: string };

function servedRefusal(failure: ApiFailure) {
  if (failure.message !== 'session_changed') return undefined;
  const code = failure.servedError;
  if (!failure.servedStatus || !code) return false;
  return refusals.get(failure.servedStatus)?.includes(code) ?? false;
}

function refused(error: unknown) {
  const failure = (error ?? {}) as ApiFailure;
  const status = failure.status ?? 0, message = failure.message ?? '';
  if (status === 403) return message === 'forbidden';
  const late = servedRefusal(failure);
  if (late !== undefined) return late;
  return refusals.get(status)?.includes(message);
}

function markSettled(items: ShopMoneyCommand[], requestId: string, settled: ShopMoneySettled) {
  return items.map(item => item.requestId === requestId ? { ...item, settled } : item);
}

async function retainSettled(store: ShopMoneyStore, key: string, previous: ShopMoneyCommand[], result: SettledResult) {
  const marked = markSettled(previous, result.command.requestId, result.state);
  try {
    await save(store, key, marked);
    return { ...result, pending: marked, cleanupFailed: true };
  } catch {
    return { ...result, pending: previous, cleanupFailed: true };
  }
}

// Keep the original until the operator explicitly closes the receipt.
export function acknowledgeShopMoney(store: ShopMoneyStore, command: ShopMoneyCommand, alive: IO['alive']) {
  const { actorId, kind, requestId } = command;
  const key = slot(actorId, kind);
  return store.exclusive(async () => {
    const current = await read(store, actorId, kind);
    const rest = current.filter(item => item.requestId !== requestId || item.targetId !== command.targetId);
    if (rest.length !== current.length && alive()) await save(store, key, rest);
    return rest;
  }, key);
}

async function settle(io: IO, result: SettledResult, previous: ShopMoneyCommand[]): Promise<ShopMoneyResult> {
  if (result.state === 'recorded') return io.alive() ? result : { state: 'pending', pending: previous };
  const key = slot(result.command.actorId, result.command.kind);
  try { await save(io.store, key, result.pending); }
  catch { return retainSettled(io.store, key, previous, result); }
  return result;
}

async function deliver(io: IO, command: ShopMoneyCommand, pending: ShopMoneyCommand[]): Promise<ShopMoneyResult> {
  if (!io.alive()) return { state: 'pending', pending };
  const rest = pending.filter(item => item.targetId !== command.targetId);
  let result: SettledResult;
  try {
    const fields = await post(io.send, command);
    result = { state: 'recorded', command, ...fields, pending: rest };
  } catch (error) {
    if (!refused(error)) return { state: 'pending', command, pending, error };
    result = { state: 'refused', command, error, pending: rest };
  }
  return settle(io, result, pending);
}

function validReceiptEntry(value: unknown): value is ReceiptEntry {
  const entry = value as Partial<ReceiptEntry> | null;
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.detail !== 'string') return false;
  return [entry.targetId, entry.actorId, entry.amountAgorot].every(n => positive(n as number));
}

type Receipt = { kind: ShopMoneyKind; requestId: string; targetId: number; checkedAt: number; entry: ReceiptEntry | null; refundAgorot?: number };

function matchesRequest(receipt: Receipt, { requestId, targetId, kind }: ShopMoneyCommand) {
  if (receipt?.requestId !== requestId || receipt.kind !== kind) return false;
  return receipt.targetId === targetId && positive(receipt.checkedAt);
}

function validReceiptTotal(receipt: Receipt, command: ShopMoneyCommand) {
  if (command.kind !== 'refund' || !receipt.entry) return receipt.refundAgorot === undefined;
  const total = receipt.refundAgorot ?? NaN;
  return Number.isSafeInteger(total) && total >= command.refundedAgorot + command.amountAgorot;
}

function readReceipt(value: unknown, command: ShopMoneyCommand) {
  const receipt = value as Receipt;
  if (!matchesRequest(receipt, command)) throw new Error('invalid_response');
  if (receipt.entry !== null && !validReceiptEntry(receipt.entry)) throw new Error('invalid_response');
  if (!validReceiptTotal(receipt, command)) throw new Error('invalid_response');
  return receipt;
}

// A GET can win the target lock before a delayed POST reaches the server.
// Only a check under that lock after the write deadline proves absence.
function absentIsFinal(saved: ShopMoneyCommand, checkedAt: number) {
  if (saved.settled === 'refused') return true;
  if (saved.settled === 'recorded' || saved.guarded !== true) return false;
  if (saved.acceptUntil === undefined) return false;
  return checkedAt >= saved.acceptUntil;
}

// Every saved entry (unmarked or settled) reconciles by read-only GET receipt, never by re-POSTing.
async function reconcileByReceipt(io: IO, saved: ShopMoneyCommand, pending: ShopMoneyCommand[]): Promise<ShopMoneyResult> {
  const rest = pending.filter(item => item.targetId !== saved.targetId);
  let payload: Receipt;
  try { payload = readReceipt(await io.receipt(receiptPath(saved)), saved); }
  catch (error) { return { state: 'pending', command: saved, pending, error }; }
  if (!io.alive()) return { state: 'pending', pending };
  if (payload.entry === null) {
    if (!absentIsFinal(saved, payload.checkedAt)) {
      return { state: 'pending', command: saved, error: new Error('shop_money_wait'), pending };
    }
    return settle(io, { state: 'refused', command: saved, error: new Error('shop_money_no_record'), pending: rest }, pending);
  }
  if (!entryMatches(payload.entry, saved)) {
    return { state: 'pending', command: saved, error: new Error('idempotency_conflict'), pending };
  }
  return { state: 'recorded', command: saved, ...receiptFields(payload), pending: rest };
}

type RefundDraft = Extract<ShopMoneyDraft, { kind: 'refund' }>;

/** A fresh device can encounter an equal, already booked refund. Only the exact
 * draft that received that warning can offer an additional payment with a new total. */
export function refundDraft(targetId: number, fields: Omit<RefundDraft, 'targetId' | 'kind' | 'additional'>, last?: ShopMoneyResult): RefundDraft {
  const draft = { kind: 'refund' as const, targetId, ...fields };
  if (last?.state !== 'refused' || (last.error as Error).message !== 'refund_already_recorded') return draft;
  if (!sameIntent(last.command, draft)) return draft;
  return { ...draft, additional: true };
}

async function checkSaved(io: IO, pending: ShopMoneyCommand[], draft: ShopMoneyCommand): Promise<ShopMoneyResult> {
  const saved = pending.find(item => item.targetId === draft.targetId);
  if (!saved || saved.actorId !== draft.actorId) return { state: 'pending', pending };
  if (saved.requestId !== draft.requestId || !sameIntent(saved, draft)) return { state: 'pending', pending };
  return reconcileByReceipt(io, saved, pending);
}

function validNewRefund(draft: ShopMoneyDraft) {
  return draft.kind !== 'refund' || !!draft.settlementMethod;
}

function validStartInput(actorId: number, draft: ShopMoneyDraft) {
  return positive(actorId) && validDraft(draft) && validNewRefund(draft);
}

async function start(io: IO, actorId: number, draft: ShopMoneyDraft, pending: ShopMoneyCommand[]) {
  if (!validStartInput(actorId, draft)) throw new Error('invalid_input');
  // The transport budget is 20 s. Persist the exact deadline before sending.
  const command: ShopMoneyCommand = { ...draft, actorId, requestId: newRequestId(), guarded: true, acceptUntil: serverNow() + 30_000 };
  const next = [...pending, command];
  await save(io.store, slot(actorId, draft.kind), next);
  return deliver(io, command, next);
}

/** A draft can only start a new command. Checking a saved entry requires the exact
 * record and always reconciles via GET receipt; another tab may already have settled it. */
export function sendShopMoney(io: IO, actorId: number, draft: ShopMoneyDraft | ShopMoneyCommand): Promise<ShopMoneyResult> {
  const key = slot(actorId, draft.kind);
  return io.store.exclusive(async (): Promise<ShopMoneyResult> => {
    const pending = await read(io.store, actorId, draft.kind);
    if (!io.alive()) return { state: 'pending', pending };
    if ('requestId' in draft) return checkSaved(io, pending, draft);
    if (pending.some(item => item.targetId === draft.targetId)) return { state: 'pending', pending };
    return start(io, actorId, draft, pending);
  }, key);
}
