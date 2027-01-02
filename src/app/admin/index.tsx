import { useSession } from '../../session';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Link, router, type Href } from 'expo-router';
import { AdminLine, useAdminColumns } from '../../admin-layout';
import { buildIntakeSubmit, openIntakeDraft, type IntakeDraft } from '../../admin-intake';
import { api, useApi } from '../../api';
import { OfficeShelf } from '../../office-ui';
import { PushRow, useFormat } from '../../parts';
import { NativePushRow } from '../../native-push-row';
import { pushSupported } from '../../push';
import { isolate, ltr, orderCode, type Order, type OrderStatus, aloud } from '../../model';
import { useOnce } from '../../use-once';
import { Badge, Button, confirm, Empty, ErrorText, Field, haptic, Header, IconButton, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { fill } from '../../copy';
import { face, radius, sizes, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { Banner, SignPanel, SkeletonCard, SkeletonList } from '../../wind-kit';

type Stats = {
  gmv: number; commission: number; subscriptions: number; discounts: number; profit: number; completed: number; activeSubscriptions: number;
  arrivals?: { onTime: number; total: number }; // the last 30 days; absent from an older server
  statuses: Partial<Record<OrderStatus, number>>; users: Record<string, number>;
  pendingDrivers: number; pendingSubscriptions: number; pendingShops?: number; pendingPlaceSuggestions?: number; shopAttention?: number; openSupport?: number | null; openIncidents: number; openDisputes?: number; backupStale: boolean; alertProblem?: string | null; blockReviewsOverdue?: number;
  captainsWithoutPapers?: number; // the papers rule would stop them, whether or not it is on
  papersEndingCount?: number; papersEnding?: { driverId: number; name: string; endsAt: number }[]; // absent from an older server
  pickupPayReviewsOpen: number;
  proofLocked?: number[]; ridesWithoutCode?: { orderId: number; at: number }[]; proofLockedCount?: number; ridesWithoutCodeCount?: number; // what an admin push would say; production sends none
  adminPushAvailable?: false; // private admin policy: no admin push; the Dashboard is the alert surface
  pickupPayReviews?: { orderId: number; orderCode: string; driverName: string | null; suggestedCents: number | null;
    reason: NonNullable<Order['pickupPayReview']>['reason'] }[];
  daily: { date: string; commission: number; subscriptions: number }[];
};

type IntakeState = {
  paused: boolean;
  changedAt: number | null;
  changedBy: number | null;
  reason: string | null;
  openSearching: number;
  activeCustody: number;
  openIncidents: number;
  canResume?: boolean;
};

type OutboxReviewItem = {
  id: number;
  orderId: number;
  transport: string;
  kind: string;
  attempts: number;
  occurredAt: number;
  expiresAt: number;
  lastError: string | null;
};

// WCAG 2.x ratios on the card and between series. Day (#FFFFFF): commission #111318 18.58:1,
// subscriptions #C77420 3.53:1, between series 5.26:1. Night (#16191F): commission #F4F6FA 16.27:1,
// subscriptions #C77420 4.99:1, between series 3.26:1.
const SUBSCRIPTION_SERIES = '#C77420';

export default function Dashboard() {
  const shopOn = !!useSession().me?.capabilities?.enabledServices?.includes('shop'); // the shop shortcut only with the shop service
  const columns = useAdminColumns();
  const { c, money, err, rtl } = useCopy();
  const { date } = useFormat();
  const { colors, palette } = useTheme();
  const { data, error, reload } = useApi<Stats>('/admin/stats', 30_000);
  const intake = useApi<IntakeState>('/admin/intake', 30_000);
  const outbox = useApi<{ items: OutboxReviewItem[] }>('/admin/outbox/review', 30_000);
  const reloadIntake = intake.reload;
  const reloadOutbox = outbox.reload;
  const once = useOnce();
  const [intakeDraft, setIntakeDraft] = useState<IntakeDraft | null>(null);
  const [intakeReason, setIntakeReason] = useState('');
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeError, setIntakeError] = useState('');
  const [dismissingId, setDismissingId] = useState<number | null>(null);
  const [outboxError, setOutboxError] = useState('');

  const reloadAll = useCallback(async () => {
    await Promise.all([reload(), reloadIntake(), reloadOutbox()]);
  }, [reload, reloadIntake, reloadOutbox]);

  async function toggleIntake() {
    if (!intake.data || !intakeDraft || intakeBusy) return;
    const prepared = buildIntakeSubmit(intakeDraft, intake.data.paused, intakeReason);
    if (!prepared.ok) {
      setIntakeError(prepared.error === 'intake_changed' ? c.err_intake_changed : c.err_reason_required);
      if (prepared.error === 'intake_changed') void reloadIntake();
      return;
    }
    await once(async () => {
      setIntakeBusy(true);
      setIntakeError('');
      try {
        const next = await api<IntakeState>('/admin/intake', prepared.body);
        intake.setData(next);
        setIntakeReason('');
        setIntakeDraft(null);
        haptic.success();
        AccessibilityInfo.announceForAccessibility(aloud(next.paused ? c.intakePausedBanner : c.intakeOpenLabel));
      } catch (e) {
        haptic.error();
        setIntakeError(err(e));
        void reloadIntake();
      } finally {
        setIntakeBusy(false);
      }
    });
  }

  async function dismissOutbox(itemId: number) {
    if (dismissingId !== null) return;
    await once(async () => {
      setDismissingId(itemId);
      setOutboxError('');
      try {
        await api(`/admin/outbox/${itemId}/dismiss`, {});
        if (outbox.data) outbox.setData({ items: outbox.data.items.filter(item => item.id !== itemId) });
        haptic.success();
        void reloadOutbox();
      } catch (e) {
        haptic.error();
        setOutboxError(err(e));
        void reloadOutbox();
      } finally {
        setDismissingId(null);
      }
    });
  }

  // Dashboard is shared across staff roles; hide scope-restricted 403s but surface network/server errors with Retry.
  const intakeLoadError = intake.error && intake.error !== 'forbidden' ? intake.error : null;
  const outboxLoadError = outbox.error && outbox.error !== 'forbidden' ? outbox.error : null;
  const canToggleIntake = !!intake.data && (!intake.data.paused || intake.data.canResume === true);
  const intakeStale = !!intakeDraft && !!intake.data && intake.data.paused !== intakeDraft.expectedPaused;

  return <Screen onRefresh={reloadAll}>
    <Header title={c.dashboard} />
    <ErrorText>{data && error && err(error)}</ErrorText>
    {(intake.data || intakeLoadError) && <View style={{ marginBottom: space[2] }}>
      {intake.data?.paused && <Banner icon="pause-circle-outline" tone="problem" role="alert"
        text={intake.data.reason ? `${c.intakePausedBanner} · ${isolate(intake.data.reason)}` : c.intakePausedBanner} />}
      {intakeLoadError && <AdminLine>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center', gap: space[2], flexWrap: 'wrap', marginBottom: intake.data ? space[2] : 0 }}>
          <View style={{ flex: 1, minWidth: 140 }}><ErrorText>{err(intakeLoadError)}</ErrorText></View>
          <Button title={c.retry} variant="ghost" size="sm" onPress={() => { void reloadIntake(); }} />
        </Row>
      </AdminLine>}
      {/* The first thing an operator checks: are new orders open, and how many are moving now. */}
      {intake.data && <SignPanel style={{ gap: space[1], marginBottom: space[2] }}>
        {!intake.data.paused && <Txt variant="label" style={{ color: colors.onSignSoft }}>{c.intakeOpenLabel}</Txt>}
        <Row gap={space[3]} style={{ flexWrap: 'wrap' }}>
          <Txt variant="h1" style={{ flexGrow: 1, flexShrink: 0, color: colors.onSign, fontVariant: ['tabular-nums'] }}>{fill(c.intakeCustodyCount, { n: intake.data.activeCustody })}</Txt>
          {canToggleIntake && <Button
            title={intake.data.paused ? c.intakeResumeAction : c.intakePauseAction}
            variant="soft"
            size="sm"
            disabled={intakeBusy}
            onPress={() => { setIntakeDraft(cur => cur ? null : openIntakeDraft(intake.data!.paused)); setIntakeError(''); }}
          />}
        </Row>
      </SignPanel>}
      {intake.data && intakeDraft && (intakeDraft.action === 'pause' || intake.data.canResume === true) && <AdminLine>
            <Field label={c.intakeReason} value={intakeReason} onChangeText={value => { setIntakeReason(value); setIntakeError(''); }}
              error={intakeStale ? c.err_intake_changed : intakeError} maxLength={300} disabled={intakeBusy} />
            <Row gap={space[2]} style={{ flexWrap: 'wrap' }}>
              <Button
                title={intakeDraft.action === 'resume' ? c.intakeResumeAction : c.intakePauseAction}
                variant={intakeDraft.action === 'resume' ? 'primary' : 'danger'}
                size="sm"
                loading={intakeBusy}
                disabled={intakeBusy}
                onPress={() => { void toggleIntake(); }}
              />
              <Button title={c.cancel} variant="ghost" size="sm" disabled={intakeBusy} onPress={() => { setIntakeDraft(null); setIntakeReason(''); setIntakeError(''); }} />
            </Row>
          </AdminLine>}
    </View>}
    {(!!outbox.data?.items.length || !!outboxLoadError) && <AdminLine>
      {outboxLoadError && <Row style={{ justifyContent: 'space-between', alignItems: 'center', gap: space[2], flexWrap: 'wrap', marginBottom: outbox.data?.items.length ? space[2] : 0 }}>
        <View style={{ flex: 1, minWidth: 140 }}><ErrorText>{err(outboxLoadError)}</ErrorText></View>
        <Button title={c.retry} variant="ghost" size="sm" onPress={() => { void reloadOutbox(); }} />
      </Row>}
      {!!outbox.data?.items.length && <>
        <Banner icon="notifications-off-outline" tone="attention" text={fill(c.outboxReviewCount, { n: outbox.data.items.length })} />
        <ErrorText>{outboxError}</ErrorText>
        {outbox.data.items.map(item => <Row key={item.id} style={{ justifyContent: 'space-between', alignItems: 'center', gap: space[2], flexWrap: 'wrap', paddingVertical: space[1] }}>
          <View style={{ flex: 1, minWidth: 140 }}>
            {item.orderId > 0
              ? <ReviewLink href={`/order/${item.orderId}`} label={`${orderCode(item.orderId)} · ${item.kind}`}>{ltr(orderCode(item.orderId))}{` · ${ltr(item.kind)}`}</ReviewLink>
              : <Txt variant="label">{ltr(item.kind)}</Txt>}
            {!!item.lastError && <Txt variant="caption">{`${ltr(item.transport)} · ${ltr(item.lastError)}`}</Txt>}
          </View>
          <Button title={c.outboxDismiss} variant="ghost" size="sm" loading={dismissingId === item.id} disabled={dismissingId !== null}
            onPress={() => confirm(`${c.outboxDismiss}: ${item.orderId > 0 ? `${ltr(orderCode(item.orderId))} · ` : ''}${ltr(item.kind)}${rtl ? '\u061F' : '?'}`,
              () => { void dismissOutbox(item.id); }, c.outboxDismiss, c.cancel)} />
        </Row>)}
      </>}
    </AdminLine>}
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>) : <>
      {data.backupStale && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}>
        <Banner icon="cloud-offline-outline" tone="problem" text={`${c.backupStaleTitle} · ${c.backupStaleBody}`} />
      </View>}
      {/* A locked delivery code strands a live order until the owner phones both people and resets it (SHIP-05). */}
      {!!data.proofLocked?.length && <View accessibilityLiveRegion="polite"><AdminLine>
        <Banner icon="lock-closed-outline" tone="problem" text={fill(c.ownerProofLocked, { n: data.proofLockedCount ?? data.proofLocked.length })} />
        <Txt variant="caption">{c.ownerProofLockedBody}</Txt>
        {data.proofLocked.map(id => <ReviewLink key={id} href={`/order/${id}`} label={orderCode(id)}>{ltr(orderCode(id))}</ReviewLink>)}
      </AdminLine></View>}
      {/* D-7: a ride ended on the captain's word; the owner phones the rider to check they arrived. */}
      {!!data.ridesWithoutCode?.length && <View accessibilityLiveRegion="polite"><AdminLine>
        <Banner icon="alert-circle-outline" tone="attention" text={fill(c.ownerNoCodeRides, { n: data.ridesWithoutCodeCount ?? data.ridesWithoutCode.length })} />
        <Txt variant="caption">{c.ownerNoCodeRidesBody}</Txt>
        {data.ridesWithoutCode.map(ride => <ReviewLink key={ride.orderId} href={`/order/${ride.orderId}`} label={orderCode(ride.orderId)}>{ltr(orderCode(ride.orderId))}</ReviewLink>)}
      </AdminLine></View>}
      {/* An ended paper stops a captain's offers: each name opens that captain in Users, where the paper is renewed. */}
      {!!data.papersEnding?.length && <AdminLine>
        <Banner icon="document-text-outline" tone="attention" text={fill(c.papersEnding, { n: data.papersEndingCount ?? data.papersEnding.length })} />
        {data.papersEnding.map(({ driverId, name, endsAt }) => <ReviewLink key={driverId} label={`${name} · ${date(endsAt)}`}
          href={{ pathname: '/admin/users', params: { captain: String(driverId), name } }}>{isolate(name)}{` · ${isolate(date(endsAt))}`}</ReviewLink>)}
      </AdminLine>}
      {!!data.blockReviewsOverdue && <View accessibilityLiveRegion="polite" style={{ marginBottom: space[2] }}>
        <Banner icon="time-outline" tone="attention" text={`${fill(c.blockReviewsOverdue, { n: data.blockReviewsOverdue })} · ${c.blockReviewsOverdueBody}`} />
      </View>}
      {!!data.pickupPayReviewsOpen && <View accessibilityLiveRegion="polite"><AdminLine>
        <Banner icon="cash-outline" tone="attention" text={fill(c.pickupPayReviewsOpen, { n: data.pickupPayReviewsOpen })} />
        <Txt variant="caption">{c.pickupPayReviewsOpenBody}</Txt>
        {data.pickupPayReviews?.map(review => {
          const reason = c[`pickup_${review.reason}`];
          const suggestion = review.suggestedCents == null ? c.pickupPayNoSuggestion
            : fill(c.pickupPaySuggestion, { pay: money(review.suggestedCents / 100) });
          return <ReviewLink key={review.orderId} href={`/order/${review.orderId}`} label={[review.orderCode, review.driverName, reason, suggestion].filter(Boolean).join(' · ')}>
            {ltr(review.orderCode)}{review.driverName && ` · ${isolate(review.driverName)}`}{` · ${reason} · ${suggestion}`}
          </ReviewLink>;
        })}
      </AdminLine></View>}
      {!!data.alertProblem && <View style={{ marginBottom: space[2] }}>
        <Banner icon="notifications-off-outline" tone="attention" text={c.alertPhoneMissing} action={c.alertPhoneSet} onAction={() => router.navigate('/admin/settings')} />
      </View>}
      {data.openIncidents > 0 && <Shortcut tone="attention" label={c.safetyIncidents} count={data.openIncidents}
        onPress={() => router.navigate({ pathname: '/admin/orders', params: { filter: 'safety' } })} />}
      {/* What waits for a decision leads, above the money: an ops screen opens on "needs you" (UI review, 23 Nov). */}
      {/* A failed delivery waits for a decision, and so does a report: production sends no admin push about either. */}
      {!!data.statuses.on_hold && <Shortcut tone="attention" label={c.on_hold} count={data.statuses.on_hold} onPress={() => router.navigate({ pathname: '/admin/orders', params: { filter: 'on_hold' } })} />}
      {!!data.openDisputes && <Shortcut tone="attention" label={c.disputes} count={data.openDisputes} onPress={() => router.navigate({ pathname: '/admin/orders', params: { filter: 'disputes' } })} />}
      {!!data.shopAttention && shopOn && <Shortcut tone="attention" label={c.adminShopAttention} count={data.shopAttention} onPress={() => router.navigate('/admin/merchants')} />}
      {(data.pendingDrivers > 0 || data.pendingSubscriptions > 0 || !!data.pendingShops || !!data.pendingPlaceSuggestions || !!data.openSupport) && <>
        {!!data.openSupport && <Shortcut label={c.supportOpenCount} count={data.openSupport} onPress={() => router.navigate('/admin/support')} />}
        {/* every approval opens the one Approvals queue */}
        {data.pendingDrivers > 0 && <Shortcut label={c.pendingDrivers} count={data.pendingDrivers} onPress={() => router.navigate('/admin/approvals')} />}
        {data.pendingSubscriptions > 0 && <Shortcut label={c.pendingSubs} count={data.pendingSubscriptions} onPress={() => router.navigate('/admin/approvals')} />}
        {!!data.pendingShops && shopOn && <Shortcut label={c.approvalsShops} count={data.pendingShops} onPress={() => router.navigate('/admin/approvals')} />}
        {!!data.pendingPlaceSuggestions && <Shortcut label={c.pendingPlaces} count={data.pendingPlaceSuggestions} onPress={() => router.navigate('/admin/places')} />}
      </>}
      {!!data.captainsWithoutPapers && <Shortcut label={c.captainsNoPapersCount} count={data.captainsWithoutPapers} onPress={() => router.navigate({ pathname: '/admin/users', params: { papers: 'missing' } })} />}
      <OfficeShelf />

      <AdminLine style={{ marginTop: space[5] }}>
        <Txt variant="label">{c.profit}</Txt>
        <Txt variant="display">{money(data.profit)}</Txt>
        <Row gap={space[4]} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {([
            [c.commissionRevenue, money(data.commission)],
            [c.subscriptionRevenue, money(data.subscriptions), `${c.activeSubs}: ${data.activeSubscriptions}`],
            [c.promoCost, money(data.discounts)],
            [c.gmv, money(data.gmv)],
            [c.completedCount, String(data.completed)],
            ...(data.arrivals?.total ? [[c.arrivedOnTime, ltr(`${data.arrivals.onTime} / ${data.arrivals.total}`), c.supportLast30Days]] : []),
          ]).map(([label, value, detail]) => <View key={label} style={{ flexBasis: columns ? 120 : '43%', flexGrow: 1 }}>
            <Txt variant="caption">{label}</Txt>
            <Txt variant="title" style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
            {!!detail && <Txt variant="caption">{detail}</Txt>}
          </View>)}
        </Row>
      </AdminLine>

      <ProfitChart daily={data.daily} />

      <AdminLine>
        <Row gap={space[4]} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <View style={columns ? { flex: 2 } : { width: '100%' }}>
            <Txt variant="title" header style={{ marginBottom: space[2] }}>{c.allOrders}</Txt>
            <Row gap={space[2]} style={{ flexWrap: 'wrap' }}>
              {(['searching', 'assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning', 'completed', 'returned', 'cancelled'] as const).map(s =>
                data.statuses[s] ? <Badge key={s} status={s} label={`${c[s]} · ${data.statuses[s]}`} /> : null)}
            </Row>
            {!Object.values(data.statuses).some(Boolean) && <Txt variant="caption">{c.noOrders}</Txt>}
          </View>
          <View style={columns ? { flex: 1 } : { width: '100%' }}>
            <Txt variant="title" header style={{ marginBottom: space[2] }}>{c.users}</Txt>
            <Row gap={space[2]} style={{ flexWrap: 'wrap' }}>
              {(['customer', 'driver', 'admin'] as const).map(r => <Txt key={r} variant="label">{`${c[r]} · ${data.users[r] ?? 0}`}</Txt>)}
            </Row>
          </View>
        </Row>
      </AdminLine>
    </>}
    {/* The push toggle waits for the stats, so a suppressed owner never sees a working "On" first; suppressed, the Dashboard is the alert surface. */}
    {data && <View style={{ marginTop: space[4] }}>
      {data.adminPushAvailable === false ? <Row gap={space[2]} style={{ minHeight: sizes.touchMin, paddingHorizontal: space[4] }}>
        <Ionicons name="notifications-off-outline" size={20} color={palette.faint} accessible={false} />
        <Txt variant="caption" style={{ flex: 1 }}>{c.adminPushDashboard}</Txt>
      </Row> : pushSupported() ? <PushRow /> : Platform.OS !== 'web' && <NativePushRow />}
    </View>}
  </Screen>;
}

// Real <a href> on web (Ctrl/Cmd-click, middle-click, copy link), Pressable on native so iOS Fabric never splits
// an inline link text node into a second VoiceOver stop carrying raw bidi marks.
function ReviewLink({ href, label, children }: { href: Href; label: string; children: React.ReactNode }) {
  const styles = useStyles();
  const { align } = useCopy();
  if (Platform.OS === 'web') {
    return <Link href={href} accessibilityLabel={aloud(label)} style={[styles.reviewLink, styles.reviewWebLink, { textAlign: align }]}>{children}</Link>;
  }
  return <Press accessibilityRole="link" accessibilityLabel={aloud(label)} onPress={() => router.push(href)} style={styles.reviewPress}>
    <Txt variant="label" style={styles.reviewLink}>{children}</Txt>
  </Press>;
}

function Shortcut({ label, count, onPress, tone = 'neutral' }: { label: string; count: number; onPress: () => void; tone?: 'attention' | 'neutral' }) {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  const fillTone = tone === 'attention' ? { backgroundColor: palette.warnPale } : { backgroundColor: palette.muted };
  const ink = tone === 'attention' ? palette.warn : palette.ink;
  return <Press accessibilityLabel={`${label}: ${count}`} onPress={onPress}>
    <AdminLine style={{ paddingVertical: 0 }}>
      <Row style={{ minHeight: sizes.control }}>
        <View style={{ minWidth: 32, minHeight: 32, paddingHorizontal: space[2], borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', ...fillTone }}>
          <Txt variant="title" style={{ color: ink, fontVariant: ['tabular-nums'] }}>{count}</Txt>
        </View>
        <Txt variant="label" style={{ flex: 1 }}>{label}</Txt>
        <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={18} color={palette.secondary} />
      </Row>
    </AdminLine>
  </Press>;
}

// Pure scroll target that keeps a selected bar visible (centered when overflowing) in both LTR and RTL.
export function chartScrollOffset(rect: { x: number; width: number }, viewWidth: number, contentWidth: number): number {
  if (viewWidth <= 0 || contentWidth <= viewWidth) return 0;
  const maxOffset = Math.max(0, contentWidth - viewWidth);
  return Math.min(maxOffset, Math.max(0, Math.round(rect.x + rect.width / 2 - viewWidth / 2)));
}

// Stacked bars, one per day. Step day-by-day with 48dp prev/next controls or tap/scroll 44dp bars.
function ProfitChart({ daily }: { daily: Stats['daily'] }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, row, rtl, language } = useCopy();
  const [selected, setSelected] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollSize = useRef({ view: 0, content: 0 });
  const barRects = useRef<Record<number, { x: number; width: number }>>({});
  const safeSelected = daily.length ? (selected === null ? daily.length - 1 : Math.min(Math.max(selected, 0), daily.length - 1)) : 0;
  const reveal = useCallback((index: number, animated: boolean) => {
    const rect = barRects.current[index];
    const { view, content } = scrollSize.current;
    if (!rect || !view || !content) return;
    scrollRef.current?.scrollTo({ x: chartScrollOffset(rect, view, content), animated });
  }, []);
  useEffect(() => { if (daily.length) reveal(safeSelected, true); }, [daily.length, reveal, safeSelected, rtl]);
  if (!daily.length) return <AdminLine><Txt variant="title">{c.last14}</Txt><Empty icon="stats-chart-outline" title={c.noOrders} /></AdminLine>;
  const stepDay = (delta: -1 | 1) => setSelected(cur => Math.min(Math.max((cur ?? daily.length - 1) + delta, 0), daily.length - 1));
  const max = Math.max(1, ...daily.map(d => d.commission + d.subscriptions));
  const series = { commission: palette.ink, subscriptions: SUBSCRIPTION_SERIES };
  const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(language === 'ar' ? 'ar-PS-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' });
  const pick = daily[safeSelected];

  return <AdminLine>
    <Txt variant="title" header>{c.last14}</Txt>
    <Row gap={space[3]} style={{ flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
      <Row gap={space[3]} style={{ flexWrap: 'wrap' }}>
        {([['commission', c.commissionRevenue], ['subscriptions', c.subscriptionRevenue]] as const).map(([key, label]) =>
          <Row key={key} gap={space[1]}><View style={[styles.swatch, { backgroundColor: series[key] }]} /><Txt variant="caption">{label}</Txt></Row>)}
      </Row>
      <Txt variant="caption">{money(Math.round(max))} ↑</Txt>
    </Row>
    <Row gap={space[2]} style={{ alignItems: 'center', marginTop: space[2] }}>
      <IconButton icon={rtl ? 'chevron-forward' : 'chevron-back'} label={c.chartPrevDay} tone="muted"
        disabled={safeSelected <= 0} onPress={() => stepDay(-1)} />
      <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
        <Txt variant="caption" style={{ color: palette.ink }}>
          {day(pick.date)} · {c.commissionRevenue} {money(pick.commission)} · {c.subscriptionRevenue} {money(pick.subscriptions)}
        </Txt>
      </View>
      <IconButton icon={rtl ? 'chevron-back' : 'chevron-forward'} label={c.chartNextDay} tone="muted"
        disabled={safeSelected >= daily.length - 1} onPress={() => stepDay(1)} />
    </Row>
    <View style={styles.chartWrap}>
      <View style={[styles.grid, { top: 0 }]} />
      <ScrollView ref={scrollRef} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
        contentContainerStyle={styles.track}
        onLayout={e => { scrollSize.current.view = e.nativeEvent.layout.width; reveal(safeSelected, false); }}
        onContentSizeChange={w => { scrollSize.current.content = w; reveal(safeSelected, false); }}>
        <View style={[styles.bars, { flexDirection: row }]}>
          {daily.map((d, i) => {
            const total = d.commission + d.subscriptions;
            return <Pressable key={d.date} style={[styles.hit, i === safeSelected && styles.hitSelected]} onPress={() => setSelected(i)}
              onLayout={e => { barRects.current[i] = { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width }; if (i === safeSelected) reveal(i, false); }}
              accessibilityRole="button" accessibilityLabel={aloud(`${day(d.date)}: ${c.commissionRevenue} ${money(d.commission)}, ${c.subscriptionRevenue} ${money(d.subscriptions)}`)} accessibilityState={{ selected: i === safeSelected }}>
              <View style={[styles.column, { height: `${Math.max(total / max * 100, total ? 3 : 0)}%` }]}>
                {d.subscriptions > 0 && <View style={[styles.segment, styles.top, { flex: d.subscriptions, backgroundColor: series.subscriptions }]} />}
                {d.commission > 0 && <View style={[styles.segment, !d.subscriptions && styles.top, { flex: d.commission, backgroundColor: series.commission }]} />}
              </View>
            </Pressable>;
          })}
        </View>
        {/* The day of the month under its own bar; the line above says the full date, and each bar reads it aloud. */}
        <View style={[styles.days, { flexDirection: row }]} aria-hidden importantForAccessibility="no-hide-descendants">
          {daily.map((d, i) => <View key={d.date} testID="chart-day" style={styles.day}>
            <Txt variant="caption" center style={i === safeSelected && { color: palette.ink, fontFamily: face.medium }}>{String(Number(d.date.slice(8, 10)))}</Txt>
          </View>)}
        </View>
      </ScrollView>
    </View>
  </AdminLine>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  reviewPress: { minHeight: sizes.touchMin, paddingVertical: space[2], justifyContent: 'center' },
  reviewLink: { color: palette.warn, textDecorationLine: 'underline' },
  reviewWebLink: { paddingVertical: space[2], fontFamily: face.medium, fontSize: 14, lineHeight: 24 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  chartWrap: { marginTop: space[3] },
  grid: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: palette.muted },
  // A horizontal ScrollView lays its children in a row: without this the day line sits beside the bars, not under them.
  track: { flexGrow: 1, flexDirection: 'column' },
  bars: { height: 150, alignItems: 'flex-end', gap: space[1], borderBottomWidth: 1, borderBottomColor: palette.line },
  days: { gap: space[1], marginTop: space[2] },
  day: { flex: 1, minWidth: sizes.touchMin },
  hit: { flex: 1, minWidth: sizes.touchMin, height: '100%', justifyContent: 'flex-end', paddingHorizontal: space[2], borderRadius: radius.sm },
  hitSelected: { backgroundColor: palette.card, borderWidth: 1, borderColor: palette.forest },
  column: { gap: 2 },
  segment: { minHeight: 2 },
  top: { borderTopLeftRadius: space[1], borderTopRightRadius: space[1] },
}));
