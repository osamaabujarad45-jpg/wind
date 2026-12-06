// WP-02: the admin card that places a stuck order on a chosen driver, or moves one that nothing has been collected on yet.
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AdminLine } from './admin-layout';
import { useApi } from './api';
import { newRequestId } from './booking';
import { isolate, ltr, type Order, aloud } from './model';
import { useTheme } from './theme-context';
import { Button, Card, Field, Loading, Press, Reason, Row, Txt, confirm, fill, useCopy } from './ui';

type Candidate = { id: number; name: string; phone: string; vehicle: string | null; plate: string | null; eligible: boolean; reason: string | null };
type Act = (key: string, path: string, body?: object, after?: () => void) => Promise<void>;

export function AdminAssign({ order, busy, act }: { order: Order; busy: boolean; act: Act }) {
  const { c } = useCopy();
  const { palette } = useTheme();
  const words = c as Record<string, string | undefined>;
  const reassign = order.status !== 'searching';
  const { data, error, reload } = useApi<Candidate[]>(`/admin/orders/${order.id}/assignable-drivers`);
  const [picked, setPicked] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const chosen = data?.find(d => d.id === picked && d.eligible);
  const ready = !!chosen && reason.trim().length >= 5;
  const submit = () => {
    if (!chosen) return;
    const key = `${order.id}:${chosen.id}:${reason.trim()}`; // one request id per identical attempt, so a lost answer replays
    if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
    setDone(false);
    confirm(fill(c.assignConfirm, { name: chosen.name }), () => act('assign', `/admin/orders/${order.id}/assign`,
      { driverId: chosen.id, reason: reason.trim(), requestId: attempt.current!.id, expectedStatus: order.status, expectedDriverId: order.driverId ?? null },
      () => { attempt.current = null; setPicked(null); setReason(''); setDone(true); reload(); }), reassign ? c.reassignAction : c.assignAction, c.no, false);
  };
  return <Card>
    <Txt variant="title" header>{reassign ? c.reassignTitle : c.assignTitle}</Txt>
    <Txt variant="caption" style={{ marginTop: 4, marginBottom: 12 }}>{reassign ? c.reassignHint : c.assignHint}</Txt>
    {done && <Txt variant="caption" style={{ marginBottom: 12 }}>{c.assignDone}</Txt>}
    {!data ? <Loading failed={!!error} onRetry={reload} error={error} /> : data.length === 0 ? <Txt variant="caption">{c.assignNoDrivers}</Txt>
      : <View accessibilityRole="radiogroup" accessibilityLabel={aloud(reassign ? c.reassignTitle : c.assignTitle)} style={{ gap: 4, marginBottom: 12 }}>
        {data.map(d => {
          const selected = picked === d.id;
          const vehicle = d.vehicle && (words[d.vehicle] || d.vehicle);
          const label = [d.name, vehicle, d.plate].filter(Boolean).join(' · '); // spoken: no bidi marks (the visible line isolates)
          const blocked = !d.eligible
            ? `${c.assignBlockedPrefix} ${(d.reason && words[`assign_no_${d.reason}`]) || d.reason || ''}`
            : busy ? c.wait_busy : undefined;
          return <AdminLine key={d.id} style={{ paddingVertical: 0 }}>
            <Press accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={[label, blocked].filter(Boolean).join(' · ')}
              style={{ minHeight: 44, justifyContent: 'center' }} disabled={!!busy || !d.eligible} onPress={() => setPicked(d.id)}>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Ionicons name={selected ? 'radio-button-on-outline' : 'radio-button-off-outline'} size={18} color={selected ? palette.olive : palette.secondary} />
                <Txt variant="label" style={{ flex: 1, minWidth: 124 }}>{isolate(d.name)}</Txt>
                {vehicle && <Txt variant="caption">{vehicle}</Txt>}
                {d.plate && <Txt variant="caption">{ltr(d.plate)}</Txt>}
              </Row>
            </Press>
            {!!blocked && <Reason>{blocked}</Reason>}
          </AdminLine>;
        })}
      </View>}
    <Field label={c.proofResetReason} value={reason} maxLength={500} disabled={!!busy} onChangeText={setReason} />
    <Button title={reassign ? c.reassignAction : c.assignAction} icon="swap-horizontal-outline" loading={busy}
      disabled={busy || !ready} reason={busy ? c.wait_busy : !chosen ? c.assignPick : c.reason_min5} onPress={submit} />
  </Card>;
}
