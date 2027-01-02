// Shop delivery pieces shared by the order screen, the cart and merchant mode. Prices and codes stay left-to-right in Arabic;
// every timer is announced in words (A11Y-08) and every state names its actor (DLV-09).
import { Plate, PlateRow } from './order-plates';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useOnce } from './use-once';
import { AccessibilityInfo, Platform, Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, ApiError, apiSessionRevision } from './api';
import { serverNow } from './api-clock';
import { city, handoverExceptions, merchantRequestAllowed, hhmm, isolate, latinDigits, listSep, ltr, minorFromText, orderCode, servedCity, type Merchant, type MerchantItem, type Order, type Point, type ShopLine, aloud } from './model';
import { currentCart, replaceCart } from './shop-cart';
import { answerShopNote, canEditShopLines, canEditShopNote, draftQty, newShopEditDraft, refreshShopEditDraft, setDraftNote, setDraftQty, shopEditBody, type ShopEditDraft } from './shop-edit';
import { fetchReorder, reorderChanges } from './shop-reorder';
import { ShopDriverLoweredCard } from './shop-pricing-views';
import { refundSettlementLabel, ShopMoneyRecovery } from './shop-money-recovery';
import { useShopMoney } from './use-shop-money';
import { refundDraft } from './shop-money-command';
import { moneyDetail, validMoneyDetail, type RefundSettlementMethod } from './shop-money-rules';
import { newRequestId } from './booking';
import { recoverDriverAction } from './driver-recovery';
import { statusText } from './copy';
import { resolveBatchedConsentOutcome } from './shop-variants';
import { announce } from './announcements';
import { Button, Card, Choices, confirm, ErrorText, Field, fill, haptic, Row, Section, Txt, useCopy } from './ui';
import { useTheme } from './theme-context';
import { MoneyLine } from './wind-kit';
import PinSheet from './pin-sheet';

const WEIGHT_STEP = 250; // grams

/** Today's opening hours in words, or null when the shop keeps none (the list and the closed shop's page). */
// ponytail: the device's weekday; the pilot town and its customers share one time zone.
export function todayHours(m: Pick<Merchant, 'hours' | 'open' | 'dayOff'>, c: Record<string, string>, sep = ', ') {
  if (m.dayOff) return c.shopClosedToday;
  if (!m.hours.length) return null;
  const today = m.hours.filter(h => h.weekday === new Date().getDay());
  if (today.some(h => h.openMinute === 0 && h.closeMinute >= 1440)) return c.shopOpenAllDay; // "Today 00:00–24:00" read like a typo
  const ranges = today.map(h => ltr(`${hhmm(h.openMinute)}–${hhmm(h.closeMinute)}`)); // ltr: RTL would read the range backwards
  // An open shop with no range today is in last night's overnight range, so it never says "Closed today".
  return ranges.length ? fill(c.shopHoursToday, { h: ranges.join(sep) }) : m.open ? null : c.shopClosedToday;
}

/** "1.5 kg" or "× 2", in the reader's language. */
export function qtyLabel(qtyMilli: number, byWeight: boolean, c: Record<string, string>) {
  return byWeight ? fill(c.shopKg, { n: String(qtyMilli / 1000) }) : fill(c.shopTimes, { n: qtyMilli / 1000 });
}

/** What one of an item costs, before any option. */
export function itemPrice(item: Pick<MerchantItem, 'priceAgorot' | 'byWeight'>, c: Record<string, string>, money: (shekels: number) => string) {
  return item.byWeight ? fill(c.shopPerKg, { r: money(item.priceAgorot / 100) }) : money(item.priceAgorot / 100);
}

export function QtyControl({ item, qtyMilli, name, onChange, canIncrease = true, removable = true, locked = false }: { item: Pick<MerchantItem, 'byWeight'>; qtyMilli: number; name: string; onChange: (q: number) => void; canIncrease?: boolean; locked?: boolean; /** false before the item is in the cart: the count stops at its minimum */ removable?: boolean }) {
  const { palette } = useTheme();
  const { c, row } = useCopy();
  const step = item.byWeight ? WEIGHT_STEP : 1000, max = item.byWeight ? 50_000 : 99_000, min = item.byWeight ? 250 : 1000;
  const shown = qtyLabel(qtyMilli, item.byWeight, c);
  // Only a change is spoken: a catalogue full of counts must not read itself out as it opens.
  const spoken = useRef(shown);
  useEffect(() => {
    if (spoken.current !== shown && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(aloud(`${name}: ${shown}`));
    spoken.current = shown;
  }, [name, shown]);
  const key = (d: number, icon: 'remove' | 'add' | 'trash-outline', label: string, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={aloud(`${label} ${name}`)} disabled={locked || disabled} accessibilityState={{ disabled: locked || disabled }}
      onPress={() => { if (locked || disabled) return; haptic.tap(); onChange(qtyMilli + d < min ? 0 : Math.min(max, qtyMilli + d)); }}
      style={({ pressed }) => [{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.5 }]}>
      <Ionicons name={icon} size={20} color={locked || disabled ? palette.faint : palette.ink} />
    </Pressable>;
  // One joined control, like the strips over the map: less, how many, more.
  return <View style={{ flexDirection: row, alignItems: 'center', alignSelf: 'flex-start', borderRadius: 12, backgroundColor: palette.muted }}>
    {key(-step, removable && qtyMilli - step < min ? 'trash-outline' : 'remove', removable && qtyMilli - step < min ? c.shopRemove : c.stepperDecrease, !removable && qtyMilli - step < min)}
    <Txt variant="label" center accessibilityLabel={`${name} ${shown}`} style={{ minWidth: 36, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{shown}</Txt>
    {key(step, 'add', c.stepperIncrease, !canIncrease || qtyMilli + step > max)}
  </View>;
}

/** One swap in a question about missing items: what it was, what it becomes, the new price and how much it moves.
 *  No `toAgorot`: the replacement has no price right now. */
export function ShopSwap({ from, to, fromAgorot, toAgorot }: { from: string; to?: string; fromAgorot: number; toAgorot?: number }) {
  const { money, rtl } = useCopy();
  const moved = toAgorot === undefined ? 0 : toAgorot - fromAgorot;
  return <View style={{ flexShrink: 1, minWidth: 0 }}>
    {/* the mark leads: every name is isolated, so nothing else would give the arrow its direction */}
    <Txt>{`${rtl ? '\u200f' : '\u200e'}${isolate(from)}${to ? ` ${rtl ? '←' : '→'} ${isolate(to)}` : ''}`}</Txt>
    {toAgorot !== undefined && <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>
      {`${rtl ? '\u200f' : '\u200e'}${money(toAgorot / 100)}${moved ? ` · ${ltr(`${moved > 0 ? '+' : '−'}${money(Math.abs(moved) / 100)}`)}` : ''}`}</Txt>}
  </View>;
}

/** Remaining minutes and seconds, announced once a minute and at 60 s and 15 s (A11Y-08). */
export function useCountdown(until: number | null, label: string, expired?: string, warning?: string, refreshAt?: number) {
  const [revision] = useState(apiSessionRevision);
  const [now, setNow] = useState(serverNow);
  useLayoutEffect(() => {
    if (until === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const at = serverNow();
      setNow(at);
      if (until > at) timer = setTimeout(tick, Math.min(1000, until - at, refreshAt && refreshAt > at ? refreshAt - at : Infinity));
    };
    tick();
    return () => clearTimeout(timer);
  }, [until, refreshAt]);
  const left = until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
  useEffect(() => {
    if (!until) return;
    if (left > 0 && (left % 60 === 0 || left === 15)) {
      const time = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      announce(label.includes('{t}') ? fill(label, { t: time }) : [label + ' ' + time, warning].filter(Boolean).join('. '), { revision });
    } else if (left === 0 && expired) announce(expired, { revision });
  }, [left, until, label, expired, warning, revision]);
  return { now, left, text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` };
}

export const shopAcceptDeadline = (order: Order | undefined) =>
  order?.status === 'requested' && order.shop && !order.shop.state ? order.shop.acceptDeadline : null;

/** Inbox and detail use the same warning for the visible deadline and live announcement. */
export function useMerchantAcceptClock(until: number | null, refreshAt?: number) {
  const { c } = useCopy();
  const warning = c.merchantAcceptTimeout;
  const clock = useCountdown(until, c.merchantAcceptLeft, c.shopAcceptExpired, warning, refreshAt);
  return { ...clock, warning };
}

export function shopAcceptable(order: Order, now: number) {
  const deadline = shopAcceptDeadline(order);
  return deadline !== null && Math.min(deadline, order.shop?.shopAcceptUntil ?? Infinity) > now;
}

export function shopExtensionLabel(c: Record<string, string>, minutes?: number) {
  return minutes === undefined ? c.shopAddTime : fill(c.shopAddMinutes, { n: ltr(String(minutes)) });
}

const lineName = (l: Pick<ShopLine, 'nameAr' | 'nameEn'>, language: string) => language === 'ar' ? l.nameAr : l.nameEn;

/** The basket with each line's price, estimate or final, and the money lines (DLV-03): goods, delivery fee, service fee, cash at the door. */
export function ShopLines({ order, totalsOnly = false, itemsOnly = false }: { order: Order; totalsOnly?: boolean; itemsOnly?: boolean }) {
  const { palette } = useTheme();
  const { c, language, money, rtl } = useCopy();
  const s = order.shop!;
  return <>
    {!totalsOnly && s.lines.filter(l => !l.removed).map(l => <Row key={l.id} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
      <Txt style={{ flex: 1 }}>{`${rtl ? '\u200f' : '\u200e'}${isolate(lineName(l, language))} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`}{l.substituteFor ? ` · ${c.shopSubstitute}` : ''}</Txt>
      <Txt style={{ writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{`${money((l.finalAgorot ?? l.estimateAgorot) / 100)}${l.byWeight && l.finalAgorot == null ? ` ${c.shopEstimateShort}` : ''}`}</Txt>
    </Row>)}
    {!totalsOnly && s.lines.some(l => l.removed && !s.lines.some(x => x.substituteFor === l.id)) &&
      <Txt variant="caption" style={{ marginTop: 4 }}>{fill(c.shopRemovedLines, { items: s.lines.filter(l => l.removed && !s.lines.some(x => x.substituteFor === l.id)).map(l => isolate(lineName(l, language))).join(listSep(language)) })}</Txt>}
    {!itemsOnly && <View style={{ borderTopWidth: totalsOnly ? 0 : 1, borderTopColor: palette.hair, marginTop: 8, paddingTop: totalsOnly ? 0 : 8, gap: 4 }}>
      <MoneyLine label={c.shopGoods} value={money(s.goodsAgorot / 100)} />
      <MoneyLine label={c.shopDeliveryFeeLine} value={money(s.deliveryFeeAgorot / 100)}
        strikeValue={s.originalDeliveryFeeAgorot != null && s.originalDeliveryFeeAgorot > s.deliveryFeeAgorot ? money(s.originalDeliveryFeeAgorot / 100) : undefined} />
      {s.serviceFeeAgorot > 0 && <MoneyLine label={c.shopServiceFee} value={money(s.serviceFeeAgorot / 100)} />}
      <MoneyLine label={c.shopCashAtDoor} value={money(['returned', 'cancelled'].includes(order.status) ? 0 : s.cashAgorot / 100)} strong />
      {s.state !== 'handed_over' && !['completed', 'cancelled', 'returned'].includes(order.status) && (!totalsOnly || s.lines.some(l => !l.removed && l.byWeight)) && <Txt variant="caption">{fill(c.shopAgreedLimit, { r: money(s.goodsCapAgorot / 100) })}</Txt>}
    </View>}
  </>;
}

/** "Order again" (DLV-18) from the order screen and the receipt: rebuild the basket from today's items, ask before replacing another
 *  shop's cart, then open the cart with what changed. It never places by itself. Failures go to `fail`. */
export async function reorderShop(order: Pick<Order, 'id' | 'customerId'>, t: { c: Record<string, string>; language: string; money: (shekels: number) => string; err: (e: unknown) => string },
  fail: (message: string) => void) {
  const { c } = t;
  try {
    const result = await fetchReorder(order.id, api);
    if (result.kind === 'choose_fresh') {
      confirm(c.shopReorderChooseFresh, () => router.push({ pathname: '/shop/[id]', params: { id: String(result.merchantId) } }), c.shopBrowse, c.cancel);
      return;
    }
    const { again, cart } = result;
    const changes = reorderChanges(again, t.language, c.shopNowUnavailable, t.money, group => fill(c.shopChoose, { group }));
    if (!cart.lines.length) { fail(changes ? c.shopNoItems + '\n' + changes : c.shopNoItems); return; }
    const openCart = () => {
      if (!replaceCart(cart)) { fail(t.err(new ApiError('invalid_response', 502))); return; }
      router.push({ pathname: '/shop/cart', params: changes ? { changes } : {} });
    };
    const existing = await currentCart(order.customerId ?? undefined);
    if (existing) confirm(fill(c.shopReplaceCart, { shop: isolate(existing.merchantName) }), openCart, c.shopClearYes, c.cancel);
    else openCart();
  } catch (e) { fail(t.err(e)); }
}

/** Customer decision and basket on the order detail. */
export function ShopCustomerPanel({ order, onReload }: { order: Order; onReload: () => Promise<unknown> }) {
  const { palette } = useTheme();
  const { c, language, money, err } = useCopy();
  const s = order.shop!;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [dismissedLowered, setDismissedLowered] = useState<string | null>(null);
  const loweredKey = order.status !== 'returned' && order.status !== 'cancelled' && s.originalDeliveryFeeAgorot != null && s.originalDeliveryFeeAgorot > s.deliveryFeeAgorot
    ? `${order.id}:${s.deliveryFeeAgorot}` : null;
  const consent = useCountdown(s.change?.expiresAt ?? null, c.shopConsentTimer, c.shopConsentExpired);
  const once = useOnce();
  const onceAgain = useOnce(); // its own guard: reordering never waited on the other shop actions
  function act(key: string, path: string, body: object = {}) {
    if (busy) return;
    return once(async () => {
      setBusy(key); setError('');
      // The reply is only a receipt: a late one must not put an older order over what the edit form just saved.
      try { await api<Order>(path, body); haptic.success(); await onReload(); }
      catch (e) { setError(err(e)); }
      finally { setBusy(''); }
    });
  }
  function again() { return onceAgain(rebuildCart); }
  async function rebuildCart() {
    setBusy('again'); setError('');
    try { await reorderShop(order, { c, language, money, err }, setError); }
    finally { setBusy(''); }
  }
  // After a failed delivery (DLV-20) the order status says where the goods are, not the last shop step.
  const step = order.status === 'cancelled' ? (s.cancelReason ? c[`shopCancel_${s.cancelReason}`] : c.cancelled)
    : order.status === 'on_hold' || order.status === 'returning' || order.status === 'returned' ? statusText(c, order)
    : !s.state ? c.shop_requested : order.status === 'completed' ? c.completed : c[`shop_${s.state}`];
  const change = s.change;
  const batchItems = change?.batchItems && change.batchItems.length ? change.batchItems : null;
  // The answers belong to one question: a newer question starts empty.
  const [answers, setAnswers] = useState<{ changeId?: number; lines: Record<string, 'approve' | 'decline'> }>({ lines: {} });
  const lineDecisions = answers.changeId === change?.id ? answers.lines : {};
  const decisionsReady = !!batchItems && batchItems.every(item => !!lineDecisions[String(item.lineId)]);
  const batchPreview = batchItems && change
    ? resolveBatchedConsentOutcome({ currentGoodsAgorot: s.goodsAgorot, feesAgorot: 0, ceilingAgorot: Number.MAX_SAFE_INTEGER, minimumAgorot: change.minimumAgorot ?? 0, items: batchItems, decisions: lineDecisions })
    : null;
  // Until every item is answered there is no total to promise.
  const goodsAfter = !change ? null : !batchItems ? change.goodsAfterAgorot : batchPreview?.ok ? batchPreview.goodsAfterAgorot : null;
  // Declining may leave less than the shop's minimum, which ends the order; approving everything keeps it, unless nothing is left (DLV-06).
  const ends = (goods: number) => goods === 0 || goods < (change?.minimumAgorot ?? 0);
  const batchDecision = batchItems && decisionsReady
    ? (batchItems.every(item => lineDecisions[String(item.lineId)] === 'approve') ? 'approve'
      : batchItems.every(item => lineDecisions[String(item.lineId)] === 'decline') ? 'decline' : 'partial') as 'approve' | 'decline' | 'partial'
    : null;
  const answerEnds = !batchItems || batchDecision === 'approve' ? goodsAfter === 0 : !!batchPreview?.ok && batchPreview.belowMinimum;
  const consentPath = `/orders/${order.id}/shop/consent`;
  const lateHint = consent.left === 0 ? c.shopConsentExpired : undefined; // shown above the answers, spoken on each one
  return <>
    {loweredKey && dismissedLowered !== loweredKey && <ShopDriverLoweredCard order={order} onDismiss={() => setDismissedLowered(loweredKey)} />}
    {change && <Card tone="warn" style={{ gap: 12, marginBottom: 20 }}>
      <Txt variant="h2" header>{c.shopConsentTitle}</Txt>
      {batchItems ? batchItems.map(item => {
        const fromName = language === 'ar' ? item.fromNameAr ?? item.nameAr : item.fromNameEn ?? item.nameEn;
        const replacement = language === 'ar' ? item.nameAr : item.nameEn;
        return <View key={item.lineId} style={{ gap: 4 }}>
          <ShopSwap from={fromName} to={item.kind === 'substitution' ? replacement : undefined} fromAgorot={item.fromAgorot} toAgorot={item.toAgorot} />
          <Choices label={fromName} value={(lineDecisions[String(item.lineId)] ?? '') as 'approve' | 'decline'} onChange={decision => setAnswers(prev => ({ changeId: change?.id, lines: { ...(prev.changeId === change?.id ? prev.lines : {}), [item.lineId]: decision as 'approve' | 'decline' } }))}
            disabled={consent.left === 0 || !!busy} items={[{ key: 'approve', label: c.shopApprove }, { key: 'decline', label: c.shopConsentWithout }]} />
        </View>;
      }) : change.kind === 'substitution' && change.fromNameAr && change.fromNameEn
        ? <ShopSwap from={language === 'ar' ? change.fromNameAr : change.fromNameEn} to={lineName(change, language)} fromAgorot={change.fromAgorot} toAgorot={change.toAgorot} />
        : <Txt>{change.kind === 'weight'
          ? fill(c.shopConsentWeight, { item: isolate(lineName(change, language)), from: money(change.fromAgorot / 100), to: money(change.toAgorot / 100) })
          : fill(c.shopConsentSub, { item: isolate(lineName(change, language)), to: money(change.toAgorot / 100) })}</Txt>}
      <View accessibilityLiveRegion="polite" style={{ gap: 12 }}>
        {goodsAfter !== null && <>
          <View>
            <Txt variant="caption">{c.shopCashAtDoor}</Txt>
            <Txt variant="display" style={{ fontVariant: ['tabular-nums'], writingDirection: 'ltr' }}>{money((goodsAfter + s.deliveryFeeAgorot + s.serviceFeeAgorot) / 100)}</Txt>
          </View>
          {answerEnds ? <Txt variant="label">{c.shopConsentCancels}</Txt>
            : <Txt variant="caption">{fill(c.shopWas, { r: money(s.cashAgorot / 100) })}</Txt>}
        </>}
      </View>
      <View style={{ borderTopWidth: 1, borderTopColor: palette.line, paddingTop: 8 }}>
        <Txt variant="caption">{lateHint ?? fill(c.shopConsentTimer, { t: ltr(consent.text) })}</Txt>
        <Row style={{ flexWrap: 'wrap', marginTop: 8 }}>
          {!change.extended && consent.left > 0 && <Button title={shopExtensionLabel(c, change.extensionMinutes)} variant="ghost" loading={busy === 'extend'} disabled={!!busy}
            onPress={() => act('extend', consentPath, { changeId: change.id, extend: true })} />}
          {!batchItems && <Button title={c.shopDecline} variant="outline" loading={busy === 'decline'} disabled={consent.left === 0 || !!busy} hint={lateHint}
            onPress={() => {
              const decline = () => act('decline', consentPath, { changeId: change.id, decision: 'decline' });
              if (ends(s.goodsAgorot - change.fromAgorot)) confirm(c.shopConsentCancels, decline, c.shopDecline, c.cancel);
              else void decline();
            }} />}
        </Row>
      </View>
      <ErrorText>{error}</ErrorText>
      {batchItems
        ? <Button title={c.shopConsentSend} loading={busy === 'batch-consent'} disabled={consent.left === 0 || !!busy || !decisionsReady} hint={lateHint}
          reason={consent.left > 0 && !decisionsReady ? fill(c.shopChoose, { group: `${c.shopApprove} / ${c.shopConsentWithout}` }) : undefined}
          onPress={() => batchDecision && act('batch-consent', consentPath, { changeId: change.id, decision: batchDecision, ...(batchDecision === 'partial' && { lineDecisions }) })} />
        : <Button title={c.shopApprove} loading={busy === 'approve'} disabled={consent.left === 0 || !!busy} hint={lateHint}
          onPress={() => act('approve', consentPath, { changeId: change.id, decision: 'approve' })} />}
    </Card>}
    <View style={{ marginBottom: 20 }}>
      <Section title={isolate(s.merchantName)} />
      {step !== statusText(c, order) && <Txt variant="label" style={{ marginBottom: 6 }}>{step}</Txt>}
      {!s.state && order.status === 'requested' && <AcceptClock until={s.acceptDeadline} />}
      <Plate><PlateRow style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}><ShopLines order={order} itemsOnly={!!change} /></PlateRow></Plate>
      {!s.state && order.status === 'requested' && <ShopDropoffEditor order={order} onReload={onReload} />}
      {(canEditShopNote(order) || canEditShopLines(order)) && <ShopEditor key={`${order.id}:${apiSessionRevision()}`} order={order} onReload={onReload} />}
      {s.review === 'open' && <Card tone="warn"><Txt variant="label">{c.shopReviewing}</Txt>{!!order.dispute?.reason && <Txt variant="caption" style={{ marginTop: 4 }}>{order.dispute.reason}</Txt>}</Card>}
      {s.refundAgorot > 0 && <Card tone="olive"><Txt variant="label">{fill(c.shopRefundRecorded, { r: money(s.refundAgorot / 100) })}</Txt></Card>}
      {s.canCancel && <Button title={c.cancelOrder} variant="danger" loading={busy === 'cancel'}
        onPress={() => confirm(c.shopCancelFree, () => act('cancel', `/orders/${order.id}/cancel`), c.cancelOrder, c.keepOrder)} />}
      {!s.canCancel && s.state === 'accepted' && <Txt variant="caption" style={{ marginTop: 6 }}>{c.shopCancelSupport}</Txt>}
      {order.status === 'completed' && s.merchantRating == null && <View style={{ marginTop: 8 }}>
        <Txt variant="label">{fill(c.shopRateMerchant, { shop: isolate(s.merchantName) })}</Txt>
        <Row style={{ marginTop: 4 }}>{[1, 2, 3, 4, 5].map(n => <Pressable key={n} accessibilityRole="button" accessibilityLabel={aloud(fill(c.shopStars, { n }))}
          onPress={() => act('rate', `/orders/${order.id}/shop/rate`, { rating: n })} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="star-outline" size={24} color={palette.forest} /></Pressable>)}</Row>
      </View>}
      {['completed', 'cancelled', 'returned'].includes(order.status) && <Button title={c.shopOrderAgain} variant="soft" icon="refresh" loading={busy === 'again'} onPress={again} />}
      {!change && <ErrorText>{error}</ErrorText>}
    </View>
  </>;
}

function ShopDropoffEditor({ order, onReload }: { order: Order; onReload: () => Promise<unknown> }) {
  const { c, err, language } = useCopy();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState<Point | null>(order.dropoffPoint ?? null);
  const [note, setNote] = useState(order.dropoffNote ?? '');
  const [pinOpen, setPinOpen] = useState(false);
  const expected = useRef<{ city: Order['dropoffCity']; point: Point | null }>({ city: order.dropoffCity, point: order.dropoffPoint ?? null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (order.status !== 'requested' || order.shop?.state) return null;
  const start = () => {
    expected.current = { city: order.dropoffCity, point: order.dropoffPoint ?? null };
    setPin(order.dropoffPoint ?? null); setNote(order.dropoffNote ?? ''); setError(''); setOpen(true);
  };
  const save = async () => {
    if (!pin || !note.trim() || busy) return;
    setBusy(true); setError('');
    try {
      await api<Order>(`/orders/${order.id}/shop/edit`, {
        dropoff: { city: order.dropoffCity, point: pin },
        expectedDropoff: { city: expected.current.city, point: expected.current.point },
        dropoffNote: note.trim(),
      });
      setOpen(false); await onReload();
    } catch (e) { setError(e instanceof ApiError && e.message === 'edit_closed' ? c.shopEditClosed : err(e)); }
    finally { setBusy(false); }
  };
  return <View style={{ marginTop: 8 }}>
    {!open && <Button title={c.shopEditAddress} variant="ghost" icon="location-outline" disabled={busy} onPress={start} />}
    {open && <View style={{ gap: 8 }}>
      <Field label={c.shopLandmark} value={note} onChangeText={setNote} maxLength={200} disabled={busy} />
      <Button title={pin ? c.shopPinChange : c.shopPinSet} variant="outline" icon="location-outline" disabled={busy}
        onPress={() => setPinOpen(true)} />
      <Button title={c.save} icon="checkmark" loading={busy} disabled={busy || !pin || !note.trim()} onPress={() => void save()} />
      <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => setOpen(false)} />
      <ErrorText>{error}</ErrorText>
      {pinOpen && <PinSheet title={c.shopEditAddress} start={pin ?? city(order.dropoffCity)} onClose={() => setPinOpen(false)}
        pointIssue={next => servedCity(next) === order.dropoffCity ? undefined : fill(c.shopSameTown, { town: city(order.dropoffCity)[language] })}
        onConfirm={next => { setPin(next); setPinOpen(false); }} />}
    </View>}
  </View>;
}

/** DLV-11: the customer's own changes: the drop-off note until the captain collects, the basket until the shop accepts. */
function ShopEditor({ order, onReload }: { order: Order; onReload: () => Promise<unknown> }) {
  const { c, language, err } = useCopy();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ShopEditDraft>(() => newShopEditDraft(order));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviewNote, setReviewNote] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [session] = useState(apiSessionRevision);
  // The keyed editor owns only this order/account. A focus visit owns reads, not the outstanding write.
  // Keep the accepted draft and single flight in memory across a retained-screen blur, never across unmount.
  type Attempt = { outcome: 'sending' | 'saved' | 'failed'; message?: string; review?: boolean; acknowledged?: boolean };
  const flight = useRef<Attempt | null>(null), visit = useRef<{ active: boolean } | null>(null);
  const draftRef = useRef(draft);
  const [formEpoch, setFormEpoch] = useState(0);
  const eventEpoch = useRef(0);
  const nextEpoch = () => { eventEpoch.current++; setFormEpoch(eventEpoch.current); };
  const setInput = (value: ShopEditDraft) => { draftRef.current = value; setDraft(value); };
  const settle = useCallback(async (token: { active: boolean }, attempt: Attempt) => {
    const active = () => token.active && visit.current === token && flight.current === attempt && apiSessionRevision() === session;
    if (!active() || attempt.outcome === 'sending') return;
    if (attempt.outcome === 'saved') {
      // The POST is a receipt, not a full-detail snapshot. Never publish its order.
      if (!attempt.acknowledged) { attempt.acknowledged = true; haptic.success(); }
      setOpen(false); setReviewNote(false); setReadFailed(false); setError('');
    } else {
      // Refused or uncertain: keep the typed note, and the quantities while their basket revision is still current.
      setError(attempt.message ?? ''); setReviewNote(reviewing => reviewing || !!attempt.review); // a note once compared stays compared
    }
    // An older visit's read may finish late: useApi owns publication and its generation fence.
    // A new visit may refresh again, but no second POST may start until the single flight is reconciled.
    const failure = await onReload().catch(() => 'network');
    if (!active()) return;
    // A failed detail read is not evidence that the edit did or did not apply. Retry the read, not the write.
    setReadFailed(attempt.outcome === 'failed' && typeof failure === 'string');
    flight.current = null; setBusy(false);
  }, [onReload, session]);
  useFocusEffect(useCallback(() => {
    const token = { active: true }; visit.current = token;
    const pending = flight.current;
    // Let the owning page's focus effect start its ordinary read first; our explicit reload then owns the newer generation.
    if (pending && pending.outcome !== 'sending') void Promise.resolve().then(() => settle(token, pending));
    return () => { token.active = false; };
  }, [settle]));
  const lines = canEditShopLines(order);
  // A newer basket invalidates quantity edits; the separately typed note stays.
  const current = open && !busy ? refreshShopEditDraft(order, draft) : draft;
  if (current !== draft) setDraft(current);
  useLayoutEffect(() => { draftRef.current = current; }, [current]);
  // On a conscious retry the expected note is exactly the one visible alongside the draft.
  const preview = shopEditBody(order, reviewNote ? answerShopNote(order, current) : current);
  const canAct = () => !!visit.current?.active && apiSessionRevision() === session && !flight.current && eventEpoch.current === formEpoch;
  const close = () => { if (!canAct()) return; nextEpoch(); setOpen(false); setError(''); setReviewNote(false); setReadFailed(false); setInput(newShopEditDraft(order)); };
  if (!open) return <Button title={lines ? c.shopEditOrder : c.shopEditNote} variant="ghost" icon="create-outline" disabled={busy} onPress={() => {
    if (!canAct()) return; nextEpoch(); setInput(newShopEditDraft(order)); setReviewNote(false); setReadFailed(false); setError(''); setOpen(true);
  }} />;
  async function save() {
    if (!canAct() || readFailed) return;
    // Capture input accepted before Save even when React has not rendered the last native change yet.
    const latest = refreshShopEditDraft(order, draftRef.current);
    const body = shopEditBody(order, reviewNote ? answerShopNote(order, latest) : latest);
    if (!body) return;
    const attempt: Attempt = { outcome: 'sending' };
    flight.current = attempt; nextEpoch(); setInput(latest); setBusy(true); setError('');
    try {
      await api<Order>(`/orders/${order.id}/shop/edit`, body);
      attempt.outcome = 'saved';
    } catch (e) {
      attempt.outcome = 'failed'; attempt.message = err(e);
      // A definitive conflict needs a visible saved-note comparison; a lost/uncertain receipt may
      // already have applied, so compare that too. Neither outcome automatically resubmits.
      attempt.review = !(e instanceof ApiError) || e.status == null || e.status >= 500 || e.message === 'order_changed';
    }
    const token = visit.current;
    if (token?.active && flight.current === attempt && apiSessionRevision() === session) await settle(token, attempt);
    // If blurred, keep the completed outcome for the next focus. Cleanup of an old visit must not erase it.
  }
  function retryRead() {
    if (!canAct() || !readFailed) return;
    const token = visit.current!;
    const attempt: Attempt = { outcome: 'failed', message: error, review: reviewNote };
    flight.current = attempt; nextEpoch(); setBusy(true);
    void settle(token, attempt);
  }
  return <View style={{ marginTop: 8 }}>
    {lines && order.shop!.lines.filter(l => !l.removed).map(l => {
      const name = lineName(l, language);
      return <Row key={l.id} style={{ flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: 4 }}>
        <Txt variant="title" style={{ flex: 1, minWidth: 112 }}>{isolate(name)}</Txt>
        <QtyControl item={l} qtyMilli={draftQty(order, draft, l.id)} name={name} locked={busy} onChange={q => { if (canAct() && draftRef.current.basketRevision === order.shop?.basketRevision) setInput(setDraftQty(order, draftRef.current, l.id, q)); }} />
      </Row>;
    })}
    {reviewNote && <View accessibilityLiveRegion="polite"><Txt variant="caption">{c.saved} · {c.shopLandmark}: {isolate(order.dropoffNote ?? '')}</Txt></View>}
    <Field label={c.shopLandmark} value={draft.note} disabled={busy} onChangeText={note => { if (canAct()) setInput(setDraftNote(draftRef.current, note)); }} maxLength={200} />
    {busy && <Txt variant="caption">{c.wait_busy}</Txt>}
    <ErrorText>{error}</ErrorText>
    {readFailed && <Button title={c.retry} icon="refresh" variant="outline" disabled={busy} onPress={retryRead} />}
    <Button title={c.save} icon="checkmark" loading={busy} disabled={busy || readFailed || !preview} onPress={save} />
    <Button title={c.cancel} variant="ghost" disabled={busy} onPress={close} />
  </View>;
}

function AcceptClock({ until }: { until: number }) {
  const { c } = useCopy();
  const t = useCountdown(until, c.shopAcceptLeft, c.shopAcceptExpired, c.merchantAcceptTimeout);
  return <Txt variant="caption">{t.left === 0 ? c.shopAcceptExpired : `${fill(c.shopAcceptTimer, { t: ltr(t.text) })}. ${c.merchantAcceptTimeout}`}</Txt>;
}

function ShopPickupCall({ order }: { order: Order }) {
  const { c, openLink } = useCopy();
  const phone = order.pickupContact;
  if (!phone || phone === order.contact) return null;
  return <Button title={`${c.call} · ${isolate(order.shop!.merchantName)}`} icon="call-outline" variant="outline" onPress={() => openLink(`tel:${phone}`)} />;
}

function ShopHandoverWait({ order }: { order: Order }) {
  const { c } = useCopy();
  const problem = order.shop!.handoverException;
  return <Card tone="muted">
    <Txt>{problem ? fill(c.shopWaitFix, { problem: c[`handover_${problem}`] }) : c.shopWaitReady}</Txt>
    <ShopPickupCall order={order} />
  </Card>;
}

/** The captain at the shop (DLV-13): check the packages and bags, then enter the shop's code, or report what is wrong. */
export function ShopHandover({ order, onChange, onReload }: { order: Order; onChange: (o: Order) => void; onReload: () => Promise<unknown> }) {
  const { c, language, err } = useCopy();
  const s = order.shop!;
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<(typeof handoverExceptions)[number] | ''>('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reporting, setReporting] = useState(false);
  // One request id per distinct attempt: a lost acknowledgement replays it instead of applying the handover twice.
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const once = useOnce();
  function send(check: { result: 'ok' } | { result: 'exception'; exception: (typeof handoverExceptions)[number] }) {
    if (busy) return;
    return once(() => submit(check));
  }
  async function submit(check: { result: 'ok' } | { result: 'exception'; exception: (typeof handoverExceptions)[number] }) {
    setBusy(check.result); setError('');
    try {
      const input = { check, ...(check.result === 'ok' && { code: latinDigits(code) }),
        ...(s.readySnapshotId !== undefined && { expectedReadySnapshotId: s.readySnapshotId }) };
      if (order.recovery && order.driverId && s.readySnapshotId !== undefined) {
        const revision = apiSessionRevision();
        const result = await recoverDriverAction(order.driverId, order, 'shop/handover', input, () => apiSessionRevision() === revision);
        if (result.state === 'other_order') throw new ApiError('driver_command_other_order', 409);
        if (result.state === 'other_settled') throw new ApiError(result.notice, 409);
        if (result.state === 'previous') throw new ApiError('driver_command_previous', 409);
        if (result.state === 'conflict') throw new ApiError('order_changed', 409);
        if (result.state === 'rejected') throw new ApiError(result.error ?? 'server_error', result.httpStatus ?? 400);
        if (result.state !== 'applied') throw new ApiError('driver_command_pending', 409);
        if ('order' in result && result.order) onChange(result.order); else await onReload();
      } else {
        const key = JSON.stringify([order.id, order.assignedAt, order.proofVersion, input]);
        if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
        onChange(await api<Order>(`/orders/${order.id}/shop/handover`, { expectedStatus: 'at_pickup', requestId: attempt.current.id,
          expectedProofVersion: order.proofVersion ?? null,
          ...(s.readySnapshotId !== undefined && { expectedAssignedAt: order.assignedAt ?? null }), ...input }));
      }
      attempt.current = null;
      haptic.success();
    } catch (e) { setError(err(e)); if (e instanceof ApiError && e.status === 409) await onReload(); }
    finally { setBusy(''); }
  }
  if (s.state !== 'ready') return <ShopHandoverWait order={order} />;
  const packages = s.packages ?? [];
  return <Card>
    <Section title={c.shopCollectTitle} />
    <Txt>{fill(c.shopPackages, { n: packages.length, sealed: packages.filter(p => p.sealed).length })}</Txt>
    {packages.filter(p => !p.sealed).map(p => <Txt key={p.no} variant="caption" style={{ marginTop: 2 }}>{fill(c.shopOpenBag, { n: p.no,
      items: s.lines.filter(l => p.lineIds.includes(l.id)).map(l => `${isolate(lineName(l, language))} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`).join(listSep(language)) })}</Txt>)}
    <Field label={c.shopPickupCode} value={code} onChangeText={t => { setCode(latinDigits(t).replace(/\D/g, '').slice(0, 4)); setError(''); }}
      keyboardType="number-pad" maxLength={4} error={!reporting ? error || undefined : undefined} />
    <Button title={c.shopCollected} icon="checkmark" loading={busy === 'ok'} disabled={code.length !== 4} reason={code.length !== 4 ? c.shopCodeNeeded : undefined}
      onPress={() => send({ result: 'ok' })} />
    <ShopPickupCall order={order} />
    {reporting ? <>
      <Choices label={c.shopProblem} value={problem} onChange={setProblem} items={handoverExceptions.map(k => ({ key: k, label: c[`handover_${k}`] }))} />
      <Button title={c.shopReportProblem} variant="outline" loading={busy === 'exception'} disabled={!problem} hint={problem ? undefined : c.shopProblem} onPress={() => { if (problem) send({ result: 'exception', exception: problem }); }} />
      <Button title={c.cancel} variant="ghost" disabled={!!busy} onPress={() => { setReporting(false); setError(''); }} />
    </> : <Button title={c.shopReportProblem} variant="ghost" onPress={() => { setReporting(true); setError(''); }} />}
    <ErrorText>{reporting ? error : ''}</ErrorText>
  </Card>;
}

/** Sealed packages are recorded intact or broken at each delivery attempt, before the code (DLV-14). */
export function SealToggles({ order, value, onChange }: { order: Order; value: Record<number, boolean>; onChange: (v: Record<number, boolean>) => void }) {
  const { c } = useCopy();
  const sealed = (order.shop?.packages ?? []).filter(p => p.sealed);
  if (!sealed.length) return null;
  return <View style={{ marginVertical: 8 }}>
    <Txt variant="label">{c.shopSealsTitle}</Txt>
    {sealed.map(p => <View key={p.no} style={{ marginTop: 6 }}>
      <Choices label={fill(c.shopSealOf, { n: p.no })} value={(value[p.no] === undefined ? '' : value[p.no] ? 'intact' : 'broken') as 'intact'}
        onChange={k => onChange({ ...value, [p.no]: k === 'intact' })} items={[{ key: 'intact', label: fill(c.shopSealIntact, { n: p.no }) }, { key: 'broken', label: fill(c.shopSealBroken, { n: p.no }) }]} />
    </View>)}
  </View>;
}
export const sealsBody = (order: Order, value: Record<number, boolean>) =>
  (order.shop?.packages ?? []).filter(p => p.sealed).map(p => ({ no: p.no, intact: value[p.no] === true }));
/** Every sealed package has been marked intact or broken by the captain. */
export const sealsReady = (order: Order, value: Record<number, boolean>) => (order.shop?.packages ?? []).filter(p => p.sealed).every(p => typeof value[p.no] === 'boolean');

type ShopFault = 'merchant' | 'wind' | 'none';

function ShopFaultFields({ order, busy, waits, hidden, onRecord }: {
  order: Order; busy: string; waits?: string; hidden?: boolean; onRecord: (fault: ShopFault) => void;
}) {
  const { c, rtl } = useCopy();
  const [fault, setFault] = useState<ShopFault | ''>('');
  const recorded = order.shop!.fault;
  if (hidden) return null;
  if (recorded) return <Txt variant="label">{fill(c.adminShopFaultIs, { f: c[`adminFault_${recorded}`] })}</Txt>;
  const blocked = waits ?? (fault ? undefined : c.adminShopFault);
  function record() {
    if (blocked || !fault) return;
    const code = ltr(orderCode(order.id)), qm = rtl ? '\u061F' : '?';
    return confirm(`${c.adminShopRecordFault}: ${c[`adminFault_${fault}`]} · ${code}${qm}`, () => onRecord(fault), c.adminShopRecordFault, c.cancel);
  }
  return <>
    <Txt variant="label">{c.adminShopFault}</Txt>
    <Choices disabled={!!busy} label={c.adminShopFault} value={fault} onChange={setFault} items={(['merchant', 'wind', 'none'] as const).map(k => ({ key: k, label: c[`adminFault_${k}`] }))} />
    <Button title={c.adminShopRecordFault} size="sm" disabled={!!blocked} hint={blocked} loading={busy === 'fault'} onPress={record} />
  </>;
}

/** Support's shop actions on one order (DLV-13, DLV-22, DLV-23, DLV-25): a typed cancel with a note, the fault result,
 * unsellable credit, a refund, and the audited pickup-code reset. The server enforces when each is allowed. */
export function ShopAdminPanel({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const { c, language, rtl, err } = useCopy();
  const s = order.shop!;
  const [cancel, setCancel] = useState<CancelSelection>();
  const [note, setNote] = useState('');
  const [line, setLine] = useState<string>(String(s.lines.find(l => !l.removed)?.id ?? ''));
  const refundable = s.fault && s.fault !== 'none' && order.status === 'completed';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const once = useOnce();
  function act(key: string, path: string, body: object) {
    if (busy) return;
    return once(async () => {
      setBusy(key); setError('');
      try { onChange(await api<Order>(path, body)); setNote(''); }
      catch (e) { setError(err(e)); }
      finally { setBusy(''); }
    });
  }
  const noteOk = note.trim().length >= 5;
  // The field label states the minimum. Disabled actions expose it where it applies.
  const noteNeeded = noteOk ? undefined : c.adminNoteNeeded;
  const waits = busy ? c.wait_busy : noteNeeded;
  const code = ltr(orderCode(order.id)), qm = rtl ? '\u061F' : '?';
  const chosen = s.lines.find(l => String(l.id) === line);
  const chosenName = chosen ? isolate(lineName(chosen, language)) : '';
  const cancels = shopCancelChoices(order);
  const cancelReason = selectedShopCancel(order, cancel, cancels);
  const before = ['requested', 'searching', 'assigned', 'at_pickup'].includes(order.status) && s.state !== 'handed_over';
  const after = ['returned', 'cancelled', 'completed', 'on_hold'].includes(order.status);
  return <Card>
    <Section title={c.adminShopActions} />
    <Txt variant="caption">{`${c.shopPickupCode}: ${s.pickupCode ?? '—'}`}</Txt>
    {before && <ShopCancellationRequest order={order} />}
    {!refundable && <Field disabled={!!busy} label={c.adminNote} value={note} onChangeText={setNote} multiline maxLength={500} />}
    {before && <>
      <Txt variant="label">{c.adminShopCancelWhy}</Txt>
      <Choices columns={2} label={c.adminShopCancelWhy} value={cancelReason ?? ''} disabled={!!busy}
        onChange={reason => setCancel({ orderId: order.id, reason, exceptionAt: s.handoverExceptionAt })}
        items={cancels.map(k => ({ key: k, label: c[`adminCancel_${k}`] }))} />
      <Button title={c.adminShopCancel} variant="danger" size="sm" disabled={!!busy || !noteOk || !cancelReason}
        reason={busy ? c.wait_busy : !cancelReason ? c.adminShopCancelWhy : noteNeeded} loading={busy === 'cancel'}
        onPress={() => cancelReason && confirm(`${c.adminShopCancel}: ${code} · ${c[`adminCancel_${cancelReason}`]}${qm}`, () => act('cancel', `/admin/orders/${order.id}/shop/cancel`, {
          ...(cancelReason === 'handover_exception_unresolved'
            ? { action: 'cancel_handover_exception', exceptionAt: cancel?.exceptionAt } : { reason: cancelReason }), note: note.trim(),
        }), c.adminShopCancel, c.cancel)} />
      <Button title={c.adminShopResetPickup} variant="outline" size="sm" disabled={!!busy || !noteOk} hint={waits} loading={busy === 'reset'}
        onPress={() => confirm(`${c.adminShopResetPickup}: ${code}${qm}`, () => act('reset', `/admin/orders/${order.id}/shop/reset-pickup`, { reason: note.trim() }), c.adminShopResetPickup, c.cancel)} />
      {/* DLV-13: past the shop's minutes, support removes the line at fault (DLV-06 re-runs) or cancels above. */}
      {s.handoverOverdue && <>
        <Txt variant="label">{c.adminShopHandoverOverdue}</Txt>
        <Choices disabled={!!busy} label={c.adminShopRemoveLine} value={line} onChange={setLine} items={s.lines.filter(l => !l.removed).map(l => ({ key: String(l.id), label: lineName(l, language) }))} />
        <Button title={c.adminShopRemoveLine} size="sm" variant="outline" disabled={!!busy || !line || !noteOk} hint={waits} loading={busy === 'remove'}
          onPress={() => confirm(`${c.adminShopRemoveLine}: ${chosenName} · ${code}${qm}`, () => act('remove', `/admin/orders/${order.id}/shop/lines/${line}/remove`, { exceptionAt: s.handoverExceptionAt, note: note.trim() }), c.adminShopRemoveLine, c.cancel)} />
      </>}
    </>}
    {after && <>
      <ShopFaultFields key={order.id} order={order} busy={busy} waits={waits} hidden={!!refundable}
        onRecord={result => act('fault', `/admin/orders/${order.id}/shop/fault`, { result, note: note.trim() })} />
      {s.fault && s.fault !== 'merchant' && order.status !== 'completed' && <>
        <Choices disabled={!!busy} label={c.adminShopUnsellable} value={line} onChange={setLine} items={s.lines.filter(l => !l.removed).map(l => ({ key: String(l.id), label: lineName(l, language) }))} />
        <Button title={c.adminShopUnsellable} size="sm" variant="outline" disabled={!!busy || !noteOk || !line} hint={waits} loading={busy === 'unsellable'}
          onPress={() => confirm(`${c.adminShopUnsellable}: ${chosenName} · ${code}${qm}`, () => act('unsellable', `/admin/orders/${order.id}/shop/unsellable`, { lineId: Number(line), note: note.trim() }), c.adminShopUnsellable, c.cancel)} />
      </>}
      {refundable && <ShopRefundForm key={`refund-${order.id}-${apiSessionRevision()}`} order={order} onChange={onChange} />}
    </>}
    <ErrorText>{error}</ErrorText>
  </Card>;
}

type CancelSelection = { orderId: number; reason: string; exceptionAt?: number | null };

function shopCancelChoices(order: Order) {
  const s = order.shop!;
  // The reasons the server allows at this stage (DLV-23), so support is never offered a cancel it will refuse.
  return (['customer_via_support_accepted', 'no_captain', 'operational', 'merchant_request', 'handover_exception_unresolved'] as const).filter(k =>
    k === 'customer_via_support_accepted' ? s.state === 'accepted'
    : k === 'no_captain' ? ['accepted', 'preparing', 'ready', 'awaiting_approval'].includes(s.state ?? '') && ['requested', 'searching'].includes(order.status)
    : k === 'handover_exception_unresolved' ? !!s.handoverOverdue
    : k === 'merchant_request' ? merchantRequestAllowed(s.state, s.cancelRequestedAt)
    : true);
}

function selectedShopCancel(order: Order, choice: CancelSelection | undefined, options: ReturnType<typeof shopCancelChoices>) {
  if (choice?.orderId !== order.id) return;
  // A new handover incident on the same order requires a fresh choice.
  if (choice.reason === 'handover_exception_unresolved' && choice.exceptionAt !== order.shop!.handoverExceptionAt) return;
  return options.find(k => k === choice.reason);
}

function ShopCancellationRequest({ order }: { order: Order }) {
  const { c } = useCopy();
  const shop = order.shop;
  if (shop?.cancelRequestedAt == null) return null;
  return <>
    <Txt variant="label">{c.adminAttn_request}</Txt>
    {!!shop.cancelRequestReason && <Txt selectable>{isolate(shop.cancelRequestReason)}</Txt>}
  </>;
}

function useRefundTotal(order: Order, onChange: (o: Order) => void) {
  // A poll may have delivered a newer order while we waited for the receipt.
  const latest = useRef(order);
  useLayoutEffect(() => { latest.current = order; }, [order]);
  return (total?: number) => {
    const current = latest.current, shop = current.shop!;
    if (total !== undefined && total > shop.refundAgorot) onChange({ ...current, shop: { ...shop, refundAgorot: total } });
  };
}

function useRefundFields(order: Order, onChange: (o: Order) => void) {
  const { c, money, rtl } = useCopy();
  const book = useShopMoney('refund');
  const [note, setNote] = useState('');
  const [refund, setRefund] = useState('');
  const [settlementMethod, setSettlementMethod] = useState<RefundSettlementMethod>('cash');
  const updateTotal = useRefundTotal(order, onChange);
  const recorded = (total?: number) => {
    updateTotal(total);
    setRefund(''); setNote(''); setSettlementMethod('cash');
  };
  const amount = minorFromText(refund);
  const detail = moneyDetail(note);
  const noteNeeded = validMoneyDetail(detail, 'refund') ? undefined : c.adminNoteNeeded;
  const needed = noteNeeded ?? (!refund ? c.adminShopRefund : amount > 0 ? undefined : c.err_invalid_amount);
  const prior = book.refunded(order.id, order.shop!.refundAgorot);
  const draft = refundDraft(order.id, { amountAgorot: amount, detail, refundedAgorot: prior, settlementMethod }, book.result);
  const submit = async () => {
    const result = await book.submit(draft);
    if (result?.state === 'recorded') recorded(result.refundAgorot);
  };
  const payer = fill(c.adminShopFaultIs, { f: c[`adminFault_${order.shop!.fault!}`] });
  const ask = () => {
    const action = draft.additional ? c.shopAdditionalRefund : c.adminShopRecordRefund;
    const settlement = `${c.refundSettlement}: ${refundSettlementLabel(settlementMethod, c) ?? ''}`;
    const title = `${action}: ${money(amount / 100)} · ${ltr(orderCode(order.id))}`;
    const previous = fill(c.shopRefundRecorded, { r: money(prior / 100) });
    const question = `${title}\n${payer}\n${settlement}\n${isolate(detail)}\n${previous}\n${c.total}: ${money((prior + amount) / 100)}`;
    return confirm(question + (rtl ? '\u061F' : '?'), submit, action, c.cancel, false);
  };
  const chooseMethod = (next: RefundSettlementMethod) => { if (next === 'cash') setSettlementMethod(next); };
  return { book, payer, note, setNote, refund, setRefund, settlementMethod, chooseMethod, needed, recorded, ask };
}

function ShopRefundForm({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const { c } = useCopy();
  const { book, payer, note, setNote, refund, setRefund, settlementMethod, chooseMethod, needed, recorded, ask } = useRefundFields(order, onChange);
  const payerLine = <Txt variant="label">{payer}</Txt>;
  const receipt = <ShopMoneyRecovery book={book} targetId={order.id} onRecorded={recorded} />;
  if (book.needsRecovery(order.id)) return <>{payerLine}{receipt}</>;
  return <>
    {payerLine}
    {receipt}
    <Txt variant="label">{c.refundSettlement}</Txt>
    <Choices disabled={!!book.busy} label={c.refundSettlement} value={settlementMethod} onChange={chooseMethod}
      items={[{ key: 'cash', label: c.refundCash }, { key: 'account_credit', label: c.refundCredit, disabled: true }]} />
    <Txt variant="caption">{`${c.refundCredit}: ${c.refundCreditOff}`}</Txt>
    <Field disabled={!!book.busy} label={c.adminNote} value={note} onChangeText={setNote} multiline maxLength={500} />
    <Field disabled={!!book.busy} label={c.adminShopRefund} value={refund} onChangeText={setRefund} keyboardType="decimal-pad" />
    <Button title={c.adminShopRecordRefund} size="sm" variant="outline" disabled={!book.ready || !!book.busy || !!needed}
      reason={book.ready ? needed : c.loadingState} loading={!!book.busy}
      onPress={ask} />
  </>;
}
