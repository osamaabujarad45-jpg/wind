// "Where to?": pickup and destination fields over instant suggestions from the server's Palestine place index, with saved
// and recent places first. Works offline for towns and saved places. The fallback asks OpenStreetMap's wider search.
import { Children, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, errorCode } from './api';
import { city, crowKm, foldPlace, isServiceStop, isolate, ltr, samePlace, servedCity, serviceCities, type CityId, type Places, type Point, type Service, aloud } from './model';
import { Art } from './art';
import { Road } from './booking-views';
import { rerankLocalHits, searchPlaces } from './place-search';
import { placeDetail, placePhone, placeWebsite, spoken, websiteHost, type EnrichedMapHit } from './place-detail';
import { parsePostcode, spokenPostcode } from './postcode';
import { LINK_INPUT_LIMIT, placeInputValue, needsLocalityReference, resolveLocalitySearch, sharedSearchInput, type SharedLocation, type SharedLocationError } from './shared-location';
import type { CopyKey } from './copy';
import { Button, ErrorText, haptic, IconButton, iconSize, maxScale, Press, RailContext, Section, Txt, useCopy, type IconName } from './ui';
import { lineArt } from './wind-kit';
import { themedStyles, useTheme } from './theme-context';
import { face, layers, lineOf, radius, sizes, space } from './theme';

export type TripPlace = { city: CityId; point: Point | null; note: string };
export type TripField = 'pickup' | 'dropoff';
type Hit = EnrichedMapHit & { kind?: string };

const kindIcons: Record<string, IconName> = { town: 'business-outline', area: 'map-outline', health: 'medkit-outline', education: 'school-outline', worship: 'moon-outline', food: 'restaurant-outline',
  bank: 'card-outline', fuel: 'car-outline', transit: 'bus-outline', shop: 'bag-outline', junction: 'git-network-outline', street: 'trail-sign-outline', poi: 'location-outline' };

// GEO-03: why a shared location cannot be used, in the words of the copy block.
export const sharedMessage = { out_of_range: 'sharedLocationRange', outside_area: 'sharedLocationOutside', short_plus_code: 'sharedLocationShortCode',
  bad_plus_code: 'sharedLocationBadCode', bad_link: 'sharedLocationNoLink' } as const satisfies Record<SharedLocationError, CopyKey>;

export { rerankLocalHits };

/** Formats straight-line distance from the user's current anchor to a search result row (SCREENS.md P-Search). */
export function formatSearchDistance(from: Point | null, to: Point | null | undefined, unit: string): string {
  if (!from || !to) return '';
  if (!Number.isFinite(from.latitude) || !Number.isFinite(from.longitude) || !Number.isFinite(to.latitude) || !Number.isFinite(to.longitude)) return '';
  const km = crowKm(from, to);
  // Below half a tenth of a kilometre the displayed (and spoken) distance would be 0.0.
  if (!Number.isFinite(km) || km < 0.05) return '';
  const shown = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return `${shown}\u00a0${unit}`;
}

// Without onPress the row is shown but cannot be chosen: a saved stop outside the served area keeps only its Remove control.
// It is plain text then, not a dimmed disabled button: a 50% wash fell below AA contrast and still read as a control.
// `detailLine` is a line placeDetail() already built with a direction mark on every part; it is shown as it is, because
// isolate() would strip those marks and an Arabic line would then reverse its phones and times.
function Row({ icon, title, titleLine, accessibilityTitle, detail, detailLine, distance, phone, website, isCurrent, onPress, onForget }: { icon: IconName; title: string; titleLine?: string; accessibilityTitle?: string; detail?: string; detailLine?: string; distance?: string; phone?: string; website?: string; isCurrent?: () => boolean; onPress?: () => void; onForget?: () => void }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row, align, openLink } = useCopy();
  const visit = (url: string) => { if (!isCurrent || isCurrent()) openLink(url); };
  const shownDetail = detailLine || (detail ? isolate(detail) : '');
  const label = [accessibilityTitle ?? title, shownDetail ? spoken(shownDetail) : '', distance ?? ''].filter(Boolean).join(', ');
  const content = <>
    <Ionicons name={icon} size={iconSize.md} color={palette.secondary} />
    <View style={{ flex: 1 }}>
      <Txt variant="label" numberOfLines={2} style={{ textAlign: align, ...(!onPress && { color: palette.secondary }) }}>{titleLine ?? isolate(title)}</Txt>
      {!!shownDetail && <Txt variant="caption" numberOfLines={2} style={{ textAlign: align }}>{shownDetail}</Txt>}
    </View>
    {!!distance && <Txt variant="caption" style={styles.distance}>{distance}</Txt>}
  </>;
  return <RailContext.Provider value><View style={[styles.rowWrap, { flexDirection: row }]}>
    {onPress ? <Press containerStyle={{ flex: 1 }} accessibilityLabel={label} onPress={onPress} style={[styles.row, { flexDirection: row }]}>{content}</Press>
      : <View accessible accessibilityLabel={aloud(label)} style={[styles.row, { flex: 1, flexDirection: row }]}>{content}</View>}
    {phone && <IconButton icon="call-outline" tone="muted" label={`${c.placeSuggestPhone}: ${phone}`} onPress={() => visit(`tel:${phone}`)} />}
    {website && <IconButton icon="globe-outline" tone="muted" label={`${c.placeSuggestWebsite}: ${websiteHost(website)}`} onPress={() => visit(website)} />}
    {onForget && <IconButton icon="trash-outline" tone="muted" label={`${c.forgetPlace}: ${title}`} onPress={onForget} />}
  </View></RailContext.Provider>;
}

/** Results on one plate, split by hairlines; nothing at all while it has no rows. */
function Plate({ children }: { children: React.ReactNode }) {
  const styles = useStyles();
  return Children.toArray(children).length ? <View style={styles.plateOuter}><View style={styles.plate}><View style={styles.plateRows}>{children}</View></View></View> : null;
}

function useWiderSearchAbort(widerAbortRef: { current: AbortController | null }) {
  const abortWider = useCallback(() => {
    const active = widerAbortRef.current;
    widerAbortRef.current = null;
    if (active) try { active.abort(); } catch { /* ignore runtime abort errors */ }
  }, [widerAbortRef]);
  useEffect(() => abortWider, [abortWider]);
  return abortWider;
}

type SuggestIntent = { term: string; field: TripField; language: 'ar' | 'en'; nearText: string };
type SuggestAnswer = { hits: Hit[]; failed?: boolean };
function requestSuggestions(intent: SuggestIntent, receive: (answer: SuggestAnswer) => void) {
  const asking = new AbortController();
  const timer = setTimeout(() => {
    api<{ hits: Hit[] }>(`/places/suggest?q=${encodeURIComponent(intent.term)}&lang=${intent.language}${intent.nearText}&localityPreview=1`, undefined, 'GET', asking.signal)
      .then(r => receive({ hits: r.hits.filter(hit => servedCity(hit)) }))
      .catch(() => { if (!asking.signal.aborted) receive({ hits: [], failed: true }); });
  }, 120);
  return () => {
    clearTimeout(timer);
    try { asking.abort(); } catch { /* request identity still protects against stale answers */ }
  };
}

function usePlaceSuggestions({ term, field, language, nearText, abortWider }: SuggestIntent & { abortWider: () => void }) {
  const suggestSeqRef = useRef(0);
  // Identity changes even on A -> B -> A. Local distance updates do not start another search.
  const [attempt, setAttempt] = useState(0);
  const intent = useMemo(() => ({ term, field, language, nearText, attempt }), [term, field, language, nearText, attempt]);
  const [answer, setAnswer] = useState<(SuggestAnswer & { intent: typeof intent; seq: number }) | null>(null);
  // Retire old taps at commit, before the next debounce or a queued press can run.
  useLayoutEffect(() => {
    const seq = ++suggestSeqRef.current;
    if (!intent.term) return;
    const cancel = requestSuggestions(intent, result => {
      if (suggestSeqRef.current === seq) setAnswer({ intent, seq, ...result });
    });
    return () => {
      if (suggestSeqRef.current === seq) suggestSeqRef.current = seq + 1;
      abortWider();
      cancel();
    };
  }, [intent, abortWider]);
  const shown = answer?.intent === intent ? answer : null;
  const isCurrent = () => shown?.seq === suggestSeqRef.current;
  const retry = () => { if (isCurrent()) setAttempt(value => value + 1); };
  return { shown, setAnswer, isCurrent, retry, suggestSeqRef };
}

export function TripSearch({ service, field, onField, pickupText, dropoffText, near, distanceFrom, places, locating, locationError, notice, onRetry, onPick, onMap, onLocate, onClose, onForget, onSuggest, intro }: {
  service?: Service; // named above the fields: the sheet looked the same for a ride and a parcel (UI review 23 Nov)
  field: TripField; onField: (field: TripField) => void;
  pickupText: string; dropoffText: string; near: Point | null;
  /** On-device display anchor for row distances; never sent in /places/suggest or /places/search network requests. */
  distanceFrom?: Point | null;
  places: Places;
  locating: boolean; locationError?: string; notice?: string; onRetry?: () => void;
  onPick: (field: TripField, place: TripPlace) => void; onMap: (field: TripField, at?: Point, locality?: EnrichedMapHit) => void; onLocate: () => void; onClose: () => void; onForget: (id: number) => void;
  intro?: React.ReactNode; // what is being sent, asked before the places and put away while typing
  onSuggest?: (field: TripField, name: string) => void; // a typed place the index does not know can be proposed for the public map
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, language, row, rtl, align } = useCopy();
  const [query, setQuery] = useState({ pickup: '', dropoff: '' });
  // P-Search: a shared point is a single private map preview, never a name to autocomplete or publish.
  const inputText = query[field].trim();
  const postcodeQuery = parsePostcode(inputText);
  const initialLocation = postcodeQuery ? null : sharedSearchInput(inputText);
  const [lookup, setLookup] = useState(() => ({ inputText, field }));
  const lookupCurrent = lookup.inputText === inputText && lookup.field === field;
  if (!lookupCurrent) setLookup({ inputText, field });
  const latestSharedLookup = useRef<typeof lookup | null>(null);
  useLayoutEffect(() => { latestSharedLookup.current = lookupCurrent ? lookup : null; return () => { latestSharedLookup.current = null; }; });
  const [resolved, setResolved] = useState<{ lookup: typeof lookup; value: SharedLocation | 'pending' | null } | null>(null);
  const needsLookup = needsLocalityReference(initialLocation);
  useEffect(() => {
    if (!needsLookup || !lookupCurrent) return;
    let active = true;
    void resolveLocalitySearch(lookup.inputText).then(value => { if (active) setResolved({ lookup, value }); });
    return () => { active = false; };
  }, [lookup, needsLookup, lookupCurrent]);
  // A pending reference still counts as a location; it can never become ordinary typeahead.
  const location = needsLookup ? (lookupCurrent && resolved?.lookup === lookup ? resolved.value ?? initialLocation : 'pending') : initialLocation;
  const shared = location === 'pending' ? null : location;
  const term = location || postcodeQuery ? '' : inputText;
  const inputs = useRef<Record<TripField, TextInput | null>>({ pickup: null, dropoff: null });
  useEffect(() => { inputs.current[field]?.focus(); }, [field]);
  const nearText = near ? `&near=${near.latitude.toFixed(4)},${near.longitude.toFixed(4)}` : '';
  const distanceOrigin = distanceFrom !== undefined ? distanceFrom : near;
  const widerAbort = useRef<AbortController | null>(null);
  const abortWider = useWiderSearchAbort(widerAbort);
  const { shown, setAnswer, isCurrent, retry, suggestSeqRef } = usePlaceSuggestions({ term, field, language, nearText, abortWider });
  const [wider, setWider] = useState<{ key: number; hits: Hit[] | null; failed?: string } | null>(null);
  // GEO-03: a coordinate pair, map link or Plus Code read here; a short link is read by the server, once the typing pauses.
  const linkUrl = shared && 'shortLink' in shared ? shared.shortLink : '';
  const [link, setLink] = useState<{ url: string; point?: Point; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!linkUrl) return;
    let live = true;
    const asking = new AbortController();
    const timer = setTimeout(() => {
      api<Point>(`/places/resolve-link?url=${encodeURIComponent(linkUrl)}`, undefined, 'GET', asking.signal)
        .then(r => { if (live && !asking.signal.aborted) setLink({ url: linkUrl, point: { latitude: r.latitude, longitude: r.longitude } }); })
        .catch(() => { if (live && !asking.signal.aborted) setLink({ url: linkUrl, failed: true }); });
    }, 300);
    // Leaving this link (or changing it) drops its answer, so an old result never shows while the next one is read.
    return () => {
      live = false;
      clearTimeout(timer);
      setLink(null);
      try { asking.abort(); } catch { /* live also protects A -> B -> A if cancellation fails */ }
    };
  }, [linkUrl]);
  const linked = link?.url === linkUrl ? link : null;
  const [postcodeLookup, setPostcodeLookup] = useState<{ code: string; language: string; hit?: { postcode: string; latitude: number; longitude: number; town: string }; status?: 'not_found' | 'offline' } | null>(null);
  useEffect(() => {
    if (!postcodeQuery) return;
    let live = true;
    const asking = new AbortController();
    api<{ postcode: string; latitude: number; longitude: number; town: string }>(
      `/places/by-postcode?code=${encodeURIComponent(postcodeQuery)}&lang=${language}`, undefined, 'GET', asking.signal,
    ).then(hit => {
      if (!live || asking.signal.aborted) return;
      if (servedCity(hit)) setPostcodeLookup({ code: postcodeQuery, language, hit });
      else setPostcodeLookup({ code: postcodeQuery, language, status: 'not_found' });
    }).catch(error => {
      if (!live || asking.signal.aborted) return;
      setPostcodeLookup({ code: postcodeQuery, language, status: errorCode(error) === 'not_found' ? 'not_found' : 'offline' });
    });
    return () => {
      live = false;
      try { asking.abort(); } catch { /* ignore */ }
    };
  }, [postcodeQuery, language]);
  const postcodeState = postcodeLookup?.code === postcodeQuery && postcodeLookup.language === language ? postcodeLookup : null;
  const sharedPoint = shared && 'point' in shared ? shared.point : linked?.point && servedCity(linked.point) ? linked.point : null;
  const sharedError: SharedLocationError | null = shared && 'error' in shared ? shared.error : linked?.failed ? 'bad_link' : linked?.point && !servedCity(linked.point) ? 'outside_area' : null;
  const savedStops = places.saved.filter(p => isServiceStop(p.city, p.point));
  const saved = term ? searchPlaces(term, savedStops).choices.filter(p => p.saved) : [];
  const recentStops = places.recent.filter(p => isServiceStop(p.city, p.point));
  // A historic Gaza or out-of-area saved stop: listed only so it can be removed, never offered for a new booking.
  const outsideStops = places.saved.filter(p => !isServiceStop(p.city, p.point));
  // Towns from the app's own list only when the server cannot answer, so search never comes up empty offline.
  const offlineTowns = term && shown?.failed ? searchPlaces(term).choices.filter(p => !p.saved) : [];
  // Dismiss before the step changes: once this field unmounts there is nothing left to blur, and the keyboard stays over the map pin's confirm button.
  const pick = (place: TripPlace) => { suggestSeqRef.current++; setAnswer(null); Keyboard.dismiss(); haptic.tap(); setQuery(q => ({ ...q, [field]: '' })); onPick(field, place); };
  const pickHit = (hit: Hit) => {
    const point = { latitude: hit.latitude, longitude: hit.longitude }, near_ = servedCity(point);
    if (!near_) return;
    if (hit.kind === 'town' || hit.kind === 'area') {
      // The index point represents a locality, not a selected pickup or delivery spot.
      suggestSeqRef.current++; setAnswer(null); setWider(null); Keyboard.dismiss(); haptic.tap();
      // A service-city result is the route's city stop, so keep the city-level flow used by
      // the offline city list. Smaller localities still need the pin confirmation.
      const serviceCity = serviceCities.find(item => item.id === near_
        && (foldPlace(item.en) === foldPlace(hit.name) || foldPlace(item.ar) === foldPlace(hit.name)));
      if (serviceCity) pick({ city: serviceCity.id, point: null, note: '' });
      else onMap(field, point, hit);
    } else pick({ city: near_, point, note: hit.name });
  };
  const wideKey = shown?.seq;
  const wide = wider?.key === wideKey ? wider : null;
  // Drop server POI hits that duplicate a matching saved place (same name within 0.3 km).
  const shownHits = shown?.hits.filter(hit => !saved.some(s => s.saved?.point && samePlace({ name: s.note, ...s.saved.point }, hit)));
  // The wider search repeats places already listed; only those copies are dropped, never a namesake elsewhere or a neighbour.
  const wideHits = wide?.hits?.filter(hit => !shown?.hits.some(known => samePlace(known, hit))
    && !saved.some(s => s.saved?.point && samePlace({ name: s.note, ...s.saved.point }, hit)));
  const searchWider = () => {
    if (wideKey === undefined || !isCurrent()) return;
    abortWider();
    const asking = new AbortController();
    widerAbort.current = asking;
    const request = { key: wideKey, hits: null };
    setWider(request);
    api<{ hits: Hit[] }>(`/places/search?q=${encodeURIComponent(term)}&lang=${language}${nearText}`, undefined, 'GET', asking.signal)
      .then(r => { if (!asking.signal.aborted) setWider(w => w === request ? { ...request, hits: r.hits.filter(hit => servedCity(hit)) } : w); })
      .catch(e => { if (!asking.signal.aborted) setWider(w => w === request ? { ...request, hits: [], failed: errorCode(e) === 'too_many_attempts' ? c.err_too_many_attempts : c.searchMapFailed } : w); });
  };
  const placeName = (label: string, note: string) => label === 'other' || label === 'recent' ? note : c[`place_${label as 'home' | 'work'}`];
  const clearField = (which: TripField) => {
    latestSharedLookup.current = null;
    suggestSeqRef.current++;
    abortWider();
    setAnswer(null);
    setWider(null);
    setQuery(q => ({ ...q, [which]: '' }));
    onField(which);
    inputs.current[which]?.focus();
  };
  const input = (which: TripField, placeholder: string, value: string) => <View style={[styles.inputWrap, { flexDirection: row }, field === which && styles.inputWrapOn]}>
    <TextInput maxFontSizeMultiplier={maxScale} autoFocus={which === field} ref={r => { inputs.current[which] = r; }}
      accessibilityLabel={aloud(`${which === 'pickup' ? c.pickup : c.dropoff}${value && !query[which] ? `: ${value}` : ''}`)}
      value={query[which]} placeholder={value || placeholder} placeholderTextColor={value ? palette.ink : palette.secondary /* the field's only label; faint was 4.1:1 on the focused muted fill */} onFocus={() => { if (which !== field) latestSharedLookup.current = null; onField(which); }} maxLength={LINK_INPUT_LIMIT + 1}
      onChangeText={text => { latestSharedLookup.current = null; setWider(null); setQuery(q => ({ ...q, [which]: placeInputValue(text) })); }} returnKeyType="search" autoCorrect={false}
      style={[styles.input, { textAlign: align, writingDirection: rtl ? 'rtl' : 'ltr' }, field === which && styles.inputOn, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]} />
    {!!query[which] && <IconButton icon="close" label={`${c.close}: ${which === 'pickup' ? c.pickup : c.dropoff}`} onPress={() => clearField(which)} />}
    {/* An empty pickup takes the phone's position in one tap, also while the destination is being typed. On the web it stays while the
        pickup has focus: removed there, Tab went on to the destination and never reached it. */}
    {which === 'pickup' && (field !== 'pickup' || Platform.OS === 'web') && !value && !query.pickup && <IconButton icon={locating ? 'hourglass-outline' : 'locate'} label={locating ? c.locating : c.useLocation} disabled={locating} onPress={onLocate} />}
  </View>;
  const choice = (label: string, icon: React.ReactNode, onPress: () => void, second = false, disabled = false) => <Press accessibilityLabel={label} onPress={onPress} disabled={disabled}
    containerStyle={styles.choiceCell} style={[styles.choice, { flexDirection: row }, second && (rtl ? styles.splitRight : styles.splitLeft)]}>
    {icon}
    <Txt variant="label" style={{ flexShrink: 1 }}>{label}</Txt>
  </Press>;
  return <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
    <KeyboardAvoidingView style={styles.column} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      <View style={styles.top}>
        <View style={[styles.bar, { flexDirection: row }]}>
          <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={onClose} />
          {service && <>
            <Txt variant="h1" header clamp={2} style={{ flex: 1 }}>{c[service]}</Txt>
            <Art name={service === 'freight' ? 'truck' : lineArt[lineOf[service]]} size={48} rtl={rtl} />
          </>}
        </View>
        <RailContext.Provider value><View style={[styles.route, { flexDirection: row }]}>
          <Road />
          <View style={styles.fields}>
            {input('pickup', c.whereFrom, pickupText)}
            {input('dropoff', c.whereTo, dropoffText)}
          </View>
        </View></RailContext.Provider>
      </View>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
        {!inputText && intro}
        <View style={[styles.plate, styles.choices, { flexDirection: row }]}>
          {field === 'pickup' && choice(locating ? c.locating : c.useLocation, locating ? <ActivityIndicator size="small" color={palette.forest} /> : <Ionicons name="locate" size={iconSize.lg} color={palette.forest} />, onLocate, false, locating)}
          {choice(c.setOnMap, <Ionicons name="map-outline" size={iconSize.lg} color={palette.forest} />, () => { Keyboard.dismiss(); haptic.tap(); onMap(field); }, field === 'pickup')}
        </View>
        {!!locationError && <Txt variant="caption" style={{ textAlign: align }}>{locationError}</Txt>}
        {!!notice && <ErrorText>{notice}</ErrorText>}
        {onRetry && <Button title={c.retry} size="sm" variant="soft" onPress={onRetry} />}
        {!!linkUrl && !linked && <View style={styles.wait}><ActivityIndicator color={palette.forest} /></View>}
        {!!postcodeQuery && !postcodeState && <View style={styles.wait}><ActivityIndicator color={palette.forest} /></View>}
        {!!postcodeState?.hit && <Plate>{(() => {
          const hit = postcodeState.hit;
          const served = servedCity(hit);
          if (!served) return null;
          const titleLine = `${ltr(hit.postcode)} · ${isolate(hit.town)}`;
          return <Row icon="location-outline" title={`${hit.postcode} · ${hit.town}`} titleLine={titleLine}
            accessibilityTitle={`${spokenPostcode(hit.postcode)}, ${hit.town}`}
            distance={formatSearchDistance(distanceOrigin, hit, c.km)}
            onPress={() => pick({ city: served, point: { latitude: hit.latitude, longitude: hit.longitude }, note: `${hit.postcode} · ${hit.town}` })} />;
        })()}</Plate>}
        {postcodeState?.status === 'not_found' && <Txt variant="caption" center style={{ marginVertical: space[2] }}>{c.postcodeNotFound}</Txt>}
        {postcodeState?.status === 'offline' && <Txt variant="caption" center style={{ marginVertical: space[2] }}>{c.searchOffline}</Txt>}
        {sharedPoint && <Plate><Row icon="link-outline" title={c.sharedLocationUse} detail={`${sharedPoint.latitude.toFixed(5)}, ${sharedPoint.longitude.toFixed(5)}`}
          onPress={() => { if (latestSharedLookup.current !== lookup) return; Keyboard.dismiss(); haptic.tap(); onMap(field, sharedPoint); }} /></Plate>}
        {!!sharedError && <Txt variant="caption" style={{ textAlign: align }}>{c[sharedMessage[sharedError]]}</Txt>}
        {!inputText && <>
          <Plate>{savedStops.map(p => <Row key={`s${p.id}`} icon={p.label === 'home' ? 'home-outline' : p.label === 'work' ? 'briefcase-outline' : 'star-outline'} title={placeName(p.label, p.note)}
            detail={`${p.point ? '' : `${c.placeNoPin} · `}${p.label === 'other' ? city(p.city)[language] : `${city(p.city)[language]} · ${p.note}`}`} distance={formatSearchDistance(distanceOrigin, p.point, c.km)} onPress={() => pick({ city: p.city, point: p.point ?? null, note: p.note })} onForget={() => onForget(p.id)} />)}
          {outsideStops.map(p => <Row key={`x${p.id}`} icon={p.label === 'home' ? 'home-outline' : p.label === 'work' ? 'briefcase-outline' : 'star-outline'} title={placeName(p.label, p.note)} detail={c.placeOutsideArea} onForget={() => onForget(p.id)} />)}
          </Plate>
          <Plate>{recentStops.map((p, i) => <Row key={`r${i}`} icon="time-outline" title={p.note} detail={city(p.city)[language]} distance={formatSearchDistance(distanceOrigin, p.point, c.km)} onPress={() => pick({ city: p.city, point: p.point ?? null, note: p.note })} />)}</Plate>
          {/* The towns stand like the board at a road junction: the name, and how far it is from the start. */}
          <Section title={c.cities} />
          <View style={styles.townsOuter}>
            <View style={[styles.towns, { flexDirection: row }]}>
              {serviceCities.map(item => {
                const distance = formatSearchDistance(distanceOrigin, item, c.km);
                return <Press key={item.id} accessibilityLabel={[item[language], distance].filter(Boolean).join(', ')} onPress={() => pick({ city: item.id, point: null, note: '' })}
                  containerStyle={[styles.townCell, !!distance && styles.townWithDistance]} style={[styles.town, { flexDirection: row }]}>
                  <Txt variant="label" style={{ flexGrow: 1, flexShrink: 1 }}>{item[language]}</Txt>
                  {!!distance && <Txt variant="caption" style={styles.distance}>{distance}</Txt>}
                </Press>;
              })}
            </View>
          </View>
        </>}
        <Plate>{saved.map(p => <Row key={p.key} icon="star-outline" title={p.note} detail={city(p.city)[language]} distance={formatSearchDistance(distanceOrigin, p.saved?.point, c.km)} onPress={() => pick({ city: p.city, point: p.saved?.point ?? null, note: p.note })} />)}
        {(shownHits && !near && distanceOrigin ? rerankLocalHits(shownHits, distanceOrigin) : shownHits)?.map((hit, i) => <Row key={`${i}:${hit.latitude},${hit.longitude}`} icon={kindIcons[hit.kind ?? 'poi'] ?? 'location-outline'} title={hit.name}
          detailLine={placeDetail(hit, language)} distance={formatSearchDistance(distanceOrigin, hit, c.km)} phone={placePhone(hit)} website={placeWebsite(hit)} isCurrent={isCurrent} onPress={() => { if (isCurrent()) pickHit(hit); }} />)}
        {offlineTowns.map(p => <Row key={p.key} icon="business-outline" title={city(p.city)[language]} onPress={() => { if (isCurrent()) pick({ city: p.city, point: null, note: '' }); }} />)}</Plate>
        {!!term && !shown && <View style={styles.wait}><ActivityIndicator color={palette.forest} /></View>}
        {!!term && !!shown && !shown.failed && !shown.hits.length && !saved.length && !wideHits?.length && <Txt variant="caption" center style={{ marginVertical: space[2] }}>{c.searchMapNone}</Txt>}
        {shown?.failed && <View style={{ gap: space[2] }}>
          <Txt variant="caption" center>{c.searchOffline}</Txt>
          <Button title={c.retry} size="sm" variant="soft" onPress={retry} />
        </View>}
        <Plate>{(wideHits && !near && distanceOrigin ? rerankLocalHits(wideHits, distanceOrigin) : wideHits)?.map((hit, i) => <Row key={`w${i}:${hit.latitude},${hit.longitude}`} icon="location-outline" title={hit.name}
          detailLine={placeDetail(hit, language)} distance={formatSearchDistance(distanceOrigin, hit, c.km)} phone={placePhone(hit)} website={placeWebsite(hit)} isCurrent={isCurrent} onPress={() => { if (isCurrent()) pickHit(hit); }} />)}</Plate>
        <ErrorText>{wide?.failed}</ErrorText>
        {term.length >= 3 && !shared && !!shown && !shown.failed && shown.hits.length < 4 && (!wide || !!wide.failed) &&
          <View><Button title={c.searchMap.replace('{q}', () => isolate(term))} icon="map-outline" variant="outline" onPress={searchWider} /></View>}
        {wide && !wide.hits && <View style={styles.wait}><ActivityIndicator color={palette.forest} /></View>}
        {onSuggest && !!term && !!shown && !shown.failed && <Plate><Row icon="add-circle-outline" title={c.placeSuggest} onPress={() => { if (!isCurrent()) return; Keyboard.dismiss(); onSuggest(field, term); }} /></Plate>}
        {(!!shown?.hits.length || !!wideHits?.length) && <Txt variant="micro" style={{ textAlign: align }}>{c.mapCredit}</Txt>}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const useStyles = themedStyles((palette, { shadow }) => StyleSheet.create({
  screen: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: layers.modal, backgroundColor: palette.paper },
  column: { flex: 1, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' },
  top: { gap: space[2], paddingHorizontal: space[4], paddingTop: space[2], paddingBottom: space[3] },
  bar: { alignItems: 'center', gap: space[3] },
  // The route card: the ring and the pin joined by the road, a field beside each; the field being answered is white with an action-colour edge.
  route: { alignItems: 'stretch', padding: space[2], borderRadius: radius.xl, backgroundColor: palette.card, ...shadow },
  fields: { flex: 1, minWidth: 0, gap: space[1] },
  // Let the input scroll its own text, never the whole page, on a narrow phone.
  inputWrap: { minHeight: 52, alignItems: 'center', borderRadius: radius.md, borderWidth: 2, borderColor: 'transparent' },
  inputWrapOn: { borderColor: palette.forest, backgroundColor: palette.card },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: space[3], fontSize: 17, lineHeight: 29, fontFamily: face.medium, color: palette.ink },
  inputOn: { fontFamily: face.semibold },
  list: { gap: space[3], paddingHorizontal: space[4], paddingBottom: space[6] },
  plateOuter: { borderRadius: radius.lg, backgroundColor: palette.card, ...shadow },
  plate: { borderRadius: radius.lg, backgroundColor: palette.card, overflow: 'hidden' },
  plateRows: { marginBottom: -1 }, // the last hairline falls outside the plate
  choices: { flexWrap: 'wrap' },
  choiceCell: { flexGrow: 1, flexBasis: 'auto' },
  choice: { minHeight: 52, alignItems: 'center', gap: space[2], paddingHorizontal: space[3], paddingVertical: space[2] },
  splitRight: { borderRightWidth: 1, borderRightColor: palette.hair },
  splitLeft: { borderLeftWidth: 1, borderLeftColor: palette.hair },
  distance: { fontVariant: ['tabular-nums'], flexShrink: 0 },
  rowWrap: { alignItems: 'center', borderBottomWidth: 1, borderBottomColor: palette.hair },
  row: { alignItems: 'center', gap: space[3], minHeight: 60, paddingVertical: space[2], paddingHorizontal: space[3] },
  townsOuter: { borderRadius: radius.lg, backgroundColor: palette.hair, padding: 1, overflow: 'visible', ...shadow },
  towns: { flexWrap: 'wrap', gap: 1, overflow: 'hidden', borderRadius: radius.lg },
  townCell: { flexGrow: 1, flexBasis: '48%', minWidth: 136 },
  townWithDistance: { minWidth: 180 },
  town: { minHeight: 48, alignItems: 'center', flexWrap: 'wrap', columnGap: space[2], paddingHorizontal: space[3], paddingVertical: space[1], backgroundColor: palette.card, borderRadius: 0 },
  wait: { paddingVertical: space[4], alignItems: 'center' },
}));
