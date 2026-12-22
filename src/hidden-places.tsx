import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AdminActions, AdminLine } from './admin-layout';
import { api, useApi } from './api';
import { isolate, ltr } from './model';
import type { EnrichedMapHit } from './place-detail';
import { Button, confirm, Empty, ErrorText, Field, haptic, Loading, Row, Section, Txt, useCopy } from './ui';
import { useOnce } from './use-once';
import { SkeletonList } from './wind-kit';

type Hit = Pick<EnrichedMapHit, 'phone' | 'website' | 'hours' | 'placeKey'> & { name: string; detail: string; latitude: number; longitude: number; kind: string };
type Hidden = { id: number; foldedName: string; latitude: number | null; longitude: number | null; scope: 'record' | 'phone' | 'website' | 'hours' | 'contacts' };

/** Any public place, whoever mapped it: hide it from search and the map, or only its phone, website and hours, and show it again. */
export function HiddenPlaces({ onReloader }: { onReloader: (reload: () => Promise<unknown>) => void }) { // the screen's pull to refresh
  const { c, err, language, openLink } = useCopy();
  const once = useOnce();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQ(text.trim()), 350); return () => clearTimeout(timer); }, [text]);
  const found = useApi<{ hits: Hit[] }>(q.length > 1 ? `/places/suggest?lang=${language}&q=${encodeURIComponent(q)}` : null);
  const hidden = useApi<{ withdrawals: Hidden[] }>('/admin/place-withdrawals');
  const reloadHidden = hidden.reload, reloadFound = found.reload;
  useEffect(() => { onReloader(() => Promise.all([reloadHidden(), reloadFound()])); }, [onReloader, reloadHidden, reloadFound]);
  const [busy, setBusy] = useState<string | null>(null); // the tapped button spins, the others wait
  const [failure, setFailure] = useState('');
  const send = (key: string, path: string, body: object) => once(async () => {
    setBusy(key); setFailure('');
    try { await api(path, body); haptic.success(); await Promise.all([reloadHidden(), reloadFound()]); }
    catch (e) { haptic.error(); setFailure(err(e)); }
    finally { setBusy(null); }
  });
  const keyOf = (hit: Hit) => hit.placeKey ?? `${hit.latitude},${hit.longitude}`;
  const hide = (hit: Hit, scope: 'record' | 'contacts') => send(`${keyOf(hit)}:${scope}`, '/admin/place-withdrawals', { scope, reason: c.placeHideReason,
    targetKey: hit.placeKey, name: hit.name, kind: hit.kind, latitude: hit.latitude, longitude: hit.longitude });
  const hits = q.length > 1 ? found.data?.hits : undefined;
  const list = hidden.data?.withdrawals;
  return <View style={{ gap: 12 }}>
    <Field label={c.placeHideFind} value={text} onChangeText={setText} maxLength={100} />
    <ErrorText>{failure || (found.error ? err(found.error) : undefined)}</ErrorText>
    {q.length > 1 && !found.data && !found.error && <Loading />}
    {hits?.map(hit => {
      const key = keyOf(hit);
      const contact = [hit.phone && ltr(hit.phone), hit.website && ltr(hit.website), hit.hours && isolate(hit.hours)].filter(Boolean).join(' · ');
      return <AdminLine key={key} style={{ paddingVertical: 8 }}>
        <Row gap={12}>
          <View style={{ flex: 1 }}>
            <Txt variant="label">{isolate(hit.name)}</Txt>
            {!!hit.detail && <Txt variant="caption">{isolate(hit.detail)}</Txt>}
            {!!contact && <Txt variant="caption">{contact}</Txt>}
          </View>
          <Button title={c.hide} label={`${c.hide}: ${[hit.name, hit.detail].filter(Boolean).join(' · ')}`} size="sm" variant="danger" loading={busy === `${key}:record`} disabled={!!busy}
            onPress={() => confirm(`${c.hide}: ${isolate(hit.name)}`, () => void hide(hit, 'record'), c.hide, c.cancel)} />
        </Row>
        {!!contact && <AdminActions><Button title={c.placeHideContact} label={`${c.placeHideContact}: ${hit.name}`} size="sm" variant="ghost" loading={busy === `${key}:contacts`} disabled={!!busy}
          onPress={() => void hide(hit, 'contacts')} /></AdminActions>}
      </AdminLine>;
    })}
    {!!hits && !hits.length && <Txt variant="caption">{c.placeHideNoMatch}</Txt>}
    {!list ? hidden.error ? <><ErrorText>{err(hidden.error)}</ErrorText><Loading failed onRetry={hidden.reload} /></> : <SkeletonList rows={3} />
      : !list.length ? !q && <Empty icon="eye-off-outline" title={c.placeHiddenNone} /> : <View>
        <Section title={`${c.placeSuggestHidden} · ${list.length}`} />
        {list.map(item => <AdminLine key={item.id} style={{ paddingVertical: 8 }}>
          <Row gap={12}>
            <View style={{ flex: 1 }}>
              <Txt variant="label">{isolate(item.foldedName)}</Txt>
              <Txt variant="caption">{item.scope === 'record' ? c.placeHiddenWhole : c.placeHiddenContact}</Txt>
            </View>
            <Button title={c.placeShowAgain} label={`${c.placeShowAgain}: ${item.foldedName}`} size="sm" variant="outline" loading={busy === `show:${item.id}`} disabled={!!busy}
              onPress={() => void send(`show:${item.id}`, `/admin/place-withdrawals/${item.id}/restore`, { reason: c.placeShowReason })} />
          </Row>
          {item.latitude !== null && item.longitude !== null && <AdminActions><Button title={c.placeOnMap} label={`${c.placeOnMap}: ${item.foldedName}`} size="sm" variant="ghost" icon="map-outline"
            onPress={() => openLink(`https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=18/${item.latitude}/${item.longitude}`)} /></AdminActions>}
        </AdminLine>)}
      </View>}
  </View>;
}
