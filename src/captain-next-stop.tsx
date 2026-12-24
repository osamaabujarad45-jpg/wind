import { View } from 'react-native';
import { statusText } from './copy';
import { city, isolate, runSheet, type Order } from './model';
import { PostcodeLine } from './postcode-line';
import { space } from './theme';
import { useTheme } from './theme-context';
import { Row, Txt, useCopy } from './ui';
import { SignPanel, StopMark } from './wind-kit';

export function nextCaptainStop(orders: Order[]) {
  return runSheet(orders).flatMap(group => group.orders.map(order => ({ stage: group.stage, order })))
    .find(({ stage, order }) => stage !== 'support' && order.status !== 'on_hold' && !(stage === 'return' && order.driverTrackingEnded));
}

export function CaptainNextStop({ orders }: { orders: Order[] }) {
  const { colors } = useTheme();
  const { c, language } = useCopy();
  const stop = nextCaptainStop(orders);
  const order = stop?.order ?? orders[0];
  if (!order) return null;
  if (!stop) return <Txt variant="h1" header>{statusText(c, order, true)}</Txt>;
  const { stage } = stop;
  const taking = stage === 'pickup', delivering = stage === 'deliver';
  const name = city(delivering ? order.dropoffCity : order.pickupCity)[language];
  const area = delivering ? order.dropoffArea : order.pickupArea;
  const point = delivering ? order.dropoffPoint : order.pickupPoint;
  const state = statusText(c, order, true);
  // The captain's one fact, as a road sign gives it: where to, and which end of the trip that is.
  return <View style={{ gap: space[1] }}>
    <SignPanel style={{ paddingVertical: space[3] }}>
      <Row gap={space[3]} style={{ alignItems: 'flex-start' }}>
        <View style={{ height: 41, justifyContent: 'center' }}><StopMark end={!taking} size={22} color={colors.onSign} hole={colors.sign} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="h1" header style={{ color: colors.onSign }}>{name}</Txt>
          {!!area && area !== name && <Txt variant="title" style={{ color: colors.onSign }}>{isolate(area)}</Txt>}
          <Txt variant="label" style={{ color: colors.onSignSoft }}>{taking ? c[order.service === 'ride' ? 'pickup_ride' : 'pickup'] : delivering ? c[order.service === 'ride' ? 'dropoff_ride' : 'dropoff'] : state}</Txt>
        </View>
      </Row>
    </SignPanel>
    {!!point && <PostcodeLine point={point} address={[name, area].filter(Boolean).join(' · ')} tone="subtle" />}
  </View>;
}
