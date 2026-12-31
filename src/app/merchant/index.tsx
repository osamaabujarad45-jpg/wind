import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { AppState, View } from 'react-native';
import { ApiError, api, useApi } from '../../api';
import { serverNow } from '../../api-clock';
import { apiSessionRevision, apiSessionSigningOut, subscribeApiSessionRevision } from '../../api-client';
import { cacheMerchantOrders, merchantSnapshotRemainingMs, savedMerchantOrders, watchSavedMerchantOrders } from '../../merchant-offline';
import { licenceExpiryError, licenceExpiryText } from '../../merchant-input';
import { acceptDeadlineTone, bucketCounts, filterOrders, merchantFilters, type MerchantFilter, type MerchantSnapshot } from '../../merchant-orders';
import { merchantStatus } from '../../merchant-settings';
import { ProfileButton } from '../../profile-switch';
import { city, isOpen, isolate, licenceExpiryFromText, ltr, servedCity, serviceCities, type CityId, type Merchant, type Order, type Point } from '../../model';
import { shopKindByKey } from '../../shop-kinds';
import { ItemPicture, KindGrid } from '../../shop-pictures';
import { kindOf } from '../../shop-art';
import { localAlert, useNewIds } from '../../local-alert';
import { registerNativePush } from '../../native-push';
import PinSheet from '../../pin-sheet';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { qtyLabel, shopAcceptDeadline, shopAcceptable, useCountdown } from '../../shop-ui';
import { Badge, Button, Choices, Empty, ErrorText, Field, fill, Header, ListRow, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { radius, space } from '../../theme';
import { Plate, PlateRow } from '../../order-plates';
import { useTheme } from '../../theme-context';
import { SkeletonList } from '../../wind-kit';
import Ionicons from '@expo/vector-icons/Ionicons';

export default function MerchantHome() {
  const { palette } = useTheme();
  const { c, err, language } = useCopy();
  const { me, signingOut } = useSession();
  const sessionRev = useSyncExternalStore(subscribeApiSessionRevision, apiSessionRevision, apiSessionRevision);
  const apiSigningOut = useSyncExternalStore(subscribeApiSessionRevision, apiSessionSigningOut, apiSessionSigningOut);
  const shopProfile = me?.accountProfile?.mode === 'shop';
  const mine = useApi<{ merchant: Merchant | null }>('/merchant');
  const merchant = mine.data?.merchant;
  const working = !!merchant && merchant.status !== 'pending';
  useEffect(() => { if (working) void registerNativePush(language, 'always'); }, [working, language]);
  const inbox = useApi<{ merchant: Merchant; orders: Order[] }>(working ? '/merchant/orders' : null, 10_000);
  const orders = inbox.data?.orders;
  const [filter, setFilter] = useState<MerchantFilter>('new');
  const [saved, setSaved] = useState<{ snapshot: MerchantSnapshot; sessionRev: number } | null>(null);
  const actorId = me?.user?.id, merchantId = merchant?.id;
  // The shop's own orders are kept encrypted for this session, so a lost connection mid-preparation still shows the counter.
  useEffect(() => {
    if (actorId !== undefined && merchantId !== undefined && orders) void cacheMerchantOrders(actorId, merchantId, orders);
  }, [actorId, merchantId, orders]);
  const offline = !!inbox.error && !orders;
  const canReadSaved = offline && !signingOut && !apiSigningOut;
  useEffect(() => {
    if (!canReadSaved || actorId === undefined || merchantId === undefined) return;
    let current = true;
    void savedMerchantOrders(actorId, merchantId).then(snapshot => {
      if (current && snapshot && sessionRev === apiSessionRevision() && !apiSessionSigningOut()) setSaved({ snapshot, sessionRev });
    }).catch(() => undefined);
    return () => { current = false; setSaved(null); }; // the next offline spell reads its own copy
  }, [canReadSaved, actorId, merchantId, sessionRev]);
  const scopedSaved = canReadSaved && saved?.sessionRev === sessionRev &&
    saved.snapshot.actorId === actorId && saved.snapshot.merchantId === merchantId ? saved : null;
  useEffect(() => {
    if (!scopedSaved) return;
    return watchSavedMerchantOrders(scopedSaved.snapshot, () => setSaved(current => current === scopedSaved ? null : current),
      check => AppState.addEventListener('change', check));
  }, [scopedSaved]);
  const freshSaved = scopedSaved && merchantSnapshotRemainingMs(scopedSaved.snapshot) > 0 ? scopedSaved.snapshot : null;
  const [now, setNow] = useState(serverNow);
  useLayoutEffect(() => {
    const deadlines = orders?.map(order => {
      const end = shopAcceptDeadline(order);
      return end === null ? null : Math.min(end, order.shop?.shopAcceptUntil ?? Infinity);
    }).filter(d => d !== null).sort((a, b) => a - b);
    if (!deadlines?.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      const at = serverNow();
      setNow(at);
      const next = deadlines.find(deadline => deadline > at);
      if (next !== undefined) timer = setTimeout(refresh, next - at);
    };
    refresh();
    return () => clearTimeout(timer);
  }, [orders]);

  // Without phone push (local-alert.ts), an order that arrives while the inbox is open rings once.
  useNewIds(orders?.filter(order => isOpen(order) && shopAcceptable(order, serverNow())).map(order => order.id), arrived =>
    localAlert(arrived.length === 1 ? c.merchantNewOrder : fill(c.merchantNewOrders, { n: arrived.length }), merchant?.name ?? '', '/merchant'));

  const open = (orders ?? []).filter(isOpen);
  // The clock that runs out first is answered first.
  const fresh = open.filter(order => shopAcceptable(order, now)).sort((a, b) => (shopAcceptDeadline(a) ?? Infinity) - (shopAcceptDeadline(b) ?? Infinity));
  const ordered = [...fresh, ...open.filter(order => !fresh.includes(order)), ...(orders ?? []).filter(order => !isOpen(order))];
  const counts = bucketCounts(ordered);
  const activeFilter = counts[filter] > 0 ? filter : merchantFilters.find(key => counts[key] > 0) ?? filter;
  const shown = filterOrders(ordered, activeFilter);

  if (!mine.data) return <Screen><Header title={c.merchantMode} back={!shopProfile} />{mine.error ? <Loading failed onRetry={mine.reload} error={mine.error} /> : <SkeletonList rows={4} />}</Screen>;
  if (!merchant) return <Apply key={me?.user.id} onDone={mine.reload} />;
  if (merchant.status === 'pending') return <Screen onRefresh={mine.reload}>
    <Header title={isolate(merchant.name)} back={!shopProfile} />
    <Empty icon="hourglass-outline" title={c.merchantPending} body={shopProfile ? c.merchantDraftCatalogue : c.merchantPendingBody} />
  </Screen>;
  const freshLabel = fresh.length === 1 ? c.merchantNewOrder : fill(c.merchantNewOrders, { n: fresh.length });

  const footer = fresh.length > 0
    ? <Button title={freshLabel} icon="receipt-outline" onPress={() => {
      const at = serverNow();
      const next = fresh.find(order => shopAcceptable(order, at));
      if (next) router.push(`/merchant/order/${next.id}`);
    }} />
    : undefined;
  return <Screen onRefresh={() => Promise.all([mine.reload(), inbox.reload()])} footer={footer}>
    <Header title={c.merchantInbox} back={!shopProfile} right={shopProfile ? <ProfileButton /> : undefined} />
    {!!mine.error && <ErrorText>{err(mine.error)}</ErrorText>}
    <Plate>
      <PlateRow pad><Row gap={space[3]}>
        <Txt variant="title" style={{ flex: 1 }}>{isolate(merchant.name)}</Txt>
        <Row gap={space[2]}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: merchant.status === 'active' && !merchant.pausedNew ? palette.olive : palette.field }} />
          <Txt variant="label" style={{ flexShrink: 1 }}>{merchantStatus(merchant, c)}</Txt>
        </Row>
      </Row></PlateRow>
    </Plate>
    {!shopProfile && <Row style={{ flexWrap: 'wrap', marginBottom: space[2] }}>
      <Txt variant="label">{c.merchantOpenOrders}</Txt><Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{open.length}</Txt>
    </Row>}
    {!!inbox.error && inbox.data && <ErrorText>{err(inbox.error)}</ErrorText>}
    {inbox.data && <Choices tabs="underline" label={c.merchantInbox} value={activeFilter} onChange={setFilter}
      items={merchantFilters.map(key => ({ key, label: `${c[`merchantFilter_${key}`]} ${counts[key]}` }))} />}
    {!inbox.data ? (freshSaved && freshSaved.orders.length ? <SavedOrders rows={freshSaved.orders} onRetry={inbox.reload} /> : inbox.error ? <Loading failed onRetry={inbox.reload} error={inbox.error} /> : <SkeletonList rows={4} />)
      : shown.length === 0 ? <Empty icon="file-tray-outline" title={c.merchantNoOrders} />
      : <>
        {shown.some(order => fresh.includes(order)) && <View style={{ marginTop: space[2] }}>{shown.filter(order => fresh.includes(order)).map(order => <InboxRow key={order.id} order={order} merchant={merchant} lead />)}</View>}
        {shown.some(order => !fresh.includes(order)) && <Plate style={{ marginTop: space[1] }}>{shown.filter(order => !fresh.includes(order)).map(order => <InboxRow key={order.id} order={order} merchant={merchant} />)}</Plate>}
      </>}
    {!shopProfile && <Plate style={{ marginTop: space[4] }}><PlateRow style={{ paddingHorizontal: space[4] }}>
      <ListRow icon="storefront-outline" label={c.merchantMode} onPress={() => router.push('/merchant/shop')} />
    </PlateRow></Plate>}
  </Screen>;
}

/** The last orders saved on this phone while the connection is down: what is on the counter, and the code a captain will ask for. */
function SavedOrders({ rows, onRetry }: { rows: MerchantSnapshot['orders']; onRetry: () => void }) {
  const { c, money } = useCopy();
  return <View>
    <Txt variant="label" style={{ marginBottom: space[2] }}>{c.merchantOffline}</Txt>
    <Plate>{rows.map(row => <PlateRow key={row.id} pad style={{ gap: space[1] }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Txt variant="title" style={{ fontVariant: ['tabular-nums'] }}>{ltr(`W-${String(row.id).padStart(5, '0')}`)}</Txt>
        <Txt variant="label">{c[`merchantFilter_${row.bucket}`]}</Txt>
      </Row>
      <Txt variant="caption">{fill(c.merchantLines, { n: row.lines, r: money(row.goodsAgorot / 100) })}</Txt>
      {!!row.pickupCode && <Txt variant="label">{`${c.shopPickupCode}: ${ltr(row.pickupCode)}`}</Txt>}
    </PlateRow>)}</Plate>
    <Button title={c.retry} variant="ghost" icon="refresh-outline" onPress={onRetry} />
  </View>;
}

function InboxRow({ order, merchant, lead = false }: { order: Order; merchant: Merchant; lead?: boolean }) {
  const { colors, palette, shadow } = useTheme();
  const { c, money, language } = useCopy();
  const s = order.shop!;
  const acceptDeadline = shopAcceptDeadline(order);
  const requested = acceptDeadline !== null;
  const clock = useCountdown(acceptDeadline, c.merchantAcceptLeft, c.shopAcceptExpired);
  const step = order.status === 'cancelled' ? (s.cancelReason ? c[`shopCancel_${s.cancelReason}`] : c.cancelled)
    : order.status === 'completed' ? c.completed : order.status === 'returning' ? c.merchantReturning : order.status === 'returned' ? c.returned
    : s.state ? c[`merchantState_${s.state}`] : c.merchantStateNew;
  const code = ltr(`W-${String(order.id).padStart(5, '0')}`);
  const live = s.lines.filter(l => !l.removed);
  const summary = live.slice(0, 2).map(l => `${isolate(language === 'ar' ? l.nameAr : l.nameEn)} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`).join(language === 'ar' ? '، ' : ', ')
    + (live.length > 2 ? `${language === 'ar' ? '، ' : ', '}${fill(c.merchantMoreItems, { n: live.length - 2 })}` : '');
  const lines = fill(c.merchantLines, { n: live.length, r: money(s.goodsAgorot / 100) });
  const deadline = requested ? clock.left === 0 ? c.shopAcceptExpired : fill(c.merchantAcceptTimer, { t: ltr(clock.text) }) : '';
  const deadlineTone = acceptDeadlineTone(clock.left * 1000);
  const deadlineColor = deadlineTone === 'red' ? palette.error : deadlineTone === 'amber' ? palette.warn : colors.onSign;
  const label = [code, step, summary, lines, deadline].filter(Boolean).join(', ');
  if (lead) return <Press onPress={() => router.push(`/merchant/order/${order.id}`)} accessibilityLabel={label} containerStyle={{ marginBottom: space[3] }}
    style={[{ backgroundColor: colors.sign, borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[3] }, shadow]}>
    <Row gap={space[3]}>
      <Txt variant="h2" style={{ flex: 1, color: colors.onSign }}>{step}</Txt>
      <Txt variant="label" style={{ color: colors.onSignSoft, fontVariant: ['tabular-nums'] }}>{code}</Txt>
    </Row>
    <Row gap={space[1]} style={{ marginTop: space[1] }}>{live.slice(0, 3).map(line => <ItemPicture key={line.id} item={line} kind={kindOf(merchant)} size={44} />)}</Row>
    {!!summary && <Txt variant="caption" style={{ color: colors.onSign }}>{summary}</Txt>}
    <Txt variant="label" style={{ color: colors.onSign, fontVariant: ['tabular-nums'] }}>{lines}</Txt>
        {!!deadline && <Row gap={space[2]}><Ionicons name={deadlineTone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={22} color={deadlineColor} />
          <Txt variant="h1" style={{ color: deadlineColor, fontVariant: ['tabular-nums'] }}>{deadline}</Txt></Row>}
  </Press>;
  return <Press onPress={() => router.push(`/merchant/order/${order.id}`)} accessibilityLabel={label}
    style={{ backgroundColor: palette.card, paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1] }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Txt variant="title" style={{ flexGrow: 1, flexShrink: 0, fontVariant: ['tabular-nums'] }}>{code}</Txt>
      {requested ? <Txt variant="label" style={{ color: palette.warn }}>{step}</Txt> : <Badge label={step} status={order.status} />}
    </Row>
    <Row gap={space[1]} style={{ marginTop: space[1] }}>{live.slice(0, 3).map(line => <ItemPicture key={line.id} item={line} kind={kindOf(merchant)} size={44} />)}</Row>
    {!!summary && <Txt variant="caption">{summary}</Txt>}
    <Txt variant="caption">{lines}</Txt>
      {!!deadline && <Txt variant="title" style={{ color: acceptDeadlineTone(clock.left * 1000) === 'red' ? palette.error : acceptDeadlineTone(clock.left * 1000) === 'amber' ? palette.warn : palette.ink, fontVariant: ['tabular-nums'] }}>{deadline}</Txt>}
  </Press>;
}

/** ACC-06: shop name, category, pin, phone, trade licence and its expiry. An admin approves it (MER-08). */
function Apply({ onDone }: { onDone: () => void }) {
  const { c, language, err } = useCopy();
  const { me, switchMode } = useSession();
  const [name, setName] = useState('');
  const [kind, setKind] = useState(() => shopKindByKey('grocery')!);
  const [town, setTown] = useState<CityId>('tulkarm');
  const [point, setPoint] = useState<Point | null>(null);
  const [picking, setPicking] = useState(false);
  const [phone, setPhone] = useState(me?.user.phone ?? '');
  const [licence, setLicence] = useState('');
  const [expiry, setExpiry] = useState('');
  const [expiryTouched, setExpiryTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [today] = useState(() => Date.now());
  const once = useOnce();
  const expiresAt = licenceExpiryFromText(expiry);
  const expiryError = licenceExpiryError(expiry, today, expiryTouched) ? c.merchantExpiryNeeded : undefined;
  const reason = name.trim().length < 2 ? c.merchantNameNeeded : !point ? c.shopPinNeeded : licence.trim().length < 2 ? c.merchantLicenceNeeded
    : !(expiresAt > today) ? c.merchantExpiryNeeded : '';
  async function apply() {
    await once(async () => {
      setBusy(true); setError('');
      try {
        try {
          await api('/merchant/apply', { name: name.trim(), kind: kind.key, category: kind.category, city: town, point, phone, licenceNo: licence.trim(), licenceExpiresAt: expiresAt });
        } catch (error) {
          if (!me?.accountProfile || !(error instanceof ApiError && error.message === 'merchant_exists')) throw error;
        }
        if (me?.accountProfile) await switchMode('shop');
        onDone();
      }
      catch (e) { setError(err(e)); }
      finally { setBusy(false); }
    });
  }
  const centre = city(town);
  const outsideTown = fill(c.err_shop_pin_outside_town, { town: city(town)[language] });
  return <Screen>
    <Header title={c.merchantApplyTitle} back />
    <Txt style={{ marginBottom: space[2] }}>{c.merchantApplyBody}</Txt>
    <Field label={c.merchantName} value={name} onChangeText={setName} maxLength={80} />
    <Txt variant="label">{c.merchantCategory}</Txt>
    <KindGrid value={kind.key} onChange={setKind} label={c.merchantCategory} />
    <Txt variant="label" style={{ marginTop: space[2] }}>{c.merchantTown}</Txt>
    <Choices label={c.merchantTown} value={town} onChange={t => { setTown(t); setPoint(null); }} items={serviceCities.map(x => ({ key: x.id, label: x[language] }))} />
    <Button title={point ? c.shopPinChange : c.merchantPinSet} variant={point ? 'outline' : 'soft'} icon="storefront-outline" onPress={() => setPicking(true)} />
    <Field label={c.merchantPhone} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" />
    <Field label={c.merchantLicence} value={licence} onChangeText={setLicence} maxLength={60} />
    <Field label={c.merchantExpiry} value={expiry} onChangeText={v => setExpiry(licenceExpiryText(v))} onBlur={() => setExpiryTouched(true)} placeholder="2027-12-31" keyboardType="number-pad" maxLength={10} error={expiryError} />
    <ErrorText>{error}</ErrorText>
    {/* After every field: it declares the licence and expiry, which must be on screen when it is pressed. */}
    <Button title={c.merchantApply} loading={busy} disabled={!!reason} reason={reason || undefined} onPress={apply} />
    {picking && <PinSheet title={c.merchantPinSet} start={point ?? centre} onClose={() => setPicking(false)} pointIssue={p => servedCity(p) === town ? undefined : outsideTown} onConfirm={p => {
      setPicking(false);
      if (servedCity(p) !== town) { setError(outsideTown); return; }
      setPoint(p); setError('');
    }} />}
  </Screen>;
}
