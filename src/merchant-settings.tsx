import { useState } from 'react';
import { PlateRow } from './order-plates';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { api, useApi } from './api';
import type { Copy } from './copy';
import { aloud, hhmm, isolate, ltr, orderCode, type Merchant } from './model';
import { BUSY_EXTRA_MINUTES_VALUES, nextDates } from './merchant-schedule';
import { serverNow } from './api-clock';
import { dayLabel, useFormat } from './parts';
import { useSession } from './session';
import { CaptainDisclosure } from './captain-disclosure';
import { MerchantHoursEditor } from './merchant-hours';
import { space } from './theme';
import { Button, Check, ErrorText, FilterChips, fill, ListRow, Loading, Row, Stepper, Txt, useCopy } from './ui';

type Statement = {
  balanceAgorot: number;
  payableAgorot: number;
  heldAgorot: number;
  entries: { id: number; orderId: number | null; kind: string; amountAgorot: number; reference: string | null; createdAt: number }[];
  nextBefore?: number | null;
};
type MerchantSettingsProps = { merchant: Merchant; reload: () => Promise<unknown> };

export function merchantStatus(merchant: Merchant, c: Copy) {
  if (merchant.rejectedAt) return c.merchantRejected;
  if (merchant.status === 'pending') return c.merchantPending;
  if (merchant.status === 'paused') return c.merchantLicencePaused;
  if (merchant.pausedNew) return c.merchantPausedNew;
  if (merchant.status === 'active' && !merchant.hours.length) return c.shopClosed;
  return merchant.open ? c.shopOpen : merchant.dayOff ? c.shopClosedToday : c.shopClosed;
}

export function MerchantControls({ merchant, reload, pinned = false }: MerchantSettingsProps & { pinned?: boolean }) {
  const { me } = useSession();
  const { c, err } = useCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shopProfile = me?.accountProfile?.mode === 'shop';

  async function togglePause() {
    setBusy(true); setError('');
    try { await api('/merchant/settings', { paused: !merchant.pausedNew }); await reload(); }
    catch (error) { setError(err(error)); }
    finally { setBusy(false); }
  }

  return <View style={{ gap: 8, marginBottom: pinned ? 0 : 12 }}>
    {!pinned && <Txt variant="caption">{c.merchantPauseHint}</Txt>}
    <Button title={merchant.pausedNew ? shopProfile ? c.merchantOpenForOrders : c.merchantResume : c.merchantPause}
      variant={pinned && merchant.pausedNew ? 'primary' : 'outline'} loading={busy} onPress={togglePause} />
    <ErrorText>{error}</ErrorText>
  </View>;
}

type DisclosureProps = { open?: boolean; onToggle?: () => void };

function weekSummary(merchant: Merchant, c: Copy, shopProfile: boolean) {
  const first = merchant.hours[0];
  const uniform = merchant.hours.length === 7 && new Set(merchant.hours.map(h => h.weekday)).size === 7
    && merchant.hours.every(h => h.openMinute === first.openMinute && h.closeMinute === first.closeMinute);
  return !merchant.hours.length ? (shopProfile ? c.merchantBusyNone : c.merchantHours24) : !uniform ? c.merchantHoursVary
    : first.openMinute === 0 && first.closeMinute === 1440 ? c.merchantHours24 : ltr(`${hhmm(first.openMinute)}\u2013${hhmm(first.closeMinute)}`);
}

export function MerchantHours({ merchant, reload, onSaved, open: controlledOpen, onToggle }: MerchantSettingsProps & DisclosureProps & {
  onSaved: (result: { merchant: Merchant }) => void;
}) {
  const { me } = useSession();
  const { c } = useCopy();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const toggle = onToggle ?? (() => setInternalOpen(value => !value));
  const shopProfile = me?.accountProfile?.mode === 'shop';
  const summary = weekSummary(merchant, c, shopProfile);
  return <PlateRow style={{ paddingHorizontal: space[4] }}>
    <CaptainDisclosure icon="time-outline" label={c.merchantHours} value={summary} expanded={open} onPress={toggle} />
    <View style={open ? undefined : { display: 'none' }}><MerchantHoursEditor key={merchant.id} merchant={merchant} onSaved={saved => {
      if (saved) onSaved({ merchant: saved });
      void reload();
      if (saved && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(c.saved));
    }} /></View>
  </PlateRow>;
}

export function MerchantPrep({ merchant, reload, open: controlledOpen, onToggle }: MerchantSettingsProps & DisclosureProps) {
  const { c } = useCopy();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const toggle = onToggle ?? (() => setInternalOpen(value => !value));
  const [saved, setSaved] = useState(false);
  return <PlateRow style={{ paddingHorizontal: space[4] }}>
    <CaptainDisclosure icon="hourglass-outline" label={c.merchantPrepMinutes} value={fill(c.merchantBusyMinutes, { n: merchant.prepMinutes || 20 })} expanded={open} onPress={toggle} />
    <View style={open ? undefined : { display: 'none' }}><PrepEditor key={merchant.prepMinutes} merchant={merchant} saved={saved} onSaved={done => {
      setSaved(done);
      if (done) void reload();
    }} /></View>
  </PlateRow>;
}

function PrepEditor({ merchant, saved, onSaved }: { merchant: Merchant; saved: boolean; onSaved: (done: boolean) => void }) {
  const { c, err } = useCopy();
  const [minutes, setMinutes] = useState(() => Math.min(180, Math.max(1, Math.round(merchant.prepMinutes || 20))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = minutes !== merchant.prepMinutes;

  async function save() {
    setBusy(true); setError(''); onSaved(false);
    try {
      await api('/merchant/settings', { prepMinutes: minutes });
      onSaved(true);
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(c.saved));
    } catch (e) { setError(err(e)); }
    finally { setBusy(false); }
  }

  return <View style={{ paddingBottom: 16 }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
      <Stepper value={minutes} min={1} max={180} step={5} label={c.merchantPrepMinutes} onChange={v => { setMinutes(v); if (saved) onSaved(false); }} />
      <Button title={c.save} size="sm" variant="outline" loading={busy} disabled={!dirty || busy} onPress={save} />
    </Row>
    {saved && <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginTop: 6 }}>{c.saved}</Txt></View>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

/** A rush: minutes added to every new order for the next hour. It lives beside the orders, because that is when a shop needs it. */
export function MerchantBusy({ merchant, reload }: MerchantSettingsProps) {
  const { c, err } = useCopy();
  const { clock } = useFormat();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const extra = (merchant.busyUntil ?? 0) > serverNow() ? merchant.busyExtraMinutes ?? 0 : 0;
  async function choose(minutes: number) {
    setBusy(true); setError('');
    try { await api('/merchant/settings', { busyExtraMinutes: minutes }); await reload(); setOpen(false); }
    catch (e) { setError(err(e)); }
    finally { setBusy(false); }
  }
  return <View>
    <ListRow icon="hourglass-outline" label={c.merchantBusy} value={extra && merchant.busyUntil ? fill(c.merchantBusyUntil, { n: ltr(`+${extra}`), t: ltr(clock(merchant.busyUntil)) }) : undefined}
      below expanded={open} disabled={busy} onPress={() => setOpen(!open)} />
    {open && <FilterChips label={c.merchantBusyAdd} value={String(extra)} onChange={key => { if (!busy) void choose(Number(key)); }}
      items={BUSY_EXTRA_MINUTES_VALUES.map(n => ({ key: String(n), label: n ? fill(c.merchantBusyMinutes, { n: ltr(`+${n}`) }) : c.merchantBusyNone }))} />}
    <ErrorText>{error}</ErrorText>
  </View>;
}

/** Whole days closed in the next two weeks (a holiday, a wedding). The weekly hours stay as they are. */
export function MerchantDaysOff({ merchant, reload, open: controlledOpen, onToggle }: MerchantSettingsProps & DisclosureProps) {
  const { c, err, language } = useCopy();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const toggleOpen = onToggle ?? (() => setInternalOpen(value => !value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const days = nextDates(serverNow(), 14);
  const off = (merchant.daysOff ?? []).filter(date => date >= days[0]!);
  const label = (date: string) => dayLabel(Date.parse(`${date}T12:00:00Z`), language, c, serverNow());
  async function toggle(date: string) {
    setBusy(true); setError('');
    try { await api('/merchant/settings', { daysOff: off.includes(date) ? off.filter(d => d !== date) : [...off, date] }); await reload(); }
    catch (e) { setError(err(e)); }
    finally { setBusy(false); }
  }
  return <PlateRow style={{ paddingHorizontal: space[4] }}>
    <CaptainDisclosure icon="calendar-outline" label={c.merchantDaysOff} value={off.length ? off.map(label).join(' · ') : c.merchantBusyNone} expanded={open} onPress={toggleOpen} />
    <View style={open ? { paddingBottom: 16 } : { display: 'none' }}>
      <Row style={{ flexWrap: 'wrap', columnGap: 16, rowGap: 0 }}>
        {days.map(date => <View key={date} style={{ flexGrow: 1, flexBasis: 138 }}>
          <Check checked={off.includes(date)} label={label(date)} disabled={busy} onChange={() => { void toggle(date); }} />
        </View>)}
      </Row>
      <ErrorText>{error}</ErrorText>
    </View>
  </PlateRow>;
}

export function useMerchantStatement(enabled: boolean) {
  return useApi<Statement>(enabled ? '/merchant/statement?limit=20' : null);
}

export function MerchantStatement(props: ReturnType<typeof useMerchantStatement>) {
  const [entriesOpen, setEntriesOpen] = useState(false);
  const key = `${props.data?.entries[0]?.id ?? 'empty'}:${props.data?.balanceAgorot ?? 'empty'}`;
  return <MerchantStatementBody key={key} {...props} entriesOpen={entriesOpen} setEntriesOpen={setEntriesOpen} />;
}

function MerchantStatementBody({ data, error, reload, entriesOpen, setEntriesOpen }: ReturnType<typeof useMerchantStatement> & { entriesOpen: boolean; setEntriesOpen: (open: boolean) => void }) {
  const { c, money, err } = useCopy();
  const { date } = useFormat();
  const [entries, setEntries] = useState<Statement['entries'] | null>(null);
  const [nextBefore, setNextBefore] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState('');
  if (!data) return <PlateRow pad><Loading failed={!!error} onRetry={reload} error={error} /></PlateRow>;
  const current = data;
  const shown = entries ?? current.entries;
  async function loadMore() {
    if (busy || nextBefore === null || current.nextBefore === null) return;
    const before = nextBefore ?? current.nextBefore;
    if (before == null) return;
    setBusy(true);
    try {
      setPageError('');
      const page = await api<Statement>(`/merchant/statement?before=${before}&limit=20`);
      setEntries(previous => [...(previous ?? current.entries), ...page.entries]);
      setNextBefore(page.nextBefore);
    } catch (e) { setPageError(err(e)); } finally { setBusy(false); }
  }
  return <>
    <PlateRow pad>
      <Row gap={12}>
        <Txt variant="title" header style={{ flex: 1 }}>{c.merchantBalance}</Txt>
      <Txt variant="h1" style={{ fontVariant: ['tabular-nums'] }}>{money(current.balanceAgorot / 100)}</Txt>
      </Row>
      <Txt variant="caption">{fill(c.merchantPayable, { r: money(current.payableAgorot / 100) })}</Txt>
      {current.heldAgorot > 0 && <Txt variant="caption">{fill(c.merchantHeld, { r: money(current.heldAgorot / 100) })}</Txt>}
    </PlateRow>
    {!!error && <PlateRow pad><ErrorText>{err(error)}</ErrorText></PlateRow>}
    {!!current.entries.length && <>
      <PlateRow style={{ paddingHorizontal: space[4] }}>
        <CaptainDisclosure icon="list-outline" label={c.merchantStatement} expanded={entriesOpen} onPress={() => setEntriesOpen(!entriesOpen)} />
      </PlateRow>
      {entriesOpen && shown.map(e => <PlateRow key={e.id} pad><Row gap={12} style={{ justifyContent: 'space-between' }}>
        <Txt variant="caption" style={{ flex: 1 }}>{[
          date(e.createdAt),
          (c as Record<string, string>)[`ledger_${e.kind}`] ?? e.kind,
          e.orderId ? ltr(orderCode(e.orderId)) : e.reference ? isolate(e.reference) : null,
        ].filter(Boolean).join(' · ')}</Txt>
        <Txt variant="label" style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{money(e.amountAgorot / 100)}</Txt>
      </Row></PlateRow>)}
      {!!pageError && <PlateRow pad><ErrorText>{pageError}</ErrorText></PlateRow>}
      {entriesOpen && (nextBefore ?? current.nextBefore) != null && <PlateRow pad><Button title={c.loadMore} variant="outline" loading={busy} onPress={() => { void loadMore(); }} /></PlateRow>}
    </>}
  </>;
}
