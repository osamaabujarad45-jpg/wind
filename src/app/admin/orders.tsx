import { useRef, useState, type ReactElement } from 'react';
import { useOnce } from '../../use-once';
import { FlatList, Linking, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AdminActions, AdminDisclosure, AdminLine, AdminStatus, AdminTabs, useAdminColumns } from '../../admin-layout';
import { api, useApi } from '../../api';
import { fill, statusText } from '../../copy';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../../theme-context';
import { isolate, latinDigits, ltr, orderCode, type Order, type OrderStatus, type SafetyKind } from '../../model';
import { MoreOrders, serviceMeta, tripTitle, useFormat, useOrders } from '../../parts';
import { Badge, Button, Empty, ErrorText, Field, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Txt, useCopy, confirm, usePullRefresh, iconSize } from '../../ui';
import { SkeletonList } from '../../wind-kit';
import { PendingShopRefunds } from '../../shop-money-recovery';

type Filter = 'all' | 'disputes' | 'safety' | OrderStatus;
const filters: Filter[] = ['all', 'safety', 'on_hold', 'disputes', 'searching', 'assigned', 'at_pickup', 'in_transit', 'returning', 'completed', 'returned', 'cancelled'];
type DisputeRow = { id: number; orderId: number; reason: string; status: 'open' | 'resolved'; resolution: string | null;
  resolvedBy?: number | null; resolvedByName?: string | null; resolvedAt?: number | null; customerName: string };

export default function AdminOrders() {
  const { c, err, language } = useCopy();
  const columns = useAdminColumns();
  const { filter } = useLocalSearchParams<{ filter?: string }>();
  // Tabs stay mounted: use the current URL so dashboard alerts still select Safety on later visits.
  const status: Filter = filters.includes(filter as Filter) ? filter as Filter : 'all';
  const { data, error, reload, more } = useOrders(status === 'disputes' || status === 'safety' ? null : status === 'all' ? '/orders' : `/orders?status=${status}`, 15_000);
  const [query, setQuery] = useState('');
  const trimmedQuery = latinDigits(query).trim();
  const directOrderMatch = /^(?:w(?:nd)?[- ]?|#)?0*([1-9]\d{0,8})$/i.exec(trimmedQuery);
  const directOrderId = directOrderMatch ? Number(directOrderMatch[1]) : null;
  const filtered = trimmedQuery && data ? data.filter(order => {
    const q = trimmedQuery.toLowerCase();
    return orderCode(order.id).toLowerCase().includes(q)
      || String(order.id) === trimmedQuery
      || (order.customerName ?? '').toLowerCase().includes(q)
      || (order.driverName ?? '').toLowerCase().includes(q)
      || order.pickupCity.toLowerCase().includes(q)
      || order.dropoffCity.toLowerCase().includes(q);
  }) : (data ?? []);
  const openDirectOrder = () => {
    if (directOrderId) router.push(`/order/${directOrderId}`);
  };
  const refreshControl = usePullRefresh(reload);
  const header = <View>
    <Header title={c.allOrders} />
    <PendingShopRefunds />
    <AdminTabs label={c.allOrders} items={filters.map(key => ({ key, label: key === 'all' ? c.all : key === 'safety' ? c.safety : c[key] }))} value={status} onChange={filter => router.setParams({ filter })} />
    {status !== 'safety' && status !== 'disputes' && <Row gap={8} style={{ marginTop: 8, alignItems: 'flex-end' }}>
      <View style={{ flex: 1 }}>
        <Field label={c.search} icon="search-outline" placeholder={c.search} value={query} onChangeText={setQuery}
          returnKeyType="go" onSubmitEditing={openDirectOrder} maxLength={40} />
      </View>
      {directOrderId !== null && <View style={{ marginBottom: 12 }}><Button title={ltr(orderCode(directOrderId))} size="sm" onPress={openDirectOrder} /></View>}
    </Row>}
  </View>;
  return <Screen scroll={false}>
    {status === 'safety' ? <Incidents header={header} /> : status === 'disputes' ? <Disputes header={header} /> : <FlatList
      data={filtered}
      extraData={{ columns, language }}
      keyExtractor={order => String(order.id)}
      renderItem={({ item: order }) => <DispatchRow order={order} columns={columns} />}
      ListHeaderComponent={<View>{header}<ErrorText>{data && error && err(error)}</ErrorText></View>}
      ListEmptyComponent={!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : <Empty icon="receipt-outline" title={c.noOrdersFilter} />}
      ListFooterComponent={data?.length ? <MoreOrders more={more} /> : null}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />}
  </Screen>;
}

function DispatchRow({ order, columns }: { order: Order; columns: boolean }) {
  const { palette, statusTone } = useTheme();
  const { c, language, money, rtl } = useCopy();
  const { time } = useFormat();
  const route = tripTitle(order, language, rtl);
  const state = statusText(c, order);
  const code = orderCode(order.id);
  const service = order.shared ? `${c[order.service]} · ${c.shared}` : c[order.service];
  const total = money(order.shop ? order.shop.cashAgorot / 100 : order.price);
  const stamp = order.scheduledFor && ['searching', 'assigned'].includes(order.status)
    ? fill(c.scheduledFor, { t: time(order.scheduledFor) }) : time(order.createdAt);
  return <AdminLine style={{ paddingVertical: 0 }}>
    <Press accessibilityRole="link" accessibilityLabel={[route, service, state, total, stamp, code].join(', ')} onPress={() => router.push(`/order/${order.id}`)}
      style={{ paddingVertical: 10, minHeight: 48 }}>
      <Row gap={12} style={{ flexWrap: 'wrap', alignItems: columns ? 'center' : 'flex-start' }}>
        <Row gap={8} style={{ flex: columns ? 2.4 : 1, minWidth: 140, alignItems: 'flex-start' }}>
          <View style={{ height: 26, justifyContent: 'center' }}><Ionicons name={serviceMeta[order.service].icon} size={iconSize.md} color={palette.secondary} /></View>
          <View style={{ flex: 1 }}>
            <Txt variant="label" numberOfLines={2}>{route}</Txt>
            <Txt variant="caption">{service}</Txt>
          </View>
        </Row>
        {!columns && <Txt variant="label" style={order.status === 'cancelled' && { color: palette.secondary, textDecorationLine: 'line-through' }}>{total}</Txt>}
        <Row gap={12} style={{ ...(columns ? { flex: 3 } : { width: '100%', paddingLeft: rtl ? 0 : 28, paddingRight: rtl ? 28 : 0 }), flexWrap: 'wrap' }}>
          <View style={columns ? { flex: 1.35, minWidth: 120 } : { flexGrow: 1, maxWidth: '100%', alignItems: rtl ? 'flex-end' : 'flex-start' }}>
            <Badge label={state} status={order.status} {...order.shop?.state === 'awaiting_approval' && { tone: statusTone.on_hold, icon: 'alert-circle-outline' as const }} />
          </View>
          <View style={columns ? { flex: 1, minWidth: 92 } : undefined}>
            <Txt variant="micro">{ltr(code)}</Txt>
            <Txt variant="caption">{stamp}</Txt>
          </View>
          {columns && <Txt variant="label" style={[{ flex: 0.8, minWidth: 72, fontVariant: ['tabular-nums'] }, order.status === 'cancelled' && { color: palette.secondary, textDecorationLine: 'line-through' }]}>{total}</Txt>}
        </Row>
      </Row>
    </Press>
  </AdminLine>;
}

type IncidentRow = { id: number; orderId: number; kind: SafetyKind; note: string; status: 'open' | 'resolved'; resolution: string | null;
  reporterRole: 'customer' | 'driver';
  reporterName: string; reporterPhone: string; customerName: string; customerPhone: string; orderContact: string; driverName: string | null; driverPhone: string | null;
  latitude: number | null; longitude: number | null; createdAt: number };

function Incidents({ header }: { header: ReactElement }) {
  const { c, err, language, rtl } = useCopy();
  const { time } = useFormat();
  const { data, error, reload } = useApi<IncidentRow[]>('/admin/incidents', 10_000);
  const refreshControl = usePullRefresh(reload);
  const list = useRef<FlatList<IncidentRow>>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [failure, setFailure] = useState('');
  const fail = (message: string) => { setFailure(message); list.current?.scrollToOffset({ offset: 0, animated: false }); };
  // Open first, then what was already closed: a resolved report stays readable, it does not vanish.
  const rows = (data ?? []).slice().sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'open' ? -1 : 1));
  const once = useOnce();
  const resolve = (id: number) => once(async () => {
    setBusy(id); setFailure('');
    try { await api(`/admin/incidents/${id}/resolve`, { resolution: drafts[id].trim() }); reload(); }
    catch (e) { fail(err(e)); } finally { setBusy(null); }
  });
  const call = (phone: string) => () => { Linking.openURL(`tel:${phone}`).catch(() => fail(c.callUnavailable)); };
  return <FlatList
    ref={list}
    data={data ? rows : []}
    extraData={{ drafts, historyId, busy, language }}
    keyExtractor={d => String(d.id)}
    renderItem={({ item: d }) => <AdminLine>
      <Row gap={8} style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Txt variant="title" style={{ flexShrink: 1 }}>{`${c[`safety_${d.kind}`]} · ${time(d.createdAt)}`}</Txt>
        {d.status === 'resolved' && <AdminStatus>{c.safetyResolved}</AdminStatus>}
      </Row>
      {(d.status === 'open' || historyId === d.id) && <>
        <Txt variant="caption">{`${c.reporter}: ${c[d.reporterRole]} · ${isolate(d.reporterName)}`}</Txt>
        {!!d.note && <Txt variant="body">{isolate(d.note)}</Txt>}
      </>}
      {d.status === 'resolved'
        ? <>
          <AdminDisclosure label={c.details} accessibilityLabel={`${c.details} · ${orderCode(d.orderId)}`} open={historyId === d.id}
            onPress={() => setHistoryId(historyId === d.id ? null : d.id)} />
          {historyId === d.id && <Txt>{d.resolution && isolate(d.resolution)}</Txt>}
        </>
        : <>
          <AdminActions>
            <Button title={`${c.call} ${c.customer} · ${isolate(d.customerName)}`} trailing={ltr(d.customerPhone)} icon="call-outline" variant="soft" size="sm" onPress={call(d.customerPhone)} />
            {d.orderContact && d.orderContact !== d.customerPhone && <Button title={`${c.call} · ${c.contact}`} trailing={ltr(d.orderContact)} icon="call-outline" variant="soft" size="sm" onPress={call(d.orderContact)} />}
            {d.driverPhone && <Button title={`${c.call} ${c.driver} · ${isolate(d.driverName ?? '')}`} trailing={ltr(d.driverPhone)} icon="call-outline" variant="soft" size="sm" onPress={call(d.driverPhone)} />}
            {d.latitude != null && <Button title={c.openLocation} icon="location-outline" variant="ghost" size="sm"
              onPress={() => { Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${d.latitude},${d.longitude}`).catch(() => fail(c.err_maps_unavailable)); }} />}
            <Button title={ltr(orderCode(d.orderId))} variant="ghost" size="sm" icon="receipt-outline" onPress={() => router.push(`/order/${d.orderId}`)} />
          </AdminActions>
          <Field label={c.resolution} value={drafts[d.id] ?? ''} multiline maxLength={1000} disabled={busy !== null}
            onChangeText={text => setDrafts(v => ({ ...v, [d.id]: text }))} />
          <Txt variant="caption" style={{ marginBottom: 8 }}>{c.resolutionVisible}</Txt>
          <Button title={c.resolveDispute} icon="checkmark-done-outline" loading={busy === d.id}
            disabled={busy !== null || (drafts[d.id] ?? '').trim().length < 5} reason={busy !== null ? c.wait_busy : c.reason_min5} onPress={() => confirm(`${c.resolveDispute}: ${ltr(orderCode(d.orderId))}${rtl ? '\u061F' : '?'}`, () => resolve(d.id), c.resolveDispute, c.cancel, false)} />
        </>}
    </AdminLine>}
    ListHeaderComponent={<View>{header}<ErrorText>{failure || (data && error && err(error))}</ErrorText></View>}
    ListEmptyComponent={!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : <Empty icon="shield-checkmark-outline" title={c.noIncidents} />}
    refreshControl={refreshControl}
    style={screenScrollStyle}
    contentContainerStyle={screenContentStyle}
    initialNumToRender={12}
    maxToRenderPerBatch={10}
    windowSize={7}
    keyboardShouldPersistTaps="handled"
    showsVerticalScrollIndicator={false}
  />;
}

// Blank = no credit; whole shekels 1–50 (Arabic-Indic digits allowed); undefined = invalid.
function creditOf(text = '') {
  const t = latinDigits(text.trim());
  if (!t) return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : undefined;
}

function Disputes({ header }: { header: ReactElement }) {
  const { c, err, language, money, rtl } = useCopy();
  const { time } = useFormat();
  const { data, error, reload } = useApi<DisputeRow[]>('/admin/disputes', 15_000);
  const refreshControl = usePullRefresh(reload);
  const list = useRef<FlatList<DisputeRow>>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [credits, setCredits] = useState<Record<number, string>>({});
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [failure, setFailure] = useState('');
  const fail = (message: string) => { setFailure(message); list.current?.scrollToOffset({ offset: 0, animated: false }); };
  const rows = (data ?? []).slice().sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === 'open' ? -1 : 1));
  const once = useOnce();
  const resolve = (id: number) => once(async () => {
    setBusy(id);
    setFailure('');
    try {
      const credit = creditOf(credits[id]);
      await api(`/admin/disputes/${id}/resolve`, { resolution: drafts[id].trim(), ...(credit != null && { creditShekels: credit }) });
      reload();
    } catch (e) { fail(err(e)); } finally { setBusy(null); }
  });
  return <FlatList
    ref={list}
    data={data ? rows : []}
    extraData={{ drafts, credits, historyId, busy, language }}
    keyExtractor={d => String(d.id)}
    renderItem={({ item: d }) => <AdminLine>
      <AdminActions>
        <Button title={`${ltr(orderCode(d.orderId))} · ${isolate(d.customerName)}`} variant="ghost" size="sm" icon="receipt-outline"
          onPress={() => router.push(`/order/${d.orderId}`)} />
        {d.status === 'resolved' && <AdminStatus>{c.disputeResolved}</AdminStatus>}
      </AdminActions>
      {d.status === 'resolved'
        ? <>
          <AdminDisclosure label={c.details} accessibilityLabel={`${c.details} · ${orderCode(d.orderId)}`} open={historyId === d.id}
            onPress={() => setHistoryId(historyId === d.id ? null : d.id)} />
          {historyId === d.id && <DisputeResolvedMeta dispute={d} time={time} />}
        </>
        : <>
          <Txt variant="body">{isolate(d.reason)}</Txt>
          <Field label={c.resolution} value={drafts[d.id] ?? ''} multiline maxLength={1000} disabled={busy !== null}
            onChangeText={text => setDrafts(v => ({ ...v, [d.id]: text }))} />
          <Field label={c.creditField} value={credits[d.id] ?? ''} keyboardType="number-pad" maxLength={2} disabled={busy !== null}
            error={creditOf(credits[d.id]) === undefined ? c.creditInvalid : undefined} onChangeText={text => setCredits(v => ({ ...v, [d.id]: text }))} />
          <Txt variant="caption" style={{ marginTop: -6, marginBottom: 10 }}>{c.creditHint}</Txt>
          <View>
            <Button title={creditOf(credits[d.id]) ? `${c.resolveDispute} + ${money(creditOf(credits[d.id])!)}` : c.resolveDispute} icon="checkmark-done-outline" loading={busy === d.id}
              disabled={busy !== null || (drafts[d.id] ?? '').trim().length < 5 || creditOf(credits[d.id]) === undefined}
              reason={busy !== null ? c.wait_busy : (drafts[d.id] ?? '').trim().length < 5 ? c.reason_min5 : c.creditInvalid} onPress={() => confirm(`${c.resolveDispute}: ${ltr(orderCode(d.orderId))}${creditOf(credits[d.id]) ? ` + ${money(creditOf(credits[d.id])!)}` : ''}${rtl ? '\u061F' : '?'}`, () => resolve(d.id), c.resolveDispute, c.cancel, false)} />
          </View>
        </>}
    </AdminLine>}
    ListHeaderComponent={<View>{header}<ErrorText>{failure || (data && error && err(error))}</ErrorText></View>}
    ListEmptyComponent={!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : <Empty icon="flag-outline" title={c.noDisputes} />}
    refreshControl={refreshControl}
    style={screenScrollStyle}
    contentContainerStyle={screenContentStyle}
    initialNumToRender={12}
    maxToRenderPerBatch={10}
    windowSize={7}
    keyboardShouldPersistTaps="handled"
    showsVerticalScrollIndicator={false}
  />;
}

function DisputeResolvedMeta({ dispute: d, time }: { dispute: DisputeRow; time: (at: number) => string }) {
  const actorLine = [d.resolvedByName && isolate(d.resolvedByName), d.resolvedAt != null && time(d.resolvedAt)].filter(Boolean).join(' · ');
  return <>
    <Txt>{isolate(d.reason)}</Txt>
    <Txt>{d.resolution && isolate(d.resolution)}</Txt>
    {!!actorLine && <Txt variant="caption">{actorLine}</Txt>}
  </>;
}
