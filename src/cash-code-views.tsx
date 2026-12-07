// Wind 4 cash pricing views for cash collection & codes: D-Collect, D-TripCode, O-PickupCode.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { collectCashSummary, isolate, ltr, type Order } from './model';
import { themedStyles, useTheme } from './theme-context';
import { Avatar, Button, Card, fill, iconSize, Press, Row, Txt, useCopy } from './ui';
import { CodeCells, MoneyLine, SafetyRow } from './wind-kit';

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** D-Collect: captain cash collection hero, agreed/promo/15%/earn breakdown, Safety Sky no-extras note, and variance toggle. */
export function CaptainCollectCard({ order, commissionRate, payerName, differentAmountOpen, onToggleDifferentAmount }: {
  order: Order; commissionRate: number; payerName: string; differentAmountOpen: boolean; onToggleDifferentAmount: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const s = collectCashSummary(order, commissionRate);
  const name = isolate(payerName);
  return <View style={styles.stack} testID="captain-collect-card">
    <View style={styles.hero}>
      <Txt variant="caption" center>{fill(c.collectFrom, { name })}</Txt>
      <Txt variant="display" center style={styles.heroAmount}>{money(s.collect)}</Txt>
      <Txt variant="caption" center>{c.cash}</Txt>
    </View>
    <Card style={styles.card}>
      {order.shop ? <>
        <MoneyLine label={fill(c.collectShopGoodsFor, { shop: isolate(order.shop.merchantName) })} value={money(s.goods)} />
        <MoneyLine label={c.shopDeliveryFeeLine} value={money(s.agreed)} />
        {s.serviceFee > 0 && <MoneyLine label={c.shopServiceFee} value={money(s.serviceFee)} />}
      </> : <>
        <MoneyLine label={c.collectAgreedPrice} value={money(s.agreed)} />
        {s.promo > 0 && <MoneyLine label={c.collectWindPromo} value={money(-s.promo)} />}
      </>}
      <MoneyLine label={fill(c.collectPayerPays, { name })} value={money(s.collect)} strong divider />
      <MoneyLine label={fill(c.offerBreakdownWindFee, { pct: s.pct })} value={money(-s.fee)} divider />
      <MoneyLine label={c.offerBreakdownEarn} value={money(s.earn)} strong tone="olive" />
    </Card>
    <SafetyRow icon="shield-checkmark-outline">{fill(c.collectNoExtras, { name, p: money(s.collect) })}</SafetyRow>
    <Button title={differentAmountOpen ? fill(c.collectExactAmount, { p: money(s.collect) }) : fill(c.collectDifferentAmount, { name })}
      variant="ghost" onPress={onToggleDifferentAmount} />
  </View>;
}

/** D-TripCode: captain ending a ride with the rider's 4-digit trip code, agreed cash (no waiting line), and support row. */
export function CaptainTripCodePanel({ riderName, dueCents, maxAttempts = 5, onSupport }: {
  riderName: string; dueCents: number; maxAttempts?: number; onSupport: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, rtl } = useCopy();
  const name = isolate(riderName);
  return <View style={styles.stack} testID="captain-trip-code-panel">
    <Txt variant="label" style={{ color: palette.secondary }}>{fill(c.tripCodeAgreedCash, { p: money(dueCents / 100) })}</Txt>
    <View style={styles.heading}>
      <Txt variant="h1" header>{fill(c.tripCodeAskTitle, { name })}</Txt>
      <Txt variant="body">{c.tripCodeAskDesc}</Txt>
    </View>
    <Txt variant="caption">{fill(c.tripCodeOfflineNote, { n: maxAttempts, name })}</Txt>
    <Press onPress={onSupport} accessibilityLabel={fill(c.tripCodeCantFind, { name })} style={styles.supportRow}>
      <Row gap={12}>
        <View style={[styles.supportIcon, { backgroundColor: palette.bluePale }]}>
          <Ionicons name="call-outline" size={iconSize.md} color={palette.blue} />
        </View>
        <View style={styles.grow}>
          <Txt variant="title">{fill(c.tripCodeCantFind, { name })}</Txt>
          <Txt variant="caption">{c.tripCodeSupportConfirms}</Txt>
        </View>
        <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.md} color={palette.secondary} />
      </Row>
    </Press>
  </View>;
}

/** O-PickupCode: sender parcel pickup handoff card with warm clay pickup code (when present), Safety Sky custody note, waiting timer, and Message / Call. */
export function SenderPickupCodeCard({ order, dueCents, waitingLeft, onMessage, onCall }: {
  order: Order; dueCents: number; waitingLeft: number | null; onMessage?: () => void; onCall?: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const captainName = order.driverName ?? c.driver;
  const captain = isolate(captainName);
  const hasPickupCode = !!order.pickupCode;
  const senderPays = order.cashPayer !== 'recipient';
  const captainMeta = [
    order.driverVehicle && c[order.driverVehicle],
    order.driverPlate && ltr(order.driverPlate),
    senderPays && fill(c.pickupCashToCaptainNow, { p: money(dueCents / 100) }),
  ].filter(Boolean).join(' · ');
  const captainTitle = [captain, order.driverRating != null && `★ ${order.driverRating}`].filter(Boolean).join(' ');
  return <View style={styles.stack} testID="sender-pickup-code-card">
    {hasPickupCode ? <>
      <View style={styles.heading}>
        <Txt variant="h1" header>{fill(c.pickupCodeGiveTitle, { captain })}</Txt>
        <Txt variant="body">{c.pickupCodeGiveDesc}</Txt>
      </View>
      <CodeCells code={order.pickupCode!} label={c.pickupCodeLabel} size="lg" tone="clay" />
      <SafetyRow icon="shield-checkmark-outline">
        {order.recipientName
          ? fill(c.pickupCodeNotRecipientNamed, { recipient: isolate(order.recipientName) })
          : c.pickupCodeNotRecipient}
      </SafetyRow>
    </> : <>
      <View style={styles.heading}>
        <Txt variant="h1" header>{fill(c.pickupAtDoorTitle, { captain })}</Txt>
        <Txt variant="body">{fill(senderPays ? c.pickupCashNow : c.pickupCashRecipient, { p: money(dueCents / 100) })}</Txt>
      </View>
      <SafetyRow icon="shield-checkmark-outline">
        {order.recipientName
          ? fill(c.pickupDeliveryCodeNamed, { recipient: isolate(order.recipientName) })
          : c.pickupDeliveryCodeOnly}
      </SafetyRow>
    </>}
    {waitingLeft != null && waitingLeft > 0 && <Row style={styles.waitRow}>
      <Txt variant="label">{c.pickupFreeWaitingLeft}</Txt>
      <Txt variant="title" style={styles.tabular}>{formatTimer(waitingLeft)}</Txt>
    </Row>}
    {order.driverName && <Row gap={12}>
      <Avatar name={order.driverName} size={44} />
      <View style={styles.grow}>
        <Txt variant="title" numberOfLines={1}>{captainTitle}</Txt>
        {!!captainMeta && <Txt variant="caption">{captainMeta}</Txt>}
      </View>
    </Row>}
    {(onMessage || onCall) && <Row gap={8} style={styles.actions}>
      {onMessage && <View style={styles.actionBtn}><Button title={c.pickupMessage} variant="outline" onPress={onMessage} /></View>}
      {onCall && <View style={styles.actionBtn}><Button title={c.pickupCallThroughWind} variant="outline" onPress={onCall} /></View>}
    </Row>}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 12, paddingVertical: 6 },
  hero: { alignItems: 'center', gap: 2, paddingVertical: 6 },
  heroAmount: { fontSize: 40, lineHeight: 54 },
  card: { gap: 2, borderWidth: 1, borderColor: palette.hair },
  heading: { gap: 4 },
  supportRow: { borderTopWidth: 1, borderTopColor: palette.hair, paddingVertical: 10 },
  supportIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  waitRow: { borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 10, justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  tabular: { fontVariant: ['tabular-nums'] },
  actions: { flexWrap: 'wrap', paddingTop: 2 },
  actionBtn: { flex: 1, minWidth: 132 },
}));
