import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, View, type TextInput } from 'react-native';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { city, foldPlace, isolate, isOpen, orderCode, type Service } from '../../model';
import { bookingService, personalServices, type PersonalService } from '../../personal-services';
import { MoreOrders, OrderRow, useOrders } from '../../parts';
import { LightFilter } from '../../light-filter';
import { useSession } from '../../session';
import { radius, space } from '../../theme';
import { useTheme } from '../../theme-context';
import { storage } from '../../storage';
import { Button, Choices, EmptyArt, ErrorText, Field, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Txt, useCopy, usePullRefresh } from '../../ui';
import { SkeletonList } from '../../wind-kit';
import { EmptyScene } from '../../art-scene';

const SEARCH_FROM = 8;
const orderLine = (service: Service): PersonalService => service === 'parcel' || service === 'freight' ? 'send' : service;

export default function Orders() {
  const { c, err, rtl } = useCopy();
  const { palette } = useTheme();
  const { me } = useSession();
  const { data, error, reload, more } = useOrders('/orders', 10_000);
  const [period, setPeriod] = useState<'current' | 'past'>('current');
  const [selectedService, setService] = useState<PersonalService | 'all'>('all');
  const [query, setQuery] = useState(''); // Shiply-pattern parcel search: recipient, phone, city or code
  const searchInput = useRef<TextInput>(null);
  const presetsKey = me?.user.id ? `wind.orderPresets.${me.user.id}.v1` : null;
  const [presetState, setPresetState] = useState<{ key: string | null; items: string[] }>({ key: null, items: [] }); // Shiply saved search presets, kept per account on this device only
  const presets = presetState.key === presetsKey ? presetState.items : [];
  useEffect(() => {
    let active = true;
    void storage.set('wind.orderPresets.v1', null).catch(() => {}); // drop unscoped legacy presets so shared phones never leak across accounts
    if (!presetsKey) return;
    void storage.get(presetsKey).then(raw => {
      if (!active) return;
      try {
        const arr = raw ? JSON.parse(raw) : [];
        setPresetState({ key: presetsKey, items: Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, 8) : [] });
      } catch { setPresetState({ key: presetsKey, items: [] }); /* a damaged preset list starts empty */ }
    }).catch(() => { if (active) setPresetState({ key: presetsKey, items: [] }); });
    return () => { active = false; };
  }, [presetsKey]);
  // Presets are optimistic: the list updates immediately and a storage failure only loses it on next launch.
  const savePreset = () => {
    const q = query.trim();
    if (!q || !presetsKey || presetState.key !== presetsKey || presets.includes(q)) return;
    const next = [q, ...presets].slice(0, 8);
    setPresetState({ key: presetsKey, items: next });
    void storage.set(presetsKey, JSON.stringify(next)).catch(() => {});
  };
  const dropPreset = (q: string) => {
    if (!presetsKey) return;
    const next = presets.filter(p => p !== q);
    setPresetState({ key: presetsKey, items: next });
    void storage.set(presetsKey, JSON.stringify(next)).catch(() => {});
  };
  const labels = { ride: c.personalRide, send: c.personalSend, shop: c.personalShop };
  // An order that waits on the customer's answer leads its list; the rest keep the server's order.
  const periodOrders = useMemo(() => data?.filter(order => isOpen(order) === (period === 'current'))
    .sort((a, b) => Number(b.shop?.state === 'awaiting_approval') - Number(a.shop?.state === 'awaiting_approval')), [data, period]);
  const enabled = me?.capabilities?.enabledServices ?? ['parcel'];
  const existingLines = useMemo(() => new Set(periodOrders?.map(order => orderLine(order.service))), [periodOrders]);
  const lines = personalServices.filter(line => bookingService(line, enabled) || existingLines.has(line));
  const service = selectedService !== 'all' && lines.includes(selectedService) ? selectedService : 'all';
  const byService = useMemo(() => (service === 'all' ? periodOrders : periodOrders?.filter(order => orderLine(order.service) === service)), [periodOrders, service]);
  const needle = foldPlace(query);
  const visible = useMemo(() => (!needle ? byService : byService?.filter(order => foldPlace([order.recipientName, order.recipientPhone, orderCode(order.id), String(order.id),
    city(order.pickupCity).ar, city(order.pickupCity).en, city(order.dropoffCity).ar, city(order.dropoffCity).en]
    .filter(Boolean).join(' ')).includes(needle))), [byService, needle]);
  // Past may still have older pages, so an empty claim never describes unseen orders.
  const partialHistory = period === 'past' && !!more;
  // A short list is read, not searched. A search already typed keeps its field, so it can be cleared.
  const searchable = (data?.length ?? 0) >= SEARCH_FROM || !!more || !!query;
  // Empty *only* because a filter hid existing orders: clearing it would show some. With no orders at all, the filter is not the
  // reason, so the empty state names the real one and the footer offers Home (current) instead of a "See all" that shows nothing.
  const filterActive = !!needle || service !== 'all';
  const filtered = filterActive && (periodOrders?.length ?? 0) > 0;
  const failed = !!error && !data; // the list never arrived: the page says so in full, with Retry, instead of an error line over nothing
  const empty = !error && visible?.length === 0;
  const clearFilters = () => {
    setQuery('');
    setService('all');
    searchInput.current?.focus(); // the reset button goes away; keep keyboard focus in Orders
  };
  const footer = !empty ? undefined : filtered
    ? <Button title={c.seeAll} variant={partialHistory ? 'ghost' : 'primary'} onPress={clearFilters} />
    : period === 'current' ? <Button title={c.home} onPress={() => router.navigate('/')} /> : undefined;
  const refreshControl = usePullRefresh(reload);
  const header = <View>
    <Header title={c.orders} />
    <Choices tabs="underline" label={c.orders} items={[{ key: 'current', label: c.personalCurrent }, { key: 'past', label: c.personalPast }]}
      value={period} onChange={setPeriod} />
    {/* Nothing to narrow down (no orders here, or none could load): no filter over an empty page. */}
    {lines.length > 0 && !failed && (!periodOrders || periodOrders.length > 0 || service !== 'all') && <View style={{ marginBottom: space[2] }}><LightFilter label={c.personalServices} items={[{ key: 'all', label: c.all }, ...lines.map(key => ({ key, label: labels[key] }))]}
      value={service} onChange={setService} /></View>}
    {searchable && <Field label={c.search} icon="search-outline" value={query} onChangeText={setQuery} inputRef={searchInput} />}
    {(presetsKey && presetState.key === presetsKey && query.trim() && !presets.includes(query.trim()) ? <View style={{ alignItems: rtl ? 'flex-end' : 'flex-start' }}><Button title={c.save} variant="ghost" size="sm" icon="bookmark-outline" onPress={savePreset} /></View> : null)}
    {searchable && presets.length > 0 && <Row gap={8} style={{ flexWrap: 'wrap', marginBottom: space[2] }}>
      {presets.map(p => <Row key={p} gap={0} style={{ alignItems: 'center', backgroundColor: palette.card, borderWidth: 1, borderColor: palette.field, borderRadius: radius.md, paddingHorizontal: space[1] }}>
        <Press accessibilityRole="button" accessibilityLabel={p} onPress={() => setQuery(p)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space[2] }}><Txt variant="label">{isolate(p)}</Txt></Press>
        <Press accessibilityRole="button" accessibilityLabel={`${c.cancel}: ${p}`} onPress={() => dropPreset(p)} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="close-outline" size={16} color={palette.faint} /></Press>
      </Row>)}
    </Row>}
    <ErrorText>{error && !failed ? err(error) : undefined}</ErrorText>
    <View accessibilityLiveRegion="polite" aria-live="polite">
      {empty && !partialHistory && <View style={{ gap: space[4], alignItems: filtered ? (rtl ? 'flex-end' : 'flex-start') : 'center', paddingVertical: space[8] }}>
         {filtered ? <EmptyArt icon="search-outline" /> : <EmptyScene art="parcel" />}
        <Txt variant="h2" header center={!filtered}>{filtered ? c.noOrdersFilter : period === 'current' ? c.personalNoCurrent : c.personalNoPast}</Txt>
      </View>}
    </View>
  </View>;
  return <Screen scroll={false} footer={footer}>
    <FlatList
      data={error && visible?.length === 0 ? [] : visible ?? []}
      extraData={rtl}
      keyExtractor={order => String(order.id)}
       renderItem={({ item: order, index }) => <View style={period === 'current' ? { marginBottom: space[3] } : { borderBottomColor: palette.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
         <OrderRow order={order} grounded hero={period === 'current' && index === 0} />
      </View>}
      ListHeaderComponent={header}
      ListEmptyComponent={!visible || (error && visible.length === 0)
        ? (failed ? <View accessibilityRole="alert" style={{ gap: space[4], paddingVertical: space[6] }}>
          <View style={{ gap: space[1] }}>
            <Row gap={space[3]}>
              <Ionicons name="cloud-offline-outline" size={28} color={palette.secondary} />
              <Txt variant="h2" header style={{ flex: 1 }}>{c.offline}</Txt>
            </Row>
            <Txt>{err(error)}</Txt>
          </View>
          <Button title={c.retry} icon="refresh" onPress={reload} />
        </View> : error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={4} />)
        : undefined}
      ListFooterComponent={visible && period === 'past' ? <MoreOrders more={more} /> : null}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  </Screen>;
}
