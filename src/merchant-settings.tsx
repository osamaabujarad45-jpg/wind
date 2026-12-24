import { useState } from 'react';
import { Plate, PlateRow } from './order-plates';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { api, useApi } from './api';
import type { Copy } from './copy';
import { aloud, hhmm, isolate, latinDigits, ltr, minuteFromText, type Merchant } from './model';
import { HOURS_PRESETS } from './merchant-catalogue';
import { BUSY_EXTRA_MINUTES_VALUES, nextDates } from './merchant-schedule';
import { serverNow } from './api-clock';
import { dayLabel, useFormat } from './parts';
import { useSession } from './session';
import { Button, Check, ErrorText, Field, FilterChips, fill, ListRow, Loading, Row, Section, Stepper, Txt, useCopy } from './ui';

type Statement = {
  balanceAgorot: number;
  payableAgorot: number;
  entries: { id: number; orderId: number | null; kind: string; amountAgorot: number; reference: string | null }[];
};
type MerchantSettingsProps = { merchant: Merchant; reload: () => Promise<unknown> };

export function merchantStatus(merchant: Merchant, c: Copy) {
  if (merchant.status === 'pending') return c.merchantPending;
  if (merchant.status === 'paused') return c.merchantLicencePaused;
  if (merchant.pausedNew) return c.merchantPausedNew;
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
    {pinned && <Txt variant="label">{isolate(merchant.name)}</Txt>}
    <Txt variant="caption">{c.merchantPauseHint}</Txt>
    <Button title={merchant.pausedNew ? shopProfile ? c.merchantOpenForOrders : c.merchantResume : c.merchantPause}
      variant={pinned && merchant.pausedNew ? 'primary' : 'outline'} loading={busy} onPress={togglePause} />
    <ErrorText>{error}</ErrorText>
  </View>;
}

// A number pad has no colon: keep the digits and put the colon in after the hour (0830 -> 08:30, 830 -> 8:30).
// A typed or pasted separator (9:30, 8.30) is honoured as it is.
const clockText = (value: string) => {
  const latin = latinDigits(value);
  const parts = latin.split(/[:.٫]/);
  if (parts.length > 1) return `${parts[0]!.replace(/\D/g, '').slice(0, 2)}:${parts[1]!.replace(/\D/g, '').slice(0, 2)}`;
  const digits = latin.replace(/\D/g, '').slice(0, 4);
  if (digits.length === 3 && Number(digits[0]) > 2) return `${digits[0]}:${digits.slice(1)}`; // 830: no hour starts above 2
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
};

export function MerchantHours({ merchant, reload }: MerchantSettingsProps) {
  const [saved, setSaved] = useState(false);
  return <HoursEditor key={JSON.stringify(merchant.hours)} merchant={merchant} saved={saved} onSaved={done => {
    setSaved(done);
    if (done) void reload();
  }} />;
}

function HoursEditor({ merchant, saved, onSaved }: { merchant: Merchant; saved: boolean; onSaved: (done: boolean) => void }) {
  const { c, err } = useCopy();
  const { me } = useSession();
  const first = merchant.hours[0];
  const uniform = !merchant.hours.length || (merchant.hours.length === 7 && new Set(merchant.hours.map(h => h.weekday)).size === 7
    && merchant.hours.every(h => h.openMinute === first.openMinute && h.closeMinute === first.closeMinute));
  const [opens, setOpens] = useState(first ? hhmm(first.openMinute) : '');
  const [closes, setCloses] = useState(first ? hhmm(first.closeMinute) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = minuteFromText(opens), close = minuteFromText(closes);
  const empty = !opens.trim() && !closes.trim();
  const shopProfile = me?.accountProfile?.mode === 'shop';
  const ok = empty ? !shopProfile : (open < 1440 && close >= 0 && open !== close);

  async function save() {
    setBusy(true); setError(''); onSaved(false);
    try {
      await api('/merchant/settings', { hours: empty ? [] : [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute: open, closeMinute: close })) });
      onSaved(true);
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(c.saved));
    } catch (error) { setError(err(error)); }
    finally { setBusy(false); }
  }

  const edit = (set: (value: string) => void) => (value: string) => { set(value); if (saved) onSaved(false); };
  const activePreset = HOURS_PRESETS.find(p => p.open === opens && p.close === closes)?.id ?? '';
  return <View style={{ marginBottom: 24 }}>
    <Section title={c.merchantHours} />
    <Plate><PlateRow pad>
    <FilterChips label={c.merchantHours} value={activePreset} onChange={id => {
      const preset = HOURS_PRESETS.find(p => p.id === id);
      if (!preset) return;
      setOpens(preset.open); setCloses(preset.close);
      if (saved) onSaved(false);
    }} items={HOURS_PRESETS.map(p => ({ key: p.id, label: p.allDay ? c.merchantHours24 : ltr(`${p.open}–${p.close}`) }))} />
    <Row gap={12} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <View style={{ flexGrow: 1, flexBasis: 138, minWidth: 0 }}>
        <Field label={c.merchantOpens} value={opens} onChangeText={edit(v => setOpens(clockText(v)))} keyboardType="number-pad" maxLength={5} />
      </View>
      <View style={{ flexGrow: 1, flexBasis: 138, minWidth: 0 }}>
        <Field label={c.merchantCloses} value={closes} onChangeText={edit(v => setCloses(clockText(v)))} keyboardType="number-pad" maxLength={5} onSubmitEditing={ok && !busy ? save : undefined} />
      </View>
    </Row>
    <Txt variant="caption">{shopProfile ? c.merchantProfileHoursHint : c.merchantHoursHint}</Txt>
    {!uniform && <Txt variant="caption" style={{ marginTop: 4 }}>{c.merchantHoursReplace}</Txt>}
    <View style={{ marginTop: 8, alignItems: 'flex-start' }}>
      <Button title={c.merchantSaveHours} size="sm" variant="outline" loading={busy} disabled={!ok} reason={ok ? undefined : c.merchantHoursBad} onPress={save} />
    </View>
    {saved && <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginTop: 6 }}>{c.saved}</Txt></View>}
    <ErrorText>{error}</ErrorText>
    </PlateRow></Plate>
  </View>;
}

export function MerchantPrep({ merchant, reload }: MerchantSettingsProps) {
  const [saved, setSaved] = useState(false);
  return <PrepEditor key={merchant.prepMinutes} merchant={merchant} saved={saved} onSaved={done => {
    setSaved(done);
    if (done) void reload();
  }} />;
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

  return <Plate style={{ marginBottom: 24 }}><PlateRow pad>
    <Txt variant="title" header style={{ marginBottom: 8 }}>{c.merchantPrepMinutes}</Txt>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
      <Stepper value={minutes} min={1} max={180} step={5} label={c.merchantPrepMinutes} onChange={v => { setMinutes(v); if (saved) onSaved(false); }} />
      <Button title={c.save} size="sm" variant="outline" loading={busy} disabled={!dirty || busy} onPress={save} />
    </Row>
    {saved && <View accessibilityLiveRegion="polite"><Txt variant="caption" style={{ marginTop: 6 }}>{c.saved}</Txt></View>}
    <ErrorText>{error}</ErrorText>
  </PlateRow></Plate>;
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
export function MerchantDaysOff({ merchant, reload }: MerchantSettingsProps) {
  const { c, err, language } = useCopy();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const days = nextDates(serverNow(), 14);
  const off = (merchant.daysOff ?? []).filter(date => date >= days[0]!); // days already past are dropped with the next change
  const label = (date: string) => dayLabel(Date.parse(`${date}T12:00:00Z`), language, c, serverNow());
  async function toggle(date: string) {
    setBusy(true); setError('');
    try { await api('/merchant/settings', { daysOff: off.includes(date) ? off.filter(d => d !== date) : [...off, date] }); await reload(); }
    catch (e) { setError(err(e)); }
    finally { setBusy(false); }
  }
  return <Plate style={{ marginBottom: 12 }}><PlateRow style={{ paddingHorizontal: 16 }}>
    <ListRow icon="calendar-outline" label={c.merchantDaysOff} value={off.length ? off.map(label).join(' · ') : undefined} below expanded={open} onPress={() => setOpen(!open)} />
    {open && <Row style={{ flexWrap: 'wrap', columnGap: 16, rowGap: 0 }}>
      {days.map(date => <View key={date} style={{ flexGrow: 1, flexBasis: 138 }}>
        <Check checked={off.includes(date)} label={label(date)} disabled={busy} onChange={() => { void toggle(date); }} />
      </View>)}
    </Row>}
    <ErrorText>{error}</ErrorText>
  </PlateRow></Plate>;
}

export function useMerchantStatement(enabled: boolean) {
  return useApi<Statement>(enabled ? '/merchant/statement' : null);
}

export function MerchantStatement({ data, error, reload }: ReturnType<typeof useMerchantStatement>) {
  const { c, money, err } = useCopy();
  if (!data) return <Loading failed={!!error} onRetry={reload} error={error} />;
  return <>
    <Plate><PlateRow pad>
      <Row gap={12}>
        <Txt variant="title" header style={{ flex: 1 }}>{c.merchantBalance}</Txt>
        <Txt variant="h1" style={{ fontVariant: ['tabular-nums'] }}>{money(data.balanceAgorot / 100)}</Txt>
      </Row>
      <Txt variant="caption">{fill(c.merchantPayable, { r: money(data.payableAgorot / 100) })}</Txt>
    </PlateRow></Plate>
    {!!error && <ErrorText>{err(error)}</ErrorText>}
    {!!data.entries.length && <View style={{ marginTop: 16 }}>
      <Section title={c.merchantStatement} />
      <Plate>{data.entries.slice(0, 20).map(e => <PlateRow key={e.id} pad><Row gap={12} style={{ justifyContent: 'space-between' }}>
        <Txt variant="caption" style={{ flex: 1 }}>{[
          (c as Record<string, string>)[`ledger_${e.kind}`] ?? e.kind, e.orderId && `W-${String(e.orderId).padStart(5, '0')}`, e.reference && isolate(e.reference),
        ].filter(Boolean).join(' · ')}</Txt>
        <Txt variant="label" style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{money(e.amountAgorot / 100)}</Txt>
      </Row></PlateRow>)}</Plate>
    </View>}
  </>;
}
