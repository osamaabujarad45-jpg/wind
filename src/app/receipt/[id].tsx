// Receipt for a finished order (requirement U7): what was moved, where, by whom, what it cost, and how it was handed over.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Share, StyleSheet, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { api, apiSessionRevision, useApi } from '../../api';
import { aloud, captainShareOf, city, commissionOn, isolate, ltr, orderCode, parcelPieceCountText, type Order, type User } from '../../model';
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

type RatingConfig = { path: string | null; saved?: number | null; reload: () => Promise<unknown>; err: (e: unknown) => string };
type RatingOutcome = { stars: number; error?: never } | { stars?: never; error: string };
type ReceiptRatingAttempt = RatingOutcome & { scope: string };

async function saveReceiptRating({ path, stars, err }: {
  path: string; stars: number; err: RatingConfig['err'];
}): Promise<RatingOutcome> {
  try {
    await api(path, { rating: stars });
    return { stars };
  } catch (e) {
    return { error: err(e) };
  }
}

async function confirmReceiptRating({ outcome, reload }: { outcome: RatingOutcome; reload: RatingConfig['reload'] }) {
  if (outcome.error !== undefined) { haptic.error(); return; }
  haptic.success();
  await reload();
}

function useRatingSubmit({ path, saved, reload, err }: RatingConfig) {
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<ReceiptRatingAttempt>();
  const revision = apiSessionRevision();
  const scope = `${revision}:${path}`;
  const current = attempt?.scope === scope ? attempt : undefined;
  const rating = saved ?? current?.stars ?? null;
  const target = rating == null ? path : null;
  const once = useOnce();
  async function submit(stars: number) {
    if (target === null) return;
    if (revision !== apiSessionRevision()) return;
    await once(async () => {
      setBusy(true);
      setAttempt(undefined);
      try {
        const outcome = await saveReceiptRating({ path: target, stars, err });
        if (revision !== apiSessionRevision()) return;
        setAttempt({ scope, ...outcome });
        await confirmReceiptRating({ outcome, reload });
      } finally { setBusy(false); }
    });
  }
  return { busy, error: current?.error ?? '', rating, submit };
}

type ReceiptCopyCtx = {
  c: ReturnType<typeof useCopy>['c'];
  language: ReturnType<typeof useCopy>['language'];
  money: ReturnType<typeof useCopy>['money'];
  rtl: boolean;
  time: (ts: number) => string;
  paymentLine: string;
};

function formatDriverMeta(order: Order, c: ReceiptCopyCtx['c'], rtl: boolean): string | null {
  if (!order.driverName) return null;
  const parts = [`${rtl ? '\u200f' : '\u200e'}${isolate(order.driverName)}`];
  if (order.driverVehicle) parts.push(c[order.driverVehicle]);
  if (order.driverPlate) parts.push(ltr(order.driverPlate));
  return parts.join(' · ');
}

function buildShopCostLines(shop: NonNullable<Order['shop']>, ctx: Pick<ReceiptCopyCtx, 'c' | 'language' | 'money'>): [string, string][] {
  const { c, language, money } = ctx;
  const items: [string, string][] = shop.lines
    .filter(l => !l.removed)
    .map(l => [`${isolate(language === 'ar' ? l.nameAr : l.nameEn)} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`, money((l.finalAgorot ?? l.estimateAgorot) / 100)]);
  const lines: [string, string][] = [
    ...items,
    [c.shopGoods, money(shop.goodsAgorot / 100)],
    [c.shopDeliveryFeeLine, money(shop.deliveryFeeAgorot / 100)],
  ];
  if (shop.serviceFeeAgorot > 0) lines.push([c.shopServiceFee, money(shop.serviceFeeAgorot / 100)]);
  return lines;
}

function buildCostLines(order: Order, ctx: Pick<ReceiptCopyCtx, 'c' | 'language' | 'money'>): [string, string][] {
  if (order.shop) return buildShopCostLines(order.shop, ctx);
  const lines = [...fareLines(ctx.c, order, ctx.money)];
  if (order.discount <= 0) lines.push([ctx.c.receiptPromo, '—']);
  return lines;
}

function buildReceiptLines(order: Order, ctx: ReceiptCopyCtx): [string, string][] {
  const { c, language, rtl, time, paymentLine } = ctx;
  const from = city(order.pickupCity)[language], to = city(order.dropoffCity)[language];
  const parcelPiecesText = order.service === 'parcel' ? parcelPieceCountText(c.parcelPiecesValue, order.pieceCount) : null;
  const driverMeta = formatDriverMeta(order, c, rtl);
  const serviceLabel = order.shared ? `${c[order.service]} · ${c.shared}` : c[order.service];
  const optionRow: [string, string] = order.service === 'ride'
    ? [c.passengers, order.option]
    : [c.size, c[order.option as 'small']];
  const lines: [string, string][] = [
    [c.receiptNo, ltr(orderCode(order.id))],
    [c.issued, time(order.completedAt ?? order.updatedAt)],
    [c.service, serviceLabel],
    [c.route, fill(c.routeFromTo, { from, to })],
    optionRow,
  ];
  if (parcelPiecesText) lines.push([c.parcelPieces, parcelPiecesText]);
  if (order.loadingHelp) lines.push([c.loadingHelp, c.yes]);
  if (driverMeta) lines.push([c.driver, driverMeta]);
  lines.push(...buildCostLines(order, ctx));
  lines.push([c.payWith, paymentLine]);
  lines.push([c.proof, order.service === 'ride' ? c.proofRide : c.proofCode]);
  return lines;
}

type WebNav = Navigator & { share?: (d: { title?: string; text: string }) => Promise<void> };

async function tryWebShare(nav: WebNav | undefined, title: string, text: string): Promise<'done' | 'fallback'> {
  if (typeof nav?.share !== 'function') return 'fallback';
  try { await nav.share({ title, text }); return 'done'; }
  catch (e) { return (e as { name?: string } | null)?.name === 'AbortError' ? 'done' : 'fallback'; }
}

async function tryClipboardCopy(nav: WebNav | undefined, text: string, onCopied: () => void): Promise<boolean> {
  if (!nav?.clipboard?.writeText) return false;
  try { await nav.clipboard.writeText(text); haptic.success(); onCopied(); return true; }
  catch { return false; }
}

async function shareOnWeb(title: string, text: string, onCopied: () => void) {
  const nav = typeof navigator !== 'undefined' ? navigator as WebNav : undefined;
  if (await tryWebShare(nav, title, text) === 'done') return;
  if (await tryClipboardCopy(nav, text, onCopied)) return;
  try { if (typeof window !== 'undefined' && typeof window.print === 'function') window.print(); } catch { /* unsupported */ }
}

async function shareReceiptText(title: string, text: string, onCopied: () => void) {
  if (Platform.OS === 'web') { await shareOnWeb(title, text, onCopied); return; }
  try { await Share.share({ message: text }); } catch { /* dismissed or unsupported */ }
}

const ownsReceipt = (order: Order, viewer: User) => viewer.role === 'customer' && order.customerId === viewer.id;

function receiptRatingPaths(order?: Order, viewer?: User) {
  const none = { captain: null, shop: null };
  if (!order || !viewer) return none;
  if (!ownsReceipt(order, viewer)) return none;
  if (order.status !== 'completed') return none;
  return {
    captain: order.driverId == null ? null : `/orders/${order.id}/rate`,
    shop: order.shop?.role === 'customer' ? `/orders/${order.id}/shop/rate` : null,
  };
}

type ReceiptRating = ReturnType<typeof useRatingSubmit>;

function renderReceiptRatings({ order, paths, captain, shop, c }: {
  order: Order; paths: ReturnType<typeof receiptRatingPaths>; captain: ReceiptRating; shop: ReceiptRating; c: ReceiptCopyCtx['c'];
}) {
  const captainPending = paths.captain !== null && captain.rating == null;
  return <>
    {paths.captain && <ReceiptRatingCard key={paths.captain} driverName={order.driverName} service={order.service}
      rating={captain.rating} busy={captain.busy} error={captain.error} onSubmit={stars => void captain.submit(stars)} />}
    {paths.shop && order.shop && <ReceiptRatingCard key={paths.shop}
      prompt={fill(c.shopRateMerchant, { shop: isolate(order.shop.merchantName) })}
      thanksLabel={`${c.thanks} · ${isolate(order.shop.merchantName)}`}
      rating={shop.rating} busy={shop.busy} error={shop.error}
      buttonVariant={captainPending ? 'outline' : 'primary'}
      onSubmit={stars => void shop.submit(stars)} />}
  </>;
}

function renderReceiptUnavailable({ me, error, reload, c, err }: {
  me: unknown; error: string | null | undefined; reload: () => Promise<unknown>;
  c: ReceiptCopyCtx['c']; err: (e: unknown) => string;
}) {
  const signedOut = !me || error === 'unauthorized' || error === 'session_changed';
  const terminal = error === 'not_found' || error === 'forbidden';
  const message = error && (signedOut || terminal) ? err(error) : undefined;
  let body = <><SkeletonCard /><SkeletonList rows={3} decorative /></>;
  if (signedOut) body = <Button title={c.signIn} icon="log-in-outline" onPress={() => router.replace('/auth')} />;
  else if (terminal) body = <Button title={c.back} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />;
  else if (error) body = <Loading failed onRetry={reload} error={error} />;
  return <Screen><Header title={c.receipt} back /><ErrorText>{message}</ErrorText>{body}</Screen>;
}

function buildRoleSummaryLines({ order, role, rate, c, money }: {
  order: Order; role: string; rate: number; c: ReceiptCopyCtx['c']; money: ReceiptCopyCtx['money'];
}): { label: string; value: string; highlight?: boolean }[] {
  if (role === 'driver') {
    const commission = order.commission ?? commissionOn(order.price, rate);
    const rows: { label: string; value: string; highlight?: boolean }[] = [{ label: c.commission, value: money(-commission || 0) }];
    if (order.discount > 0) rows.push({ label: c.promoCredit, value: `+${money(order.discount)}` });
    rows.push({ label: c.youEarn, value: money(captainShareOf(order, rate)), highlight: true });
    return rows;
  }
  if (role === 'admin' && order.commission != null) return [{ label: c.commission, value: money(order.commission) }];
  return [];
}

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
  const paths = receiptRatingPaths(order, me?.user);
  const driverRating = useRatingSubmit({ path: paths.captain, saved: order?.rating, reload, err });
  const shopRating = useRatingSubmit({ path: paths.shop, saved: order?.shop?.merchantRating, reload, err });
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);

  // Signed out, or the session was revoked (a 401): a Retry only loops. Offer Sign in instead.
  if (!order || !me) return renderReceiptUnavailable({ me, error, reload, c, err });

  // a receipt exists only for a completed order (the order screen links it only then): a deep link to any other order
  // opens the order itself, so a cancelled job never shows earnings
  if (order.status !== 'completed') return <Redirect href={`/order/${order.id}`} />;

  const role = me.user.role;
  const cash = receiptTotal(order); // promo discounts are paid by Wind; a shop order carries goods plus fees
  // Money truth: cash keeps its words; a digital rail states the provider's settlement, never cash to the driver.
  const payment = receiptPaymentSummary(c, role, order, money, fill, language);
  const lines = buildReceiptLines(order, { c, language, money, rtl, time, paymentLine: payment.line });
  const roleSummary = buildRoleSummaryLines({ order, role, rate: me.settings.commission, c, money });

  const next = receiptActions(order, role);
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
    await shareReceiptText(`${c.brand} · ${c.receipt}`, text, showCopied);
  }

  const handleAgain = () => {
    if (next.again?.kind === 'shop') { void orderShopAgain(); return; }
    if (next.again) router.push(next.again.href);
  };

  const ratingPending = (paths.captain !== null && driverRating.rating == null) || (paths.shop !== null && shopRating.rating == null);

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
        {roleSummary.map((row, i) => <Row key={i} style={styles.sub}>
          <Txt>{row.label}</Txt>
          <Txt variant="title" style={row.highlight ? { color: palette.olive } : undefined}>{row.value}</Txt>
        </Row>)}
      </View>
      <ReceiptTipNote />
      {renderReceiptRatings({ order, paths, captain: driverRating, shop: shopRating, c })}
    </Appear>
    {/* Web falls back from navigator.share to clipboard copy or window.print inside share(). */}
    {next.again && <Button title={next.again.kind === 'shop' ? c.shopOrderAgain : c.orderAgain} icon="refresh-outline" variant={ratingPending ? 'outline' : 'primary'} loading={busy} disabled={busy} onPress={handleAgain} />}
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
