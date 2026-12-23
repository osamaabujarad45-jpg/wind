import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { statusText } from './copy';
import { city, isolate, runSheet, type Order } from './model';
import { PostcodeLine } from './postcode-line';
import { useTheme } from './theme-context';
import { Row, Txt, useCopy } from './ui';

export function nextCaptainStop(orders: Order[]) {
  return runSheet(orders).flatMap(group => group.orders.map(order => ({ stage: group.stage, order })))
    .find(({ stage, order }) => stage !== 'support' && order.status !== 'on_hold' && !(stage === 'return' && order.driverTrackingEnded));
}

export function CaptainNextStop({ orders }: { orders: Order[] }) {
  const { palette } = useTheme();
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
  return <Row gap={12} style={{ alignItems: 'flex-start' }}>
    <Ionicons name={taking ? 'ellipse-outline' : 'location'} size={20} color={taking ? palette.olive : palette.clayInk} style={{ marginTop: 3 }} />
    <View style={{ flex: 1 }}>
      <Txt variant="label">{taking ? c[order.service === 'ride' ? 'pickup_ride' : 'pickup'] : delivering ? c[order.service === 'ride' ? 'dropoff_ride' : 'dropoff'] : state}</Txt>
      <Txt variant="display" header>{name}</Txt>
      {!!area && area !== name && <Txt variant="caption">{isolate(area)}</Txt>}
      {!!point && <PostcodeLine point={point} address={[name, area].filter(Boolean).join(' · ')} tone="subtle" />}
      {(taking || delivering) && <Txt variant="caption">{state}</Txt>}
    </View>
  </Row>;
}
