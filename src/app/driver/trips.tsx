import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { CaptainNextStop, nextCaptainStop } from '../../captain-next-stop';
import { statusText } from '../../copy';
import { activeStatuses, city, ltr, orderCode, runSheet, type Order } from '../../model';
import { MoreOrders, ServiceIcon, tripTitle, useFormat, useOrders } from '../../parts';
import { BoundedFooter, Button, ErrorText, fill, Header, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { sizes, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { useSession } from '../../session';
import { SkeletonList } from '../../wind-kit';

export default function Trips() {
  const styles = useStyles();
  const { c, err, language } = useCopy();
  const { data, error, reload, more } = useOrders('/orders', 10_000);
  const active = (data ?? []).filter(o => activeStatuses.includes(o.status));
  const lastTrip = (data ?? []).filter(o => o.status === 'completed').sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const past = (data ?? []).filter(o => !activeStatuses.includes(o.status) && o.id !== lastTrip?.id);
  const next = nextCaptainStop(active)?.order ?? active[0];
  const footer = next ? <Button title={c.activeOrder} icon="navigate-outline" onPress={() => router.push(`/order/${next.id}`)} />
    : data?.length === 0 ? <Button title={c.jobs} onPress={() => router.navigate('/driver')} /> : undefined;
  return <Screen onRefresh={reload} footer={footer && <BoundedFooter>{footer}</BoundedFooter>}>
    <Header title={c.trips} />
    <ErrorText>{error && err(error)}</ErrorText>
    {!data ? (error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={4} />) : data.length === 0
      ? <View style={styles.heading}><Txt variant="h1" header>{c.noTrips}</Txt><Txt>{c.noTripsDesc}</Txt></View>
      : <>
        {next && <View style={styles.heading}><CaptainNextStop orders={active} /></View>}
        {active.length > 0 && <Txt variant="h2" header style={styles.section}>{c.activeTrips}</Txt>}
        {runSheet(active).map(group => <View key={`${group.stage}:${group.city}`}>
          {(active.length > 1 || group.stage === 'support') && <Txt variant="label" style={styles.section}>{fill(c[({ pickup: 'runPickup', deliver: 'runDeliver', return: 'runReturn', support: 'runSupport' } as const)[group.stage]],
            { city: city(group.city)[language], n: group.orders.length })}</Txt>}
          {group.orders.map(order => <TripRow key={order.id} order={order}
            status={group.stage !== 'support' && (active.length === 1 || !['assigned', 'in_transit', 'returning'].includes(order.status))} />)}
        </View>)}
        {lastTrip && <>
          <Txt variant="h2" header style={styles.section}>{c.lastTrip}</Txt>
          <TripRow order={lastTrip} status={false} />
        </>}
        {past.length > 0 && <Txt variant="h2" header style={styles.section}>{c.history}</Txt>}
        {past.map(order => <TripRow key={order.id} order={order} />)}
        <MoreOrders more={more} />
      </>}
  </Screen>;
}

function TripRow({ order, status = true }: { order: Order; status?: boolean }) {
  const { palette, statusTone } = useTheme();
  const { me } = useSession();
  const styles = useStyles();
  const { c, language, money, rtl } = useCopy();
  const { time } = useFormat();
  const mine = me?.user.role === 'driver' && order.driverId === me.user.id;
  const fare = order.shop && !mine ? order.shop.cashAgorot / 100 : order.price;
  const route = tripTitle(order, language, rtl);
  const state = statusText(c, order, mine);
  const service = order.shared ? `${c[order.service]}, ${c.shared}` : c[order.service];
  const stamp = order.scheduledFor && ['searching', 'assigned'].includes(order.status)
    ? fill(c.scheduledFor, { t: time(order.scheduledFor) }) : time(order.createdAt);
  const code = ltr(orderCode(order.id));
  return <Press onPress={() => router.push(`/order/${order.id}`)} style={styles.row}
    accessibilityLabel={[code, service, route, money(fare), state, stamp].join(', ')}>
    <Row gap={space[3]} style={{ alignItems: 'flex-start' }}>
      <ServiceIcon service={order.service} size={28} />
      <View style={{ flex: 1 }}>
        <Txt variant="title">{route}</Txt>
        <Txt variant="caption">{service}</Txt>
        <Row gap={space[2]} style={{ flexWrap: 'wrap' }}>
          <Txt variant="micro">{stamp}</Txt>
          <Txt variant="micro">{code}</Txt>
        </Row>
        {status && <Row gap={6} style={{ alignItems: 'flex-start' }}>
          <View style={[styles.dot, { backgroundColor: (statusTone[order.status] ?? statusTone.completed).fg }]} />
          <Txt variant="label" style={{ flex: 1 }}>{state}</Txt>
        </Row>}
      </View>
      <Txt variant="label" style={[styles.money, order.status === 'cancelled' && { color: palette.secondary, textDecorationLine: 'line-through' }]}>{money(fare)}</Txt>
      <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={14} color={palette.secondary} style={{ marginTop: 5 }} />
    </Row>
  </Press>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  heading: { gap: space[2], paddingVertical: space[4] },
  section: { marginTop: space[3], marginBottom: space[2] },
  row: { borderTopColor: palette.line, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space[3], minHeight: sizes.touchMin },
  dot: { height: 6, width: 6, borderRadius: 3, marginTop: 10 },
  money: { fontVariant: ['tabular-nums'], flexShrink: 1 },
}));
