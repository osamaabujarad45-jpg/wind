// Pieces shared by the customer, driver and admin screens.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Share, StyleSheet, View, type TextStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { api, apiSessionRevision, errorCode, privacyUrl, SUPPORT_URL, useApi } from './api';
import { disablePush, enablePush, pushState, pushSupported, type PushState } from './push';
import { NativePushRow } from './native-push-row';
import { city, HISTORY_PAGE, isOpen, isolate, keepOlder, ltr, orderCode, withOlder, type Order, type Referral, type Service, aloud } from './model';
import { dayKey, HEBRON } from './booking';
import { arrivingNow, etaBucket, kmLabel } from './map-math';
import { useSession, type Me } from './session';
import { useOnce } from './use-once';
import { entraConfigured, prepareEntraRequest, signInWithEntra, type EntraRequest } from './entra-auth';
import { copy, statusText, type Copy } from './copy';
import { openProfiles, ProfileDot, profilesLabel } from './profile-switch';
import {
  Appear, Avatar, Badge, Button, Card, Choices, confirm, ErrorText, Field, FilterChips, fill, Header, haptic, iconSize, ListGroup, ListRow, Press, Row, Screen, touchTarget, Txt, useCopy, type IconName,
} from './ui';
import { themeChoices, themedStyles, useTheme } from './theme-context';
import { face, journeyState, lineOf, radius, sizes, space } from './theme';
import { formatMoney } from './format-money';
import { SignPanel, StopMark } from './wind-kit';
import type { WalletBalanceSummary } from './wallet-contract';

// Each service wears its line's accent (theme.ts lines): Ride blue, Send (parcel and freight) olive, Shop berry. ONE-12: the accent stays on the icon and badge.
export const serviceMeta: Record<Service, { icon: IconName }> = {
  parcel: { icon: 'cube-outline' }, ride: { icon: 'car-outline' }, freight: { icon: 'bus-outline' }, shop: { icon: 'basket-outline' },
};

export { statusText };

const dateTimeFormatters = {
  ar: {
    time: new Intl.DateTimeFormat('ar-PS-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Hebron' }),
    date: new Intl.DateTimeFormat('ar-PS-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Hebron' }),
    weekdayDay: new Intl.DateTimeFormat('ar-PS-u-nu-latn', { weekday: 'short', day: 'numeric', timeZone: HEBRON }),
    shortTime: new Intl.DateTimeFormat('ar-PS-u-nu-latn', { hour: 'numeric', minute: '2-digit', timeZone: HEBRON }),
  },
  en: {
    time: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Hebron' }),
    date: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Hebron' }),
    weekdayDay: new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', timeZone: HEBRON }),
    shortTime: new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', timeZone: HEBRON }),
  },
};

export const comma = (language: 'ar' | 'en') => language === 'ar' ? '، ' : ', ';

export function useFormat() {
  const { language } = useCopy();
  return useMemo(() => {
    const f = dateTimeFormatters[language];
    // Older Android puts a Latin comma between an Arabic date and its time.
    const time = (ms: number) => language === 'ar' ? f.time.format(ms).replace(/,/g, '،') : f.time.format(ms);
    return {
      date: (ms: number) => f.date.format(ms),
      time,
      clock: (ms: number) => f.shortTime.format(ms),
      // chat bubbles: today's messages carry the time alone, older ones the date too
      stamp: (ms: number) => dayKey(ms) === dayKey(Date.now()) ? f.shortTime.format(ms) : time(ms),
    };
  }, [language]);
}

export function dayLabel(ms: number, language: 'ar' | 'en', c: { today: string; tomorrow: string }, now = Date.now()) {
  const key = dayKey(ms), today = dayKey(now);
  // Advance the Hebron calendar date, not the instant: a local day can be 23 or 25 hours.
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  return key === today ? c.today : key === tomorrow ? c.tomorrow
    : dateTimeFormatters[language].weekdayDay.format(ms);
}
const timeLabel = (ms: number, language: 'ar' | 'en') => dateTimeFormatters[language].shortTime.format(ms);

// Day chips over that day's slots (scheduleSlots); picking a day picks its first slot. Booking and a parcel's reschedule share it.
export function SlotPicker({ slots, value, onChange }: { slots: number[]; value: number; onChange: (slot: number) => void }) {
  const { c, language } = useCopy();
  const shownDay = dayKey(value);
  return <>
    <FilterChips label={c.scheduleDay} items={[...new Set(slots.map(dayKey))].map(key => ({ key, label: dayLabel(slots.find(s => dayKey(s) === key)!, language, c) }))} value={shownDay}
      onChange={key => onChange(slots.find(s => dayKey(s) === key)!)} />
    <FilterChips label={c.scheduleTime} items={slots.filter(s => dayKey(s) === shownDay).map(s => ({ key: String(s), label: timeLabel(s, language) }))} value={String(value)}
      onChange={key => onChange(Number(key))} />
  </>;
}

/** A service's mark: its icon on its line's tint. */
export function ServiceIcon({ service, size = 44 }: { service: Service; size?: number }) {
  const meta = serviceMeta[service], line = useTheme().lines[lineOf[service]];
  return <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: line.tint, alignItems: 'center', justifyContent: 'center' }}>
    <Ionicons name={meta.icon} size={size * 0.54} color={line.color} />
  </View>;
}

function RouteStopMarker({ first, compact }: { first: boolean; compact?: boolean }) {
  const styles = useStyles();
  return <View style={[styles.rail, compact && { paddingTop: 19 }]}>
    <StopMark end={!first} />
    {first && <View style={styles.spine} />}
  </View>;
}

function RouteStopBody({ label, place, note, first, onPress, compact }: {
  label: string; place: string; note?: string; first: boolean; onPress?: () => void; compact?: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const clamp = compact && Platform.OS !== 'web' ? 1 : undefined;
  const padBottom = !compact && first ? 12 : 0;
  return <View style={[styles.stop, { flexDirection: row }]}>
    <RouteStopMarker first={first} compact={compact} />
    <View style={{ flex: 1, justifyContent: 'center', paddingBottom: padBottom }}>
      {!compact && <Txt variant="label">{label}</Txt>}
      <Row gap={6}>
        <Txt variant={compact ? 'label' : 'title'} numberOfLines={1} clamp={clamp} style={{ flexShrink: 1 }}>{isolate(place)}</Txt>
        {onPress && <Ionicons name="chevron-down" size={iconSize.sm} color={palette.forest} />}
      </Row>
      {!!note && <Txt variant="caption" numberOfLines={2}>{isolate(note)}</Txt>}
    </View>
  </View>;
}

function RouteStop({ label, place, note, first, onPress, compact }: {
  label: string; place: string; note?: string; first: boolean; onPress?: () => void; compact?: boolean;
}) {
  const body = <RouteStopBody label={label} place={place} note={note} first={first} onPress={onPress} compact={compact} />;
  if (onPress) return <Press accessibilityLabel={`${label}: ${place}`} onPress={onPress}>{body}</Press>;
  return compact ? <View accessible accessibilityLabel={aloud(`${label}: ${place}`)}>{body}</View> : body;
}

// The open ring joined to the pin by the road: the route as booking, trip and job screens draw it, and as the map does.
// The word that names each end comes from the copy dictionary in the reader's language, never a literal.
export function RouteLine({ from, to, fromNote, toNote, onFrom, onTo, ride, compact }: {
  from: string; to: string; fromNote?: string; toNote?: string; onFrom?: () => void; onTo?: () => void; ride?: boolean; compact?: boolean;
}) {
  const { c } = useCopy();
  return <View style={compact && { gap: 8 }}>
    <RouteStop label={ride ? c.pickup_ride : c.pickup} place={from} note={fromNote} first onPress={onFrom} compact={compact} />
    <RouteStop label={ride ? c.dropoff_ride : c.dropoff} place={to} note={toNote} first={false} onPress={onTo} compact={compact} />
  </View>;
}

function etaRangeTemplate(c: Copy, toPickup: boolean, slow: boolean) {
  if (toPickup) return slow ? c.etaToPickupSlow : c.etaToPickup;
  return slow ? c.etaToDropoffSlow : c.etaToDropoff;
}

function etaHeadline(opts: { c: Copy; eta: [number, number]; toPickup: boolean; slow: boolean; here: boolean; less: number | null }) {
  if (opts.here) return opts.toPickup ? opts.c.arrivingPickup : opts.c.arrivingDropoff;
  if (opts.less) return fill(opts.toPickup ? opts.c.etaLessPickup : opts.c.etaLessDropoff, { n: opts.less });
  const [lo, hi] = opts.eta;
  return fill(etaRangeTemplate(opts.c, opts.toPickup, opts.slow), { lo: `${lo}\u2060`, hi: `\u2060${hi}` }); // word joiners: 22–31 stays on one line
}

function etaDetailText(opts: { c: Copy; language: 'ar' | 'en'; here: boolean; slow: boolean; km?: number | null; now: number; hi: number; stamp: (ms: number) => string }) {
  if (opts.here) return '';
  // Arriving: no distance (a road route from a rounded origin still reads 0.2 km at the pin). "By" rounds up a minute.
  const parts: string[] = [];
  if (opts.km != null) parts.push(fill(opts.c.kmAway, { km: kmLabel(opts.km) }));
  if (!opts.slow) parts.push(fill(opts.c.arriveBy, { t: opts.stamp(Math.ceil((opts.now + opts.hi * 60_000) / 60_000) * 60_000) }));
  return parts.join(comma(opts.language));
}

function EtaContent({ here, head, detail, hero, sign }: { here: boolean; head: string; detail: string; hero: boolean; sign: boolean }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const detailColor = sign ? colors.onSignSoft : palette.secondary;
  return <Row gap={10}>
    {!sign && <Ionicons name={here ? 'flag' : 'time'} size={hero ? 24 : 22} color={palette.forest} />}
    <View style={{ flex: 1 }}>
      <Txt variant={hero ? 'h1' : 'h2'} style={[hero && styles.etaHero, sign && { color: colors.onSign }]}>{head}</Txt>
      {!!detail && <Txt variant="label" style={{ color: detailColor }}>{detail}</Txt>}
    </View>
  </Row>;
}

/**
 * Live ETA headline like ride trackers: minutes as the headline ("Arriving now" in the last minute), then road distance
 * left and the latest arrival clock time. A slow-checkpoint estimate has no upper bound, so no clock time either.
 */
export function EtaLine({ eta, toPickup, slow, km, now, hero = false, sign = false }: { eta: [number, number]; toPickup: boolean; slow: boolean; km?: number | null; now: number; hero?: boolean; sign?: boolean /* on a SignPanel */ }) {
  const { c, language } = useCopy();
  const { stamp } = useFormat();
  const [lo, hi] = eta, here = arrivingNow(lo, slow); // a checkpoint delay keeps its "or more" wording to the end
  const less = slow ? null : etaBucket(hi); // a checkpoint delay has no upper bound to promise; callers already drop stale/hidden ETAs
  const head = etaHeadline({ c, eta, toPickup, slow, here, less });
  const detail = etaDetailText({ c, language, here, slow, km, now, hi, stamp });
  // polite: a screen reader hears a new estimate when it changes, without interrupting
  return <View accessibilityLiveRegion="polite" testID="eta-line"><EtaContent here={here} head={head} detail={detail} hero={hero} sign={sign} /></View>;
}

/** A short ETA in one wording for every screen: the "less than" ladder when the upper bound is short, else the range. A checkpoint delay keeps the range. */
export function etaShort(c: Copy, [lo, hi]: [number, number], slow: boolean) {
  const n = slow ? null : etaBucket(hi);
  return n ? fill(c.etaLessShort, { n }) : fill(c.minutesShort, { m: lo === hi ? lo : `${lo}-${hi}` });
}

type OrdersPages = { path: string | null; older: Order[]; more: boolean; request?: object };
function ordersBeforeUrl(path: string, ended: Order[]) {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}before=${Math.min(...ended.map(o => o.id))}`;
}
function mergeOlderOrders(prev: OrdersPages | undefined, opts: { request: object; path: string; ended: Order[]; page: Order[] }): OrdersPages | undefined {
  if (prev?.request !== opts.request) return prev;
  return { path: opts.path, older: withOlder([...opts.ended, ...opts.page], prev.older), more: opts.page.length === HISTORY_PAGE };
}
function nextReconciledPages(opts: { path: string | null; pages?: OrdersPages; seen?: { path: string | null; data: Order[] }; data: Order[] }): OrdersPages | undefined {
  if (opts.pages?.path !== opts.path) return opts.pages;
  const samePath = opts.seen?.path === opts.path;
  const older = samePath ? keepOlder(opts.seen!.data, opts.data, opts.pages.older) : false;
  return older ? { ...opts.pages, older } : undefined;
}
function hasMoreOrders(data: Order[] | undefined, own: OrdersPages | undefined, ended: Order[]) {
  if (!data) return false;
  return own ? own.more : ended.length >= HISTORY_PAGE;
}

function ordersCanLoad(path: string | null, busy: boolean, ended: Order[]) {
  if (!path || busy) return false;
  return ended.length > 0;
}
function startOrdersRequest(prev: OrdersPages | undefined, path: string, request: object): OrdersPages {
  const older = prev?.path === path ? prev.older : [];
  return { path, older, more: true, request };
}
function failureForPath(failure: { path: string | null; code: string } | undefined, path: string | null) {
  return failure?.path === path ? failure.code : undefined;
}
function ownPagesForPath(pages: OrdersPages | undefined, path: string | null) {
  return pages?.path === path ? pages : undefined;
}
function combinedOrders(latestData: Order[] | undefined, own: OrdersPages | undefined) {
  return latestData ? withOlder(latestData, own?.older ?? []) : undefined;
}

/** An orders list that can load older history page by page (GET /orders?before=<oldest ended id shown>). */
export function useOrders(path: string | null, pollMs: number) {
  const latest = useApi<Order[]>(path, pollMs);
  const [pages, setPages] = useState<OrdersPages>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ path: string | null; code: string }>();
  const [seen, setSeen] = useState<{ path: string | null; data: Order[] }>();
  if (latest.data && latest.data !== seen?.data) {
    // A poll replaced the first page: carry what its window moved past into the loaded pages, or start over (keepOlder,
    // or the polls of this list were interrupted by another path, so what moved past meanwhile is unknown).
    setSeen({ path, data: latest.data });
    if (pages?.path === path) setPages(nextReconciledPages({ path, pages, seen, data: latest.data }));
  }
  const own = ownPagesForPath(pages, path);
  const data = combinedOrders(latest.data, own);
  const ended = (data ?? []).filter(o => !isOpen(o));
  async function load() {
    if (!ordersCanLoad(path, busy, ended)) return;
    // The pages carry this request; a poll that starts over drops it, and with it this answer for the old cursor (Sol 10b F2).
    const request = {};
    setPages(p => startOrdersRequest(p, path!, request));
    setBusy(true); setFailure(undefined);
    try {
      const page = await api<Order[]>(ordersBeforeUrl(path!, ended));
      // Keep the ended orders on screen; later polls carry forward whatever the first page's window moves past.
      setPages(p => mergeOlderOrders(p, { request, path: path!, ended, page }));
    } catch (e) { setFailure({ path, code: errorCode(e) }); } finally { setBusy(false); }
  }
  const more = hasMoreOrders(data, own, ended) ? { load, busy, failure: failureForPath(failure, path) } : null;
  return { ...latest, data, more };
}

/** "Show older" under an orders list, with its own loading and error state. */
export function MoreOrders({ more }: { more: ReturnType<typeof useOrders>['more'] }) {
  const { c, err } = useCopy();
  if (!more) return null;
  return <View style={{ marginTop: 8, gap: 8 }}>
    <ErrorText>{more.failure && err(more.failure)}</ErrorText>
    <Button title={c.loadOlder} icon="time-outline" variant="outline" loading={more.busy} onPress={more.load} />
  </View>;
}

type TripPlaces = Pick<Order, 'pickupCity' | 'dropoffCity' | 'pickupNote' | 'dropoffNote'>;
/** Where a trip starts and ends, in words. Inside one town its name says nothing, so the places do. */
export function tripEnds(order: TripPlaces, language: 'ar' | 'en'): [string, string] {
  const here = order.pickupCity === order.dropoffCity && !!order.pickupNote && !!order.dropoffNote;
  return [isolate(here ? order.pickupNote! : city(order.pickupCity)[language]), isolate(here ? order.dropoffNote! : city(order.dropoffCity)[language])];
}

/** The trip in a line. */
export function tripTitle(order: TripPlaces, language: 'ar' | 'en', rtl: boolean) {
  // Each place is isolated (FSI…PDI) and a leading mark sets the line's direction, so two Latin notes on an Arabic screen
  // still read pickup first: without them the line took the direction of its first letter and the arrow pointed backwards.
  const [from, to] = tripEnds(order, language);
  return `${rtl ? '\u200f' : '\u200e'}${from} ${rtl ? '←' : '→'} ${to}`;
}

function endAutoMargin(rtl: boolean) {
  return rtl ? { marginRight: 'auto' as const } : { marginLeft: 'auto' as const };
}

type OrderRowInfo = {
  order: Order; total: number; yourTurn: boolean; route: string; state: string;
  scheduled?: string; label: string; open: () => void; service: string; when: string;
};
function orderRowTotal(order: Order, mine: boolean) {
  return order.shop && !mine ? order.shop.cashAgorot / 100 : order.price;
}
function orderRowScheduled(order: Order, c: Copy, time: (ms: number) => string) {
  return order.scheduledFor && ['searching', 'assigned'].includes(order.status) ? fill(c.scheduledFor, { t: time(order.scheduledFor) }) : undefined;
}
function orderRowWhen(opts: { order: Order; state: string; scheduled?: string; c: Copy; time: (ms: number) => string; stamp: (ms: number) => string }) {
  if (opts.state === opts.c.searching_booked && opts.order.scheduledFor) return opts.time(opts.order.scheduledFor);
  return opts.scheduled ?? opts.stamp(opts.order.createdAt);
}
function buildOrderRowInfo(order: Order, me: Me | null, copyCtx: { c: Copy; language: 'ar' | 'en'; money: (n: number) => string; rtl: boolean }, fmt: { time: (ms: number) => string; stamp: (ms: number) => string }): OrderRowInfo {
  const { c, language, money, rtl } = copyCtx;
  const mine = me?.user.role === 'driver' && order.driverId === me.user.id;
  const total = orderRowTotal(order, mine);
  const yourTurn = !mine && order.shop?.state === 'awaiting_approval';
  const route = tripTitle(order, language, rtl);
  const state = statusText(c, order, mine);
  const scheduled = orderRowScheduled(order, c, fmt.time);
  const service = c[order.service] + (order.shared ? `${comma(language)}${c.shared}` : '');
  const when = orderRowWhen({ order, state, scheduled, c, time: fmt.time, stamp: fmt.stamp });
  const label = [orderCode(order.id), c[order.service], route, money(total), state, scheduled].filter(Boolean).join(comma(language));
  return { order, total, yourTurn, route, state, scheduled, label, open: () => router.push(`/order/${order.id}`), service, when };
}

function OrderBadge({ state, order, yourTurn }: { state: string; order: Order; yourTurn: boolean }) {
  const { stateLook } = useTheme();
  return <Row><Badge label={state} status={order.status} {...yourTurn && { tone: stateLook.attention, icon: 'alert-circle-outline' as const }} /></Row>;
}

function GroundedLiveOrderRow({ info, hero }: { info: OrderRowInfo; hero: boolean }) {
  const { lines, palette, shadow, heroShadow } = useTheme();
  const styles = useStyles();
  const { language, money } = useCopy();
  const { order, total, yourTurn, route, state, service, when, open } = info;
  const label = [orderCode(order.id), service, route, money(total), state, when].join(comma(language));
  const mark = <Ionicons name={serviceMeta[order.service].icon} size={iconSize.md} color={lines[lineOf[order.service]].color} />;
  const [from, to] = tripEnds(order, language);
  const waitsOnYou = yourTurn || journeyState[order.status] === 'attention';
  const plateShadow = !waitsOnYou ? (hero ? heroShadow : shadow) : undefined;
  return <Press accessibilityLabel={label} onPress={open} style={[styles.livePlate, plateShadow, waitsOnYou && { borderColor: palette.warn }]}>
    <Row gap={space[3]} style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <View style={{ flexShrink: 1, minHeight: 29, justifyContent: 'center' }}><OrderBadge state={state} order={order} yourTurn={yourTurn} /></View>
      <Txt variant="title" style={styles.figure}>{money(total)}</Txt>
    </Row>
    <View>
      {[from, to].map((place, i) => <Row key={i} gap={space[3]} style={{ alignItems: 'stretch' }}>
        <View style={styles.liveRail}>
          <View style={[styles.liveSpine, i === 0 ? { top: 22, bottom: 0 } : { top: 0, height: 8 }]} />
          <View style={{ marginTop: 7 }}><StopMark end={i === 1} /></View>
        </View>
        <Txt variant="title" numberOfLines={2} style={{ flex: 1, paddingBottom: i === 0 ? space[1] : 0 }}>{place}</Txt>
      </Row>)}
    </View>
    <Row gap={space[2]} style={styles.liveFoot}>
      {mark}
      <Txt variant="micro" style={{ flex: 1, minWidth: 72 }}>{service}</Txt>
      <Txt variant="micro">{ltr(orderCode(order.id))}</Txt>
      <Txt variant="micro" style={{ flexShrink: 1 }}>{when}</Txt>
    </Row>
  </Press>;
}

function GroundedPastOrderRow({ info }: { info: OrderRowInfo }) {
  const { lines, palette } = useTheme();
  const styles = useStyles();
  const { language, money, rtl } = useCopy();
  const { order, total, yourTurn, route, state, service, when, open } = info;
  const label = [orderCode(order.id), service, route, money(total), state, when].join(comma(language));
  const mark = <Ionicons name={serviceMeta[order.service].icon} size={iconSize.md} color={lines[lineOf[order.service]].color} />;
  return <Press accessibilityLabel={label} onPress={open} style={{ paddingVertical: space[3], minHeight: sizes.rowTall }}>
    <Row gap={space[3]} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <Row gap={space[3]} style={{ flex: 1, minWidth: 156, alignItems: 'flex-start' }}>
        <View style={{ height: 26, justifyContent: 'center' }}>{mark}</View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="label">{route}</Txt>
          <Txt variant="micro">{when}</Txt>
          <Txt variant="micro">{service + ' · ' + ltr(orderCode(order.id))}</Txt>
        </View>
      </Row>
      {/* Under the route at large text it keeps to the end edge, where the other rows have it. */}
      <View style={[{ alignItems: rtl ? 'flex-start' : 'flex-end' }, endAutoMargin(rtl)]}>
        <Txt variant="label" style={[styles.figure, order.status === 'cancelled' && { color: palette.secondary, textDecorationLine: 'line-through' }]}>{money(total)}</Txt>
        <OrderBadge state={state} order={order} yourTurn={yourTurn} />
      </View>
    </Row>
  </Press>;
}

function CompactOrderRow({ info }: { info: OrderRowInfo }) {
  const { c, money } = useCopy();
  const { order, total, route, state, scheduled, label, open } = info;
  return <Card style={{ padding: 0, marginBottom: 8 }}>
    <Press accessibilityLabel={label} onPress={open} style={{ minHeight: 44, justifyContent: 'center', padding: 10 }}>
      <Row gap={8}>
        <ServiceIcon service={order.service} size={28} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="label">{route}</Txt>
          <Txt variant="caption">{`${c[order.service]} · ${state} · ${money(total)}`}</Txt>
          {scheduled && <Txt variant="caption">{scheduled}</Txt>}
        </View>
      </Row>
    </Press>
  </Card>;
}

function StandardOrderCard({ info, index, status }: { info: OrderRowInfo; index: number; status: boolean }) {
  const { palette, stateLook } = useTheme();
  const { money } = useCopy();
  const { time } = useFormat();
  const { order } = info;
  const cancelled = order.status === 'cancelled';
  return <Appear index={index}>
    <Card style={{ padding: 12 }}>
      {/* Announce every fact the row shows; a container label replaces the children for screen readers. */}
      <Press accessibilityLabel={info.label} onPress={info.open}>
        <Row gap={12} style={{ alignItems: 'flex-start' }}>
          <ServiceIcon service={order.service} />
          <View style={{ flex: 1, gap: 2 }}>
            <Row gap={8} style={{ justifyContent: 'space-between' }}>
              {/* two lines: one cut a shop order's destination off entirely ("حلويات السلطان → الطابق الثالث …", 21 Nov) */}
              <Txt variant="title" numberOfLines={2} style={{ flexShrink: 1 }}>{info.route}</Txt>
              {/* a cancelled order was never charged and pays the driver nothing */}
              <Txt variant="title" style={cancelled && { color: palette.faint, textDecorationLine: 'line-through' }}>{money(info.total)}</Txt>
            </Row>
            {/* private is the default and sat on every row; only shared, the exception, is marked */}
            <Txt variant="caption" numberOfLines={1}>{info.service}</Txt>
            <Row style={{ justifyContent: 'space-between', marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
              {status ? <Badge label={info.state} status={order.status} {...info.yourTurn && { tone: stateLook.attention, icon: 'alert-circle-outline' as const }} /> : <View />}
              {/* time and code are separate facts: two plain labels, no separator glyph */}
              {/* wraps at large text: on one line the code ran off the card's edge (A53, 200%) */}
              <Row gap={8} style={{ flexWrap: 'wrap', flexShrink: 1 }}>
                <Txt variant="micro">{info.scheduled ?? time(order.createdAt)}</Txt>
                <Txt variant="micro">{orderCode(order.id)}</Txt>
              </Row>
            </Row>
          </View>
        </Row>
      </Press>
    </Card>
  </Appear>;
}

export const OrderRow = memo(function OrderRow({ order, index = 0, status = true, compact = false, grounded = false, hero = false }: {
  order: Order; index?: number; status?: boolean; compact?: boolean; grounded?: boolean; hero?: boolean;
}) {
  const { c, language, money, rtl } = useCopy();
  const { time, stamp } = useFormat();
  const { me } = useSession();
  // An unchanged polling payload skips parent setState (src/api.ts); schedule one timer for the 30-min bookedAhead boundary.
  const [, setReleaseTick] = useState(0);
  useEffect(() => {
    if (order.status !== 'searching' || !order.scheduledFor) return;
    const wait = order.scheduledFor - 30 * 60_000 - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setReleaseTick(n => n + 1), Math.min(wait + 50, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [order.status, order.scheduledFor]);
  const info = buildOrderRowInfo(order, me, { c, language, money, rtl }, { time, stamp });
  if (grounded) {
    // A live order is a plate: what is happening and what it costs on top, the road under it. An order that is over is one
    // quiet line of a list, with its price in the end column. The two never look alike.
    return isOpen(order) ? <GroundedLiveOrderRow info={info} hero={hero} /> : <GroundedPastOrderRow info={info} />;
  }
  if (compact) return <CompactOrderRow info={info} />;
  return <StandardOrderCard info={info} index={index} status={status} />;
});

function pushValueLabel(c: Copy, state: PushState, busy: boolean) {
  if (busy) return '…';
  if (state === 'on') return c.pushOn;
  return state === 'denied' ? c.pushDenied : c.pushOff;
}
function pushToggleAnnouncement(c: Copy, next: PushState) {
  if (next === 'on') return c.pushEnabled;
  return next === 'off' ? c.pushDisabled : c.pushDeniedHelp;
}
function notifyPushDenied(help: string) {
  if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(help);
}

// Web Push on/off for this browser (SPEC-web-push.md); the result is announced. Admins reach it from their dashboard, since
// the alerts they get (SPEC-notification-audit.md) would otherwise have no way to be switched on.
export function PushRow() {
  const { c, language } = useCopy();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushState().then(setState).catch(() => setState('unsupported'));
  }, [language]);
  if (!state || state === 'unsupported') return null;
  async function toggle() {
    if (busy) return;
    // Blocked: the browser owns the permission. The way back is the caption under the row, and the tap says it too. Phones use
    // NativePushRow, which opens the app's system settings (product audit 21 Nov, Haiku polish H1/L7).
    if (state === 'denied') { notifyPushDenied(c.pushDeniedHelp); return; }
    setBusy(true);
    try {
      const next = state === 'on' ? (await disablePush(), 'off' as const) : await enablePush(language);
      setState(next);
      haptic.success();
      AccessibilityInfo.announceForAccessibility(aloud(pushToggleAnnouncement(c, next)));
    } catch { haptic.error(); setState(await pushState().catch(() => 'off' as const)); } finally { setBusy(false); }
  }
  return <>
    <ListRow icon="notifications-outline" label={c.pushRow} multiline tone="blue" onPress={toggle}
      value={pushValueLabel(c, state, busy)} />
    {state === 'denied' && <Txt variant="caption" style={{ paddingHorizontal: 16, paddingBottom: 10 }}>{c.pushDeniedHelp}</Txt>}
  </>;
}

// Invite friends (SPEC-referral.md): the code, a share sheet where one exists, progress and ready reward codes.
const canShare = Platform.OS !== 'web' || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');
function InviteRow() {
  const { c, money } = useCopy();
  const { date } = useFormat();
  const { data } = useApi<Referral>('/me/referral');
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const r = money(data.reward);
  const share = () => Share.share({ message: fill(c.inviteMessage, { code: data.code, r }) }).catch(() => undefined); // dismissed or unsupported
  return <View>
    <ListRow icon="gift-outline" label={c.inviteTitle} multiline expanded={open} onPress={() => setOpen(v => !v)} />
    {open && <View style={{ paddingHorizontal: space[4], paddingBottom: space[3] }}>
      <Txt variant="caption">{fill(c.inviteBody, { r })}</Txt>
      <Row gap={10} style={{ marginTop: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <View>
          <Txt variant="micro">{c.inviteCodeLabel}</Txt>
          <Txt variant="title" selectable accessibilityLabel={aloud(`${c.inviteCodeLabel}: ${data.code.split('').join(' ')}`)} style={{ letterSpacing: 2 }}>{ltr(data.code)}</Txt>
        </View>
        {canShare && <Button title={c.inviteShare} size="sm" icon="share-social-outline" variant="soft" onPress={share} />}
      </Row>
      {/* "0 joined · 0 rewards" is noise until the first friend joins */}
      {data.joined > 0 && <Txt variant="caption" style={{ marginTop: 8 }}>{fill(c.inviteStats, { joined: data.joined, earned: data.earned })}</Txt>}
      {data.credits.length > 0 && <View style={{ marginTop: 8 }}>
        <Txt variant="label">{c.inviteCredits}</Txt>
        {data.credits.map(cr => <Txt key={cr.code} selectable accessibilityLabel={aloud(fill(c.inviteCredit, { code: cr.code.split('').join(' '), r: money(cr.amount), t: date(cr.expiresAt) }))}>
          {fill(c.inviteCredit, { code: ltr(cr.code), r: money(cr.amount), t: date(cr.expiresAt) })}</Txt>)}
      </View>}
    </View>}
  </View>;
}

// The customer's own credits, read-only here: the row carries the balance only when there is something to show.
// A failed or offline load leaves the row quiet, so Account keeps rendering without an error banner.
function FactRow({ icon, label, value, note, tone, onPress }: { icon: IconName; label: string; value?: string; note?: string; tone?: string; onPress?: () => void }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { rtl } = useCopy();
  const body = <Row gap={space[3]} style={styles.factRow}>
    <View style={styles.factIcon}><Ionicons name={icon} size={iconSize.lg} color={palette.secondary} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="label">{label}</Txt>
      {!!note && <Txt variant="caption" style={{ color: tone ?? palette.secondary }}>{note}</Txt>}
    </View>
    {!!value && <Txt variant="title" style={styles.figure}>{value}</Txt>}
    {onPress && <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.sm} color={palette.faint} />}
  </Row>;
  return onPress ? <Press accessibilityLabel={value ? `${label}: ${value}` : label} onPress={onPress}>{body}</Press> : body;
}

function WalletRow() {
  const { c, language } = useCopy();
  const { data } = useApi<WalletBalanceSummary>('/me/wallet');
  const value = data && data.creditCount > 0
    ? formatMoney(data.availableMajor, language, data.currency.symbol[language], { exponent: data.currency.exponent })
    : undefined;
  return <FactRow icon="wallet-outline" label={c.wallet} value={value} onPress={() => router.push('/wallet')} />;
}

function planHidden(me: Me | null): me is null {
  if (!me) return true;
  return me.user.role === 'admin' || me.accountProfile?.mode === 'shop';
}
function planPitchText(c: Copy, s: Me['settings'], isPlus: boolean) {
  if (isPlus) return fill(c.plusPitch, { pct: Math.round(s.plusDiscount * 100), price: s.plusPrice });
  return fill(c.proPitch, { pro: Math.round(s.proCommission * 100), base: Math.round(s.commission * 100), price: s.proPrice });
}
function activePlanExpiry(sub: Me['subscription'], c: Copy, date: (ms: number) => string) {
  return sub?.status === 'active' && sub.endsAt ? fill(c.subActive, { date: date(sub.endsAt) }) : undefined;
}
function PlanDisclosure({ title, pitch, sub, expiry, error, action, open, onToggle }: {
  title: string; pitch: string; sub: Me['subscription']; expiry?: string; error: string; action: React.ReactNode; open: boolean; onToggle: () => void;
}) {
  const { palette } = useTheme();
  const { c } = useCopy();
  if (sub) {
    return <View>
      <FactRow icon="sparkles-outline" label={title} note={expiry ?? `${c[sub.status]}. ${c.subPending}`} tone={sub.status === 'active' ? palette.olive : palette.warn} />
      <ErrorText>{error}</ErrorText>
    </View>;
  }
  return <View>
    <ListRow icon="sparkles-outline" label={title} expanded={open} onPress={onToggle} />
    {open && <View style={{ paddingHorizontal: space[4], paddingBottom: space[3] }}>
      <Txt>{pitch}</Txt>
      {action}
      <ErrorText>{error}</ErrorText>
    </View>}
  </View>;
}

function PlanCardBody({ title, sub, expiry, pitch, action, error }: {
  title: string; sub: Me['subscription']; expiry?: string; pitch: string; action: React.ReactNode; error: string;
}) {
  const { palette, tones } = useTheme();
  const { c } = useCopy();
  const cardTone = sub?.status === 'active' ? 'olive' : sub ? 'card' : 'muted';
  return <Appear>
    <Card tone={cardTone}>{/* waiting on support is not a call to action; the badge carries it */}
      <Row style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <Row gap={8}>
          <Ionicons name="sparkles" size={18} color={palette.olive} />{/* clay is the logo dot and destinations only (design system v2) */}
          <Txt variant="title">{title}</Txt>
        </Row>
        {sub && !expiry && <Badge label={c[sub.status]} tone={sub.status === 'active' ? tones.olive : tones.warn} />}{/* "active until" below already says it */}
      </Row>
      <Txt>{sub ? expiry ?? c.subPending : pitch}</Txt>
      {action}
      <ErrorText>{error}</ErrorText>
    </Card>
  </Appear>;
}

export function PlanCard({ disclosure = false }: { disclosure?: boolean } = {}) {
  const { me, refresh } = useSession();
  const { c, err, rtl } = useCopy();
  const { date } = useFormat();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  if (planHidden(me)) return null;
  const isPlus = me.user.role === 'customer';
  const pitch = planPitchText(c, me.settings, isPlus);
  const sub = me.subscription;

  async function subscribe() {
    setBusy(true);
    try {
      await api('/subscriptions', {});
      haptic.success();
      await refresh();
    } catch (e) { setError(err(e)); }
    setBusy(false);
  }

  const title = isPlus ? c.plusTitle : c.proTitle;
  const expiry = activePlanExpiry(sub, c, date);
  const action = !sub && <View style={{ marginTop: 10, alignSelf: rtl ? 'flex-end' : 'flex-start' }}><Button title={c.subscribe} size="sm" icon="sparkles-outline"
    variant={disclosure ? 'outline' : 'primary'} onPress={subscribe} loading={busy} /></View>;
  if (disclosure) {
    return <PlanDisclosure title={title} pitch={pitch} sub={sub} expiry={expiry} error={error} action={action} open={open} onToggle={() => setOpen(v => !v)} />;
  }
  return <PlanCardBody title={title} sub={sub} expiry={expiry} pitch={pitch} action={action} error={error} />;
}

/** A Microsoft sign-in ready to prove the account for one sensitive action. Stays null for an account not linked to Microsoft. */
export function useEntraReauth(challengePath: string, open: boolean) {
  const [request, setRequest] = useState<EntraRequest | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const revision = apiSessionRevision();
  useEffect(() => {
    if (!open || !entraConfigured) return;
    let active = true;
    const isCurrent = () => active && revision === apiSessionRevision();
    const load = (first: boolean) => void api<{ nonce: string }>(challengePath, {}).then(({ nonce }) => prepareEntraRequest(nonce))
      .then(next => { if (isCurrent()) { setRequest(next); setFailed(false); } })
      .catch(error => { if (first && isCurrent()) { setRequest(null); setFailed(errorCode(error) !== 'entra_unavailable'); } });
    load(true);
    // A challenge lasts five minutes and the sign-in popup must open from the tap, so a fresh one waits here rather than being fetched on press.
    // Every two minutes leaves at least three for the sign-in. A failed refresh keeps the last one; the server has the final say.
    const refresh = setInterval(() => load(false), 120_000);
    return () => { active = false; clearInterval(refresh); };
  }, [open, attempt, revision, challengePath]);
  return { request, failed, revision, retry: () => { setRequest(null); setAttempt(n => n + 1); }, reset: () => { setRequest(null); setFailed(false); } };
}

function passwordOutOfRange(value: string) {
  return value.length < 12 || value.length > 100;
}

function PasswordForm({ inline, current, setCurrent, next, setNext, busy, error, entra, onSave, onCancel }: {
  inline: boolean; current: string; setCurrent: (v: string) => void; next: string; setNext: (v: string) => void;
  busy: boolean; error: string; entra: ReturnType<typeof useEntraReauth>; onSave: (microsoft?: boolean) => void; onCancel: () => void;
}) {
  const { c } = useCopy();
  const badNext = passwordOutOfRange(next);
  return <Appear style={{ padding: 16 }}>
    <Field label={c.currentPassword} value={current} onChangeText={setCurrent} secureTextEntry revealable autoComplete="password" />
    <Field label={c.newPassword} value={next} onChangeText={setNext} placeholder={c.passwordHint} secureTextEntry revealable autoComplete="new-password" />
    <ErrorText>{error}</ErrorText>
    <Row gap={8} style={{ alignItems: 'flex-start' }}>{/* a disabled Save carries its reason below; Cancel stays level with Save */}
      <View style={{ flex: 1 }}><Button title={c.save} variant={inline ? 'outline' : 'primary'} onPress={() => onSave()}
        loading={busy} disabled={!current || badNext} reason={c.password_rule} /></View>
      <View style={{ flex: 1 }}><Button title={c.cancel} variant="ghost" onPress={onCancel} /></View>
    </Row>
    {/* An account made with Microsoft never had a password to type here. */}
    {!!entra.request && <View style={{ marginTop: 8 }}><Button title={c.deleteMicrosoft} variant="soft" disabled={busy || badNext} reason={c.password_rule} onPress={() => onSave(true)} /></View>}
    {entra.failed && <View style={{ marginTop: 8 }}><Button title={c.retry} variant="soft" disabled={busy} onPress={entra.retry} /></View>}
  </Appear>;
}

export function PasswordCard({ inline = false }: { inline?: boolean } = {}) {
  const { palette } = useTheme();
  const { c, err } = useCopy();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const entra = useEntraReauth('/me/password/challenge', open);
  const once = useOnce();

  async function save(microsoft = false) {
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        const proof = microsoft && entra.request ? await signInWithEntra(entra.request) : { current };
        if (!proof) return;
        await api('/me/password', { ...proof, password: next });
        haptic.success(); setOpen(false); setCurrent(''); setNext(''); setMessage(c.passwordChanged);
      } catch (e) { haptic.error(); setError(err(e)); }
      finally { setBusy(false); if (microsoft) entra.retry(); } // a proof works once
    });
  }

  // A row inside a ListGroup; opens in place into the form.
  if (!open) return <View>
    <ListRow icon="key-outline" label={c.changePassword} tone="muted" onPress={() => { setOpen(true); setMessage(''); }} />
    {!!message && <View accessibilityLiveRegion="polite"><Txt center variant="caption" style={{ color: palette.olive, fontFamily: face.semibold, paddingBottom: 10 }}>{message}</Txt></View>}
  </View>;
  return <PasswordForm inline={inline} current={current} setCurrent={setCurrent} next={next} setNext={setNext}
    busy={busy} error={error} entra={entra} onSave={ms => { void save(ms); }} onCancel={() => setOpen(false)} />;
}

function hasPendingEmailVerification(me: Me | null | undefined): boolean {
  if (!me?.user.email || me.user.emailVerifiedAt) return false;
  return Boolean(me.capabilities?.emailVerification || me.capabilities?.emailResetLinkProof);
}

export function needsVerifyEmailNudge(me: Me | null | undefined, allowAdd = false): boolean {
  if (allowAdd && me?.capabilities?.offerRecoveryEmail) return true;
  return hasPendingEmailVerification(me);
}

/** Text with ratings in it: the app's font has no star, so "★" is drawn as an icon in the line. Readers hear each one out of 5. */
export function StarText({ children, variant = 'caption', style, numberOfLines }: { children: string; variant?: 'title' | 'label' | 'caption' | 'micro'; style?: TextStyle; numberOfLines?: number }) {
  const { palette } = useTheme();
  const parts = children.split('★');
  return <Txt variant={variant} style={style} numberOfLines={numberOfLines} accessibilityLabel={aloud(children.replace(/★\s*([\d.]+)(?: \/ 5)?/g, '$1 / 5'))}>
    {parts.flatMap((part, i) => i === 0 ? [part] : [<Ionicons key={i} name="star" size={variant === 'title' ? iconSize.sm : iconSize.xs} color={style?.color ?? palette.ink} />, part])}
  </Txt>;
}

export function VerifyEmailNudge({ allowAdd = false, inline = false }: { allowAdd?: boolean; inline?: boolean }) {
  const { palette } = useTheme();
  const { me } = useSession();
  const { c } = useCopy();
  const offerAdd = allowAdd && !!me?.capabilities?.offerRecoveryEmail;
  if (!needsVerifyEmailNudge(me, allowAdd)) return null;
  const title = offerAdd ? c.emailAdd : c.emailVerifyTitle;
  const guidance = offerAdd ? c.emailRecoveryNudge : c.emailVerifyForRecovery;
  if (inline) return <Txt variant="caption" style={{ paddingHorizontal: 14, paddingBottom: 8 }}>{guidance}</Txt>;
  return <Press accessibilityLabel={title} onPress={() => router.push('/profile')} style={{ marginBottom: 12 }}>
    <Card tone="warn" style={{ marginBottom: 0 }}>
      <Row gap={10}>
        <Ionicons name="mail-unread-outline" size={22} color={palette.warn} />
        <View style={{ flex: 1 }}>
          <Txt variant="title">{title}</Txt>
          <Txt variant="caption">{guidance}</Txt>
        </View>
      </Row>
    </Card>
  </Press>;
}

// Support and privacy policy: needed by both app stores and reachable before sign-in.
export function HelpLinks({ help = true, privacy = true, support = true }: { help?: boolean; privacy?: boolean; support?: boolean }) {
  const styles = useStyles();
  const { c, language, openLink } = useCopy();
  return <Row gap={16} style={{ justifyContent: 'center', flexWrap: 'wrap', marginTop: 6 }}>
    {help && <Press accessibilityRole="link" accessibilityLabel={c.help} containerStyle={touchTarget} onPress={() => router.push('/help')}>
      <Txt variant="caption" style={styles.link}>{c.help}</Txt>
    </Press>}
    {support && SUPPORT_URL && <Press accessibilityRole="link" accessibilityLabel={c.support} containerStyle={touchTarget} onPress={() => openLink(SUPPORT_URL!)}>
      <Txt variant="caption" style={styles.link}>{c.support}</Txt>
    </Press>}
    {privacy && <Press accessibilityRole="link" accessibilityLabel={c.privacy} containerStyle={touchTarget} onPress={() => openLink(privacyUrl(language))}>
      <Txt variant="caption" style={styles.link}>{c.privacy}</Txt>
    </Press>}
  </Row>;
}

// Day, Night or Automatic, saved on this device (design system v2). Automatic is Night after sunset for captains.
function ThemeRow({ captain }: { captain: boolean }) {
  const { c } = useCopy();
  const { choice, setChoice } = useTheme();
  const [open, setOpen] = useState(false);
  const items = themeChoices.map(key => ({ key, label: c[key === 'auto' ? 'themeAuto' : key === 'day' ? 'themeDay' : 'themeNight'] }));
  return <View>
    <ListRow icon="contrast-outline" label={c.themeTitle} value={items.find(item => item.key === choice)?.label}
      expanded={open} onPress={() => setOpen(v => !v)} />
    {open && <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
      <Choices label={c.themeTitle} value={choice} onChange={setChoice} items={items} />
      <Txt variant="caption">{captain ? c.themeAutoCaptain : c.themeAutoOthers}</Txt>
    </View>}
  </View>;
}

function accountModeLabel(profile: Me['accountProfile'], c: Copy) {
  if (profile?.mode === 'captain') return c.profileCaptain;
  if (profile?.mode === 'shop') return profile.shop?.name ?? c.profileShop;
  return c.profilePersonal;
}

function accountFacts(me: Me, c: Copy): string[] {
  const { user, accountProfile: profile } = me;
  const showVehicle = !!user.vehicle && (profile ? profile.mode === 'captain' : user.role === 'driver');
  const items: (string | false | null | undefined)[] = [
    showVehicle && c[user.vehicle!],
    user.rating != null && `★ ${user.rating}`,
    user.priceRating != null && fill(c.priceStars, { r: user.priceRating }),
    user.role === 'driver' && !!user.trips && fill(c.tripsCount, { n: user.trips }),
  ];
  return items.filter((fact): fact is string => !!fact);
}

function AccountEmailRow({ user }: { user: Me['user'] }) {
  const { c } = useCopy();
  const value = user.email ? (user.emailVerifiedAt ? c.verified : c.unverified) : c.emailNotAdded;
  return <View>
    <ListRow icon="mail-outline" label={c.email} value={value} onPress={() => router.push('/profile')} />
    <VerifyEmailNudge allowAdd inline />
  </View>;
}

function AccountIdentityDetails({ user, updates }: { user: Me['user']; updates: number }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  return <Row gap={space[4]} style={{ alignItems: 'center' }}>
    <View>
      <Avatar name={user.name} size={56} />
      {updates > 0 && <ProfileDot />}
    </View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="h1" header>{isolate(user.name)}</Txt>
      <Txt variant="label" style={[styles.figure, { color: palette.secondary }]}>{ltr(user.phone)}</Txt>
      {user.role === 'admin' && <Txt variant="caption">{c[user.role]}</Txt>}
    </View>
  </Row>;
}

function AccountFactsRow({ facts }: { facts: string[] }) {
  const styles = useStyles();
  const { rtl } = useCopy();
  if (!facts.length) return null;
  return <Row gap={0} style={styles.idFacts}>
    {facts.map((fact, i) => <View key={fact} style={[styles.idFact, i > 0 && (rtl ? styles.idFactRtl : styles.idFactLtr)]}><StarText variant="label">{fact}</StarText></View>)}
  </Row>;
}

function AccountIdentityPlate({ me, customer }: { me: Me; customer: boolean }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, language } = useCopy();
  const { user, accountProfile: profile } = me;
  const mode = accountModeLabel(profile, c);
  const updates = profile?.updates?.count ?? 0;
  const facts = accountFacts(me, c);
  const details = [user.role === 'admin' && c[user.role], ...facts].filter(Boolean).join(' · ');
  const identity = <AccountIdentityDetails user={user} updates={updates} />;
  const flatBottom = customer || facts.length > 0;
  const sign = [styles.idSign, flatBottom && { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }];
  return <SignPanel style={styles.idPlate}>
    {profile ? <Press accessibilityLabel={[profilesLabel(c, updates), user.name, mode, user.phone, details].filter(Boolean).join(comma(language))}
      onPress={openProfiles} style={sign}>
      {identity}
      <Row gap={space[2]} style={styles.idMode}>
        <Txt variant="label" style={{ flex: 1 }}>{isolate(mode)}</Txt>
        <Ionicons name="swap-horizontal" size={iconSize.md} color={palette.ink} />
        <Txt variant="label">{c.profileSwitch}</Txt>
      </Row>
    </Press> : <View style={sign}>{identity}</View>}
    <AccountFactsRow facts={facts} />
  </SignPanel>;
}

function AccountLinksGroup({ me }: { me: Me }) {
  const { c, language, openLink } = useCopy();
  const isCustomer = me.user.role === 'customer';
  const showMerchant = !me.accountProfile && isCustomer && !!me.capabilities?.enabledServices?.includes('shop');
  return <ListGroup>
    {isCustomer
      ? <ListRow icon="shield-checkmark-outline" label={c.promoSafe} tone="muted" onPress={() => router.push({ pathname: '/help', params: { topic: 'code' } })} />
      : <ListRow icon="trail-sign-outline" label={c.roads} tone="muted" onPress={() => router.push('/roads')} />}
    {/* MER-05: merchant mode is a link inside this account, never a role switch; it appears only while shop delivery is on. */}
    {showMerchant && <ListRow icon="storefront-outline" label={c.merchantMode} tone="olive" onPress={() => router.push('/merchant')} />}
    <ListRow icon="help-buoy-outline" label={c.help} onPress={() => router.push('/help')} />
    {/* support lives one tap in: Help leads with it, so a second row here only splits the same door */}
    <ListRow icon="shield-checkmark-outline" label={c.privacy} tone="muted" onPress={() => openLink(privacyUrl(language))} />
  </ListGroup>;
}

function AccountDeleteGroup({ open, setOpen, password, setPassword, busy, entra, onDelete, onCancel }: {
  open: boolean; setOpen: (v: boolean) => void; password: string; setPassword: (v: string) => void; busy: boolean;
  entra: ReturnType<typeof useEntraReauth>; onDelete: (microsoft?: boolean) => void; onCancel: () => void;
}) {
  const { c } = useCopy();
  const reauth = c.deleteReauth; // shown over the password, spoken on the button that waits for it
  return <ListGroup>
    {!open ? <ListRow icon="trash-outline" label={c.deleteAccount} danger onPress={() => setOpen(true)} />
      : <View style={{ padding: 16, gap: 8 }}>
        <Txt>{reauth}</Txt>
        <Field label={c.currentPassword} value={password} onChangeText={setPassword} secureTextEntry revealable autoComplete="password" disabled={busy} maxLength={100} />
        <Button title={c.deleteAccount} variant="danger" disabled={!password || busy} loading={busy} hint={reauth}
          onPress={() => confirm(c.deleteConfirm, () => { onDelete(); }, c.deleteAccount, c.no)} />
        {!!entra.request && <Button title={c.deleteMicrosoft} variant="soft" disabled={busy}
          onPress={() => confirm(c.deleteConfirm, () => { onDelete(true); }, c.deleteAccount, c.no)} />}
        {entra.failed && <Button title={c.retry} variant="soft" disabled={busy} onPress={entra.retry} />}
        <Button title={c.cancel} variant="ghost" disabled={busy} onPress={onCancel} />
      </View>}
  </ListGroup>;
}

function AccountPreferencesGroup({ me, language, setLanguage }: { me: Me; language: 'ar' | 'en'; setLanguage: (l: 'ar' | 'en') => void }) {
  const { c } = useCopy();
  const showPlaces = me.user.role === 'customer' && me.accountProfile?.mode !== 'shop';
  return <ListGroup>
    {showPlaces && <ListRow icon="bookmark-outline" label={c.savedPlaces} onPress={() => router.push('/places')} />}
    <ListRow icon="language-outline" label={c.languageTitle} value={copy[language === 'ar' ? 'en' : 'ar'].language} action onPress={() => setLanguage(language === 'ar' ? 'en' : 'ar')} />
    <ThemeRow captain={me.user.role === 'driver'} />
    {pushSupported() ? <PushRow /> : Platform.OS !== 'web' && <NativePushRow />}
  </ListGroup>;
}

async function executeAccountDelete(opts: {
  microsoft: boolean; password: string; entra: ReturnType<typeof useEntraReauth>;
  forget: () => Promise<void>; setDeleteError: (msg: string) => void; err: (e: unknown) => string;
}) {
  const { revision } = opts.entra;
  try {
    const proof = opts.microsoft && opts.entra.request ? await signInWithEntra(opts.entra.request) : { password: opts.password };
    if (!proof || revision !== apiSessionRevision()) return;
    await api('/me/delete', proof);
    if (revision === apiSessionRevision()) await opts.forget();
  } catch (e) {
    haptic.error();
    opts.setDeleteError(opts.err(e));
  }
}

export function AccountScreen() {
  const { me, signOut, forget, language, setLanguage } = useSession();
  const { c, err } = useCopy();
  const [deleteError, setDeleteError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const entra = useEntraReauth('/me/delete/challenge', deleteOpen);
  if (!me) return null;
  const { user, accountProfile: profile } = me;
  const deleteAccount = async (microsoft = false) => {
    if (pending.current || entra.revision !== apiSessionRevision()) return;
    pending.current = true; setBusy(true); setDeleteError('');
    try { await executeAccountDelete({ microsoft, password, entra, forget, setDeleteError, err }); }
    finally { pending.current = false; setBusy(false); if (microsoft) entra.retry(); }
  };
  const customer = profile?.mode !== 'shop' && user.role === 'customer';
  const cancelDelete = () => { setDeleteOpen(false); setPassword(''); setDeleteError(''); entra.reset(); };
  return <Screen>
    <Header title={c.account} />
    <AccountIdentityPlate me={me} customer={customer} />
    {customer && <ListGroup><WalletRow /><PlanCard disclosure /><InviteRow /></ListGroup>}
    <ListGroup>
      <ListRow icon="create-outline" label={c.editProfile} onPress={() => router.push('/profile')} />
      <AccountEmailRow user={user} />
      <PasswordCard inline />
    </ListGroup>
    <AccountPreferencesGroup me={me} language={language} setLanguage={setLanguage} />
    <AccountLinksGroup me={me} />
    <ErrorText>{deleteError}</ErrorText>
    <ListGroup>
      {/* Signing out is undone by signing in, so it is neutral; deleting the account cannot be undone, so it carries the danger tone. */}
      <ListRow icon="log-out-outline" label={c.logout} tone="muted" action onPress={() => confirm(c.logoutConfirm, () => { void signOut().catch(e => setDeleteError(err(e))); }, c.logout, c.no)} />
    </ListGroup>
    {/* Apart from everything else, and last: the one row here that cannot be undone. */}
    <AccountDeleteGroup open={deleteOpen} setOpen={setDeleteOpen} password={password} setPassword={setPassword} busy={busy} entra={entra} onDelete={ms => { void deleteAccount(ms); }} onCancel={cancelDelete} />
  </Screen>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  link: { color: palette.forest, fontFamily: face.semibold, textDecorationLine: 'underline', paddingVertical: 8 },
  stop: { alignItems: 'stretch', gap: 10, minHeight: 48 },
  rail: { width: 16, alignItems: 'center', paddingTop: 6 },
  spine: { flex: 1, width: 3, backgroundColor: palette.forest, marginTop: 2, marginBottom: -4 },
  etaHero: { fontVariant: ['tabular-nums'] },
  figure: { fontVariant: ['tabular-nums'] },
  idPlate: { borderRadius: radius.xl, marginBottom: space[4] },
  idSign: { borderRadius: radius.xl, gap: space[3] },
  idMode: { minHeight: sizes.touchMin, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[2] },
  idFacts: { flexWrap: 'wrap', paddingVertical: space[2] },
  factRow: { minHeight: sizes.row, paddingHorizontal: space[4], paddingVertical: space[2] },
  factIcon: { width: space[8], height: space[8], alignItems: 'center', justifyContent: 'center' },
  idFact: { flexGrow: 1, minHeight: sizes.touchMin, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[3] },
  idFactLtr: { borderLeftWidth: 1, borderLeftColor: palette.hair },
  idFactRtl: { borderRightWidth: 1, borderRightColor: palette.hair },
  livePlate: { backgroundColor: palette.card, borderRadius: radius.lg, borderWidth: 1.5, borderColor: 'transparent', paddingHorizontal: space[4], paddingVertical: space[3], gap: space[2] },
  liveRail: { width: 16, alignItems: 'center' },
  liveSpine: { position: 'absolute', width: 3, backgroundColor: palette.forest },
  liveFoot: { flexWrap: 'wrap', borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[2] },
}));
