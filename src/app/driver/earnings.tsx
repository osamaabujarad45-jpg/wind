import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, useApi } from '../../api';
import { type CashBalance, cashLines } from '../../cash-lines';
import { CaptainDisclosure } from '../../captain-disclosure';
import { cashMeter, isolate, ltr } from '../../model';
import { useOnce } from '../../use-once';
import { useFormat } from '../../parts';
import { BoundedFooter, Button, confirm, ErrorText, fill, haptic, Header, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { radius, sizes, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { Banner, SkeletonCard, SkeletonList } from '../../wind-kit';

type Bucket = { jobs: number; gross: number; commission: number; net: number; earnedNet?: number; tripPayCents?: number };
type PeriodKey = 'today' | 'week' | 'all';
type CashEntry = { id: number; kind: 'remittance' | 'adjustment'; amountCents: number; note: string; source?: 'trip_pay' | 'pickup_pay' | 'payout';
  status: 'pending' | 'confirmed' | 'disputed'; reference: string | null; createdAt: number };
type Cash = CashBalance & { pendingCents: number; capCents?: number; exposureCents?: number; entries: CashEntry[] };
const entryTone = { pending: 'warn', confirmed: 'olive', disputed: 'error' } as const;

export default function Earnings() {
  const { palette, tones } = useTheme();
  const styles = useStyles();
  const { c, money, err, rtl } = useCopy();
  const { time } = useFormat();
  const { data, error, reload } = useApi<{ today: Bucket; week: Bucket; all: Bucket }>('/driver/earnings');
  const cash = useApi<Cash>('/driver/cash', 15_000);
  const once = useOnce();
  const decided = useRef(new Set<number>()); // two stacked confirm dialogs: the second Yes finds the entry already answered
  const [busy, setBusy] = useState<number | null>(null);
  const [failure, setFailure] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [entriesOpen, setEntriesOpen] = useState(false);
  const [period, setPeriod] = useState<PeriodKey>('today');
  const [shown, setShown] = useState(10);

  const balance = cash.data;
  const lines = balance ? cashLines(c, balance) : [];
  const remaining = balance?.capCents !== undefined && balance.exposureCents !== undefined ? balance.capCents - balance.exposureCents : undefined;
  // The meter under "left before the limit"; no limit set, no meter.
  const meter = cashMeter(balance?.exposureCents, balance?.capCents);
  const pending = balance?.entries.filter(entry => entry.status === 'pending') ?? [];
  // Bind the footer to one entry, including across polls. A confirmed or removed row must not turn a repeat tap into a different handover.
  const effectiveSelected = selected ?? (pending.length === 1 ? pending[0].id : null);
  const handover = pending.find(entry => entry.id === (busy ?? effectiveSelected));
  const reference = (entry: CashEntry) => entry.reference ? ltr(entry.reference) : undefined;
  const handoverValue = (entry: CashEntry) => [money(entry.amountCents / 100), reference(entry)].filter(Boolean).join(' · ');

  async function decide(entry: CashEntry, decision: 'confirm' | 'dispute') {
    await once(async () => {
      if (decided.current.has(entry.id)) return;
      setBusy(entry.id); setFailure('');
      try {
        await api(`/driver/cash/${entry.id}/confirm`, { decision });
        decided.current.add(entry.id);
        haptic.success();
        await cash.reload();
      } catch (e) { setFailure(err(e)); } finally { setBusy(null); }
    });
  }

  const footer = handover && <BoundedFooter>
    <View style={styles.actions}>
      <Txt variant="label">{c.cashPending}</Txt>
      <Txt variant="title" style={styles.amount}>{handoverValue(handover)}</Txt>
      <ErrorText>{failure || (cash.error && err(cash.error))}</ErrorText>
      {cash.error ? <Button title={c.retry} onPress={() => { void cash.reload(); }} /> : <>
      <Button title={c.cashConfirm} icon="checkmark-circle-outline" loading={busy === handover.id} disabled={busy !== null}
        onPress={() => confirm(`${c.cashConfirm}: ${handoverValue(handover)}${rtl ? '؟' : '?'}`, () => decide(handover, 'confirm'), c.cashConfirm, c.no, false)} />
      <Button title={c.cashDispute} variant="ghost" disabled={busy !== null}
        onPress={() => confirm(c.cashDisputeConfirm, () => decide(handover, 'dispute'), c.cashDispute, c.no)} />
      </>}
    </View>
  </BoundedFooter>;

  return <Screen onRefresh={() => Promise.all([reload(), cash.reload()])} footer={footer}>
    <Header title={c.earnings} />
    <ErrorText>{error && err(error)}</ErrorText>
    {!data ? (error ? <Loading failed onRetry={reload} /> : <View style={{ gap: space[4] }}><SkeletonCard /><SkeletonList rows={3} decorative /></View>) : (() => {
      const periods: { key: PeriodKey; label: string }[] = [
        { key: 'today', label: c.today },
        { key: 'week', label: c.week },
        { key: 'all', label: c.allTime },
      ];
      const bucket = data[period];
      const periodLabel = periods.find(p => p.key === period)?.label ?? c.today;
      const pct = bucket.gross > 0 && bucket.commission > 0 ? Math.round((bucket.commission / bucket.gross) * 100) : null;
      const heroLabel = pct !== null ? fill(c.earningsAfterCut, { period: periodLabel, pct }) : `${periodLabel} · ${c.earnedPay}`;
      const ledgerRows: [string, number][] = [
        [c.gross, bucket.gross],
        ...(bucket.commission > 0 ? [[c.commission, -bucket.commission] as [string, number]]
          : bucket.commission < 0 ? [[c.cashAdjustments, -bucket.commission] as [string, number]] : []),
        ...((bucket.tripPayCents ?? 0) !== 0 ? [[c.tripPay, (bucket.tripPayCents ?? 0) / 100] as [string, number]] : []),
      ];
      return <>
        <View accessibilityRole="radiogroup" accessibilityLabel={c.earnings}>
          <Row gap={6} style={styles.periodBar}>
            {periods.map(p => {
              const on = p.key === period;
              return <Press key={p.key} accessibilityRole="radio" accessibilityLabel={p.label} accessibilityState={{ checked: on }}
                onPress={() => setPeriod(p.key)}
                style={[styles.periodTab, on && { backgroundColor: palette.forest }]}>
                <Txt variant="label" style={on ? { color: palette.onFill } : { color: palette.secondary }}>{p.label}</Txt>
              </Press>;
            })}
          </Row>
        </View>
        <View style={styles.hero}>
          <Txt variant="label">{heroLabel}</Txt>
          <Txt variant="display" header style={[styles.amount, { color: palette.olive }]}>{money(bucket.earnedNet ?? bucket.net)}</Txt>
          <Txt variant="caption" style={styles.amount}>{fill(c.earningsTripsAgreed, { n: bucket.jobs, p: money(bucket.gross) })}</Txt>
        </View>
        <Txt variant="caption" style={styles.note}>{c.earningsNote}</Txt>
        <View>
          {ledgerRows.map(([label, value]) => <LedgerLine key={label} label={label} amount={money(value)} />)}
        </View>
      </>;
    })()}

    <View style={styles.section}>
      <Txt variant="h2" header style={styles.heading}>{c.cashSettlement}</Txt>
      {/* A failed first load says what went wrong under the heading: a lone Retry would not. */}
      {!balance ? (cash.error ? <><ErrorText>{err(cash.error)}</ErrorText><Loading failed onRetry={cash.reload} /></> : <SkeletonList rows={3} />) : <>
        <LedgerLine label={balance.owedCents < 0 ? c.windOwesYou : c.earningsHandInOffice} amount={money(Math.abs(balance.owedCents) / 100)} />
        <Txt variant="caption" style={styles.note}>{c.earningsTipsNote}</Txt>
        {remaining !== undefined && (remaining > 0
          ? <><LedgerLine label={c.cashCapLeft} amount={money(remaining / 100)} />{meter && <CapMeter meter={meter} />}
            {meter?.warn && <Txt variant="caption" style={{ color: palette.warn }}>{c.cashCapNear}</Txt>}
            <Txt variant="caption" style={styles.note}>{c.cashCapRule}</Txt></>
          : <View style={styles.capAlert}><Banner icon="alert-circle-outline" tone="attention" role="alert" text={c.cashCapReached} action={c.help} onAction={() => router.push('/help')} /></View>)}
        {balance.pendingCents > 0 && <LedgerLine label={c.cashPendingTotal} amount={money(balance.pendingCents / 100)} />}
        {!handover && <ErrorText>{failure || (cash.error && err(cash.error))}</ErrorText>}
        {pending.length > 1 || (!handover && pending.length > 0) ? <View accessibilityRole="radiogroup" accessibilityLabel={c.cashAwaitingYou}>
          <Txt variant="label" style={styles.heading}>{c.cashAwaitingYou}</Txt>
          {pending.map(entry => {
            const checked = handover?.id === entry.id;
            return <Press key={entry.id} style={[styles.rule, styles.choice, checked && styles.choiceOn]} accessibilityRole="radio" accessibilityLabel={handoverValue(entry)}
              accessibilityState={{ checked }} disabled={busy !== null} onPress={() => { setSelected(entry.id); setFailure(''); }}>
              <Row gap={8}>
                <Ionicons name={checked ? 'radio-button-on-outline' : 'radio-button-off-outline'} size={20} color={checked ? palette.olive : palette.secondary} />
                <Txt variant="label" style={{ flex: 1 }}>{handoverValue(entry)}</Txt>
              </Row>
            </Press>;
          })}
        </View> : null}
        {lines.length > 0 && <View style={styles.rule}>
          <CaptainDisclosure icon="list-outline" label={c.details} expanded={breakdownOpen} onPress={() => setBreakdownOpen(value => !value)} />
          <Txt variant="caption" style={styles.note}>{c.cashBreakdownHint}</Txt>
          {breakdownOpen && lines.map(([label, cents]) => <LedgerLine key={label} label={label} amount={money(cents / 100)} />)}
        </View>}
        {balance.entries.length > 0 && <View style={styles.rule}>
          <CaptainDisclosure icon="time-outline" label={c.cashEntries} expanded={entriesOpen} onPress={() => setEntriesOpen(value => !value)} />
          {entriesOpen && balance.entries.slice(0, shown).map(entry => {
            const note = entry.source === 'trip_pay' ? c.tripPayEntry
              : entry.source === 'pickup_pay' ? c.pickupTripPayEntry
              : entry.source === 'payout' ? c.officePayoutEntry : entry.note && isolate(entry.note); // staff-written: keep its own direction
            return <LedgerLine key={entry.id} label={[c[`entry_${entry.kind}`], reference(entry)].filter(Boolean).join(' · ')}
              detail={note ? `${time(entry.createdAt)} · ${note}` : time(entry.createdAt)}
              amount={money((entry.kind === 'remittance' ? -entry.amountCents : entry.amountCents) / 100)}
              status={{ label: entry.status === 'pending' ? c.cashAwaitingYou : (c[`entry_${entry.status}` as keyof typeof c] ?? c.cashAwaitingYou), color: (tones[entryTone[entry.status]] ?? tones.warn).fg }} />;
          })}
          {entriesOpen && balance.entries.length > shown && <Button title={c.showMore} variant="ghost" onPress={() => setShown(n => n + 20)} />}
        </View>}
      </>}
    </View>
  </Screen>;
}

// The cash-limit meter (design system 3.2, CashLimitMeter): the bar fills with the share of the limit used and turns amber from 75%.
// The words stay on the ledger line above it and the rule line below; reaching the limit replaces all three with the error alert.
function CapMeter({ meter }: { meter: NonNullable<ReturnType<typeof cashMeter>> }) {
  const styles = useStyles();
  const { palette } = useTheme();
  const { c, row } = useCopy();
  // The bar, the label and the value all name the same quantity: the share of the cash limit used.
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={c.cashCapUsed}
    accessibilityValue={{ min: 0, max: 100, now: meter.usedPercent, text: `${meter.usedPercent}%` }} style={[styles.meter, { flexDirection: row }]}>
    <View style={[styles.meterFill, { width: `${meter.fillPercent}%`, backgroundColor: meter.warn ? palette.warn : palette.olive }]} />
  </View>;
}

function LedgerLine({ label, amount, detail, status }: { label: string; amount: string; detail?: string; status?: { label: string; color: string } }) {
  const styles = useStyles();
  return <View style={[styles.rule, styles.line]}>
    <Row gap={8} style={{ flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <Txt variant="label" style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>{label}</Txt>
      <Txt variant="title" style={styles.amount}>{amount}</Txt>
    </Row>
    {!!detail && <Txt variant="caption">{detail}</Txt>}
    {status && <Row gap={6}>
      <View style={[styles.dot, { backgroundColor: status.color }]} />
      <Txt variant="label" style={{ flex: 1, color: status.color }}>{status.label}</Txt>
    </Row>}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  periodBar: { backgroundColor: palette.muted, borderRadius: radius.pill, padding: space[1], marginBottom: space[3] },
  periodTab: { flex: 1, minHeight: sizes.touchMin, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[3] },
  hero: { backgroundColor: palette.card, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.line, padding: space[4], marginTop: space[1], marginBottom: space[3] },
  note: { marginBottom: space[2] },
  capAlert: { marginVertical: space[2] },
  section: { marginTop: space[4] },
  heading: { marginBottom: space[2] },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  line: { paddingVertical: space[2] },
  choice: { minHeight: sizes.control, justifyContent: 'center', paddingVertical: space[2], paddingHorizontal: space[2] },
  choiceOn: { backgroundColor: palette.olivePale, borderRadius: radius.md },
  amount: { fontVariant: ['tabular-nums'], flexShrink: 0 },
  dot: { height: 6, width: 6, borderRadius: 3 },
  meter: { height: 6, borderRadius: 3, backgroundColor: palette.muted, overflow: 'hidden', marginBottom: space[2] },
  meterFill: { height: 6, borderRadius: 3 },
  actions: { gap: space[2] },
}));
