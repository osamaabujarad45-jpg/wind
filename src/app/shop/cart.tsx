// Cart and checkout (DLV-02..05, BOOK-02/03): one shop; a substitution choice per line; the agreed limit for weighed goods;
// goods, delivery fee and service fee as their own lines; cash named as the method; the drop-off pin and a landmark note.
// The footer offers the missing pin before checkout. A failed place keeps the cart (A11Y-07/14).
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ScrollView, type StyleProp, type TextStyle, View, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, ApiError, errorCode, storage, useApi } from '../../api';
import { apiSessionRevision, serverOffset } from '../../api-client';
import { pendingOutcome } from '../../booking';
import { matchesShopCheckout, newShopCheckout, readShopCheckout, readShopDelivery, shopAgreeLimitOptions, shopCheckoutBody, shopCheckoutKey, type ShopCheckout, type ShopDelivery } from '../../shop-checkout';
import { shopBasketTermsPath, shopGoodsTerms, supportsShopBasketTerms } from '../../shop-order-contract';
import { city, crowKm, goodsCapFor, isServiceCity, isolate, lineAgorot, listSep, ltr, normalizePhone, readShopFix, servedCity, shopPolicies, type CityId, type Merchant, type MerchantItem, type Order, type Places, type Point, type ShopPolicy } from '../../model';
import { takeFormDraft, useFormDraft } from '../../form-draft';
import { readDeliveryDraft, type DeliveryDraft } from '../../form-draft-state';
import { readHomeDestination, shopAddressForOrder } from '../../personal-services';
import PinSheet from '../../pin-sheet';
import { recoveryStorage } from '../../recovery-storage';
import { useSession } from '../../session';
import { PaymentMethodSelector } from '../../payment-method-selector';
import { effectivePaymentRail, paymentRailLabel, type PaymentRailId } from '../../payment-rails';
import { cartGoods, cartLineKey, clearCart, refreshCart, setLineQuantity, setPolicy, storedCart, useCart } from '../../shop-cart';
import { selectedShopPlace, shopPlaceChoices } from '../../shop-places';
import { CaptainDisclosure } from '../../captain-disclosure';
import { QtyControl } from '../../shop-ui';
import { MediaPhoto } from '../../shop-pictures';
import { Button, Card, Choices, Empty, ErrorText, Field, FilterChips, fill, Header, iconSize, Press, Row, Screen, Section, Txt, useCopy } from '../../ui';
import { radius, sizes, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { Banner, Note } from '../../wind-kit';
import { shopEta } from '../../shop-eta';

const deliveryRecoveryMs = 60 * 60_000;
const cartReviewCodes = new Set(['price_changed', 'unavailable_item', 'shop_closed', 'shop_paused', 'below_minimum']);
function resolveCartRefusal(input: { code: string; recovering: boolean; error: unknown; copy: Record<string, string> }) {
  const { code, recovering, error, copy } = input;
  const definitive = !recovering && error instanceof ApiError && !!error.status && error.status < 500
    && ![401, 408, 426, 429].includes(error.status)
    && code !== 'idempotency_conflict' && code !== 'booking_command_expired';
  const needsReview = definitive && cartReviewCodes.has(code);
  return { definitive, needsReview, message: needsReview ? '' : (copy[`err_${code}`] ?? copy.err_generic) };
}
type CheckoutRecoveryAction = 'retry' | { reenterFor: string };
type DeliveryAddress = { point: Point | null; note: string };
type AccountDelivery = { accountId: number | null; address: DeliveryAddress };
export default function ShopCart() {
  const { palette } = useTheme();
  const { c, err, language, money } = useCopy();
  const { me, paymentMethods } = useSession();
  const { changes, destinationOrder } = useLocalSearchParams<{ changes?: string; destinationOrder?: string }>();
  const cart = useCart(me?.user.id ?? null);
  const accountId = me?.user.role === 'customer' ? me.user.id : null;
  const [shortcut] = useState(() => {
    const address = accountId !== null && destinationOrder ? readHomeDestination(accountId, `shop:${destinationOrder}`) : null;
    return address ? { accountId, destinationOrder, address } : null;
  });
  // Freeze the Home selection when this cart opens. Edits and recovered delivery details take precedence.
  const remembered = shortcut?.accountId === accountId && shortcut.destinationOrder === destinationOrder ? shortcut.address : null;
  const exactPath = accountId !== null && !remembered && destinationOrder && /^[1-9]\d{0,14}$/.test(destinationOrder)
    ? `/orders/${destinationOrder}` : null;
  const { data: selectedOrder, error: selectedError, reload: reloadSelectedOrder } = useApi<Order>(exactPath);
  const selectedAddress = remembered ?? shopAddressForOrder(selectedOrder, accountId);
  const preferred = selectedAddress?.point && selectedAddress.city === cart?.city && servedCity(selectedAddress.point) === selectedAddress.city
    ? selectedAddress : null;
  const [edit, setEdit] = useState<AccountDelivery | null>(null);
  const deliveryAddress = edit?.accountId === accountId ? edit.address : null;
  const [farConfirmed, setFarConfirmed] = useState(false);
  const setDeliveryAddress = useCallback((address: DeliveryAddress, resetFar = true) => { setEdit({ accountId, address }); if (resetFar) setFarConfirmed(false); }, [accountId]);
  const { point, note } = deliveryAddress ?? preferred ?? { point: null, note: '' };
  const [limit, setLimit] = useState<number>(() => me?.settings?.shopAgreeLimit ?? 0.1);
  const [shopNote, setShopNote] = useState('');
  // Horizon 2 Pillar 4: the checkout rail, fail-closed to the market's active rails; cash keeps the cash-only terms verbatim.
  const [railChoice, setRailChoice] = useState<PaymentRailId | null>(null);
  const selectedRail: PaymentRailId = effectivePaymentRail(paymentMethods, railChoice) ?? 'cash';
  const payCash = selectedRail === 'cash';
  const [policyItem, setPolicyItem] = useState<string | null>(null);
  const [weightOpen, setWeightOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [hereFix, setHereFix] = useState<ReturnType<typeof readShopFix>>(null);
  const [landmarkOpen, setLandmarkOpen] = useState(false);
  const [pinSelection, setPinSelection] = useState<AccountDelivery | null>(null);
  const pinAddress = pinSelection?.accountId === accountId ? pinSelection.address : null;
  const retrySelection = selectedError && !['not_found', 'forbidden', 'unauthorized', 'session_changed'].includes(selectedError);
  const defaultContact = me?.user.phone ?? '';
  // Typed for one account only: after a switch the field shows the new account's own phone.
  const [typedContact, setTypedContact] = useState<{ accountId: number | null; phone: string } | null>(null);
  const contact = typedContact?.accountId === accountId ? typedContact.phone : defaultContact;
  const setContact = useCallback((phone: string) => { setTypedContact({ accountId, phone }); setContactOpen(true); }, [accountId, setContactOpen]);
  const [busy, setBusy] = useState(false);
  const [reloadingSelected, setReloadingSelected] = useState(false);
  const [error, setError] = useState('');
  const [refreshNotice, setRefreshNotice] = useState('');
  const [cartNeedsRefresh, setCartNeedsRefresh] = useState(false);
  const key = accountId !== null ? shopCheckoutKey(accountId) : null;
  const [pending, setPending] = useState<ShopCheckout | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [reenterRequestId, setReenterRequestId] = useState<string | null>(null);
  const placing = useRef(false);
  const visible = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const itemsY = useRef(0);
  const clearCheckout = useCallback(async (current: () => boolean, keepDraft = false) => {
    if (!key || !current()) return;
    await storage.set(key, null, true);
    if (!keepDraft && current()) await recoveryStorage.write('shop-checkout', null, 1).catch(() => {}); // encrypted and expiring even if removal fails
  }, [key]);
  const finish = useCallback(async (command: ShopCheckout, orderId: number, current: () => boolean) => {
    if (!key || !current()) return;
    const contents = await storedCart(true); // the persisted basket, not this tab's copy (review M2)
    if (!current()) return;
    if (contents && matchesShopCheckout(command, contents)) await clearCart(true);
    if (!current()) return;
    await clearCheckout(current);
    if (current() && visible.current) router.replace(`/order/${orderId}`);
  }, [key, clearCheckout]);
  const checkTermsSupport = useCallback(async (current: () => boolean) => {
    try {
      const health = await api<unknown>(shopBasketTermsPath);
      if (!current()) return false;
      if (supportsShopBasketTerms(health)) return true;
      setError(c.err_service_unavailable);
    } catch (e) { if (current()) setError(err(e)); }
    return false;
  }, [c.err_service_unavailable, err, setError]);
  const send = useCallback(async (command: ShopCheckout, delivery: ShopDelivery, current: () => boolean, recovering = false) => {
    if (!key || !current()) return;
    let body: ReturnType<typeof shopCheckoutBody>;
    try { body = shopCheckoutBody(command, delivery); }
    catch { if (current()) setError(c.bookingStorageError); return; }
    // Receipt lookup already ran. Never let capability loss discard a pending command or downgrade its wire.
    if (recovering && typeof body.expectedGoodsAgorot === 'object'
      && (!await checkTermsSupport(current) || !current() || Date.now() + serverOffset() >= command.commandExpiresAt)) return;
    let order: Order;
    try { order = await api<Order>('/orders', body); }
    catch (e) {
      if (!current()) return;
      const code = errorCode(e);
      // A new attempt's definitive refusal can release the form. Once the outcome is uncertain,
      // a retry can fail while the first POST is still in flight. Only the receipt check releases it.
      const refusal = resolveCartRefusal({ code, recovering, error: e, copy: c });
      if (refusal.definitive) {
        await clearCheckout(current);
        if (current()) {
          setPending(null);
          setCartNeedsRefresh(refusal.needsReview);
          if (refusal.needsReview) { setRefreshNotice(c.shopCartReview); setError(''); scroll.current?.scrollTo({ y: 0, animated: false }); }
        }
      }
      if (current() && !refusal.needsReview) setError(refusal.message);
      return;
    }
    await finish(command, order.id, current);
  }, [key, c, clearCheckout, finish, checkTermsSupport, setError]);
  const check = useCallback(async (focused: () => boolean, action?: CheckoutRecoveryAction) => {
    if (!key) return;
    const revision = apiSessionRevision(), current = () => focused() && revision === apiSessionRevision();
    try { await storage.exclusive(async () => {
      if (!current()) return;
      let command: ShopCheckout | null;
      try { command = readShopCheckout(await storage.get(key, true)); }
      catch { if (current()) setError(c.bookingStorageError); return; }
      if (!current()) return;
      setLoadedKey(key); setPending(command);
      if (!command) return;
      let answer: ReturnType<typeof pendingOutcome> = { state: 'unknown' };
      let receiptError: unknown = null;
      try {
        answer = pendingOutcome(await api<unknown>(`/orders/commands/${command.requestId}`), command);
      } catch (e) { receiptError = e; /* Keep the command until an authoritative receipt can be read. */ }
      if (!current()) return;
      if (answer.state !== 'absent') setReenterRequestId(null);
      if (answer.state === 'present') { await finish(command, answer.orderId, current); return; }
      if (answer.state === 'unknown' && (action !== 'retry' || Date.now() + serverOffset() >= command.commandExpiresAt)) {
        if (action === 'retry' && receiptError) setError(err(receiptError));
        return;
      }
      // A confirmed-absent command older than the draft lifetime can release the form even if the ciphertext will not open.
      const draftExpired = answer.state === 'absent' && Date.now() + serverOffset() >= command.commandExpiresAt + deliveryRecoveryMs;
      const reenter = answer.state === 'absent' && typeof action === 'object' && action.reenterFor === command.requestId;
      let keepDraft = false;
      const savedDelivery = draftExpired ? null : await recoveryStorage.read('shop-checkout').catch((error: unknown) => {
        // The recovery store removes expired or invalid envelopes. Other read failures can be retried.
        if (error instanceof Error && error.message === 'recovery_record_unavailable') return null;
        // Re-entry can release a confirmed-absent command while leaving temporarily unreadable data until expiry.
        if (reenter) { keepDraft = true; return null; }
        if (current() && answer.state === 'absent') setReenterRequestId(command.requestId);
        throw error;
      });
      const delivery = readShopDelivery(savedDelivery, command.requestId);
      if (!current()) return;
      if (answer.state === 'absent') {
        const contents = delivery ? await storedCart(true) : null;
        if (!current()) return;
        const restored = delivery && contents && matchesShopCheckout(command, contents) ? delivery : null;
        await clearCheckout(current, keepDraft);
        if (!current()) return;
        setPending(null);
        setReenterRequestId(null);
        setDeliveryAddress({ point: restored?.dropoffPoint ?? null, note: restored?.dropoffNote ?? '' });
        setContact(restored?.contact ?? defaultContact); setLimit(restored?.agreeLimit ?? me?.settings?.shopAgreeLimit ?? 0.1); setRailChoice(restored?.paymentMethod ?? null); setShopNote(restored?.detail ?? '');
        setError(restored ? '' : c.shopRecoveryReenter);
      } else if (delivery && Date.now() + serverOffset() < command.commandExpiresAt) {
        setError('');
        await send(command, delivery, current, true);
      }
    }, key); } catch { if (current()) setError(c.bookingStorageError); }
  }, [key, clearCheckout, finish, send, defaultContact, setContact, setDeliveryAddress, c.bookingStorageError, c.shopRecoveryReenter, err, me?.settings?.shopAgreeLimit]);
  useFocusEffect(useCallback(() => {
    const fix = accountId === null ? null : readShopFix(accountId);
    setHereFix(fix && Date.now() - fix.capturedAt <= 5 * 60_000 && fix.accuracy <= 100 ? fix : null);
    let focused = true;
    visible.current = true;
    const run = () => { if (!placing.current) void check(() => focused); };
    run();
    const timer = setInterval(run, 15_000);
    return () => { visible.current = false; focused = false; clearInterval(timer); };
  }, [check, accountId]));
  useEffect(() => {
    const fix = accountId === null ? null : readShopFix(accountId);
    const timer = setTimeout(() => setHereFix(fix && Date.now() - fix.capturedAt <= 5 * 60_000 && fix.accuracy <= 100 ? fix : null), 0);
    return () => clearTimeout(timer);
  }, [accountId]);
  // A dropped page brings the delivery details back with the basket. Once the order is sent, its own recovery owns them.
  const free = loadedKey === key && !pending;
  useEffect(() => {
    if (!free || accountId === null) return;
    let open = true;
    void takeFormDraft().then(raw => {
      const draft = readDeliveryDraft(raw);
      if (!open || !draft) return;
      if (draft.address) setDeliveryAddress(draft.address);
      if (draft.contact !== null) setContact(draft.contact);
      setLimit(draft.limit);
      setShopNote(draft.shopNote ?? '');
    });
    return () => { open = false; };
  }, [accountId, free, setContact, setDeliveryAddress]);
  useFormDraft(free && cart && (deliveryAddress || typedContact?.accountId === accountId || shopNote) ? { address: deliveryAddress,
    contact: typedContact?.accountId === accountId ? typedContact.phone : null, limit, ...(shopNote && { shopNote }) } satisfies DeliveryDraft : null);
  if (accountId === null) return <Redirect href="/" />;
  function recoverCheckout(action: CheckoutRecoveryAction) {
    if (placing.current) return;
    placing.current = true;
    setBusy(true);
    void check(() => visible.current, action).finally(() => { placing.current = false; setBusy(false); });
  }
  const canReenterDelivery = loadedKey === key && pending && reenterRequestId === pending.requestId;
  if (!key || loadedKey !== key || pending) return <Screen>
    <Header title={c.shopCart} back />
    {loadedKey === key && pending && <View style={{ marginBottom: space[4] }}><Section title={c.bookingPending} /><Txt>{canReenterDelivery ? c.shopRecoveryReenter : c.bookingRecoveryWait}</Txt></View>}
    <ErrorText>{error}</ErrorText>
    {key && <Button title={c.retry} loading={busy} disabled={busy} onPress={() => recoverCheckout('retry')} />}
    {key && pending && canReenterDelivery &&
      <Button title={c.shopReenterDelivery} variant="ghost" disabled={busy} onPress={() => recoverCheckout({ reenterFor: pending.requestId })} />}
    {key && <Button title={c.orders} variant="ghost" onPress={() => router.replace('/(customer)/orders')} />}
  </Screen>;
  if (!cart) return <Screen footer={<Button title={c.shopBrowse} onPress={() => router.replace({ pathname: '/shop', params: { destinationOrder } })} />}>
    <Header title={c.shopCart} back />
    <Empty icon="basket-outline" title={c.shopCartEmpty} body={error || undefined} />
  </Screen>;
  if (!isServiceCity(cart.city)) return <Screen footer={<Button title={c.shopBrowse} onPress={() => router.replace('/shop')} />}>
    <Header title={c.shopCart} back subtitle={isolate(cart.merchantName)} />
    <ErrorText>{c.err_shop_town_closed}</ErrorText>
  </Screen>;
  const goods = cartGoods(cart);
  const short = Math.max(0, cart.minOrderAgorot - goods);
  const fees = cart.deliveryFeeAgorot + cart.serviceFeeAgorot;
  const cap = goodsCapFor(goods, limit);
  const weighed = cart.lines.some(l => l.byWeight);
  const eta = shopEta({ prepMinutes: cart.prepMinutes ?? 20, busyExtraMinutes: cart.busyExtraMinutes });
  const deliveryContact = normalizePhone(contact);
  const shortage = short > 0 ? fill(c.shopBelowMinimum, { r: money(short / 100) }) : '';
  const townRule = fill(c.shopSameTown, { town: city(cart.city)[language] });
  const outsideTown = !!point && servedCity(point) !== cart.city;
  const farKm = hereFix && point ? crowKm(hereFix.point, point) : null;
  const farAddress = farKm != null && farKm > 1.5;
  const reason = shortage || (outsideTown ? townRule : '') || (note.trim().length < 3 ? c.shopNoteNeeded : !deliveryContact ? c.err_invalid_phone : '') || (farAddress && !farConfirmed ? c.shopFarPin : '');
  const openPin = () => setPinSelection({ accountId, address: { point, note } });
  const shopInfo = { merchantId: cart.merchantId, merchantName: cart.merchantName, city: cart.city, minOrderAgorot: cart.minOrderAgorot,
    deliveryFeeAgorot: cart.deliveryFeeAgorot, serviceFeeAgorot: cart.serviceFeeAgorot, ...(cart.open !== undefined ? { open: cart.open } : {}) };
  async function reviewCart() {
    if (!cart || placing.current) return;
    const revision = apiSessionRevision(), current = () => revision === apiSessionRevision();
    placing.current = true;
    setBusy(true);
    try {
      const latest = await api<{ merchant: Merchant; items: MerchantItem[] }>(`/shop/merchants/${cart.merchantId}`);
      const refreshed = await refreshCart(latest.merchant, latest.items, current, language);
      if (!current()) return;
      setCartNeedsRefresh(false);
      const notices = [
        refreshed.dropped.length ? fill(c.shopDropped, { items: refreshed.dropped.join(listSep(language)) }) : '',
        refreshed.repriced.length ? fill(c.shopRepriced, { items: refreshed.repriced.join(listSep(language)) }) : '',
        refreshed.feesChanged ? fill(c.shopFeesNow, { r: money((latest.merchant.deliveryFeeAgorot + latest.merchant.serviceFeeAgorot) / 100) }) : '',
      ].filter(Boolean).join(' · ');
      setRefreshNotice(latest.merchant.open === false ? c.err_shop_closed : notices || c.shopCartReview);
      setError('');
    } catch (e) { if (current()) setError(err(e)); }
    finally {
      if (current()) scroll.current?.scrollTo({ y: 0, animated: false });
      placing.current = false; setBusy(false);
    }
  }
  async function place() {
    if (!key || !cart || !point || !deliveryContact || placing.current || reason || (farAddress && !farConfirmed)) return;
    const dropoffCity = cart.city;
    const revision = apiSessionRevision(), current = () => revision === apiSessionRevision();
    placing.current = true;
    setBusy(true); setError('');
    try {
      await storage.exclusive(async () => {
        if (!current()) return;
        const saved = readShopCheckout(await storage.get(key, true));
        if (!current()) return;
        if (saved) { setPending(saved); return; }
        // Re-check every new confirmation; a capability from session login or an old catalogue is not authority.
        if (!await checkTermsSupport(current) || !current()) return;
        const command = newShopCheckout(cart);
        // Both the pending delivery and the POST retain these versioned terms. An older client cannot
        // replay them as a number, and an older server strictly refuses the object if a replica changes.
        const delivery: ShopDelivery = { requestId: command.requestId, expectedGoodsAgorot: shopGoodsTerms(goods), agreeLimit: limit,
          expectedDeliveryFeeAgorot: cart.deliveryFeeAgorot, expectedServiceFeeAgorot: cart.serviceFeeAgorot,
          dropoffCity, dropoffPoint: point, dropoffNote: note.trim(), ...(shopNote.trim() && { detail: shopNote.trim() }), contact: deliveryContact,
          ...(!payCash && { paymentMethod: selectedRail }) };
        await recoveryStorage.write('shop-checkout', delivery, deliveryRecoveryMs);
        if (!current()) return;
        await storage.set(key, JSON.stringify(command), true);
        if (!current()) return;
        setPending(command);
        await send(command, delivery, current);
      }, key);
    } catch { if (current()) setError(c.bookingStorageError); }
    finally { placing.current = false; setBusy(false); }
  }
  const footer = cartNeedsRefresh || cart.open === false
    ? <Button title={c.shopCartReview} loading={busy} onPress={reviewCart} />
    : !point
      ? <Button title={c.shopPinSet} icon="location-outline" onPress={openPin} />
      : shortage
        ? <Button title={c.shopAdjustQuantities} icon="basket-outline" onPress={() => scroll.current?.scrollTo({ y: itemsY.current, animated: false })} />
          : farAddress && !farConfirmed
            ? <Button title={c.shopFarOk} icon="location-outline" onPress={() => setFarConfirmed(true)} />
        : undefined;
  return <Screen footer={footer} scrollRef={scroll}>
    <Header title={c.shopCart} back subtitle={isolate(cart.merchantName)} />
    {!!refreshNotice && <Banner role="alert" icon="refresh-outline" text={refreshNotice} tone="attention" action={c.shopCartReview} onAction={() => void reviewCart()} />}
    {!cartNeedsRefresh && !!error && error !== c.shopCartReview && <ErrorText>{error}</ErrorText>}
    {!!changes && <View style={{ marginBottom: space[4] }}><Note icon="information-circle-outline" tone="attention">{`${c.shopAgainChanged}: ${isolate(changes)}`}</Note></View>}
    <Slip style={{ paddingBottom: space[2] }}>
    <View onLayout={event => { itemsY.current = event.nativeEvent.layout.y; }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 0 }}>
        <Txt variant="h2" header>{c.shopItems}</Txt>
      </Row>
      {!!shortage && <Txt variant="label" style={{ color: palette.warn }}>{shortage}</Txt>}
      {cart.lines.map((l, i) => {
        const baseName = language === 'ar' ? l.nameAr : l.nameEn;
        const variantLabel = language === 'ar' ? l.variantSummaryAr : l.variantSummaryEn;
        const name = variantLabel ? `${baseName} · ${variantLabel}` : baseName;
        const lineKey = cartLineKey(l.itemId, l.selectionKey);
        const expanded = policyItem === lineKey;
        return <View key={lineKey} style={{ paddingVertical: space[3], borderTopWidth: i ? 1 : 0, borderTopColor: palette.hair, gap: space[2] }}>
          <Row style={{ alignItems: 'flex-start', justifyContent: 'space-between' }} gap={space[4]}>
            <View style={{ width: 48, height: 48, borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: palette.muted }}>
              {l.photo ? <MediaPhoto photo={l.photo} /> : <Ionicons name="bag-outline" size={18} color={palette.secondary} />}
            </View>
            <Row gap={space[2]} style={{ flex: 1, flexWrap: 'wrap', alignItems: 'flex-start', rowGap: 0 }}>
              <View style={{ flexBasis: 148, flexGrow: 1, flexShrink: 1 }}>
                <Txt variant="title">{isolate(baseName)}</Txt>
                {!!variantLabel && <Txt variant="caption">{isolate(variantLabel)}</Txt>}
              </View>
              <Txt variant="title" style={figure}>{money(lineAgorot(l.unitAgorot, l.qtyMilli) / 100)}</Txt>
            </Row>
          </Row>
          <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
            {/* A placement in flight freezes the basket: no quantity edits until the order lands or fails (F-05). */}
            <View pointerEvents={busy ? 'none' : 'auto'} style={busy ? { opacity: 0.5 } : undefined}>
              <QtyControl item={l} qtyMilli={l.qtyMilli} name={name} canIncrease={cart.open !== false} onChange={q => { if (!busy) setLineQuantity(shopInfo, l.itemId, l.selectionKey ?? '', q); }} />
            </View>
            <Press accessibilityLabel={`${c.shopIfMissing}: ${c[`shopPolicy_${l.policy}`]}`} accessibilityState={{ expanded }} disabled={busy}
              containerStyle={{ flexShrink: 1 }} style={{ minHeight: sizes.touchMin, justifyContent: 'center' }} onPress={() => setPolicyItem(expanded ? null : lineKey)}>
              <Row gap={space[2]}>
                <View style={{ flexShrink: 1 }}>
                  <Txt variant="micro">{c.shopIfMissing}</Txt>
                  <Txt variant="label">{c[`shopPolicy_${l.policy}`]}</Txt>
                </View>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={iconSize.sm} color={palette.secondary} />
              </Row>
            </Press>
          </Row>
          {expanded && <Choices label={`${name} · ${c.shopIfMissing}`} value={l.policy} onChange={(p: ShopPolicy) => setPolicy(l.itemId, p, l.selectionKey ?? '')} disabled={busy}
            items={shopPolicies.map(p => ({ key: p, label: c[`shopPolicy_${p}`] }))} />
          }
        </View>;
      })}
      <Press accessibilityRole="link" onPress={() => router.push({ pathname: '/shop/[id]', params: { id: String(cart.merchantId), destinationOrder } })} style={{ minHeight: sizes.touchMin, justifyContent: 'center' }}>
        <Txt variant="label" style={{ color: palette.ink }}>{c.shopAddMore}</Txt>
      </Press>
    </View>
    </Slip>
    <Slip>
      <Txt variant="h2" header>{c.shopDeliverTo}</Txt>
      <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopEta, { a: eta.low, b: eta.high })}</Txt>
      {farAddress && <Note icon="location-outline" tone="attention">{fill(c.shopFarPin, { n: farKm!.toFixed(1) })}</Note>}
      {outsideTown && reason !== townRule && <Txt variant="caption" style={{ marginBottom: space[2] }}>{townRule}</Txt>}
      {!!destinationOrder && !preferred && !deliveryAddress && (retrySelection ? <>
        <ErrorText>{err(selectedError)}</ErrorText>
        <Button title={c.retry} variant="ghost" loading={reloadingSelected} disabled={reloadingSelected}
          onPress={() => { setReloadingSelected(true); void Promise.resolve(reloadSelectedOrder()).finally(() => setReloadingSelected(false)); }} />
      </> : (!exactPath || selectedOrder || selectedError) && <Txt variant="caption">{c.placeUnavailable}</Txt>)}
      {!destinationOrder && !point && !note && <ShopAddressSuggestion key={key} town={cart.city} onSelect={setDeliveryAddress} disabled={busy} />}
      <ShopSavedPlaces key={`saved-${key}`} town={cart.city} point={point} note={note} onSelect={setDeliveryAddress} disabled={busy} />
      {point && <View style={{ borderWidth: 1, borderColor: palette.field, borderRadius: radius.lg, padding: space[3], marginBottom: space[3] }}>
        <Row gap={space[3]} style={{ alignItems: 'flex-start' }}>
          <Ionicons name="location-outline" size={iconSize.lg} color={palette.ink} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="label">{isolate(city(cart.city)[language])}</Txt>
            {!!note && !landmarkOpen && <Txt variant="caption">{isolate(note)}</Txt>}
          </View>
          {!!note && !landmarkOpen && <Press accessibilityRole="link" accessibilityLabel={c.edit} onPress={() => setLandmarkOpen(true)} style={{ minHeight: sizes.touchMin, justifyContent: 'center' }}>
            {[<Txt key="edit" variant="label" style={{ color: palette.ink }}>{c.edit}</Txt>]}
          </Press>}
        </Row>
      </View>}
      {point && (!note || landmarkOpen) && <Button title={c.shopPinChange} variant="ghost" icon="location-outline" disabled={busy} onPress={openPin} />}
      {(!note || landmarkOpen) && <Field label={c.shopLandmark} value={note} onChangeText={nextNote => { setLandmarkOpen(true); setDeliveryAddress({ point, note: nextNote }, false); }} placeholder={c.landmarkHint} maxLength={200} disabled={busy} />}
      <CaptainDisclosure icon="call-outline" label={c.contactPhone} value={ltr(contact)} expanded={contactOpen || !deliveryContact} onPress={() => setContactOpen(value => !value)} />
      {(contactOpen || !deliveryContact) && <Field label={c.contactPhone} value={contact} onChangeText={setContact} keyboardType="phone-pad" autoComplete="tel" disabled={busy} />}
    </Slip>
    <Slip>
      <Txt variant="h2" header>{c.shopPrefs}</Txt>
      <Txt variant="caption">{c.shopPerItem}</Txt>
      {weighed && <CaptainDisclosure icon="options-outline" label={c.shopAgreedTitle}
        value={limit === 0 ? c.shopAgreedExact : fill(c.shopAgreedUpTo, { p: Math.round(limit * 100) })}
        expanded={weightOpen} onPress={() => setWeightOpen(value => !value)} />}
      {weighed && weightOpen && <Choices label={c.shopAgreedTitle} value={String(limit) as never} disabled={busy} onChange={(k: string) => setLimit(Number(k))}
        items={shopAgreeLimitOptions(me?.settings).map(l => ({ key: String(l), label: l === 0 ? c.shopAgreedExact : fill(c.shopAgreedUpTo, { p: Math.round(l * 100) }) }))} />}
      <Field label={c.shopDetail} value={shopNote} onChangeText={setShopNote} maxLength={300} disabled={busy} />
    </Slip>
    <PaymentMethodSelector paymentMethods={paymentMethods} value={selectedRail} disabled={busy} onChange={setRailChoice} />
    <Slip>
      <Row style={{ justifyContent: 'space-between' }}><Txt style={{ flex: 1 }}>{weighed ? c.shopGoodsEstimate : c.shopGoods}</Txt><Txt style={[figure, { color: palette.ink }]}>{money(goods / 100)}</Txt></Row>
      <Row style={{ justifyContent: 'space-between' }}><Txt style={{ flex: 1 }}>{c.shopDeliveryFeeLine}</Txt><Txt style={[figure, { color: palette.ink }]}>{money(cart.deliveryFeeAgorot / 100)}</Txt></Row>
      <Row style={{ justifyContent: 'space-between' }}><Txt style={{ flex: 1 }}>{c.shopServiceFee}</Txt><Txt style={[figure, { color: cart.serviceFeeAgorot === 0 ? palette.olive : palette.ink }]}>{money(cart.serviceFeeAgorot / 100)}</Txt></Row>
      {/* The one figure of the page: what the customer hands over. The rule above it closes the sum, as on a paper receipt. */}
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 0, borderTopWidth: 2, borderTopColor: palette.ink, marginTop: space[3], paddingTop: space[2] }}>
        <Txt variant="h2" header style={{ flexShrink: 1 }}>{payCash ? c.shopCashAtDoor : c.total}</Txt>
        <Txt variant="display" style={figure}>{money((goods + fees) / 100)}</Txt>
      </Row>
      <View style={{ gap: space[2], marginTop: space[2] }}>
        {weighed && limit > 0 && <Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{fill(c.shopGoodsUpTo, { r: money(cap / 100) })}</Txt>}
        <Txt variant="caption">{payCash ? c.noChangeBook : fill(c.payByRail, { m: paymentRailLabel(paymentMethods, selectedRail, language) })}</Txt>
      </View>
      {!footer && <View style={{ marginTop: space[4] }}>
        {error !== c.shopCartReview && <ErrorText>{error}</ErrorText>}
        <Button title={c.shopPlace} size="lg" trailing={money((goods + fees) / 100)} icon="checkmark" loading={busy} disabled={!!reason} reason={reason || undefined} onPress={place} />
      </View>}
    </Slip>
    {pinAddress && <PinSheet title={c.shopPinSet} hint={c.shopPinHint} start={pinAddress.point ?? city(cart.city)} onClose={() => setPinSelection(null)}
      pointIssue={p => servedCity(p) === cart.city ? undefined : townRule}
      onConfirm={p => {
        if (busy) return;
        setPinSelection(null);
        if (servedCity(p) !== cart.city) { setError(townRule); return; }
        setDeliveryAddress({ point: p, note: pinAddress.note }); setError('');
      }} />}
  </Screen>;
}

const figure: TextStyle = { writingDirection: 'ltr', fontVariant: ['tabular-nums'] };

/** One part of the order slip: what is bought, how much more a weighed item may cost, where it goes, what is paid. */
function Slip({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <Card style={[{ borderRadius: radius.xl, marginBottom: space[3] }, style]}>{children}</Card>;
}

// Home, Work and other places pinned for a ride or a parcel, in one tap (same-town pins only).
function ShopSavedPlaces({ town, point, note, onSelect, disabled }: { town: CityId; point: Point | null; note: string; onSelect: (address: { point: Point; note: string }) => void; disabled?: boolean }) {
  const { c } = useCopy();
  const { data } = useApi<Places>('/me/places', 60_000);
  const choices = shopPlaceChoices(data?.saved, town);
  if (!choices.length) return null;
  const selected = selectedShopPlace(choices, point, note);
  return <FilterChips label={c.shopDeliverTo} value={selected === null ? '' : String(selected)} disabled={disabled}
    items={choices.map(choice => ({ key: String(choice.id), label: c[`place_${choice.label}`] }))}
    onChange={id => { const choice = choices.find(item => String(item.id) === id); if (choice) onSelect({ point: choice.point, note: choice.note }); }} />;
}

function ShopAddressSuggestion({ town, onSelect, disabled }: { town: CityId; onSelect: (address: { point: Point; note: string }) => void; disabled?: boolean }) {
  const { c } = useCopy();
  const { data } = useApi<Places>(`/me/places?shopDelivery=1&town=${town}`);
  const address = data?.shopDelivery;
  // the margin keeps it from touching the map-pin button below
  return address?.point && servedCity(address.point) === town ? <View style={{ marginVertical: space[2] }}><Button title={fill(c.shopUseLastAddress, { address: isolate(address.note) })} variant="outline"
    icon="time-outline" disabled={disabled} onPress={() => onSelect(address)} /></View> : null;
}
