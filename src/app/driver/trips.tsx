import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { CaptainNextStop, nextCaptainStop } from '../../captain-next-stop';
import { activeStatuses, city, runSheet } from '../../model';
import { MoreOrders, OrderRow, useOrders } from '../../parts';
import { BoundedFooter, Button, ErrorText, fill, Header, Loading, Screen, Txt, useCopy } from '../../ui';
import { sizes, space } from '../../theme';
import { themedStyles } from '../../theme-context';
import { Plate } from '../../order-plates';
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
    <ErrorText>{data && error && err(error)}</ErrorText>
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : data.length === 0
      ? <View style={styles.heading}><Txt variant="h1" header>{c.noTrips}</Txt><Txt>{c.noTripsDesc}</Txt></View>
      : <>
        {next && <View style={styles.next}><CaptainNextStop orders={active} /></View>}
        {active.length > 0 && <Txt variant="h2" header style={styles.section}>{c.activeTrips}</Txt>}
        {runSheet(active).map(group => <View key={`${group.stage}:${group.city}`}>
          {(active.length > 1 || group.stage === 'support') && <Txt variant="label" style={styles.group}>{fill(c[({ pickup: 'runPickup', deliver: 'runDeliver', return: 'runReturn', support: 'runSupport' } as const)[group.stage]],
            { city: city(group.city)[language], n: group.orders.length })}</Txt>}
          {group.orders.map(order => <View key={order.id} style={styles.live}><OrderRow order={order} grounded /></View>)}
        </View>)}
        {lastTrip && <>
          <Txt variant="h2" header style={styles.section}>{c.lastTrip}</Txt>
          <Plate><View style={styles.past}><OrderRow order={lastTrip} grounded /></View></Plate>
        </>}
        {past.length > 0 && <Txt variant="h2" header style={styles.section}>{c.history}</Txt>}
        {past.length > 0 && <Plate>{past.map(order => <View key={order.id} style={styles.past}><OrderRow order={order} grounded /></View>)}</Plate>}
        <MoreOrders more={more} />
      </>}
  </Screen>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  heading: { gap: space[2], paddingVertical: space[4] },
  next: { marginBottom: space[5] },
  section: { marginTop: space[4], marginBottom: space[2] },
  group: { marginTop: space[2], marginBottom: space[2] },
  live: { marginBottom: space[3] },
  past: { paddingHorizontal: space[4], minHeight: sizes.touchMin, backgroundColor: palette.card },
}));
