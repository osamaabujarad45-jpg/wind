// SHIP-19 (D-5): support's side of returned goods kept at the Wind office: record the receipt, then one ending.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { AdminActions, AdminLine, AdminStatus } from './admin-layout';
import { api, useApi } from './api';
import { useOnce } from './use-once';
import { listSep, ltr, orderCode } from './model';
import { useFormat } from './parts';
import { sizes, space } from './theme';
import { Button, Card, Check, confirm, ErrorText, Field, fill, Loading, Press, Row, Section, Txt, useCopy } from './ui';
import { Countdown, Note, SkeletonList } from './wind-kit';

/** Minute clock for hold deadlines: read in an effect, never during render. */
function useMinute() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  return now;
}

type Office = { receivedAt: number; perishable: boolean; until: number; closed: null | { action: 'collected' | 'donated' | 'destroyed'; at: number } };

/** Support records custody from the returned order. */
export function OfficePanel({ orderId, shop }: { orderId: number; shop: boolean }) {
  const { c, err, rtl } = useCopy();
  const once = useOnce();
  const qm = rtl ? '\u061F' : '?';
  const { time } = useFormat();
  const { data, error, reload, setData } = useApi<{ office: Office | null; canReceive?: boolean; canManage?: boolean }>(`/admin/orders/${orderId}/office`);
  const [note, setNote] = useState('');
  const [perishable, setPerishable] = useState(false);
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const now = useMinute();
  if (!data) return error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={2} />;
  const office = data.office;
  if (!office && (data.canReceive === false || data.canManage === false)) return null;
  const act = (action: 'received' | 'collected' | 'donated' | 'destroyed') => once(async () => {
    setBusy(action); setFailure('');
    try {
      setData(await api<{ office: Office }>(`/admin/orders/${orderId}/office`, { action, note: note.trim(), ...(action === 'received' && { perishable }) }));
      setNote('');
    } catch (e) { setFailure(err(e)); }
    finally { setBusy(''); }
  });
  const noted = note.trim().length >= 5;
  const officeBody = <>
    <Txt variant="title" header>{c.officeTitle}</Txt>
    {!office ? <View style={{ gap: space[2] }}>
      <Txt variant="caption">{shop ? c.officeShopIntro : c.officeIntro}</Txt>
      <Check checked={perishable} onChange={setPerishable} label={c.officePerishable} disabled={!!busy} />
      <Field label={c.officeNote} value={note} onChangeText={setNote} maxLength={300} disabled={!!busy} />
      <Button title={c.officeReceive} icon="business-outline" loading={busy === 'received'} disabled={!!busy || !noted}
        reason={c.officeNoteNeeded} onPress={() => act('received')} />
    </View> : office.closed ? <Txt>{fill(shop && office.closed.action === 'collected' ? c.officeShopCollectedAt : c[`officeClosed_${office.closed.action}`], { t: time(office.closed.at) })}</Txt>
      : (() => {
        const holdSpan = Math.max(1, office.until - office.receivedAt);
        const holdLeft = Math.max(0, Math.min(1, (office.until - now) / holdSpan));
        const overdue = now >= office.until;
        // The big figure is time left (hours, or minutes in the last hour), never a bare percentage.
        const msLeft = Math.max(0, office.until - now);
        const left = overdue ? time(office.until) : msLeft >= 3_600_000 ? fill(c.agoHours, { n: Math.floor(msLeft / 3_600_000) }) : fill(c.agoMinutes, { n: Math.max(1, Math.ceil(msLeft / 60_000)) });
        return <View style={{ gap: space[2] }}>
          <Countdown label={overdue ? c.officeOverdue : fill(c.officeUntil, { t: time(office.until) })} left={left} total={holdLeft}
            outcome={fill(c.officeKept, { from: time(office.receivedAt), t: time(office.until) })} tone={overdue ? 'problem' : 'attention'} />
          {office.perishable && <Note icon="snow-outline" tone="attention">{c.officePerishableKept}</Note>}
          {data.canManage !== false && <>
            <Field label={c.officeNote} value={note} onChangeText={setNote} maxLength={300} disabled={!!busy} />
            <Button title={shop ? c.officeShopCollected : c.officeCollected} icon="person-outline" loading={busy === 'collected'} disabled={!!busy} onPress={() => confirm(`${shop ? c.officeShopCollected : c.officeCollected}${qm}`, () => act('collected'), shop ? c.officeShopCollected : c.officeCollected, c.cancel, false)} />
            {/* Donating or destroying someone's goods waits for the hold to end and always says why. */}
            <AdminActions>{(['donated', 'destroyed'] as const).map(a => <Button key={a} title={c[`officeEnd_${a}`]} variant={a === 'destroyed' ? 'ghost' : 'outline'} size="sm"
              loading={busy === a} disabled={!!busy || now < office.until || !noted}
              reason={now < office.until ? fill(c.officeHoldRunning, { t: time(office.until) }) : c.officeNoteNeeded}
              onPress={() => confirm(c[`officeConfirm_${a}`], () => act(a), c[`officeEnd_${a}`], c.no)} />)}</AdminActions>
          </>}
        </View>;
      })()}
    <ErrorText>{failure}</ErrorText>
  </>;
  return office?.closed || office && data.canManage === false ? <AdminLine>{officeBody}</AdminLine> : <Card>{officeBody}</Card>;
}

/** The office shelf on the admin dashboard: goods waiting, the ones past their hold first. Hidden when empty. */
export function OfficeShelf() {
  const { c, language } = useCopy();
  const { time } = useFormat();
  const { data } = useApi<{ items: (Office & { orderId: number })[] }>('/admin/office', 60_000);
  const now = useMinute();
  if (!data?.items.length) return null;
  return <View style={{ marginTop: space[4] }}>
    <Section title={fill(c.officeShelf, { n: data.items.length })} />
    {data.items.map(item => {
      const over = now >= item.until;
      const line = over ? c.officeOverdue : fill(c.officeUntil, { t: time(item.until) });
      return <Press key={item.orderId} onPress={() => router.push(`/order/${item.orderId}`)} accessibilityLabel={`${orderCode(item.orderId)}${listSep(language)}${line}`}>
        <AdminLine>
          <Row gap={space[3]} style={{ minHeight: sizes.touchMin, flexWrap: 'wrap' }}>
            <Txt variant="label">{ltr(orderCode(item.orderId))}</Txt>
            <AdminStatus tone={over ? 'wait' : 'quiet'}>{line}</AdminStatus>
          </Row>
        </AdminLine>
      </Press>;
    })}
  </View>;
}
