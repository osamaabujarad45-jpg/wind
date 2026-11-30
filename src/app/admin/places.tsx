import { useState } from 'react';
import { View } from 'react-native';
import { api, useApi } from '../../api';
import { city, isolate, type CityId } from '../../model';
import { Button, Card, Empty, ErrorText, Header, Loading, Row, Screen, Section, Txt, useCopy, haptic } from '../../ui';

type Suggestion = { id: number; nameAr: string; nameEn: string; city: CityId; note: string; latitude: number; longitude: number; phone: string; website: string; hours: string; status: 'pending' | 'approved' | 'hidden'; authorPhone?: string | null; createdAt: number };

export default function AdminPlaces() {
  const { c, err, language } = useCopy();
  const list = useApi<{ suggestions: Suggestion[] }>('/admin/place-suggestions?status=pending', 30_000);
  const [busy, setBusy] = useState<number | null>(null);
  const [failure, setFailure] = useState('');
  const reload = () => list.reload();
  async function decide(id: number, action: 'approve' | 'hide') {
    if (busy) return;
    setBusy(id); setFailure('');
    try { await api(`/admin/place-suggestions/${id}/${action}`, action === 'hide' ? { reason: c.placeSuggestReviewReason } : {}); haptic.success(); await reload(); }
    catch (reason) { haptic.error(); setFailure(err(reason)); }
    finally { setBusy(null); }
  }
  const suggestions = list.data?.suggestions ?? [];
  return <Screen onRefresh={reload}>
    <Header title={c.placeSuggestTitle} />
    <ErrorText>{failure || (list.error ? err(list.error) : '')}</ErrorText>
    {!list.data && !list.error ? <Loading /> : !suggestions.length ? <Empty icon="map-outline" title={c.approvalsNone} /> : <View style={{ gap: 8 }}>
      <Section title={`${c.placeSuggestPending} · ${suggestions.length}`} />
      {suggestions.map(item => <Card key={item.id}>
        <Txt variant="title">{isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)}</Txt>
        <Txt variant="caption">{`${city(item.city)[language]} · ${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`}</Txt>
        {!!item.nameEn && language === 'ar' && <Txt variant="caption">{isolate(item.nameEn)}</Txt>}
        {!!item.note && <Txt variant="caption">{isolate(item.note)}</Txt>}
        {!!item.phone && <Txt variant="caption" style={{ writingDirection: 'ltr' }}>{item.phone}</Txt>}
        {!!item.website && <Txt variant="caption" style={{ writingDirection: 'ltr' }}>{item.website}</Txt>}
        {!!item.hours && <Txt variant="caption">{isolate(item.hours)}</Txt>}
        {!!item.authorPhone && <Txt variant="micro" style={{ writingDirection: 'ltr' }}>{item.authorPhone}</Txt>}
        <Row gap={8} style={{ marginTop: 10 }}>
          <View style={{ flex: 1 }}><Button title={c.approve} loading={busy === item.id} disabled={!!busy} onPress={() => void decide(item.id, 'approve')} /></View>
          <View style={{ flex: 1 }}><Button title={c.hide} variant="danger" loading={busy === item.id} disabled={!!busy} onPress={() => void decide(item.id, 'hide')} /></View>
        </Row>
      </Card>)}
    </View>}
  </Screen>;
}
