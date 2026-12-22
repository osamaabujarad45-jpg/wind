import { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { api, useApi } from '../../api';
import { useOnce } from '../../use-once';
import { HiddenPlaces } from '../../hidden-places';
import { city, isolate, ltr, type CityId } from '../../model';
import { Button, Card, Choices, confirm, Empty, ErrorText, Header, Loading, Row, Screen, Section, Txt, useCopy, haptic } from '../../ui';
import { SkeletonList } from '../../wind-kit';

type Suggestion = { id: number; nameAr: string; nameEn: string; city: CityId; note: string; latitude: number; longitude: number; phone: string; website: string; hours: string; status: 'pending' | 'approved' | 'hidden'; authorPhone?: string | null; createdAt: number };

export default function AdminPlaces() {
  const { c, err, language, rtl, openLink } = useCopy();
  const once = useOnce();
  const qm = rtl ? '\u061F' : '?';
  // Pending waits for a decision; Published can still be taken down (hide), so a wrong or abused place never stays public.
  const [status, setStatus] = useState<'pending' | 'approved' | 'hidden'>('pending');
  const list = useApi<{ suggestions: Suggestion[] }>(status === 'hidden' ? null : `/admin/place-suggestions?status=${status}`, 30_000);
  const [busy, setBusy] = useState<string | null>(null); // `${id}:${action}`, so only the tapped button spins
  const [failure, setFailure] = useState('');
  const reloadHidden = useRef<() => Promise<unknown>>(async () => {});
  const onReloader = useCallback((next: () => Promise<unknown>) => { reloadHidden.current = next; }, []);
  const reload = async () => { await (status === 'hidden' ? reloadHidden.current() : list.reload()); };
  const decide = (id: number, action: 'approve' | 'hide') => once(async () => {
    setBusy(`${id}:${action}`); setFailure('');
    try { await api(`/admin/place-suggestions/${id}/${action}`, action === 'hide' ? { reason: c.placeSuggestReviewReason } : {}); haptic.success(); await reload(); }
    catch (reason) { haptic.error(); setFailure(err(reason)); }
    finally { setBusy(null); }
  });
  const suggestions = list.data?.suggestions ?? [];
  return <Screen onRefresh={reload}>
    <Header title={c.placeSuggestTitle} />
    <Choices tabs="underline" label={c.placeSuggestTitle} value={status} onChange={next => { setStatus(next); setFailure(''); }}
      items={[{ key: 'pending', label: c.placeSuggestPending }, { key: 'approved', label: c.placeSuggestApproved }, { key: 'hidden', label: c.placeSuggestHidden }]} />
    {status === 'hidden' ? <HiddenPlaces onReloader={onReloader} /> : <>
    <ErrorText>{failure || (list.error ? err(list.error) : '')}</ErrorText>
    {!list.data ? (list.error ? <Loading failed onRetry={reload} /> : <SkeletonList rows={4} />) : !suggestions.length ? <Empty icon="map-outline" title={status === 'pending' ? c.approvalsNone : c.placeSuggestNonePublished} /> : <View style={{ gap: 8 }}>
      <Section title={`${status === 'pending' ? c.placeSuggestPending : c.placeSuggestApproved} · ${suggestions.length}`} />
      {suggestions.map(item => <Card key={item.id}>
        <Txt variant="title">{isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)}</Txt>
        {/* The moderator checks the spot on a real map, not only the numbers. */}
        <Button title={`${isolate(city(item.city)[language])} · ${ltr(`${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`)}`} size="sm" variant="ghost" icon="map-outline"
          onPress={() => openLink(`https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=18/${item.latitude}/${item.longitude}`)} />
        {!!item.nameEn && language === 'ar' && <Txt variant="caption">{isolate(item.nameEn)}</Txt>}
        {!!item.note && <Txt variant="caption">{isolate(item.note)}</Txt>}
        {!!item.phone && <Txt variant="caption" style={{ writingDirection: 'ltr' }}>{item.phone}</Txt>}
        {!!item.website && <Txt variant="caption" style={{ writingDirection: 'ltr' }}>{item.website}</Txt>}
        {!!item.hours && <Txt variant="caption">{isolate(item.hours)}</Txt>}
        {!!item.authorPhone && <Txt variant="micro" style={{ writingDirection: 'ltr' }}>{item.authorPhone}</Txt>}
        <Row gap={8} style={{ marginTop: 10 }}>
          {status === 'pending' && <View style={{ flex: 1 }}><Button title={c.approve} label={`${c.approve}: ${language === 'ar' ? item.nameAr : item.nameEn || item.nameAr}`} loading={busy === `${item.id}:approve`} disabled={!!busy} onPress={() => confirm(`${c.approve}: ${isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)}${qm}`, () => void decide(item.id, 'approve'), c.approve, c.cancel, false)} /></View>}
          <View style={{ flex: 1 }}><Button title={c.hide} label={`${c.hide}: ${language === 'ar' ? item.nameAr : item.nameEn || item.nameAr}`} variant="danger" loading={busy === `${item.id}:hide`} disabled={!!busy} onPress={() => confirm(`${c.hide}: ${isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)}${qm}`, () => void decide(item.id, 'hide'), c.hide, c.cancel)} /></View>
        </Row>
      </Card>)}
    </View>}
    </>}
  </Screen>;
}
