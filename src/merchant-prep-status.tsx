import { View } from 'react-native';
import { serverNow } from './api-clock';
import { isolate, ltr, type Order } from './model';
import { space } from './theme';
import { useTheme } from './theme-context';
import { Button, Card, fill, Row, Txt, useCopy } from './ui';

export function MerchantPrepStatus({ shop: s, clockLeft, openLink }: {
  shop: NonNullable<Order['shop']>; clockLeft: number; openLink: ReturnType<typeof useCopy>['openLink'];
}) {
  const { c } = useCopy();
  return <View style={{ marginBottom: space[5] }}>
    <MerchantPrepClock dueAt={s.prepDueAt} paused={s.prepPaused} left={clockLeft} />
    {!s.captainName && <Card><Txt variant="label">{c.merchantNoCaptain}</Txt></Card>}
    <MerchantCustomerContact shop={s} openLink={openLink} />
  </View>;
}

function MerchantPrepClock({ dueAt, paused, left }: { dueAt?: number | null; paused?: boolean; left: number }) {
  const { c } = useCopy();
  const { palette } = useTheme();
  const late = left === 0 ? Math.max(0, serverNow() - (dueAt ?? Infinity)) : 0;
  return <Card style={late ? { borderWidth: 2, borderColor: palette.error } : undefined}>
    <Txt variant="label">{c.merchantPrepLeft}</Txt>
    <Txt variant={late ? 'h1' : 'title'} style={{ color: late ? palette.error : undefined, fontVariant: ['tabular-nums'] }}>
      {prepClockLabel(c, { paused, late, dueAt, left })}
    </Txt>
  </Card>;
}

function prepClockLabel(c: ReturnType<typeof useCopy>['c'], { paused, late, dueAt, left }: {
  paused?: boolean; late: number; dueAt?: number | null; left: number;
}) {
  if (paused) return c.merchantPrepHeld;
  if (late) {
    const seconds = String(Math.floor(late / 1000) % 60).padStart(2, '0');
    return fill(c.merchantPrepLate, { t: ltr(`${Math.floor(late / 60_000)}:${seconds}`) });
  }
  return dueAt == null ? c.merchantPrepLeft : fill(c.merchantBusyMinutes, { n: Math.max(1, Math.ceil(left / 60)) });
}

function MerchantCustomerContact({ shop, openLink }: {
  shop: NonNullable<Order['shop']>; openLink: ReturnType<typeof useCopy>['openLink'];
}) {
  const { c } = useCopy();
  const { landmark, customerPhone } = shop;
  if (!landmark && !customerPhone) return null;
  return <Card><Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
    {!!landmark && <Txt variant="label">{isolate(landmark)}</Txt>}
    <Button title={c.merchantCallCustomer} variant="outline" size="sm" disabled={!customerPhone}
      onPress={() => { if (customerPhone) openLink(`tel:${customerPhone}`); }} />
  </Row></Card>;
}
