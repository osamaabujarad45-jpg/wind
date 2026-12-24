// WP-02: the admin card that places a stuck order on a chosen driver, or moves one that nothing has been collected on yet.
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useApi } from './api';
import { newRequestId } from './booking';
import { isolate, ltr, type Order, aloud } from './model';
import { space } from './theme';
import { Button, Card, Field, Loading, Reason, Txt, confirm, fill, useCopy } from './ui';
import { OptionRow, SkeletonList } from './wind-kit';

type Candidate = { id: number; name: string; phone: string; vehicle: string | null; plate: string | null; eligible: boolean; reason: string | null };
type Act = (key: string, path: string, body?: object, after?: () => void) => Promise<void>;

export function AdminAssign({ order, busy, act }: { order: Order; busy: boolean; act: Act }) {
  const { c } = useCopy();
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
    <Txt variant="caption" style={{ marginTop: space[1], marginBottom: space[3] }}>{reassign ? c.reassignHint : c.assignHint}</Txt>
    {done && <Txt variant="caption" style={{ marginBottom: space[3] }}>{c.assignDone}</Txt>}
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={3} />) : data.length === 0 ? <Txt variant="caption">{c.assignNoDrivers}</Txt>
      : <View accessibilityRole="radiogroup" accessibilityLabel={aloud(reassign ? c.reassignTitle : c.assignTitle)} style={{ gap: space[2], marginBottom: space[3] }}>
        {data.map(d => {
          const selected = picked === d.id;
          const vehicle = d.vehicle && (words[d.vehicle] || d.vehicle);
          const label = [d.name, vehicle, d.plate].filter(Boolean).join(' · '); // spoken: no bidi marks (the visible line isolates)
          const subtitle = [vehicle, d.plate && ltr(d.plate)].filter(Boolean).join(' · ') || undefined;
          const blocked = !d.eligible
            ? `${c.assignBlockedPrefix} ${(d.reason && (words[`assign_no_${d.reason}`] || words[`err_${d.reason}`])) || d.reason || ''}`
            : busy ? c.wait_busy : undefined;
          return <View key={d.id}>
            <OptionRow
              title={isolate(d.name)}
              subtitle={subtitle}
              selected={selected}
              disabled={!!busy || !d.eligible}
              accessibilityLabel={[label, blocked].filter(Boolean).join(' · ')}
              onPress={() => setPicked(d.id)}
            />
            {!!blocked && <Reason>{blocked}</Reason>}
          </View>;
        })}
      </View>}
    <Field label={c.proofResetReason} value={reason} maxLength={500} disabled={!!busy} onChangeText={setReason} />
    <Button title={reassign ? c.reassignAction : c.assignAction} icon="swap-horizontal-outline" loading={busy}
      disabled={busy || !ready} reason={busy ? c.wait_busy : !chosen ? c.assignPick : c.reason_min5} onPress={submit} />
  </Card>;
}
