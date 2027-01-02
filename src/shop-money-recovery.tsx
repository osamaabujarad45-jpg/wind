import { View } from 'react-native';
import { payoutLabel } from './merchant-payout-fields';
import { errorCode } from './api';
import { isolate, ltr, orderCode } from './model';
import type { ShopMoneyCommand, ShopMoneyResult } from './shop-money-command';
import type { RefundSettlementMethod } from './shop-money-rules';
import { useShopMoney, type ShopMoneyBook } from './use-shop-money';
import { Button, ErrorText, Txt, useCopy } from './ui';

type Props = { book: ShopMoneyBook; targetId?: number; onRecorded?: (refundAgorot?: number) => void };

export function refundSettlementLabel(method: RefundSettlementMethod | null | undefined, c: Record<string, string>) {
  if (!method) return undefined;
  return method === 'cash' ? c.refundCash : c.refundCredit;
}

function receiptChannel(command: ShopMoneyCommand, result: ShopMoneyResult | undefined, c: Record<string, string>) {
  const paid = result?.state === 'recorded' ? result : undefined;
  if (paid?.payoutChannel) return payoutLabel(paid.payoutChannel, c);
  const method = paid?.settlementMethod ?? (command.kind === 'refund' ? command.settlementMethod : undefined);
  return refundSettlementLabel(method, c);
}

function receiptDetail(command: ShopMoneyCommand, result?: ShopMoneyResult) {
  return isolate(result?.state === 'recorded' ? result.reference ?? command.detail : command.detail);
}

function useReceiptDetails(command: ShopMoneyCommand, result?: ShopMoneyResult) {
  const { c, money } = useCopy();
  const title = command.kind === 'payout' ? c.adminShopPayout : c.ledger_refund;
  const target = command.kind === 'payout'
    ? `${isolate(command.shopName)} · ${ltr('#' + command.targetId)}` : ltr(orderCode(command.targetId));
  const amount = money(command.amountAgorot / 100);
  const channel = receiptChannel(command, result, c);
  const detail = receiptDetail(command, result);
  return { heading: [title, amount, channel].filter(Boolean).join(' · '), target, detail, label: [title, target, amount, channel, detail].filter(Boolean).join(' · ') };
}

function ReceiptDetails({ summary, saved }: { summary: ReturnType<typeof useReceiptDetails>; saved?: string }) {
  return <View>
    <Txt variant="title" selectable style={{ fontVariant: ['tabular-nums'] }}>{saved ? `${saved} · ${summary.heading}` : summary.heading}</Txt>
    <Txt variant="body" selectable>{summary.target}</Txt>
    <Txt variant="label" selectable>{summary.detail}</Txt>
  </View>;
}

function pendingError(result: ShopMoneyResult | undefined, command: ShopMoneyCommand) {
  if (result?.state === 'pending' && result.command?.requestId === command.requestId) return result.error;
}

function pendingHint(command: ShopMoneyCommand, c: Record<string, string>) {
  return command.settled === 'refused' ? c.cashRefusedCheck : c.shopMoneyCheckHint;
}

function LookupError({ error }: { error: unknown }) {
  const { c, err } = useCopy();
  if (!error) return null;
  const code = refusalCode(error);
  const message = code === 'forbidden' ? `${err(error)} ${c.support}` : err(code);
  return <ErrorText>{message}</ErrorText>;
}

function PendingEntry({ book, command, onRecorded }: Props & { command: ShopMoneyCommand }) {
  const { c } = useCopy();
  const summary = useReceiptDetails(command);
  const check = async () => {
    const result = await book.submit(command);
    if (result?.state === 'recorded') onRecorded?.(result.refundAgorot);
  };
  const action = c.cashCheckRecord;
  return <View style={{ gap: 8 }}>
    <ReceiptDetails summary={summary} />
    <ErrorText>{pendingHint(command, c)}</ErrorText>
    <LookupError error={pendingError(book.result, command)} />
    <Button title={action} label={`${action} · ${summary.label}`} variant="outline"
      loading={book.busy === command.targetId} disabled={!book.ready || !!book.busy} onPress={check} />
  </View>;
}

function refusalCode(error: unknown) {
  // Local receipt mismatches are not HTTP ApiErrors.
  return error instanceof Error ? error.message : errorCode(error);
}

function Receipt({ result, book }: Props & { result: Exclude<ShopMoneyResult, { state: 'pending' }> }) {
  const { c, err } = useCopy();
  const { acknowledge, busy } = book;
  const summary = useReceiptDetails(result.command, result);
  if (result.state === 'recorded') return <View style={{ gap: 8 }}>
    <View accessibilityLiveRegion="polite"><ReceiptDetails summary={summary} saved={c.saved} /></View>
    <Button title={c.close} label={`${c.close} · ${summary.label}`} variant="outline"
      loading={!!busy} disabled={!!busy} onPress={() => acknowledge(result.command)} />
  </View>;
  const code = refusalCode(result.error);
  const special: Record<string, string | undefined> = {
    payout_under_minimum: c.err_payout_under_minimum,
    terms_missing: c.err_terms_missing,
    terms_stale: c.err_terms_stale,
    not_due: c.err_not_due,
    payout_already_recorded: c.err_payout_already_recorded,
    shop_money_no_record: c.err_shop_money_no_record,
    idempotency_conflict: c.err_idempotency_conflict,
    refund_already_recorded: c.err_refund_already_recorded,
    settlement_method_unavailable: c.err_settlement_method_unavailable,
  };
  return <ErrorText>{`${summary.label}\n${special[code] ?? err(result.error)}`}</ErrorText>;
}

function StorageProblem({ book }: Props) {
  const { c, err } = useCopy();
  if (!book.problem) return null;
  return <>
    <ErrorText>{err(book.problem)}</ErrorText>
    {book.problem !== 'cash_browser_unsupported' && <Button title={c.retry} disabled={!!book.busy} variant="outline" onPress={book.reload} />}
  </>;
}

export function ShopMoneyRecovery({ book, targetId, onRecorded }: Props) {
  const visible = (command: ShopMoneyCommand) => targetId === undefined || command.targetId === targetId;
  const result = book.result;
  return <>
    {result && result.state !== 'pending' && visible(result.command) && <Receipt result={result} book={book} />}
    <StorageProblem book={book} />
    {book.pending.filter(visible).map(command => <PendingEntry key={command.requestId} command={command} book={book} onRecorded={onRecorded} />)}
  </>;
}

/** Completed orders can be far outside the current page, filter or search. */
export function PendingShopRefunds() {
  const book = useShopMoney('refund');
  return <ShopMoneyRecovery book={book} />;
}
