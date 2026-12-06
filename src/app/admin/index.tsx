import { useSession } from '../../session';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import { AdminLine, useAdminColumns } from '../../admin-layout';
import { useApi } from '../../api';
import { OfficeShelf } from '../../office-ui';
import { PushRow } from '../../parts';
import { NativePushRow } from '../../native-push-row';
import { pushSupported } from '../../push';
import { isolate, ltr, orderCode, type Order, type OrderStatus } from '../../model';
import { Badge, Empty, ErrorText, Header, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { fill } from '../../copy';
import { face } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';

type Stats = {
  gmv: number; commission: number; subscriptions: number; discounts: number; profit: number; completed: number; activeSubscriptions: number;
  statuses: Partial<Record<OrderStatus, number>>; users: Record<string, number>;
  pendingDrivers: number; pendingSubscriptions: number; pendingShops?: number; pendingPlaceSuggestions?: number; openSupport?: number | null; openIncidents: number; backupStale: boolean; blockReviewsOverdue?: number;
  pickupPayReviewsOpen: number;
  proofLocked?: number[]; ridesWithoutCode?: { orderId: number; at: number }[]; proofLockedCount?: number; ridesWithoutCodeCount?: number; // what an admin push would say; production sends none
  adminPushAvailable?: false; // private admin policy: no admin push; the Dashboard is the alert surface
  pickupPayReviews?: { orderId: number; orderCode: string; driverName: string | null; suggestedCents: number | null;
    reason: NonNullable<Order['pickupPayReview']>['reason'] }[];
  daily: { date: string; commission: number; subscriptions: number }[];
};

// Validated with the dataviz palette checker (CVD-safe on the paper surface);
// both series hold ≥3:1 against the white Day card and the Night card (#121F1A), so they stay fixed in both themes.
const SERIES = { commission: '#2F6DB5', subscriptions: '#C77420' };

export default function Dashboard() {
  const shopOn = !!useSession().me?.capabilities?.enabledServices?.includes('shop'); // the shop shortcut only with the shop service
  const columns = useAdminColumns();
  const styles = useStyles();
  const { c, money, err } = useCopy();
  const { palette } = useTheme();
  const { data, error, reload } = useApi<Stats>('/admin/stats', 30_000);

  return <Screen onRefresh={reload}>
    <Header title={c.dashboard} />
    <ErrorText>{error && err(error)}</ErrorText>
    {!data ? <Loading failed={!!error} onRetry={reload} /> : <>
      {data.backupStale && <View accessibilityLiveRegion="polite"><AdminLine>
        <Txt variant="title">{c.backupStaleTitle}</Txt>
        <Txt variant="caption" style={{ marginTop: 4 }}>{c.backupStaleBody}</Txt>
      </AdminLine></View>}
      {/* A locked delivery code strands a live order until the owner phones both people and resets it (SHIP-05). */}
      {!!data.proofLocked?.length && <View accessibilityLiveRegion="polite"><AdminLine>
        <Txt variant="title">{fill(c.ownerProofLocked, { n: data.proofLockedCount ?? data.proofLocked.length })}</Txt>
        <Txt variant="caption" style={{ marginTop: 4 }}>{c.ownerProofLockedBody}</Txt>
        {data.proofLocked.map(id => <Link key={id} href={`/order/${id}`} style={styles.reviewLink}>{ltr(orderCode(id))}</Link>)}
      </AdminLine></View>}
      {/* D-7: a ride ended on the captain's word; the owner phones the rider to check they arrived. */}
      {!!data.ridesWithoutCode?.length && <View accessibilityLiveRegion="polite"><AdminLine>
        <Txt variant="title">{fill(c.ownerNoCodeRides, { n: data.ridesWithoutCodeCount ?? data.ridesWithoutCode.length })}</Txt>
        <Txt variant="caption" style={{ marginTop: 4 }}>{c.ownerNoCodeRidesBody}</Txt>
        {data.ridesWithoutCode.map(ride => <Link key={ride.orderId} href={`/order/${ride.orderId}`} style={styles.reviewLink}>{ltr(orderCode(ride.orderId))}</Link>)}
      </AdminLine></View>}
      {!!data.blockReviewsOverdue && <View accessibilityLiveRegion="polite"><AdminLine>
        <Txt variant="title">{fill(c.blockReviewsOverdue, { n: data.blockReviewsOverdue })}</Txt>
        <Txt variant="caption" style={{ marginTop: 4 }}>{c.blockReviewsOverdueBody}</Txt>
      </AdminLine></View>}
      {!!data.pickupPayReviewsOpen && <View accessibilityLiveRegion="polite"><AdminLine>
        <Txt variant="title">{fill(c.pickupPayReviewsOpen, { n: data.pickupPayReviewsOpen })}</Txt>
        <Txt variant="caption" style={{ marginTop: 4 }}>{c.pickupPayReviewsOpenBody}</Txt>
        {data.pickupPayReviews?.map(review => {
          const reason = c[`pickup_${review.reason}`];
          const suggestion = review.suggestedCents == null ? c.pickupPayNoSuggestion
            : fill(c.pickupPaySuggestion, { pay: money(review.suggestedCents / 100) });
          return <Link key={review.orderId} href={`/order/${review.orderId}`} style={styles.reviewLink}>
            {ltr(review.orderCode)}{review.driverName && ` · ${isolate(review.driverName)}`}{` · ${reason} · ${suggestion}`}
          </Link>;
        })}
      </AdminLine></View>}
      {data.openIncidents > 0 && <Shortcut label={c.safetyIncidents} count={data.openIncidents}
        onPress={() => router.navigate({ pathname: '/admin/orders', params: { filter: 'safety' } })} />}
      {/* What waits for a decision leads, above the money: an ops screen opens on "needs you" (UI review, 23 Nov). */}
      {(data.pendingDrivers > 0 || data.pendingSubscriptions > 0 || !!data.pendingShops || !!data.pendingPlaceSuggestions || !!data.openSupport) && <>
        {!!data.openSupport && <Shortcut label={c.supportOpenCount} count={data.openSupport} onPress={() => router.navigate('/admin/support')} />}
        {/* every approval opens the one Approvals queue */}
        {data.pendingDrivers > 0 && <Shortcut label={c.pendingDrivers} count={data.pendingDrivers} onPress={() => router.navigate('/admin/approvals')} />}
        {data.pendingSubscriptions > 0 && <Shortcut label={c.pendingSubs} count={data.pendingSubscriptions} onPress={() => router.navigate('/admin/approvals')} />}
        {!!data.pendingShops && shopOn && <Shortcut label={c.approvalsShops} count={data.pendingShops} onPress={() => router.navigate('/admin/approvals')} />}
        {!!data.pendingPlaceSuggestions && <Shortcut label={c.placeSuggestTitle} count={data.pendingPlaceSuggestions} onPress={() => router.navigate('/admin/places' as never)} />}
      </>}
      <OfficeShelf />

      <View style={{ marginTop: 24, gap: 8 }}>
        <Txt variant="label">{c.profit}</Txt>
        <Txt variant="display">{money(data.profit)}</Txt>
        <Row gap={16} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {([
            [c.commissionRevenue, money(data.commission)],
            [c.subscriptionRevenue, money(data.subscriptions), `${c.activeSubs}: ${data.activeSubscriptions}`],
            [c.promoCost, money(data.discounts)],
            [c.gmv, money(data.gmv)],
            [c.completedCount, String(data.completed)],
          ]).map(([label, value, detail]) => <View key={label} style={{ flexBasis: columns ? 120 : '43%', flexGrow: 1 }}>
            <Txt variant="caption">{label}</Txt>
            <Txt variant="title" style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
            {!!detail && <Txt variant="caption">{detail}</Txt>}
          </View>)}
        </Row>
      </View>

      <ProfitChart daily={data.daily} />

      <AdminLine>
        <Row gap={16} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <View style={columns ? { flex: 2 } : { width: '100%' }}>
            <Txt variant="title" header style={{ marginBottom: 8 }}>{c.allOrders}</Txt>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              {(['searching', 'assigned', 'at_pickup', 'in_transit', 'on_hold', 'returning', 'completed', 'returned', 'cancelled'] as const).map(s =>
                data.statuses[s] ? <Badge key={s} status={s} label={`${c[s]} · ${data.statuses[s]}`} /> : null)}
            </Row>
            {!Object.values(data.statuses).some(Boolean) && <Txt variant="caption">{c.noOrders}</Txt>}
          </View>
          <View style={columns ? { flex: 1 } : { width: '100%' }}>
            <Txt variant="title" header style={{ marginBottom: 8 }}>{c.users}</Txt>
            <Row gap={8} style={{ flexWrap: 'wrap' }}>
              {(['customer', 'driver', 'admin'] as const).map(r => <Txt key={r} variant="label">{`${c[r]} · ${data.users[r] ?? 0}`}</Txt>)}
            </Row>
          </View>
        </Row>
      </AdminLine>
    </>}
    {/* The push toggle waits for the stats, so a suppressed owner never sees a working "On" first; suppressed, the Dashboard is the alert surface. */}
    {data && <View style={{ marginTop: 16 }}>
      {data.adminPushAvailable === false ? <Row gap={10} style={{ minHeight: 44, paddingHorizontal: 16 }}>
        <Ionicons name="notifications-off-outline" size={20} color={palette.faint} accessible={false} />
        <Txt variant="caption" style={{ flex: 1 }}>{c.adminPushDashboard}</Txt>
      </Row> : pushSupported() ? <PushRow /> : Platform.OS !== 'web' && <NativePushRow />}
    </View>}
  </Screen>;
}

function Shortcut({ label, count, onPress }: { label: string; count: number; onPress: () => void }) {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  return <Press accessibilityLabel={`${label}: ${count}`} onPress={onPress}>
    <AdminLine style={{ paddingVertical: 0 }}>
      <Row style={{ minHeight: 48 }}>
        <Txt variant="title" style={{ color: palette.warn, minWidth: 24, fontVariant: ['tabular-nums'] }}>{count}</Txt>
        <Txt variant="label" style={{ flex: 1 }}>{label}</Txt>
        <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={18} color={palette.warn} />
      </Row>
    </AdminLine>
  </Press>;
}

// Stacked bars, one per day. Tap a bar for its values (the mobile stand-in for hover).
function ProfitChart({ daily }: { daily: Stats['daily'] }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, row, language, rtl } = useCopy();
  const [selected, setSelected] = useState(daily.length - 1);
  if (!daily.length) return <AdminLine><Txt variant="title">{c.last14}</Txt><Empty icon="stats-chart-outline" title={c.noOrders} /></AdminLine>;
  const safeSelected = Math.min(Math.max(selected, 0), daily.length - 1);
  const max = Math.max(1, ...daily.map(d => d.commission + d.subscriptions));
  const day = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(language === 'ar' ? 'ar-PS-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' });
  const pick = daily[safeSelected];

  return <AdminLine style={{ marginTop: 16 }}>
    <Txt variant="title" header>{c.last14}</Txt>
    <Row gap={14} style={{ flexWrap: 'wrap' }}>
      {([['commission', c.commissionRevenue], ['subscriptions', c.subscriptionRevenue]] as const).map(([key, label]) =>
        <Row key={key} gap={6}><View style={[styles.swatch, { backgroundColor: SERIES[key] }]} /><Txt variant="caption">{label}</Txt></Row>)}
    </Row>
    {/* 14 bars are about 20 dp wide each: the day steps are 44 dp targets that name the day they go to */}
    <Row gap={4}>
      <Pressable accessibilityRole="button" accessibilityLabel={day(daily[Math.max(safeSelected - 1, 0)].date)} disabled={safeSelected === 0} aria-disabled={safeSelected === 0}
        onPress={() => setSelected(safeSelected - 1)} style={[styles.step, safeSelected === 0 && { opacity: 0.3 }]}>
        <Ionicons name={rtl ? 'chevron-forward' : 'chevron-back'} size={20} color={palette.ink} />
      </Pressable>
      <Txt variant="caption" style={{ color: palette.ink, flex: 1, textAlign: 'center' }}>
        {day(pick.date)} · {c.commissionRevenue} {money(pick.commission)} · {c.subscriptionRevenue} {money(pick.subscriptions)}
      </Txt>
      <Pressable accessibilityRole="button" accessibilityLabel={day(daily[Math.min(safeSelected + 1, daily.length - 1)].date)} disabled={safeSelected === daily.length - 1} aria-disabled={safeSelected === daily.length - 1}
        onPress={() => setSelected(safeSelected + 1)} style={[styles.step, safeSelected === daily.length - 1 && { opacity: 0.3 }]}>
        <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={20} color={palette.ink} />
      </Pressable>
    </Row>
    <View style={styles.plot}>
      <View style={[styles.grid, { top: 0 }]} />
      <View style={[styles.bars, { flexDirection: row }]}>
        {daily.map((d, i) => {
          const total = d.commission + d.subscriptions;
          return <Pressable key={d.date} style={styles.hit} onPress={() => setSelected(i)} hitSlop={4}
            accessibilityRole="button" accessibilityLabel={`${day(d.date)}: ${c.commissionRevenue} ${money(d.commission)}, ${c.subscriptionRevenue} ${money(d.subscriptions)}`} accessibilityState={{ selected: i === safeSelected }}>
            <View style={[styles.column, { height: `${Math.max(total / max * 100, total ? 3 : 0)}%`, opacity: i === safeSelected ? 1 : 0.75 }]}>
              {d.subscriptions > 0 && <View style={[styles.segment, styles.top, { flex: d.subscriptions, backgroundColor: SERIES.subscriptions }]} />}
              {d.commission > 0 && <View style={[styles.segment, !d.subscriptions && styles.top, { flex: d.commission, backgroundColor: SERIES.commission }]} />}
            </View>
          </Pressable>;
        })}
      </View>
    </View>
    <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
      <Txt variant="caption">{day(daily[0].date)}</Txt>
      <Txt variant="caption">{money(Math.round(max))} ↑</Txt>
      <Txt variant="caption">{day(daily[daily.length - 1].date)}</Txt>
    </Row>
  </AdminLine>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  reviewLink: { color: palette.warn, textDecorationLine: 'underline', paddingVertical: 10, fontFamily: face.medium, fontSize: 14, lineHeight: 24 },
  step: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  plot: { height: 150, marginTop: 10, borderBottomWidth: 1, borderBottomColor: palette.line },
  grid: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: palette.muted },
  bars: { flex: 1, alignItems: 'flex-end', gap: 4 },
  hit: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  column: { gap: 2 },
  segment: { minHeight: 2 },
  top: { borderTopLeftRadius: 4, borderTopRightRadius: 4 },
}));
