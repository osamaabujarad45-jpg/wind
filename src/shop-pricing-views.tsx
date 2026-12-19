// Wind 4 cash pricing views for shop delivery (Group 5): P-CartPrice, D-ShopFee, and P-DriverLowered.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, isolate, SHOP_DELIVERY_MIN_FARE, shopDeliveryBreakdown, shopDeliveryFeeChips, type Order } from './model';
import { themedStyles, useTheme } from './theme-context';
import { Button, Card, fill, Press, Row, Txt, useCopy } from './ui';
import { MoneyLine, SafetyRow } from './wind-kit';

/** P-CartPrice Safety Sky disclosure: captain may lower delivery down to ₪7 floor, never up without asking. */
export function ShopCartLowerNote({ deliveryFeeAgorot }: { deliveryFeeAgorot: number }) {
  const { c, money } = useCopy();
  if (deliveryFeeAgorot <= SHOP_DELIVERY_MIN_FARE * 100) return null;
  return <View style={{ marginVertical: 8 }}>
    <SafetyRow icon="cash-outline">
      {fill(c.shopCartLowerNote, { floor: money(SHOP_DELIVERY_MIN_FARE) })}
    </SafetyRow>
  </View>;
}

/** D-ShopFee: captain chooses standard delivery fee or lowers it down to ₪7, seeing live goods vs delivery earnings. */
export function CaptainShopFeePanel({ order, chosenFee, commissionRate, disabled, onChooseFee }: {
  order: Order; chosenFee: number; commissionRate: number; disabled?: boolean; onChooseFee: (fee: number) => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money } = useCopy();
  const s = order.shop;
  if (!s) return null;
  const currentFee = s.deliveryFeeAgorot / 100;
  const chips = shopDeliveryFeeChips(s.deliveryFeeAgorot);
  const breakdown = shopDeliveryBreakdown(s.goodsAgorot, chosenFee, s.serviceFeeAgorot, commissionRate);
  const customerLabel = order.customerName ? isolate(order.customerName) : c.customer;

  return <View style={styles.stack}>
    {chips.length > 1 && <>
      <Txt variant="title">{fill(c.shopFeeTitle, { p: money(currentFee) })}</Txt>
      <Txt variant="caption">{c.shopFeeSubtitle}</Txt>
      <View accessibilityRole="radiogroup" accessibilityLabel={aloud(c.shopDeliveryFeeLine)}>
        <Row gap={8} style={styles.chipsRow}>
          {chips.map(fee => {
            const on = fee === chosenFee;
            return <Press key={fee} accessibilityRole="radio" accessibilityLabel={aloud(`${c.shopDeliveryFeeLine} ${money(fee)}`)}
              accessibilityState={{ checked: on }} disabled={disabled}
              style={[styles.chip, on && { backgroundColor: palette.ink, borderColor: palette.ink }]}
              onPress={() => onChooseFee(fee)}>
              <Txt variant="label" style={[styles.num, on && { color: palette.card }]}>{money(fee)}</Txt>
            </Press>;
          })}
        </Row>
      </View>
    </>}
    <View style={styles.breakdown}>
      <MoneyLine label={c.shopFeeGoodsLabel} value={money(breakdown.goods)} />
      <MoneyLine label={c.shopDeliveryFeeLine} value={money(breakdown.delivery)} />
      {breakdown.serviceFee > 0 && <MoneyLine label={c.shopServiceFee} value={money(breakdown.serviceFee)} />}
      <MoneyLine label={fill(c.shopFeeCollectFrom, { name: customerLabel })} value={money(breakdown.collect)} strong divider />
      <View style={styles.divider} />
      <MoneyLine label={fill(c.shopFeeCommission, { pct: breakdown.pct })} value={`− ${money(breakdown.fee)}`} />
      <MoneyLine label={c.youEarn} value={money(breakdown.earn)} tone="olive" />
    </View>
    <View style={styles.warnBox}>
      <Row gap={8} style={{ alignItems: 'flex-start' }}>
        <Ionicons name="warning-outline" size={18} color={palette.warn} style={{ marginTop: 2 }} />
        <Txt variant="caption" style={{ flex: 1, color: palette.ink }}>
          {fill(c.shopFeeGoodsWarn, { goods: money(breakdown.goods) })}
        </Txt>
      </Row>
    </View>
  </View>;
}

/** P-DriverLowered: informational-only notice when the captain lowered delivery on a shop order. */
export function ShopDriverLoweredCard({ order, onDismiss }: { order: Order; onDismiss: () => void }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money } = useCopy();
  const s = order.shop;
  if (!s || order.status === 'returned' || order.status === 'cancelled' || s.originalDeliveryFeeAgorot == null || s.originalDeliveryFeeAgorot <= s.deliveryFeeAgorot) return null;
  const oldFee = s.originalDeliveryFeeAgorot / 100;
  const newFee = s.deliveryFeeAgorot / 100;
  const saved = Math.round(s.originalDeliveryFeeAgorot - s.deliveryFeeAgorot) / 100;
  const driverLabel = order.driverName ? isolate(order.driverName) : c.driver;

  return <Card style={styles.loweredCard}>
    <Row gap={6}>
      <Ionicons name="checkmark-circle" size={16} color={palette.olive} />
      <Txt variant="label" style={{ color: palette.olive }}>{c.shopLoweredTag}</Txt>
    </Row>
    <Txt variant="h2" header>{fill(c.shopLoweredTitle, { name: driverLabel, p: money(newFee) })}</Txt>
    <Txt variant="body">{fill(c.shopLoweredBody, { saved: money(saved), total: money(s.cashAgorot / 100) })}</Txt>
    <View style={styles.breakdown}>
      <MoneyLine label={c.shopGoods} value={money(s.goodsAgorot / 100)} />
      <MoneyLine label={c.shopDeliveryFeeLine} strikeValue={money(oldFee)} value={money(newFee)} />
      <MoneyLine label={c.shopServiceFee} value={money(s.serviceFeeAgorot / 100)} tone={s.serviceFeeAgorot === 0 ? 'olive' : 'default'} />
      <MoneyLine label={c.shopCashAtDoor} value={money(s.cashAgorot / 100)} strong divider />
    </View>
    <Button title={c.shopLoweredOk} onPress={onDismiss} />
    <Txt variant="caption" center>{c.shopLoweredFootnote}</Txt>
  </Card>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 10, paddingVertical: 4 },
  chipsRow: { flexWrap: 'wrap' },
  chip: { minHeight: 48, minWidth: 64, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  num: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  breakdown: { backgroundColor: palette.muted, borderRadius: 12, padding: 12, gap: 4 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: palette.line, marginVertical: 4 },
  warnBox: { backgroundColor: palette.warnPale, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  loweredCard: { marginBottom: 16, gap: 8 },
}));
