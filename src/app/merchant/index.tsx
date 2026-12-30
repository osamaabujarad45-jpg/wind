import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { AppState, View } from 'react-native';
import { ApiError, api, useApi } from '../../api';
import { serverNow } from '../../api-clock';
import { apiSessionRevision, apiSessionSigningOut, subscribeApiSessionRevision } from '../../api-client';
import { cacheMerchantOrders, merchantSnapshotRemainingMs, savedMerchantOrders, watchSavedMerchantOrders } from '../../merchant-offline';
import { licenceExpiryError, licenceExpiryText } from '../../merchant-input';
import { bucketCounts, filterOrders, merchantFilters, type MerchantFilter, type MerchantSnapshot } from '../../merchant-orders';
import { MerchantBusy, MerchantControls, MerchantDaysOff, MerchantHours, MerchantPrep, MerchantStatement, merchantStatus, useMerchantStatement } from '../../merchant-settings';
import { ProfileButton } from '../../profile-switch';
import { city, isOpen, isolate, licenceExpiryFromText, ltr, servedCity, serviceCities, type CityId, type Merchant, type Order, type Point } from '../../model';
import { shopKindByKey } from '../../shop-kinds';
import { KindGrid } from '../../shop-pictures';
import { localAlert, useNewIds } from '../../local-alert';
import { registerNativePush } from '../../native-push';
import PinSheet from '../../pin-sheet';
import { useSession } from '../../session';
import { useOnce } from '../../use-once';
import { shopAcceptDeadline, shopAcceptable, useCountdown } from '../../shop-ui';
import { Badge, Button, Choices, Empty, ErrorText, Field, fill, Header, ListRow, Loading, Press, Row, Screen, Txt, useCopy } from '../../ui';
import { radius, space } from '../../theme';
import { LightFilter } from '../../light-filter';
import { Plate, PlateRow } from '../../order-plates';
import { useTheme } from '../../theme-context';
import { Banner, SkeletonList } from '../../wind-kit';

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
  const statement = useMerchantStatement(working && !shopProfile);
  const orders = inbox.data?.orders;
  const [filter, setFilter] = useState<MerchantFilter>('all');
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

  if (!mine.data) return <Screen><Header title={c.merchantMode} back={!shopProfile} />{mine.error ? <Loading failed onRetry={mine.reload} error={mine.error} /> : <SkeletonList rows={4} />}</Screen>;
  if (!merchant) return <Apply key={me?.user.id} onDone={mine.reload} />;
  if (merchant.status === 'pending' && merchant.declined) return <Apply key={`declined-${merchant.id}`} refused={merchant} onDone={mine.reload} />;
  if (merchant.status === 'pending') return <Screen onRefresh={mine.reload}>
    <Header title={isolate(merchant.name)} back={!shopProfile} />
    <Empty icon="hourglass-outline" title={c.merchantPending} body={shopProfile ? c.merchantDraftCatalogue : c.merchantPendingBody} />
    {shopProfile && <View style={{ gap: space[2], marginTop: space[3] }}>
      <Button title={c.merchantCatalogue} icon="pricetags-outline" onPress={() => router.push('/merchant/catalogue')} />
      <Button title={c.merchantHours} icon="time-outline" variant="outline" onPress={() => router.push('/merchant/shop')} />
    </View>}
  </Screen>;

  const open = (orders ?? []).filter(isOpen);
  // The clock that runs out first is answered first.
  const fresh = open.filter(order => shopAcceptable(order, now)).sort((a, b) => (shopAcceptDeadline(a) ?? Infinity) - (shopAcceptDeadline(b) ?? Infinity));
  const ordered = [...fresh, ...open.filter(order => !fresh.includes(order)), ...(orders ?? []).filter(order => !isOpen(order))];
  const counts = bucketCounts(ordered);
  const shown = filterOrders(ordered, filter);
  const freshLabel = fresh.length === 1 ? c.merchantNewOrder : fill(c.merchantNewOrders, { n: fresh.length });

  const footer = fresh.length > 0
    ? <Button title={freshLabel} icon="receipt-outline" onPress={() => {
      const at = serverNow();
      const next = fresh.find(order => shopAcceptable(order, at));
      if (next) router.push(`/merchant/order/${next.id}`);
    }} />
    : undefined;
  return <Screen onRefresh={() => Promise.all([mine.reload(), inbox.reload(), statement.reload()])} footer={footer}>
    <Header title={c.merchantInbox} back={!shopProfile} right={shopProfile ? <ProfileButton /> : undefined} />
    {!!mine.error && <ErrorText>{err(mine.error)}</ErrorText>}
    {/* An order that waits for an answer comes before everything, on its own sign with its clock. */}
    {shown.filter(order => fresh.includes(order)).map(order => <InboxRow key={order.id} order={order} lead />)}
    <Plate>
      <PlateRow pad><Row gap={space[3]}>
        <Txt variant="title" style={{ flex: 1 }}>{isolate(merchant.name)}</Txt>
        <Row gap={space[2]}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: merchant.status === 'active' && !merchant.pausedNew ? palette.olive : palette.field }} />
          <Txt variant="label" style={{ flexShrink: 1 }}>{merchantStatus(merchant, c)}</Txt>
        </Row>
      </Row></PlateRow>
      {merchant.status === 'active' && <PlateRow style={{ paddingHorizontal: space[4] }}><MerchantBusy merchant={merchant} reload={mine.reload} /></PlateRow>}
    </Plate>
    {!shopProfile && <Row style={{ flexWrap: 'wrap', marginBottom: space[2] }}>
      <Txt variant="label">{c.merchantOpenOrders}</Txt><Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{open.length}</Txt>
    </Row>}
    {!!inbox.error && inbox.data && <ErrorText>{err(inbox.error)}</ErrorText>}
    {inbox.data && <LightFilter label={c.merchantInbox} value={filter} onChange={setFilter}
      items={merchantFilters.map(key => ({ key, label: `${c[`merchantFilter_${key}`]} ${counts[key]}` }))} />}
    {!inbox.data ? (freshSaved && freshSaved.orders.length ? <SavedOrders rows={freshSaved.orders} onRetry={inbox.reload} /> : inbox.error ? <Loading failed onRetry={inbox.reload} error={inbox.error} /> : <SkeletonList rows={4} />)
      : shown.length === 0 ? <Empty icon="file-tray-outline" title={c.merchantNoOrders} action={filter !== 'all'
        ? <Button title={c.seeAll} variant="soft" onPress={() => setFilter('all')} />
        : <Button title={c.merchantCatalogue} variant="soft" onPress={() => router.push('/merchant/catalogue')} />} />
      : shown.some(order => !fresh.includes(order)) && <Plate style={{ marginTop: space[1] }}>{shown.filter(order => !fresh.includes(order)).map(order => <InboxRow key={order.id} order={order} />)}</Plate>}
    {!shopProfile && <>
      <Plate style={{ marginTop: space[4], marginBottom: space[5] }}>
        <PlateRow style={{ paddingHorizontal: space[4] }}><ListRow icon="pricetags-outline" label={c.merchantCatalogue} onPress={() => router.push('/merchant/catalogue')} /></PlateRow>
        <PlateRow pad><MerchantControls merchant={merchant} reload={mine.reload} /></PlateRow>
      </Plate>
      <Plate>
        <MerchantHours merchant={merchant} reload={mine.reload} />
        <MerchantDaysOff merchant={merchant} reload={mine.reload} />
        <MerchantPrep merchant={merchant} reload={mine.reload} />
      </Plate>
      <Plate><MerchantStatement {...statement} /></Plate>
    </>}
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

function InboxRow({ order, lead = false }: { order: Order; lead?: boolean }) {
  const { colors, palette, shadow } = useTheme();
  const { c, money } = useCopy();
  const s = order.shop!;
  const acceptDeadline = shopAcceptDeadline(order);
  const requested = acceptDeadline !== null;
  const clock = useCountdown(acceptDeadline, c.merchantAcceptLeft, c.shopAcceptExpired);
  const step = order.status === 'cancelled' ? (s.cancelReason ? c[`shopCancel_${s.cancelReason}`] : c.cancelled)
    : order.status === 'completed' ? c.completed : order.status === 'returning' ? c.merchantReturning : order.status === 'returned' ? c.returned
    : s.state ? c[`merchantState_${s.state}`] : c.merchantStateNew;
  const code = ltr(`W-${String(order.id).padStart(5, '0')}`);
  const lines = fill(c.merchantLines, { n: s.lines.filter(l => !l.removed).length, r: money(s.goodsAgorot / 100) });
  const deadline = requested ? clock.left === 0 ? c.shopAcceptExpired : fill(c.merchantAcceptTimer, { t: ltr(clock.text) }) : '';
  const label = [code, step, lines, deadline].filter(Boolean).join(', ');
  if (lead) return <Press onPress={() => router.push(`/merchant/order/${order.id}`)} accessibilityLabel={label} containerStyle={{ marginBottom: space[3] }}
    style={[{ backgroundColor: colors.sign, borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[3] }, shadow]}>
    <Row gap={space[3]}>
      <Txt variant="h2" style={{ flex: 1, color: colors.onSign }}>{step}</Txt>
      <Txt variant="label" style={{ color: colors.onSignSoft, fontVariant: ['tabular-nums'] }}>{code}</Txt>
    </Row>
    <Txt variant="label" style={{ color: colors.onSign, fontVariant: ['tabular-nums'] }}>{lines}</Txt>
    <Txt variant="h1" style={{ color: clock.left < 60 ? palette.error : colors.onSign, fontVariant: ['tabular-nums'] }}>{deadline}</Txt>
  </Press>;
  return <Press onPress={() => router.push(`/merchant/order/${order.id}`)} accessibilityLabel={label}
    style={{ backgroundColor: palette.card, paddingHorizontal: space[4], paddingVertical: space[3], gap: space[1] }}>
    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <Txt variant="title" style={{ flexGrow: 1, flexShrink: 0, fontVariant: ['tabular-nums'] }}>{code}</Txt>
      {requested ? <Txt variant="label" style={{ color: palette.warn }}>{step}</Txt> : <Badge label={step} status={order.status} />}
    </Row>
    <Txt variant="caption">{lines}</Txt>
    {!!deadline && <Txt variant="title" style={{ color: clock.left < 60 ? palette.error : palette.warn, fontVariant: ['tabular-nums'] }}>{deadline}</Txt>}
  </Press>;
}

/** ACC-06: shop name, category, pin, phone, trade licence and its expiry. An admin approves it (MER-08). */
/** `refused`: the same shop applies again, starting from what it sent. */
function Apply({ refused, onDone }: { refused?: Merchant; onDone: () => void }) {
  const { c, language, err } = useCopy();
  const { me, switchMode } = useSession();
  const [name, setName] = useState(refused?.name ?? '');
  const [kind, setKind] = useState(() => shopKindByKey(refused?.kind ?? 'grocery')!);
  const [town, setTown] = useState<CityId>(refused?.city ?? 'tulkarm');
  const [point, setPoint] = useState<Point | null>(refused?.point ?? null);
  const [picking, setPicking] = useState(false);
  const [phone, setPhone] = useState(refused?.phone ?? me?.user.phone ?? '');
  const [licence, setLicence] = useState(refused?.licenceNo ?? '');
  const [expiry, setExpiry] = useState(refused?.licenceExpiresAt ? new Date(refused.licenceExpiresAt).toISOString().slice(0, 10) : '');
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
        if (me?.accountProfile && me.accountProfile.mode !== 'shop') await switchMode('shop');
        onDone();
      }
      catch (e) { setError(err(e)); }
      finally { setBusy(false); }
    });
  }
  const centre = city(town);
  const outsideTown = fill(c.err_shop_pin_outside_town, { town: city(town)[language] });
  return <Screen>
    <Header title={c.merchantApplyTitle} back={me?.accountProfile?.mode !== 'shop'} />
    {refused && <Banner icon="chatbubble-ellipses-outline" text={c.profileState_rejected} action={c.support} onAction={() => router.push('/support')} />}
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
