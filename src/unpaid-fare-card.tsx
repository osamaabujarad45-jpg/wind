import { useState } from 'react';
import { api } from './api';
import { isolate, type Order } from './model';
import { space } from './theme';
import { useOnce } from './use-once';
import { Button, Card, confirm, ErrorText, Field, fill, Row, Txt, useCopy } from './ui';

/** The captain recorded that the customer paid nothing, so Wind took no commission. When the customer pays later, it comes back once. */
export function UnpaidFareCard({ order, admin, onDone }: { order: Order; admin: boolean; onDone: () => unknown }) {
  if (!admin || !order.fareUnpaid) return null;
  return <PaidLaterCard order={order} commissionCents={order.fareUnpaid.commissionCents} onDone={onDone} />;
}

function PaidLaterCard({ order, commissionCents, onDone }: { order: Order; commissionCents: number; onDone: () => unknown }) {
  const { c, money, err } = useCopy();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const once = useOnce();
  const amount = money(commissionCents / 100);
  const paidLater = () => once(async () => {
    setBusy(true); setFailure('');
    try { await api(`/admin/orders/${order.id}/fare-paid`, { reason: reason.trim() }); await onDone(); }
    catch (error) { setFailure(err(error)); }
    finally { setBusy(false); }
  });
  return <Card>
    <Txt variant="title">{c.variance_CUSTOMER_DID_NOT_PAY}</Txt>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginVertical: space[2] }}><Txt variant="caption">{c.commission}</Txt><Txt variant="title">{amount}</Txt></Row>
    <Field label={c.cashReason} value={reason} onChangeText={setReason} maxLength={500} disabled={busy} />
    <ErrorText>{failure}</ErrorText>
    <Button title={c.farePaidLater} size="sm" variant="outline" loading={busy} disabled={busy || reason.trim().length < 5} hint={c.cashReason}
      onPress={() => confirm(fill(c.cashReviewAdjust, { a: amount, n: isolate(order.driverName ?? c.driver) }), () => void paidLater(), c.farePaidLater, c.cancel, false)} />
  </Card>;
}
