// P-Place (SCREENS.md): a place tapped on the Home map. The job is to check it; the hero is its name; the one primary
// action is Set as destination (Set as pickup is the text button). The map does not move (MAP.md §2 gestures).
import { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import type { MapPlaceTap } from './map-bridge';
import { MapSheet } from './map-sheet';
import { distanceKm, isolate, servedCity, type Point, type Service } from './model';
import { categoryLabel, placeHours, placeOpenLabel, placeOpenState, placePhone, placeWebsite, websiteHost, type EnrichedMapHit } from './place-detail';
import { PostcodeLine } from './postcode-line';
import { reversePlace } from './reverse-place';
import { space } from './theme';
import { useTheme } from './theme-context';
import { BoundedFooter, Button, fill, IconButton, Row, Txt, useCopy } from './ui';

// Same name after case, marks and spaces are set aside: only then do the reverse answer's phone, site and hours belong to the tapped place.
const fold = (text: string) => text.normalize('NFKD').replace(/[ً-ٰٟ̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** What the reverse answer adds to a tapped place: its contacts and hours only when it is the same place (≤ 60 m, same name). */
export function placeFacts(tap: MapPlaceTap, hit: EnrichedMapHit | null): EnrichedMapHit {
  const same = !!hit && fold(hit.name) === fold(tap.name) && distanceKm(tap, hit) <= 0.06;
  return { name: tap.name, latitude: tap.latitude, longitude: tap.longitude, detail: hit?.detail ?? '',
    ...(same ? { category: hit.category, hours: hit.hours, phone: hit.phone, website: hit.website,
      placeKey: hit.placeKey, source: hit.source, contactStatus: hit.contactStatus, dataBuilt: hit.dataBuilt } : { category: tap.class }) };
}

/** "350 m away" under a kilometre, "4.2 km away" past it. */
export function placeDistance(from: Point | null | undefined, to: Point, c: { kmAway: string; mAway: string }) {
  if (!from) return '';
  const km = distanceKm(from, to);
  return km < 1 ? fill(c.mAway, { m: Math.max(10, Math.round(km * 100) * 10) }) : fill(c.kmAway, { km: km < 10 ? km.toFixed(1) : Math.round(km) });
}

export function PlaceSheet({ place, here, service, topClearance = 0, onClose, onPeek }: {
  place: MapPlaceTap; here?: Point | null; service?: Service; topClearance?: number; onClose: () => void; onPeek?: (height: number) => void;
}) {
  const { palette } = useTheme();
  const { c, language, row, rtl, openLink } = useCopy();
  const [openedAt] = useState(Date.now);
  const [answer, setAnswer] = useState<{ place: MapPlaceTap; language: string; hit: EnrichedMapHit; at: number } | null>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  // Android back closes the details and returns to Home, as the close button does.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { close.current(); return true; });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    const request = new AbortController();
    reversePlace(place, language, request.signal).then(hit => { if (!request.signal.aborted) setAnswer({ place, language, hit, at: Date.now() }); }).catch(() => undefined);
    return () => request.abort();
  }, [place, language]);
  // Only the answer for this place and language: a newly tapped place never borrows the last one's phone or hours.
  const hit = answer?.place === place && answer.language === language ? answer.hit : null;
  const facts = placeFacts(place, hit);
  const category = categoryLabel(facts.category, language);
  const now = hit && answer ? answer.at : openedAt;
  const openState = placeOpenState(facts.hours, now);
  const status = placeOpenLabel(facts.hours, language, now) || placeHours(facts.hours, language);
  const where = [facts.detail && isolate(facts.detail), placeDistance(here, place, c)].filter(Boolean).join(' · ');
  const phone = placePhone(facts), website = placeWebsite(facts);
  const placeCity = servedCity(place);
  const go = (stop: 'to' | 'from') => {
    if (!placeCity || !service) return;
    const at = { lat: String(place.latitude), lng: String(place.longitude) };
    router.push({ pathname: '/book', params: stop === 'to'
      ? { service, pick: 'to', to: placeCity, toLat: at.lat, toLng: at.lng, toNote: place.name }
      : { service, fromCity: placeCity, fromLat: at.lat, fromLng: at.lng, fromNote: place.name } });
    onClose();
  };
  // Peek-only: everything about the place is in its summary, which scrolls at large text; there is no body to open into.
  return <MapSheet open={false} onOpenChange={() => undefined} expandable={false} scrollHeader topClearance={topClearance} onPeek={onPeek} safeBottom={false}
    header={<View style={styles.header}>
      <View style={[styles.title, { flexDirection: row }]}>
        <Txt variant="h1" header clamp={2} style={{ flex: 1 }}>{isolate(place.name)}</Txt>
        <IconButton icon="close" label={c.close} tone="muted" onPress={onClose} />
      </View>
      {!!(category || status) && <Row gap={space[1]} style={{ flexWrap: 'wrap' }}>
        {!!category && <Txt variant="label" numberOfLines={1} style={{ color: palette.secondary }}>{category}</Txt>}
        {!!(category && status) && <Txt variant="label" style={{ color: palette.secondary }}>·</Txt>}
        {!!status && <Txt variant="label" numberOfLines={1} style={openState ? { color: openState.open ? palette.olive : palette.error } : undefined}>{status}</Txt>}
      </Row>}
      {!!where && <Txt variant="caption" numberOfLines={2}>{where}</Txt>}
      <PostcodeLine point={place} address={place.name} tone="subtle" />
      {!!(phone || website) && <View style={[styles.contacts, { flexDirection: row }]}>
        {!!phone && <Button title={c.call} icon="call-outline" size="sm" variant="outline" label={`${c.call}: ${phone}`} onPress={() => openLink(`tel:${phone}`)} />}
        {!!website && <Button title={c.placeSuggestWebsite} icon="globe-outline" size="sm" variant="outline" label={`${c.placeSuggestWebsite}: ${websiteHost(website)}`} onPress={() => openLink(website)} />}
      </View>}
      <View style={{ alignSelf: rtl ? 'flex-end' : 'flex-start' }}>
        <Button title={c.placeSuggestEdit} size="sm" variant="ghost" onPress={() => router.push({ pathname: '/place-suggest',
          params: { ...(placeCity && { city: placeCity }), name: place.name, latitude: String(place.latitude), longitude: String(place.longitude) } } as never)} />
      </View>
      {facts.source === 'osm' && <Txt variant="micro">{c.mapCredit}</Txt>}
    </View>}
    footer={placeCity && service ? <BoundedFooter>
      <Button title={c.placeSetDestination} icon="flag-outline" onPress={() => go('to')} />
      <Button title={c.placeSetPickup} variant="ghost" onPress={() => go('from')} />
    </BoundedFooter> : <Txt variant="caption">{c.placeUnavailable}</Txt>} />;
}

const styles = StyleSheet.create({
  header: { gap: space[2], paddingBottom: space[1] },
  title: { alignItems: 'center', gap: space[2] },
  contacts: { gap: space[2], flexWrap: 'wrap', marginTop: space[1] },
});
