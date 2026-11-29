// Receipt for a finished order (requirement U7): what was moved, where, by whom, what it cost, and how it was handed over.
import { Platform, Share, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useApi } from '../../api';
import { city, commissionOn, isolate, ltr, orderCode, type Order } from '../../model';
import { statusText, useFormat } from '../../parts';
import { fareLines, paymentLine, receiptTotal } from '../../receipt-payment';
import { qtyLabel } from '../../shop-ui';
import { useSession } from '../../session';
import { Appear, Badge, Button, ErrorText, fill, Header, Loading, Logo, Row, Screen, Txt, useCopy } from '../../ui';
import { themedStyles, useTheme } from '../../theme-context';

export default function Receipt() {
  const { palette } = useTheme();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const { c, language, money, err, rtl } = useCopy();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.6;
  const { time } = useFormat();
  const { data: order, error, reload } = useApi<Order>(`/orders/${id}`);

  if (!order || !me) return <Screen><Header title={c.receipt} back /><ErrorText>{error && err(error)}</ErrorText><Loading failed={!!error} onRetry={reload} /></Screen>;

  // a receipt exists only for a completed order (the order screen links it only then): a deep link to any other order
  // opens the order itself, so a cancelled job never shows earnings
  if (order.status !== 'completed') return <Redirect href={`/order/${order.id}`} />;

  const role = me.user.role;
  const rate = me.plan === 'pro' ? me.settings.proCommission : me.settings.commission;
  const commission = order.commission ?? commissionOn(order.price, rate);
  const from = city(order.pickupCity)[language], to = city(order.dropoffCity)[language];
  const cash = receiptTotal(order); // promo discounts are paid by Wind; a shop order carries goods plus fees

  const lines: [string, string][] = [
    [c.receiptNo, ltr(orderCode(order.id))],
    [c.issued, time(order.updatedAt)],
    [c.service, `${c[order.service]}${order.shared ? ` · ${c.shared}` : ''}`], // same rule as OrderRow: only shared, the exception, is marked
    [c.route, fill(c.routeFromTo, { from, to })], // words, not an arrow: the line is read aloud and shared as text
    [order.service === 'ride' ? c.passengers : c.size, order.service === 'ride' ? order.option : c[order.option as 'small']],
    ...(order.loadingHelp ? [[c.loadingHelp, c.yes] as [string, string]] : []),
    ...(order.driverName ? [[c.driver, `${rtl ? '\u200f' : '\u200e'}${isolate(order.driverName)}${order.driverVehicle ? ` · ${c[order.driverVehicle]}` : ''}${order.driverPlate ? ` · ${ltr(order.driverPlate)}` : ''}`] as [string, string]] : []),
    // TRK-07 (review M10): a shop receipt itemizes the final basket and fees that make up the cash at the door.
    ...(order.shop ? [
      ...order.shop.lines.filter(l => !l.removed).map(l => [`${isolate(language === 'ar' ? l.nameAr : l.nameEn)} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`,
        money((l.finalAgorot ?? l.estimateAgorot) / 100)] as [string, string]),
      [c.shopGoods, money(order.shop.goodsAgorot / 100)] as [string, string],
      [c.shopDeliveryFeeLine, money(order.shop.deliveryFeeAgorot / 100)] as [string, string],
      ...(order.shop.serviceFeeAgorot > 0 ? [[c.shopServiceFee, money(order.shop.serviceFeeAgorot / 100)] as [string, string]] : []),
    ] : fareLines(c, order, money)),
    [c.payWith, paymentLine(c, role, order.collected, money, fill)],
    [c.proof, order.service === 'ride' ? c.proofRide : c.proofCode],
  ];

  async function share() {
    const text = [`${c.brand} · ${c.receipt}`, ...lines.map(([k, v]) => `${k}: ${v}`), `${c.total}: ${money(cash)}`].join('\n')
      .replace(/[\u200e\u200f\u2066-\u2069]/g, ''); // direction marks are for the screen, not the shared text
    try { await Share.share({ message: text }); } catch { /* dismissed or unsupported */ }
  }

  return <Screen>
    <Header title={c.receipt} back />
    <Appear>
      <View style={styles.paper}>
        <View style={{ alignItems: 'center', gap: 8, paddingBottom: 16 }}>
          <Logo size={44} />
          <Txt variant="h2" center>{c.brand}</Txt>
          <View style={{ flexDirection: 'row' /* ltr: one centred badge, direction unused */ }}><Badge label={statusText(c, order)} status={order.status} /></View>
        </View>
        <View style={styles.tear} />
        {lines.map(([label, value], i) => <Row key={i} gap={stacked ? 2 : 8} style={[styles.line, stacked && styles.lineStacked]}>{/* two items can share a name (Sol R3-L2); the list is static */}
          <Txt variant="caption" style={stacked ? styles.stackedLabel : styles.label}>{label}</Txt>
          <Txt variant="title" style={stacked ? styles.stackedValue : styles.value}>{value}</Txt>
        </Row>)}
        <View style={styles.tear} />
        <Row style={{ justifyContent: 'space-between', paddingTop: 14 }}>
          <Txt variant="title">{c.total}</Txt>
          <Txt variant="h1" style={{ color: palette.olive }}>{money(cash)}</Txt>
        </Row>
        {role === 'driver' && <Row style={styles.sub}>
          <Txt>{c.commission}</Txt><Txt variant="title">{money(-commission)}</Txt>
        </Row>}
        {role === 'driver' && order.discount > 0 && <Row style={styles.sub}>
          <Txt>{c.promoCredit}</Txt><Txt variant="title">{`+${money(order.discount)}`}</Txt>
        </Row>}
        {role === 'driver' && <Row style={styles.sub}>
          <Txt>{c.youEarn}</Txt><Txt variant="title" style={{ color: palette.olive }}>{money(order.price - commission)}</Txt>
        </Row>}
        {role === 'admin' && order.commission != null && <Row style={styles.sub}>
          <Txt>{c.commission}</Txt><Txt variant="title">{money(order.commission)}</Txt>
        </Row>}
      </View>
    </Appear>
    {/* Web has no reliable share sheet; the page itself can be printed or screenshotted. */}
    {Platform.OS !== 'web' && <Button title={c.shareReceipt} icon="share-outline" variant="soft" onPress={share} />}
  </Screen>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  paper: { backgroundColor: palette.card, borderRadius: 22, padding: 20, borderWidth: 1, borderColor: palette.line, marginBottom: 16 },
  tear: { borderBottomWidth: 2, borderStyle: 'dashed', borderColor: palette.line, marginVertical: 4 },
  line: { paddingVertical: 9, alignItems: 'flex-start' },
  lineStacked: { flexDirection: 'column', alignItems: 'stretch' }, // full width, so Arabic text sits at the right edge
  label: { flexBasis: 104, flexShrink: 1, minWidth: 88 },
  stackedLabel: { width: '100%' },
  value: { flex: 1, fontSize: 14, lineHeight: 24 },
  stackedValue: { fontSize: 14, lineHeight: 24 }, // no flex in a column: the value takes its own height under the label
  sub: { justifyContent: 'space-between', paddingTop: 8 },
}));
