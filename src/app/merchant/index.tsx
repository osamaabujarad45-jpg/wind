import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { AppState, useWindowDimensions, View } from 'react-native';
import { ApiError, api, useApi } from '../../api';
import { serverNow } from '../../api-clock';
import { apiSessionRevision, apiSessionSigningOut, subscribeApiSessionRevision } from '../../api-client';
import { cacheMerchantOrders, merchantSnapshotRemainingMs, savedMerchantOrders, watchSavedMerchantOrders } from '../../merchant-offline';
import { ShopApplication, type ShopSubmission } from '../../merchant-application';
import { acceptDeadlineTone, bucketCounts, filterOrders, merchantFilters, type MerchantFilter, type MerchantSnapshot } from '../../merchant-orders';
import { counterProblem, merchantStep } from '../../merchant-order-state';
import { weekKey } from '../../merchant-schedule';
import { MerchantControls, merchantOpeningLabel, merchantStatus } from '../../merchant-settings';
import { ProfileButton } from '../../profile-switch';
import { isOpen, isolate, ltr, type Merchant, type Order } from '../../model';
import { ItemPicture } from '../../shop-pictures';
import { kindOf } from '../../shop-art';
import { localAlert, useNewIds } from '../../local-alert';
import { registerNativePush } from '../../native-push';
import { useSession } from '../../session';
import { qtyLabel, shopAcceptDeadline, shopAcceptable, useMerchantAcceptClock } from '../../shop-ui';
import { Badge, Button, Choices, confirm, Empty, ErrorText, fill, Header, ListRow, Loading, Press, Row, Screen, size, Txt, useCopy } from '../../ui';
import { radius, space } from '../../theme';
import { Plate, PlateRow } from '../../order-plates';
import { useTheme } from '../../theme-context';
import { useTextScale } from '../../use-text-scale';
import { wrapAbove } from '../../text-scale';
import { SkeletonList } from '../../wind-kit';
import Ionicons from '@expo/vector-icons/Ionicons';

function useInboxClock(orders?: Order[]) {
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
  return now;
}

function ownsSnapshot(snapshot: MerchantSnapshot, actorId?: number, merchantId?: number) {
  return snapshot.actorId === actorId && snapshot.merchantId === merchantId;
}

function useSavedInbox({ actorId, merchantId, orders, canReadSaved, sessionRev }: {
  actorId?: number; merchantId?: number; orders?: Order[]; canReadSaved: boolean; sessionRev: number;
}) {
  const [saved, setSaved] = useState<{ snapshot: MerchantSnapshot; sessionRev: number } | null>(null);
  // The shop's own orders are kept encrypted for this session, so a lost connection mid-preparation still shows the counter.
  useEffect(() => {
    if (!orders) return;
    if (actorId !== undefined && merchantId !== undefined) void cacheMerchantOrders(actorId, merchantId, orders);
  }, [actorId, merchantId, orders]);
  useEffect(() => {
    if (!canReadSaved) return;
    if (actorId === undefined || merchantId === undefined) return;
    let current = true;
    void savedMerchantOrders(actorId, merchantId).then(snapshot => {
      if (!snapshot || !current) return;
      if (currentSession(sessionRev)) setSaved({ snapshot, sessionRev });
    }).catch(() => undefined);
    return () => { current = false; setSaved(null); }; // the next offline spell reads its own copy
  }, [canReadSaved, actorId, merchantId, sessionRev]);
  const scopedSaved = canReadSaved && saved?.sessionRev === sessionRev &&
    ownsSnapshot(saved.snapshot, actorId, merchantId) ? saved : null;
  useEffect(() => {
    if (!scopedSaved) return;
    return watchSavedMerchantOrders(scopedSaved.snapshot, () => setSaved(current => current === scopedSaved ? null : current),
      check => AppState.addEventListener('change', check));
  }, [scopedSaved]);
  return scopedSaved && merchantSnapshotRemainingMs(scopedSaved.snapshot) > 0 ? scopedSaved.snapshot : null;
}

function inboxQueue(orders: Order[], now: number, filter: MerchantFilter | null) {
  const open = orders.filter(isOpen);
  // Put the most urgent requests first, even if the server returned a different order.
  const fresh = open.filter(order => shopAcceptable(order, now))
    .sort((a, b) => (shopAcceptDeadline(a) ?? Infinity) - (shopAcceptDeadline(b) ?? Infinity));
  const awaiting = new Set(fresh);
  const waiting = open.filter(order => !awaiting.has(order));
  const ordered = [...fresh, ...waiting.filter(counterProblem), ...waiting.filter(order => !counterProblem(order)), ...orders.filter(order => !isOpen(order))];
  const counts = bucketCounts(ordered);
  const defaultFilter = fresh.length ? 'new' : waiting.some(counterProblem) ? 'preparing' : null;
  const activeFilter = pickInboxFilter(filter, defaultFilter, counts);
  const shown = filterOrders(ordered, activeFilter);
  const requests = shown.filter(order => awaiting.has(order));
  const rest = shown.filter(order => !awaiting.has(order));
  return { openCount: open.length, fresh, counts, activeFilter, requests, rest };
}

function pickInboxFilter(filter: MerchantFilter | null, fallback: MerchantFilter | null, counts: Record<MerchantFilter, number>) {
  if (filter && counts[filter] > 0) return filter;
  return fallback ?? merchantFilters.find(key => counts[key] > 0) ?? filter ?? 'new';
}

export default function MerchantHome() {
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
  const [filter, setFilter] = useState<MerchantFilter | null>(null);
  const actorId = me?.user?.id, merchantId = merchant?.id;
  const offline = !!inbox.error && !orders;
  const canReadSaved = offline && !signingOut && !apiSigningOut;
  const freshSaved = useSavedInbox({ actorId, merchantId, orders, canReadSaved, sessionRev });
  const now = useInboxClock(orders);

  // Without phone push (local-alert.ts), an order that arrives while the inbox is open rings once.
  useNewIds(orders?.filter(order => isOpen(order) && shopAcceptable(order, serverNow())).map(order => order.id), arrived =>
    localAlert(arrived.length === 1 ? c.merchantNewOrder : fill(c.merchantNewOrders, { n: arrived.length }), merchant?.name ?? '', '/merchant'));

  const { openCount, fresh, counts, activeFilter, requests, rest } = inboxQueue(orders ?? [], now, filter);

  if (!mine.data) return <Screen><Header title={c.merchantMode} back={!shopProfile} />{mine.error ? <Loading failed onRetry={mine.reload} error={mine.error} /> : <SkeletonList rows={4} />}</Screen>;
  if (!merchant || rejectedApplication(merchant)) {
    const applicationKey = [sessionRev, actorId, merchantId, merchant?.rejectedAt].join('.');
    return <Apply key={applicationKey} shop={mine.data.merchant} onDone={mine.reload} onSaved={mine.setData} />;
  }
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
    <InboxShopStatus merchant={merchant} reload={mine.reload} shopProfile={shopProfile} />
    {!shopProfile && <Row style={{ flexWrap: 'wrap', marginBottom: space[2] }}>
      <Txt variant="label">{c.merchantOpenOrders}</Txt><Txt variant="label" style={{ fontVariant: ['tabular-nums'] }}>{openCount}</Txt>
    </Row>}
    {!!inbox.error && inbox.data && <ErrorText>{err(inbox.error)}</ErrorText>}
    {inbox.data && <InboxFilters counts={counts} value={activeFilter} onChange={setFilter} />}
    {!inbox.data ? (freshSaved && freshSaved.orders.length ? <SavedOrders rows={freshSaved.orders} onRetry={inbox.reload} /> : inbox.error ? <Loading failed onRetry={inbox.reload} error={inbox.error} /> : <SkeletonList rows={4} />)
      : !requests.length && !rest.length ? <Empty icon="file-tray-outline" title={c.merchantNoOrders} />
      : <>
        {requests.length > 0 && <View style={{ marginTop: space[2] }}>
          {requests.map((order, index) => <InboxRow key={order.id} order={order} merchant={merchant} lead={index === 0 ? 'first' : 'next'} />)}
        </View>}
        {rest.length > 0 && <Plate style={{ marginTop: space[1] }}>
          {rest.map(order => <InboxRow key={order.id} order={order} merchant={merchant} />)}
        </Plate>}
      </>}
    {!shopProfile && <Plate style={{ marginTop: space[4] }}><PlateRow style={{ paddingHorizontal: space[4] }}>
      <ListRow icon="storefront-outline" label={c.merchantMode} onPress={() => router.push('/merchant/shop')} />
    </PlateRow></Plate>}
  </Screen>;
}

function InboxShopStatus({ merchant, reload, shopProfile }: {
  merchant: Merchant; reload: () => Promise<unknown>; shopProfile: boolean;
}) {
  const { c, language } = useCopy();
  const { palette } = useTheme();
  const { nextOpening, pausedNew, status } = merchant;
  const acceptsOrders = status === 'active' && !pausedNew;
  const canReopen = shopProfile && !acceptsOrders;
  return <Plate>
    <PlateRow pad><Row gap={space[3]} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <Txt variant="title" style={{ flexShrink: 1 }}>{isolate(merchant.name)}</Txt>
      <Row gap={space[2]} style={{ flexShrink: 1 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: merchant.open ? palette.olive : palette.field }} />
        <Txt variant="label" style={{ flexShrink: 1 }}>{merchantStatus(merchant, c)}</Txt>
      </Row>
    </Row>
    {nextOpening && <Txt variant="label">{merchantOpeningLabel(nextOpening, c, language)}</Txt>}</PlateRow>
    {canReopen && <PlateRow pad><MerchantControls merchant={merchant} reload={reload} pinned /></PlateRow>}
  </Plate>;
}

function InboxFilters({ counts, value, onChange }: {
  counts: Record<MerchantFilter, number>; value: MerchantFilter; onChange: (next: MerchantFilter) => void;
}) {
  const { c } = useCopy();
  const { width } = useWindowDimensions();
  const scale = useTextScale();
  // Choices already halves the row at large text. Reserve room for “Preparing 0”
  // (88 dp in the kit face) and the two insets before asking it to wrap again.
  const perRow = scale > wrapAbove ? 2 : 4;
  const crowded = width - 2 * size.gutter < perRow * (88 * scale + 2 * space[2]);
  return <Choices tabs="underline" columns={crowded ? 2 : undefined} label={c.merchantInbox} value={value} onChange={onChange}
    items={merchantFilters.map(key => ({ key, label: `${c[`merchantFilter_${key}`]} ${counts[key]}` }))} />;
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

function InboxRow({ order, merchant, lead }: { order: Order; merchant: Merchant; lead?: 'first' | 'next' }) {
  const { colors, palette, shadow } = useTheme();
  const { c, money, language } = useCopy();
  const s = order.shop!;
  const acceptDeadline = shopAcceptDeadline(order);
  const requested = acceptDeadline !== null;
  const clock = useMerchantAcceptClock(acceptDeadline, s.shopAcceptUntil);
  const step = merchantStep(c, order);
  const code = ltr(`W-${String(order.id).padStart(5, '0')}`);
  const live = s.lines.filter(l => !l.removed);
  const summary = live.slice(0, 2).map(l => `${isolate(language === 'ar' ? l.nameAr : l.nameEn)} ${qtyLabel(l.qtyMilli, l.byWeight, c)}`).join(language === 'ar' ? '، ' : ', ')
    + (live.length > 2 ? `${language === 'ar' ? '، ' : ', '}${fill(c.merchantMoreItems, { n: live.length - 2 })}` : '');
  const lines = fill(c.merchantLines, { n: live.length, r: money(s.goodsAgorot / 100) });
  const deadline = requested ? clock.left === 0 ? c.shopAcceptExpired : fill(c.merchantAcceptTimer, { t: ltr(clock.text) }) : '';
  const deadlineTone = acceptDeadlineTone(clock.left * 1000);
  const deadlineColor = { red: palette.error, amber: palette.warn, ink: lead ? colors.onSign : palette.ink }[deadlineTone];
  const warning = lead === 'first' && clock.left > 0 ? clock.warning : '';
  const label = [code, step, summary, lines, deadline, warning].filter(Boolean).join(', ');
  if (lead) return <Press onPress={() => router.push(`/merchant/order/${order.id}`)} accessibilityLabel={label} containerStyle={{ marginBottom: space[3] }}
    style={[{ backgroundColor: colors.sign, borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[3] }, shadow]}>
    <Row gap={space[3]}>
      <Txt variant="h2" style={{ flex: 1, color: colors.onSign }}>{step}</Txt>
      <Txt variant="label" style={{ color: colors.onSignSoft, fontVariant: ['tabular-nums'] }}>{code}</Txt>
    </Row>
    <Row gap={space[1]} style={{ marginTop: space[1] }}>{live.slice(0, 3).map(line => <ItemPicture key={line.id} item={line} kind={kindOf(merchant)} size={44} />)}</Row>
    {!!summary && <Txt variant="caption" style={{ color: colors.onSign }}>{summary}</Txt>}
    <Txt variant="label" style={{ color: colors.onSign, fontVariant: ['tabular-nums'] }}>{lines}</Txt>
    {!!deadline && <Row gap={space[2]}>
      <Ionicons name={deadlineTone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={22} color={deadlineColor} />
      <Txt variant="title" style={{ flex: 1, color: deadlineColor, fontVariant: ['tabular-nums'] }}>{deadline}</Txt>
    </Row>}
    {!!warning && <Txt variant="caption" style={{ color: colors.onSignSoft }}>{warning}</Txt>}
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
    {!!deadline && <Txt variant="title" style={{ color: deadlineColor, fontVariant: ['tabular-nums'] }}>{deadline}</Txt>}
  </Press>;
}

function rejectedApplication(shop: Merchant) {
  return shop.status === 'pending' && shop.rejectedAt != null;
}

function currentSession(revision: number) {
  return revision === apiSessionRevision() && !apiSessionSigningOut();
}

type ApplicationScreen = {
  shop: Merchant | null;
  onDone: () => Promise<unknown>;
  onSaved: (response: { merchant: Merchant }) => void;
};

async function sendApplication(input: ShopSubmission, shop: Merchant | null, registerProfile: boolean) {
  const stamp = shop && { expectedRejectedAt: shop.rejectedAt, expectedUpdatedAt: shop.updatedAt };
  try {
    return await api<{ merchant: Merchant }>('/merchant/apply', { ...input, ...stamp });
  } catch (error) {
    // First registration can finish before the profile switch is interrupted.
    if (!registerProfile) throw error;
    if (!(error instanceof ApiError) || error.message !== 'merchant_exists') throw error;
  }
}

function applicationConflict(error: unknown) {
  if (!(error instanceof ApiError)) return false;
  return ['settings_changed', 'merchant_exists', 'shop_hours_changed'].includes(error.message);
}

async function submitForReview(screen: ApplicationScreen, input: ShopSubmission, register: boolean, revision: number) {
  try {
    return await sendApplication(input, screen.shop, register);
  } catch (error) {
    if (applicationConflict(error) && currentSession(revision)) await screen.onDone();
    throw error;
  }
}

function useApplicationSubmit(screen: ApplicationScreen) {
  const { me, switchMode } = useSession();
  const revision = apiSessionRevision();
  const registerProfile = !screen.shop && !!me?.accountProfile;
  return async (input: ShopSubmission) => {
    if (!currentSession(revision)) return;
    const saved = await submitForReview(screen, input, registerProfile, revision);
    if (!currentSession(revision)) return;
    if (registerProfile) await switchMode('shop');
    else if (saved) screen.onSaved(saved);
    if (currentSession(revision)) await screen.onDone();
  };
}

function ApplicationHeader({ shop }: { shop: Merchant | null }) {
  const { c } = useCopy();
  const { me } = useSession();
  const message = shop ? isolate(shop.rejectReason ?? '') : c.merchantApplyBody;
  return <>
    <Header title={shop ? c.merchantRejected : c.merchantApplyTitle} back={me?.accountProfile?.mode !== 'shop'} />
    <Txt selectable={!!shop} style={{ marginBottom: space[2] }}>{message}</Txt>
  </>;
}

function applicationRevision(shop: Merchant | null) {
  return shop ? [shop.id, shop.updatedAt, shop.payoutTermsVersion, weekKey(shop.hours)].join('/') : 'new';
}

/** A refocus can fetch a newer address or week. Keep an older draft paired with its original. */
function Apply({ shop, onDone, onSaved }: ApplicationScreen) {
  const { c } = useCopy();
  const [original, setOriginal] = useState(shop);
  const submit = useApplicationSubmit({ shop: original, onDone, onSaved });
  const reload = () => confirm(c.merchantReplaceEdits, () => setOriginal(shop), c.merchantLoadChanges, c.cancel);
  return <Screen onRefresh={shop ? onDone : undefined}>
    <ApplicationHeader shop={shop} />
    <ShopApplication key={applicationRevision(original)} shop={original ?? undefined} submit={submit}
      loadChanges={applicationRevision(original) !== applicationRevision(shop) ? reload : undefined} />
  </Screen>;
}
