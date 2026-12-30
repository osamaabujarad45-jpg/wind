// Receipt for a finished order (requirement U7): what was moved, where, by whom, what it cost, and how it was handed over.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Share, StyleSheet, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { api, useApi } from '../../api';
import { aloud, captainShareOf, city, commissionOn, isolate, ltr, orderCode, parcelPieceCountText, type Order } from '../../model';
import { statusText, useFormat } from '../../parts';
import { fareLines, receiptPaymentSummary, receiptTotal } from '../../receipt-payment';
import { receiptActions } from '../../receipt-actions';
import { ReceiptCashHeader, ReceiptRatingCard, ReceiptTipNote } from '../../ride-pricing-views';
import { qtyLabel, reorderShop } from '../../shop-ui';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { useTextScale } from '../../use-text-scale';
import { Appear, Badge, Button, ErrorText, fill, haptic, Header, Loading, Logo, Row, Screen, Txt, useCopy } from '../../ui';
import { radius, space } from '../../theme';
import { themedStyles, useTheme } from '../../theme-context';
import { SkeletonCard, SkeletonList } from '../../wind-kit';

export default function Receipt() {
  const { palette } = useTheme();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const { c, language, money, err, rtl } = useCopy();
  const fontScale = useTextScale();
  const stacked = fontScale >= 1.6;
  const { time } = useFormat();
  const { data: order, error, reload } = useApi<Order>(`/orders/${id}`);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingError, setRatingError] = useState('');
  const rateOnce = useOnce();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);

  // Signed out, or the session was revoked (a 401): a Retry only loops. Offer Sign in instead.
  if (!order || !me) {
    const signedOut = !me || error === 'unauthorized' || error === 'session_changed';
    const terminal = error === 'not_found' || error === 'forbidden';
    return <Screen><Header title={c.receipt} back /><ErrorText>{error && (signedOut || terminal) ? err(error) : undefined}</ErrorText>
      {signedOut ? <Button title={c.signIn} icon="log-in-outline" onPress={() => router.replace('/auth')} />
        : terminal ? <Button title={c.back} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
        : error ? <Loading failed onRetry={reload} error={error} /> : <><SkeletonCard /><SkeletonList rows={3} decorative /></>}
    </Screen>;
  }

  // a receipt exists only for a completed order (the order screen links it only then): a deep link to any other order
  // opens the order itself, so a cancelled job never shows earnings
  if (order.status !== 'completed') return <Redirect href={`/order/${order.id}`} />;

  const role = me.user.role;
  const rate = me.settings.commission;
  const commission = order.commission ?? commissionOn(order.price, rate);
  const from = city(order.pickupCity)[language], to = city(order.dropoffCity)[language];
  const cash = receiptTotal(order); // promo discounts are paid by Wind; a shop order carries goods plus fees
  // Money truth: cash keeps its words; a digital rail states the provider's settlement, never cash to the driver.
  const payment = receiptPaymentSummary(c, role, order, money, fill, language);

  const parcelPiecesText = order.service === 'parcel' ? parcelPieceCountText(c.parcelPiecesValue, order.pieceCount) : null;
  const lines: [string, string][] = [
    [c.receiptNo, ltr(orderCode(order.id))],
    [c.issued, time(order.completedAt ?? order.updatedAt)],
    [c.service, `${c[order.service]}${order.shared ? ` · ${c.shared}` : ''}`], // same rule as OrderRow: only shared, the exception, is marked
    [c.route, fill(c.routeFromTo, { from, to })], // words, not an arrow: the line is read aloud and shared as text
    [order.service === 'ride' ? c.passengers : c.size, order.service === 'ride' ? order.option : c[order.option as 'small']],
    ...(parcelPiecesText ? [[c.parcelPieces, parcelPiecesText] as [string, string]] : []),
    ...(order.loadingHelp ? [[c.loadingHelp, c.yes] as [string, string]] : []),
    ...(order.driverName ? [[c.driver, `${rtl ? '\u200f' : '\u200e'}${isolate(order.driverName)}${order.driverVehicle ? ` · ${c[order.driverVehicle]}` : ''}${order.driverPlate ? ` · ${ltr(order.driverPlate)}` : ''}`] as [string, string]] : []),
    // TRK-07 (review M10): a shop receipt itemizes the final basket and fees that make up the cash at the door.
    ...(order.shop ? [
      ...order.shop.lines.filter(l => !l.removed).map(l => [`${isolate(language === 'ar' ? l.nameAr : l.nameEn)} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`,
        money((l.finalAgorot ?? l.estimateAgorot) / 100)] as [string, string]),
      [c.shopGoods, money(order.shop.goodsAgorot / 100)] as [string, string],
      [c.shopDeliveryFeeLine, money(order.shop.deliveryFeeAgorot / 100)] as [string, string],
      ...(order.shop.serviceFeeAgorot > 0 ? [[c.shopServiceFee, money(order.shop.serviceFeeAgorot / 100)] as [string, string]] : []),
    ] : [
      ...fareLines(c, order, money),
      ...(order.discount <= 0 ? [[c.receiptPromo, '—'] as [string, string]] : []),
    ]),
    [c.payWith, payment.line],
    [c.proof, order.service === 'ride' ? c.proofRide : c.proofCode],
  ];

  const next = receiptActions(order, role);
  async function submitRating(stars: number) {
    if (!order || ratingBusy || order.rating) return;
    const targetId = order.id;
    await rateOnce(async () => {
      setRatingBusy(true); setRatingError('');
      try {
        await api(`/orders/${targetId}/rate`, { rating: stars });
        haptic.success();
        await reload();
      } catch (e) {
        haptic.error();
        setRatingError(err(e));
      } finally { setRatingBusy(false); }
    });
  }
  async function orderShopAgain() {
    if (busy) return;
    setBusy(true); setActionError('');
    try { await reorderShop({ id: order!.id, customerId: me?.user.id ?? null }, { c, language, money, err }, setActionError); }
    finally { setBusy(false); }
  }

  // The button itself says the receipt was copied, for two seconds.
  function showCopied() {
    setCopied(true);
    AccessibilityInfo.announceForAccessibility(aloud(c.postcodeCopied));
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  }

  async function share() {
    const text = [`${c.brand} · ${c.receipt}`, ...lines.map(([k, v]) => `${k}: ${v}`), `${c.total}: ${money(cash)}`].join('\n')
      .replace(/[\u200e\u200f\u2066-\u2069]/g, ''); // direction marks are for the screen, not the shared text
    if (Platform.OS === 'web') {
      const nav = typeof navigator !== 'undefined' ? navigator as Navigator & { share?: (d: { title?: string; text: string }) => Promise<void> } : undefined;
      if (typeof nav?.share === 'function') {
        try { await nav.share({ title: `${c.brand} · ${c.receipt}`, text }); return; }
        catch (e) { if ((e as { name?: string } | null)?.name === 'AbortError') return; /* dismissed; any other failure falls back to copy or print */ }
      }
      try { if (nav?.clipboard?.writeText) { await nav.clipboard.writeText(text); haptic.success(); showCopied(); return; } } catch { /* fallback to print */ }
      try { if (typeof window !== 'undefined' && typeof window.print === 'function') window.print(); } catch { /* unsupported */ }
      return;
    }
    try { await Share.share({ message: text }); } catch { /* dismissed or unsupported */ }
  }

  return <Screen>
    <Header title={c.receipt} back />
    <Appear>
      <View style={styles.paper}>
        <View style={{ alignItems: 'center', gap: space[2], paddingBottom: space[3] }}>
          <Logo size={44} />
          <Txt variant="h2" center>{c.brand}</Txt>
          <View style={{ flexDirection: 'row' /* ltr: one centred badge, direction unused */ }}><Badge label={statusText(c, order)} status={order.status} /></View>
          <ReceiptCashHeader amount={money(cash)} subtitle={payment.subtitle} />
        </View>
        <View style={styles.tear} />
        {lines.map(([label, value], i) => <Row key={i} gap={stacked ? space[1] : space[2]} style={[styles.line, stacked && styles.lineStacked]}>{/* two items can share a name (Sol R3-L2); the list is static */}
          <Txt variant="caption" style={stacked ? styles.stackedLabel : styles.label}>{label}</Txt>
          <Txt variant="title" style={stacked ? styles.stackedValue : styles.value}>{value}</Txt>
        </Row>)}
        <View style={styles.tear} />
        <Row style={{ justifyContent: 'space-between', paddingTop: space[3] }}>
          <Txt variant="title">{payment.totalLabel}</Txt>
          <Txt variant="h1" style={{ color: palette.olive, fontVariant: ['tabular-nums'] }}>{money(cash)}</Txt>
        </Row>
        {role === 'driver' && <Row style={styles.sub}>
          <Txt>{c.commission}</Txt><Txt variant="title">{money(-commission || 0)}</Txt>
        </Row>}
        {role === 'driver' && order.discount > 0 && <Row style={styles.sub}>
          <Txt>{c.promoCredit}</Txt><Txt variant="title">{`+${money(order.discount)}`}</Txt>
        </Row>}
        {role === 'driver' && <Row style={styles.sub}>
          <Txt>{c.youEarn}</Txt><Txt variant="title" style={{ color: palette.olive }}>{money(captainShareOf(order, rate))}</Txt>
        </Row>}
        {role === 'admin' && order.commission != null && <Row style={styles.sub}>
          <Txt>{c.commission}</Txt><Txt variant="title">{money(order.commission)}</Txt>
        </Row>}
      </View>
      <ReceiptTipNote />
      {role === 'customer' && <ReceiptRatingCard key={order.id} driverName={order.driverName} rating={order.rating} busy={ratingBusy} error={ratingError} onSubmit={stars => void submitRating(stars)} />}
    </Appear>
    {/* Web falls back from navigator.share to clipboard copy or window.print inside share(). */}
    {next.again && <Button title={next.again.kind === 'shop' ? c.shopOrderAgain : c.orderAgain} icon="refresh-outline" loading={busy} disabled={busy}
      onPress={() => next.again?.kind === 'shop' ? void orderShopAgain() : next.again && router.push(next.again.href)} />}
    <ErrorText>{actionError}</ErrorText>
    <View accessibilityLiveRegion="polite"><Button title={copied ? c.postcodeCopied : c.shareReceipt} icon={copied ? 'checkmark' : 'share-outline'} variant="soft" onPress={share} /></View>
    {next.lostItem && <Button title={c.lostItem} icon="search-outline" variant="ghost" onPress={() => router.push(next.lostItem!)} />}
    {next.report && <Button title={c.reportIssue} icon="flag-outline" variant="ghost" onPress={() => router.push(next.report!)} />}
  </Screen>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  paper: { backgroundColor: palette.card, borderRadius: radius.xl, padding: space[5], borderWidth: 1, borderColor: palette.line, marginBottom: space[4] },
  tear: { borderBottomWidth: 2, borderStyle: 'dashed', borderColor: palette.line, marginVertical: space[1] },
  line: { paddingVertical: space[2], alignItems: 'flex-start' },
  lineStacked: { flexDirection: 'column', alignItems: 'stretch' }, // full width, so Arabic text sits at the right edge
  label: { flexBasis: 104, flexShrink: 1, minWidth: 88 },
  stackedLabel: { width: '100%' },
  value: { flex: 1, fontSize: 14, lineHeight: 24, fontVariant: ['tabular-nums'] },
  stackedValue: { fontSize: 14, lineHeight: 24, fontVariant: ['tabular-nums'] }, // no flex in a column: the value takes its own height under the label
  sub: { justifyContent: 'space-between', paddingTop: space[2] },
}));
