import { useState } from 'react';
import { View } from 'react-native';
import { AdminActions, AdminDisclosure, AdminStatus } from './admin-layout';
import { api, useApi } from './api';
import { newRequestId } from './booking';
import { isolate } from './model';
import { useFormat } from './parts';
import { Button, confirm, ErrorText, Field, fill, haptic, Loading, Row, Txt, useCopy } from './ui';

type Adjustment = { id: number; amountCents: number; note: string; source?: string; createdAt: number; reversedBy: number | null };

/** The charges and payouts an administrator typed for one captain, newest first. A mistaken one is taken back whole, once. */
export function CashCorrections({ driverId, name, onChanged }: { driverId: number; name: string; onChanged: () => void }) {
  const { c, money, err } = useCopy();
  const { date } = useFormat();
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useApi<Adjustment[]>(open ? `/admin/cash/${driverId}/adjustments` : null);
  // One request number per entry being undone: a second press after a lost reply is the same correction, never another one.
  const [undo, setUndo] = useState<{ id: number; reason: string; requestId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function submit() {
    if (!undo || busy) return;
    setBusy(true); setFailure('');
    try {
      await api(`/admin/cash/${undo.id}/reverse`, { reason: undo.reason.trim(), requestId: undo.requestId });
      haptic.success();
      setUndo(null);
      onChanged();
    } catch (e) { setFailure(err(e)); }
    finally { setBusy(false); void reload(); }
  }
  return <View>
    <AdminDisclosure label={c.cashAdjustmentsList} accessibilityLabel={`${c.cashAdjustmentsList} · ${name}`} open={open} onPress={() => { setOpen(value => !value); setUndo(null); setFailure(''); }} />
    {open && <View style={{ gap: 8 }}>
      {!data && (error ? <Loading failed onRetry={reload} error={error} /> : <Loading />)}
      {data?.length === 0 && <Txt variant="caption">{c.cashNoAdjustments}</Txt>}
      {data?.map(entry => <View key={entry.id} style={{ gap: 4 }}>
        <Row style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 118 }}>
            <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{`${entry.source === 'payout' ? c.officePayoutEntry : c.entry_adjustment} · ${money(entry.amountCents / 100)}`}</Txt>
            <Txt variant="caption">{[date(entry.createdAt), entry.note && isolate(entry.note)].filter(Boolean).join(' · ')}</Txt>
          </View>
          {entry.reversedBy !== null ? <AdminStatus tone="wait">{c.cashReversed}</AdminStatus>
            : undo?.id !== entry.id && <Button title={c.cashReverse} label={`${c.cashReverse}: ${money(entry.amountCents / 100)} · ${name}`} size="sm" variant="outline" disabled={busy}
              onPress={() => { setFailure(''); setUndo({ id: entry.id, reason: '', requestId: newRequestId() }); }} />}
        </Row>
        {undo && undo.id === entry.id && <>
          <Field label={c.cashReason} value={undo.reason} maxLength={500} disabled={busy} onChangeText={reason => setUndo({ ...undo, reason })} />
          <ErrorText>{failure}</ErrorText>
          <AdminActions>
            <Button title={c.cashReverse} icon="arrow-undo-outline" loading={busy} disabled={busy || undo.reason.trim().length < 5} hint={busy ? c.wait_busy : c.cashReason /* the field above shows the rule */}
              onPress={() => confirm(fill(c.cashReverseConfirm, { a: money(entry.amountCents / 100), n: isolate(name) }), () => void submit(), c.cashReverse, c.cancel)} />
            <Button title={c.cancel} variant="ghost" size="sm" disabled={busy} onPress={() => { setUndo(null); setFailure(''); }} />
          </AdminActions>
        </>}
      </View>)}
    </View>}
  </View>;
}
