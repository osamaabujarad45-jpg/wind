// Road status: crowd-reported checkpoint conditions (SPEC-road-status.md). Everyone signed in reads it;
// active users and administrators report; administrators choose which checkpoints are listed.
import { Plate } from '../order-plates';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { FlatList, View } from 'react-native';
import { api, useApi } from '../api';
import { announce } from '../announcements';
import type { Copy } from '../copy';
import { isCorridorUnknown, type CorridorReliability } from '../corridor-reliability';
import { cities, city, isServiceCity, isolate, ltr, type CityId, type Point, type Road, aloud } from '../model';
import PinSheet from '../pin-sheet';
import { canPin } from '../route-map';
import { useSession } from '../session';
import { Badge, Button, Card, confirm, Empty, ErrorText, Field, fill, FilterChips, haptic, Header, Loading, Press, Row, Screen, screenContentStyle, screenScrollStyle, Txt, useCopy, usePullRefresh } from '../ui';
import { radius, sizes, space } from '../theme';
import { useTheme } from '../theme-context';
import { SkeletonList } from '../wind-kit';
import { EmptyScene } from '../art-scene';
import { filterRoadsByCity, nearestRoad, roadCityIds, roadLook, selectVisibleCorridors, sortRoadsByUrgency } from '../roads-utils';
import { pickupLocation } from '../pickup-location';

const roadTone = { open: 'olive', slow: 'warn', delayed: 'warn', closed: 'error' } as const;

type RoadDirection = 'both' | 'inbound' | 'outbound';
type ReportGridProps = {
  road: Road;
  direction: RoadDirection;
  busy: string | null;
  now: number;
  c: Copy;
  language: 'ar' | 'en';
  onReport: (key: string, path: string, body: object, done?: string) => Promise<boolean>;
};

function ReportGrid({ road, direction, busy, now, c, language, onReport }: ReportGridProps) {
  if (road.reportAgainAt && road.reportAgainAt > now) return <Txt variant="caption">{c.roadReported}</Txt>;
  const directionText = direction === 'both' ? c.road_both
    : `${direction === 'inbound' ? c.road_inbound : c.road_outbound}${road.cities[0] ? ` ${city(road.cities[0])[language]}` : ''}`;
  const actions = [
    { status: 'open' as const, label: c.road_open },
    { status: 'slow' as const, level: 'light' as const, label: c.road_light },
    { status: 'slow' as const, level: 'heavy' as const, label: c.road_heavy },
    { status: 'closed' as const, label: c.road_closed },
  ];
  return <View>
    <Txt variant="caption" style={{ marginBottom: space[2] }}>{fill(c.roadReportAs, { s: directionText })}</Txt>
    <Row style={{ flexWrap: 'wrap', gap: space[2] }}>
      {actions.map(action => <View key={`${action.status}${action.level ?? ''}`} style={{ flexGrow: 1, flexBasis: 132 }}>
        <Button title={action.label} variant="outline" hint={c.wait_busy} loading={busy === `${road.id}${action.status}${action.level ?? ''}`} disabled={!!busy}
          label={fill(c.roadReportLabel, { name: aloud(road.name), s: direction === 'both' ? action.label : `${action.label} · ${directionText}` })}
          onPress={() => { void onReport(`${road.id}${action.status}${action.level ?? ''}`, `/roads/${road.id}/report`, { status: action.status, ...(action.level && { level: action.level }), direction }, c.roadReported); }} />
      </View>)}
    </Row>
  </View>;
}

export default function Roads() {
  const { palette, tones } = useTheme();
  const { me } = useSession();
  const { c, err, language, row } = useCopy();
  const { data, error, reload, setData } = useApi<Road[]>('/roads', 60_000);
  const corridors = useApi<{ generatedAt: number; freshWindowMinutes: number; corridors: CorridorReliability[] }>('/corridors/reliability', 60_000);
  const reloadCorridors = corridors.reload;
  const [corridorsExpanded, setCorridorsExpanded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const list = useRef<FlatList<Road>>(null);
  const fail = (message: string) => { setFailure(message); list.current?.scrollToOffset({ offset: 0, animated: false }); };
  const [draft, setDraft] = useState<{ name: string; cities: CityId[]; point?: Point }>({ name: '', cities: [] });
  // Pin sheet: an existing checkpoint (its id) or the new one being added ('draft').
  const [pinFor, setPinFor] = useState<{ id: number | 'draft'; start: Point } | null>(null);
  const [pinRetry, setPinRetry] = useState<Record<number, Point>>({});
  const { city: initialCity } = useLocalSearchParams<{ city?: string }>();
  const defaultCity: CityId | 'all' = isServiceCity(initialCity) ? initialCity : 'all';
  const [cityChoice, setCityChoice] = useState<{ param?: string; city: CityId | 'all' } | null>(null);
  const cityFilter = cityChoice && cityChoice.param === initialCity ? cityChoice.city : defaultCity;
  const [now, setNow] = useState(Date.now);
  const [direction, setDirection] = useState<RoadDirection>('both');
  const [fix, setFix] = useState<Point | null>(null);
  useFocusEffect(useCallback(() => { // report ages stay current while the screen is open
    setNow(Date.now());
    setDirection('both');
    const controller = new AbortController();
    void pickupLocation(controller.signal, false).then(res => {
      if (!controller.signal.aborted && res?.point) setFix(res.point);
    }).catch(() => undefined);
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => { controller.abort(); clearInterval(timer); setFix(null); };
  }, []));
  const isAdmin = me?.user.role === 'admin';
  const canReport = isAdmin || me?.user.status === 'active';
  const nearby = fix && data ? nearestRoad(data, fix, 2) : null;
  const nearbyShowing = canReport && !!nearby && !(nearby.reportAgainAt && nearby.reportAgainAt > now);
  const activeCities = roadCityIds(data ?? []);
  const activeCity: CityId | 'all' = cityFilter !== 'all' && !activeCities.includes(cityFilter) ? 'all' : cityFilter;
  const visibleRoads = sortRoadsByUrgency(filterRoadsByCity(data ?? [], activeCity));
  const { visible: visibleCorridors, hasMore: moreCorridors } = selectVisibleCorridors(corridors.data?.corridors ?? [], activeCity, corridorsExpanded);

  const reloadAll = useCallback(async () => {
    await Promise.all([reload(), reloadCorridors()]);
  }, [reload, reloadCorridors]);

  async function send(key: string, path: string, body: object, done?: string) {
    setBusy(key); setFailure('');
    try {
      setData(await api<Road[]>(path, body));
      void reloadCorridors();
      haptic.success();
      if (done) announce(aloud(done));
      return true;
    } catch (e) { haptic.error(); fail(err(e)); return false; } finally { setBusy(null); }
  }
  const ago = (ms: number) => { const m = Math.max(1, Math.round((now - ms) / 60_000)); return m < 60 ? fill(c.agoMinutes, { n: m }) : fill(c.agoHours, { n: Math.floor(m / 60) }); };

  const refreshControl = usePullRefresh(reloadAll);
  const header = <View>
    <Header title={c.roads} back />
    <Txt variant="caption" style={{ marginBottom: space[3] }}>{c.roadsIntro}</Txt>
    <ErrorText>{failure || (data && error && err(error))}</ErrorText>
    {!!data?.length && activeCities.length > 1 && <View style={{ marginBottom: space[3] }}>
      <FilterChips label={c.roadCities} value={activeCity} onChange={city => setCityChoice({ param: initialCity, city })}
        items={[{ key: 'all' as const, label: c.all }, ...activeCities.map(id => ({ key: id, label: city(id)[language] }))]} />
    </View>}
    {(visibleCorridors.length > 0 || !!corridors.error) && <View style={{ marginBottom: space[4] }}>
      <Txt variant="label" header style={{ marginBottom: space[2] }}>{c.roadCorridors}</Txt>
      {!!corridors.error && <Row style={{ justifyContent: 'space-between', alignItems: 'center', gap: space[2], flexWrap: 'wrap', marginBottom: space[2] }}>
        <View style={{ flex: 1, minWidth: 140 }}><ErrorText>{err(corridors.error)}</ErrorText></View>
        <Button title={c.retry} variant="ghost" size="sm" onPress={() => { void reloadCorridors(); }} />
      </Row>}
      <Plate>{visibleCorridors.map(item => {
        const routeLabel = fill(c.routeFromTo, { from: city(item.from)[language], to: city(item.to)[language] });
        const unknown = isCorridorUnknown(item);
        const stateLabel = unknown ? c.roadUnknown : c[`road_${item.state}`];
        const delayLabel = !unknown && item.delayMinutes > 0 ? fill(c.corridorDelay, { m: ltr(`+${item.delayMinutes}`) }) : '';
        return <View key={item.key} accessible accessibilityLabel={aloud([routeLabel, stateLabel, delayLabel].filter(Boolean).join(' · '))}
          style={{ backgroundColor: palette.card, paddingHorizontal: space[4], paddingVertical: space[2] }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center', gap: space[2], flexWrap: 'wrap' }}>
            <Txt variant="label" style={{ flex: 1, minWidth: 140 }}>{routeLabel}</Txt>
            <Row gap={space[2]} style={{ alignItems: 'center' }}>
              {!!delayLabel && <Txt variant="caption" style={{ fontVariant: ['tabular-nums'], color: tones[roadTone[item.state]].fg }}>{delayLabel}</Txt>}
              <Badge label={stateLabel} tone={unknown ? tones.muted : tones[roadTone[item.state]]} />
            </Row>
          </Row>
        </View>;
      })}</Plate>
      {moreCorridors && <Button title={c.showMore} variant="ghost" size="sm" onPress={() => setCorridorsExpanded(true)} />}
    </View>}
    {canReport && !!data?.length && <View style={{ marginBottom: space[3] }}>
      <FilterChips label={c.roadDirection} value={direction} onChange={setDirection}
        items={[{ key: 'both' as const, label: c.road_both }, { key: 'inbound' as const, label: c.road_inbound }, { key: 'outbound' as const, label: c.road_outbound }]} />
    </View>}
    {nearbyShowing && nearby && <View style={{ marginBottom: space[3] }}><Plate>
      <View style={{ backgroundColor: palette.card, padding: space[4], gap: space[2] }}>
        <Txt variant="label">{fill(c.roadNearby, { name: isolate(nearby.name) })}</Txt>
        <ReportGrid road={nearby} direction={direction} busy={busy} now={now} c={c} language={language} onReport={report} />
      </View>
    </Plate></View>}
  </View>;

  const directionTextFor = (road: Road, value: RoadDirection) => {
    if (value === 'both') return c.road_both;
    const name = road.cities[0] ? city(road.cities[0])[language] : '';
    return `${value === 'inbound' ? c.road_inbound : c.road_outbound}${name ? ` ${name}` : ''}`;
  };
  async function report(key: string, path: string, body: object, done?: string) {
    const ok = await send(key, path, body, done);
    if (ok) setDirection('both');
    return ok;
  }
  const adminFooter = isAdmin ? <Card tone="muted">
    <Txt variant="title" style={{ marginBottom: space[2] }}>{c.roadAdd}</Txt>
    <Field label={c.roadName} value={draft.name} onChangeText={name => setDraft(d => ({ ...d, name }))} maxLength={80} disabled={!!busy} />
    <Txt variant="label" style={{ marginBottom: space[2] }}>{c.roadCities}</Txt>
    <View style={{ flexDirection: row, flexWrap: 'wrap', gap: space[2], marginBottom: space[3] }}>
      {cities.map(item => {
        const on = draft.cities.includes(item.id);
        return <Press key={item.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={item[language]}
          disabled={!!busy || (!on && draft.cities.length >= 3)}
          onPress={() => setDraft(d => ({ ...d, cities: on ? d.cities.filter(x => x !== item.id) : [...d.cities, item.id] }))}
          style={{ minHeight: sizes.touchMin, paddingHorizontal: space[4], borderRadius: radius.md, justifyContent: 'center', backgroundColor: on ? palette.forest : palette.card }}>
          <Txt variant="label" style={{ color: on ? palette.onFill : palette.ink }}>{item[language]}</Txt>
        </Press>;
      })}
    </View>
    {canPin && <Button title={draft.point ? c.roadMove : c.roadPlace} icon="location-outline" variant="soft" disabled={!!busy || !draft.cities.length} reason={busy ? c.wait_busy : c.road_need_cities}
      onPress={() => setPinFor({ id: 'draft', start: draft.point ?? city(draft.cities[0]) })} />}
    {!!draft.point && <Txt variant="caption" style={{ marginBottom: space[2], color: palette.olive }}>{c.roadPlaced}</Txt>}
    <Button title={c.roadAdd} icon="add-circle-outline" loading={busy === 'add'} disabled={!!busy || draft.name.trim().length < 3 || !draft.cities.length}
      reason={busy ? c.wait_busy : draft.name.trim().length >= 3 && !draft.cities.length ? c.road_need_cities : c.road_need_name}
      onPress={() => send('add', '/admin/roads', { name: draft.name.trim(), cities: draft.cities, ...(draft.point && { point: draft.point }) })
        .then(ok => ok && setDraft({ name: '', cities: [] }))} />
  </Card> : null;

  return <Screen scroll={false}>
    <FlatList
      ref={list}
      data={data?.length ? visibleRoads : []}
      extraData={{ busy, now, pinRetry, language, canReport, isAdmin, direction, nearbyId: nearbyShowing ? nearby?.id : null }}
      keyExtractor={road => String(road.id)}
      renderItem={({ item: road }) => { const look = roadLook(road); return <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: space[2], flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Txt variant="title">{isolate(road.name)}</Txt>
            <Txt variant="caption">{road.cities.map(id => city(id)[language]).join(' · ')}</Txt>
          </View>
          <Badge label={c[look.key]} tone={tones[look.tone]} />
        </Row>
        {road.reportedAt && look.key !== 'roadUnknown' && <Txt variant="caption" style={{ marginTop: space[2] }}>{`${look.prefixUnconfirmed ? `${c.roadUnconfirmed} · ` : ''}${ago(road.reportedAt)} · ${fill(c.roadAgreeing, { n: road.agreeing })}${road.direction && road.direction !== 'both' ? ` · ${directionTextFor(road, road.direction)}` : ''}`}</Txt>}
        {!!road.note && <Txt style={{ marginTop: space[1] }}>{isolate(road.note)}</Txt>}
        {canReport && road.reportId != null && !road.youReported && !road.youConfirmed && road.confidence !== 'none' && look.key !== 'roadUnconfirmed' && <Row gap={space[2]} style={{ marginTop: space[3] }}>
          <View style={{ flex: 1 }}><Button title={c.roadStill} icon="checkmark" variant="outline" disabled={!!busy} hint={c.wait_busy}
            label={fill(c.roadStillLabel, { name: aloud(road.name), s: c[look.key] })}
            loading={busy === `confirm${road.id}still`}
            onPress={() => { void send(`confirm${road.id}still`, `/roads/${road.id}/confirm`, { reportId: road.reportId, still: true }, c.roadConfirmed); }} /></View>
          <View style={{ flex: 1 }}><Button title={c.roadChanged} icon="close" variant="outline" disabled={!!busy} hint={c.wait_busy}
            label={fill(c.roadChangedLabel, { name: aloud(road.name), s: c[look.key] })}
            loading={busy === `confirm${road.id}changed`}
            onPress={() => { void send(`confirm${road.id}changed`, `/roads/${road.id}/confirm`, { reportId: road.reportId, still: false }, c.roadConfirmed); }} /></View>
        </Row>}
        {canReport && !(nearbyShowing && nearby?.id === road.id) && <View style={{ marginTop: space[3] }}>
          <ReportGrid road={road} direction={direction} busy={busy} now={now} c={c} language={language} onReport={report} />
        </View>}
        {isAdmin && <Txt variant="caption" style={{ marginTop: space[2], color: road.point ? palette.olive : palette.warn }}>{road.point ? c.roadPlaced : c.roadUnplaced}</Txt>}
        {isAdmin && canPin && <Button title={road.point ? c.roadMove : c.roadPlace} icon="location-outline" variant="ghost" size="sm" disabled={!!busy} reason={c.wait_busy}
          loading={busy === `pin${road.id}`} onPress={() => setPinFor({ id: road.id, start: pinRetry[road.id] ?? road.point ?? city(road.cities[0]) })} />}
        {isAdmin && <Button title={c.roadRemove} variant="ghost" size="sm" disabled={!!busy} reason={c.wait_busy}
          onPress={() => confirm(fill(c.roadRemoveConfirm, { name: isolate(road.name) }), () => send(`rm${road.id}`, `/admin/roads/${road.id}/remove`, {}, c.roadRemoved), c.roadRemove, c.no)} />}
      </Card>; }}
      ListHeaderComponent={header}
       ListEmptyComponent={!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : <View style={{ gap: space[3] }}><EmptyScene art="pin" /><Empty hideArt icon="trail-sign-outline" title={c.noRoads} body={isAdmin ? c.noRoadsAdmin : undefined} /></View>}
      ListFooterComponent={adminFooter}
      refreshControl={refreshControl}
      style={screenScrollStyle}
      contentContainerStyle={screenContentStyle}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
    {pinFor && <PinSheet title={c.roadPinTitle} hint={c.roadPinHint} unavailable={c.roadPinUnavailable} start={pinFor.start} onClose={() => setPinFor(null)} onConfirm={async point => {
      const target = pinFor.id;
      setPinFor(null);
      if (target === 'draft') setDraft(d => ({ ...d, point }));
      else {
        setPinRetry(v => ({ ...v, [target]: point }));
        if (await send(`pin${target}`, `/admin/roads/${target}/place`, { point }, c.roadPlaceDone)) setPinRetry(v => { const next = { ...v }; delete next[target]; return next; });
      }
    }} />}
  </Screen>;
}
