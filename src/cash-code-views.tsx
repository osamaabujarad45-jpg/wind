// Wind 4 cash pricing views for cash collection & codes: D-Collect, D-TripCode, O-PickupCode.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { collectCashSummary, isolate, ltr, type Order, type OrderPaymentSettlement } from './model';
import type { PaymentRailId } from './payment-rails';
import { digitalSettlement, isCashOrder, railStatusLine } from './receipt-payment';
import { themedStyles, useTheme } from './theme-context';
import { Avatar, Button, Card, fill, iconSize, Press, Row, Txt, useCopy } from './ui';
import { Plate, PlateRow } from './order-plates';
import { StarText } from './parts';
import { CodeCells, MoneyLine, SafetyRow, SignPanel } from './wind-kit';

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** D-Collect: captain cash collection hero, agreed/promo/15%/earn breakdown, Safety Sky no-extras note, and variance toggle. */
export function CaptainCollectCard({ order, commissionRate, payerName, differentAmountOpen, onToggleDifferentAmount }: {
  order: Order; commissionRate: number; payerName: string; differentAmountOpen: boolean; onToggleDifferentAmount: () => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { c, money } = useCopy();
  const s = collectCashSummary(order, commissionRate);
  const name = isolate(payerName);
  return <View style={styles.stack} testID="captain-collect-card">
    <SignPanel style={styles.hero}>
      <Txt variant="label" style={{ color: colors.onSignSoft }}>{fill(c.collectFrom, { name })}</Txt>
      <Txt variant="display" style={[styles.heroAmount, { color: colors.onSign }]}>{money(s.collect)}</Txt>
      <Txt variant="label" style={{ color: colors.onSignSoft }}>{c.cash}</Txt>
    </SignPanel>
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

/** D-TripCode: captain ending a ride with the rider's 4-digit trip code, agreed cash (no waiting line), and support row.
 * A digital rail shows its settlement instead of cash (Horizon 2 Pillar 5). */
export function CaptainTripCodePanel({ riderName, dueCents, maxAttempts = 5, onSupport, paymentMethod, paymentSettlement }: {
  riderName: string; dueCents: number; maxAttempts?: number; onSupport: () => void;
  paymentMethod?: PaymentRailId; paymentSettlement?: OrderPaymentSettlement | null;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, rtl, language } = useCopy();
  const name = isolate(riderName);
  const paying = { paymentMethod, paymentSettlement };
  return <View style={styles.stack} testID="captain-trip-code-panel">
    <Txt variant="title">{isCashOrder(paying)
      ? fill(c.tripCodeAgreedCash, { p: money(dueCents / 100) })
      : `${railStatusLine(c, paying, language, fill)} · ${c.railNoCash}`}</Txt>
    <View style={styles.heading}>
      <Txt variant="h1" header>{fill(c.tripCodeAskTitle, { name })}</Txt>
      <Txt variant="caption">{fill(c.tripCodeOfflineNote, { n: maxAttempts, name })}</Txt>
    </View>
    <Plate style={styles.lone}><PlateRow>
      <Press onPress={onSupport} accessibilityLabel={fill(c.tripCodeCantFind, { name })} style={styles.supportRow}>
        <Row gap={12}>
          <Ionicons name="help-buoy-outline" size={iconSize.lg} color={palette.secondary} />
          <View style={styles.grow}>
            <Txt variant="label">{fill(c.tripCodeCantFind, { name })}</Txt>
            <Txt variant="caption">{c.tripCodeSupportConfirms}</Txt>
          </View>
          <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.secondary} />
        </Row>
      </Press>
    </PlateRow></Plate>
  </View>;
}

/** O-PickupCode: sender parcel pickup handoff card with warm clay pickup code (when present), Safety Sky custody note, waiting timer, and Message / Call. */
export function SenderPickupCodeCard({ order, dueCents, waitingLeft, onMessage, newMessages = 0, onCall }: {
  order: Order; dueCents: number; waitingLeft: number | null; onMessage?: () => void; newMessages?: number; onCall?: () => void;
}) {
  const styles = useStyles();
  const { c, money, language, rtl } = useCopy();
  const dir = rtl ? '\u200f' : '\u200e';
  const captainName = order.driverName ?? c.driver;
  const captain = isolate(captainName);
  const hasPickupCode = !!order.pickupCode;
  const senderPays = order.cashPayer === 'sender';
  // A digital rail pays no cash at the door: its settlement line replaces every cash-to-captain phrase (Pillar 5).
  const digital = !isCashOrder(order) ? railStatusLine(c, order, language, fill) : null;
  const captainMeta = [
    order.driverVehicle && c[order.driverVehicle],
    order.driverPlate && ltr(order.driverPlate),
    !digital && senderPays && fill(c.pickupCashToCaptainNow, { p: money(dueCents / 100) }),
  ].filter(Boolean).join(' · ');
  const captainTitle = [captain, order.driverRating != null && `★ ${order.driverRating}`].filter(Boolean).join(' ');
  return <View style={styles.stack} testID="sender-pickup-code-card">
    {hasPickupCode ? <>
      <View style={styles.heading}>
        <Txt variant="h1" header>{`${dir}${fill(c.pickupCodeGiveTitle, { captain })}`}</Txt>
        <Txt variant="body">{c.pickupCodeGiveDesc}</Txt>
      </View>
      <CodeCells code={order.pickupCode!} label={c.pickupCodeLabel} size="lg" tone="clay" />
      {digital && <Txt variant="label">{digital}</Txt>}
      <SafetyRow icon="shield-checkmark-outline">
        {order.recipientName
          ? `${dir}${fill(c.pickupCodeNotRecipientNamed, { recipient: isolate(order.recipientName) })}`
          : c.pickupCodeNotRecipient}
      </SafetyRow>
    </> : <>
      <View style={styles.heading}>
        <Txt variant="h1" header>{`${dir}${fill(c.pickupAtDoorTitle, { captain })}`}</Txt>
        <Txt variant="body">{digital ?? fill(senderPays ? c.pickupCashNow : c.pickupCashRecipient, { p: money(dueCents / 100) })}</Txt>
      </View>
      <SafetyRow icon="shield-checkmark-outline">
        {order.recipientName
          ? `${dir}${fill(c.pickupDeliveryCodeNamed, { recipient: isolate(order.recipientName) })}`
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
        <StarText variant="title" numberOfLines={1}>{captainTitle}</StarText>
        {!!captainMeta && <Txt variant="caption">{captainMeta}</Txt>}
      </View>
    </Row>}
    {(onMessage || onCall) && <Row gap={8} style={styles.actions}>
      {onMessage && <View style={styles.actionBtn}><Button title={newMessages ? `${c.pickupMessage} (${fill(c.chatNew, { n: newMessages })})` : c.pickupMessage} variant="outline" onPress={onMessage} /></View>}
      {onCall && <View style={styles.actionBtn}><Button title={c.call} variant="outline" onPress={onCall} /></View>}
    </Row>}
  </View>;
}

/** D-Collect for a digital rail (Horizon 2 Pillar 5): the rail and its provider settlement, and no door cash either way. */
export function CaptainDigitalPaymentCard({ order }: { order: Pick<Order, 'paymentMethod' | 'paymentSettlement'> }) {
  const { c, language } = useCopy();
  const settled = digitalSettlement(order) === 'paid';
  return <View testID="captain-digital-payment-card">
    <SafetyRow icon={settled ? 'checkmark-circle-outline' : 'alert-circle-outline'} tone={settled ? 'safety' : 'warn'}>
      {`${railStatusLine(c, order, language, fill)} · ${c.railNoCash}`}
    </SafetyRow>
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 12, paddingVertical: 6 },
  hero: { gap: 0 },
  heroAmount: { fontSize: 40, lineHeight: 68 },
  card: { gap: 2, borderWidth: 1, borderColor: palette.hair },
  heading: { gap: 4 },
  supportRow: { paddingHorizontal: 16, paddingVertical: 12 },
  lone: { marginBottom: 0 },
  waitRow: { borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 10, justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  tabular: { fontVariant: ['tabular-nums'] },
  actions: { flexWrap: 'wrap', paddingTop: 2, alignItems: 'stretch' },
  actionBtn: { flex: 1, minWidth: 132 },
}));
