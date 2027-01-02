// Shared responsibility metadata and takeover recovery UI for admin safety incidents.
// Extracted from admin/orders.tsx to keep complexity low and reuse existing copy keys.
import { useState } from 'react';
import { api } from './api';
import { isolate, type SafetyKind } from './model';
import { Button, Field, Txt, useCopy } from './ui';

export type IncidentRow = {
  id: number;
  orderId: number;
  kind: SafetyKind;
  note: string;
  status: 'open' | 'resolved';
  resolution: string | null;
  reporterRole: 'customer' | 'driver';
  reporterName: string;
  reporterPhone: string;
  customerName: string;
  customerPhone: string;
  orderContact: string;
  driverName: string | null;
  driverPhone: string | null;
  latitude: number | null;
  longitude: number | null;
  createdAt: number;
  ownerId?: number | null;
  ownerName?: string | null;
  acknowledgedAt?: number | null;
  escalatedAt?: number | null;
  escalationCount?: number;
  reopenedAt?: number | null;
  reopenCount?: number;
};

export function sortIncidents(data: IncidentRow[] | null | undefined) {
  return (data ?? []).slice().sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'open' ? -1 : 1));
}

function isOwnedByOther(incident: IncidentRow, currentUserId?: number | null): boolean {
  if (incident.status !== 'open') return false;
  if (incident.ownerId == null) return false;
  return incident.ownerId !== currentUserId;
}

type MetaProps = {
  incident: IncidentRow;
  time: (ms: number) => string;
};

export function IncidentResponsibilityMeta({ incident: d, time }: MetaProps) {
  const { c } = useCopy();
  const escSuffix = (d.escalationCount ?? 0) > 1 ? ` · ×${d.escalationCount}` : '';
  return <>
    {d.ownerName && (
      <Txt variant="caption">
        {`${c.supportTab}: ${isolate(d.ownerName)}${d.acknowledgedAt ? ` · ${time(d.acknowledgedAt)}` : ''}`}
      </Txt>
    )}
    {d.escalatedAt != null && (
      <Txt variant="caption">{`${c.safety}: ${time(d.escalatedAt)}${escSuffix}`}</Txt>
    )}
  </>;
}

type TakeoverProps = {
  incident: IncidentRow;
  currentUserId?: number | null;
  busyId: number | null;
  onBusy: (id: number | null) => void;
  onDone: () => void;
  onError: (message: string) => void;
};

export function IncidentTakeoverPanel({ incident: d, currentUserId, busyId, onBusy, onDone, onError }: TakeoverProps) {
  const { c, err } = useCopy();
  const [reason, setReason] = useState('');
  if (!isOwnedByOther(d, currentUserId)) return null;
  const busy = busyId !== null;
  const trimmed = reason.trim();
  const submit = async () => {
    if (trimmed.length < 5) {
      onError(c.reason_min5);
      return;
    }
    onBusy(d.id);
    onError('');
    try {
      await api(`/admin/incidents/${d.id}/takeover`, { expectedOwnerId: d.ownerId, reason: trimmed });
      setReason('');
      onDone();
    } catch (e) {
      onError(err(e));
    } finally {
      onBusy(null);
    }
  };
  return <>
    <Field label={c.intakeReason} value={reason} multiline maxLength={500} disabled={busy} onChangeText={setReason} />
    <Button
      title={c.adminIncidentTakeover}
      icon="swap-horizontal-outline"
      variant="outline"
      size="sm"
      loading={busyId === d.id}
      disabled={busy}
      onPress={submit}
    />
  </>;
}
