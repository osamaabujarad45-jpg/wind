// How a cancelled order ended: who ended it, and what it cost the customer. "Open Wind for details" leads here.
import { View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { endedLine, notCharged } from './ended-line';
import type { Order } from './model';
import { space } from './theme';
import { useTheme } from './theme-context';
import { Card, iconSize, Row, Txt, useCopy } from './ui';

export function OrderEnded({ order, mine }: { order: Order; mine: boolean }) {
  const { palette } = useTheme();
  const { c } = useCopy();
  const failed = order.exceptionReason; // only a failed pickup cancels with a reason
  const line = failed || order.shop ? null : endedLine(order, mine);
  const words = c as Record<string, string | undefined>;
  const why = failed && words[`pickup_${failed}`]; // a newer server's reason may have no words here
  const detail = order.exceptionDetail && words[`refusal_${order.exceptionDetail}`];
  const title = failed ? why ? `${c.pickupFailed}: ${why}` : c.pickupFailed : line && c[line];
  const free = notCharged(order, mine);
  if (!title && !detail && !free) return null;
  return <Card tone={failed ? 'warn' : undefined} style={{ paddingVertical: space[3] }}>
    {!!title && <Row gap={8}>
      <Ionicons name={failed ? 'alert-circle-outline' : 'close-circle-outline'} size={iconSize.md} color={failed ? palette.warn : palette.secondary} />
      <Txt variant="title" style={[{ flex: 1 }, failed && { color: palette.warn }]}>{title}</Txt>
    </Row>}
    {(!!detail || free) && <View style={{ gap: space[1], marginTop: title ? space[1] : 0 }}>
      {!!detail && <Txt>{detail}</Txt>}
      {free && <Txt>{c.notCharged}</Txt>}
    </View>}
  </Card>;
}
