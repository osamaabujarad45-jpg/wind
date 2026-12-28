import { useState } from 'react';
import { View } from 'react-native';
import { api } from './api';
import { deadlineSeconds } from './api-clock';
import { city, isServiceCity, servedCity, serviceCities, type CityId, type DestinationChange, type Order, type Point } from './model';
import PinSheet from './pin-sheet';
import { canPin } from './route-map';
import { PlateRow } from './order-plates';
import { space } from './theme';
import { Button, ErrorText, Field, FilterChips, fill, ListRow, Row, Txt, useCopy } from './ui';

type Props = { order: Order; customer: boolean; driver: boolean; now: number; onChange: (order: Order) => void };

/** A proposal is never an order update until its assigned driver accepts it. */
export function DestinationChangeCard({ order, customer, driver, now, onChange }: Props) {
  const { c, language, money, err } = useCopy();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<CityId>(order.dropoffCity);
  const [note, setNote] = useState('');
  const [point, setPoint] = useState<Point | null>(null);
  const [pin, setPin] = useState(false);
  const [preview, setPreview] = useState<{ quote: DestinationChange; updatedAt: number } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = order.destinationChange;
  const change = pending ?? preview?.quote;
  const expired = !!change && deadlineSeconds(change.expiresAt, undefined, now) === 0;
  const stale = !!preview && preview.updatedAt !== order.updatedAt;
  const selectedAvailable = isServiceCity(selected);
  const endpoint = `/orders/${order.id}/destination`;

  // A stale pick (a city that left the served list after a refresh, or an inactive drop-off restored from the order) would leave
  // no chip selected and every action refused; reset it during render to a served city so the chooser always shows a real selection.
  if (!selectedAvailable) {
    const next = isServiceCity(order.dropoffCity) ? order.dropoffCity : serviceCities[0]?.id;
    if (next && next !== selected) setSelected(next);
  }

  async function requestQuote() {
    if (busy || !note.trim() || !selectedAvailable) return;
    setBusy('quote'); setError('');
    try {
      const quote = await api<DestinationChange>(`${endpoint}/quote`, { city: selected, note, point });
      setPreview({ quote, updatedAt: order.updatedAt });
    } catch (e) { setError(err(e)); }
    finally { setBusy(''); }
  }
  async function command(action: 'propose' | 'decision' | 'withdraw', id: string, decision?: 'accept' | 'decline') {
    if (busy) return;
    setBusy(action); setError('');
    try {
      const updated = await api<Order>(`${endpoint}/${action}`, { id, ...(decision && { decision }) });
      onChange(updated); setPreview(null); setEditing(false);
    } catch (e) { setError(err(e)); }
    finally { setBusy(''); }
  }

  if ((!customer && !driver) || !['assigned', 'at_pickup', 'in_transit'].includes(order.status)) return null;
  if (!pending && !customer) return null;
  if (customer && !order.canChangeDestination && !pending) return <PlateRow pad><Txt variant="label">{c.changeDestination}</Txt>
    <Txt variant="caption">{c.changeDestinationUnavailable}</Txt></PlateRow>;

  const edit = () => { setPreview(null); setError(''); };
  const outsideArea = c.pinOutsideArea;
  // At rest it is one row among the order's others; a proposal waiting on someone stays open.
  if (!pending && !editing) return <PlateRow><ListRow label={c.changeDestination} icon="location-outline" expanded={false} onPress={() => setEditing(true)} /></PlateRow>;
  return <PlateRow>
    {!pending && <ListRow label={c.changeDestination} icon="location-outline" expanded disabled={!!busy} onPress={() => { setEditing(false); edit(); }} />}
    <View style={{ paddingHorizontal: space[4], paddingTop: pending ? space[3] : 0, paddingBottom: space[4] }}>
    {pending && <Txt variant="title">{c.changeDestination}</Txt>}
    <Txt variant="caption">{pending ? customer ? c.destinationWaiting : c.destinationDriverRequest : c.changeDestinationIntro}</Txt>
    {change && <View style={{ gap: 4, marginTop: 10 }} accessibilityLiveRegion="polite">
      <Txt>{city(change.city)[language]} · {change.note}</Txt>
      <Txt variant="title">{fill(c.destinationReview, { old: money(change.oldPrice - change.oldDiscount), next: money(change.price - change.discount) })}</Txt>
      {(change.oldDiscount > 0 || change.discount > 0) && <Txt variant="caption">{fill(c.destinationGross, { old: money(change.oldPrice), next: money(change.price) })}</Txt>}
      {driver && <Txt variant="caption">{fill(c.destinationEarnings, { amount: money(change.price - change.commission) })}</Txt>}
      <Txt variant="caption">{c.destinationCash}</Txt>
      {change.road.estimated && <Txt variant="caption">{c.destinationEstimated}</Txt>}
      {(change.road.slow.length > 0 || change.road.closed.length > 0) && <Txt variant="caption">{fill(c.destinationRoads, { names: [...change.road.slow, ...change.road.closed].join(' · ') })}</Txt>}
      {(expired || stale) && <Txt variant="caption">{stale ? c.err_order_changed : c.destinationExpired}</Txt>}
    </View>}
    {!pending && customer && editing && <View style={{ marginTop: 10, gap: 8 }}>
      <FilterChips label={c.changeDestination} items={serviceCities.map(item => ({ key: item.id, label: item[language] }))} value={selected}
        disabled={!!busy} onChange={value => { setSelected(value); setPoint(null); edit(); }} />
      <Field label={c.destinationLandmark} value={note} onChangeText={value => { setNote(value); edit(); }} maxLength={200} disabled={!!busy} />
      {canPin && <Button title={point ? c.destinationPinSet : c.destinationPin} variant="outline" disabled={!!busy || !selectedAvailable} reason={busy ? c.wait_busy : c.err_invalid_city} onPress={() => setPin(true)} />}
      {/* A new landmark is a new place: an unpinned one prices as city to city, so say how to keep the local fare. */}
      {canPin && order.service === 'parcel' && !!order.pickupPoint && selected === order.pickupCity && !point && <Txt variant="caption">{c.standardParcelHint}</Txt>}
      <Button title={c.destinationQuote} variant="outline" loading={busy === 'quote'} disabled={!!busy || !note.trim() || !selectedAvailable} reason={busy ? c.wait_busy : !selectedAvailable ? c.err_invalid_city : c.fieldRequired} onPress={requestQuote} />
      {preview && <Button title={c.destinationRequest} loading={busy === 'propose'} disabled={!!busy || expired || stale} reason={busy ? c.wait_busy : stale ? c.err_order_changed : c.destinationExpired}
        onPress={() => command('propose', preview.quote.id)} />}
      <Button title={c.cancel} variant="ghost" disabled={!!busy} reason={c.wait_busy} onPress={() => { setEditing(false); edit(); }} />
    </View>}
    {pending && customer && <View style={{ marginTop: 10 }}><Button title={c.destinationWithdraw} variant="outline" loading={busy === 'withdraw'} disabled={!!busy || expired}
      reason={busy ? c.wait_busy : c.destinationExpired} onPress={() => command('withdraw', pending.id)} /></View>}
    {pending && driver && <Row gap={8} style={{ marginTop: 10, flexWrap: 'wrap' }}>
      {/* Each action fills its half and shrinks; at 320dp with 200% Arabic text the labels wrap inside the buttons instead of
          clipping off the row's right edge, and the pair stacks when even that is too wide. */}
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: '40%', minWidth: 0 }}>
        <Button title={c.destinationAccept} loading={busy === 'decision'} disabled={!!busy || expired || !isServiceCity(pending.city)} reason={busy ? c.wait_busy : expired ? c.destinationExpired : c.err_invalid_city}
          onPress={() => command('decision', pending.id, 'accept')} />
      </View>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: '40%', minWidth: 0 }}>
        <Button title={c.destinationDecline} variant="outline" disabled={!!busy || expired} reason={busy ? c.wait_busy : c.destinationExpired}
          onPress={() => command('decision', pending.id, 'decline')} />
      </View>
    </Row>}
    <ErrorText>{error}</ErrorText>
    {pin && <PinSheet title={c.destinationPin} start={point ?? city(selected)} onClose={() => setPin(false)} pointIssue={next => servedCity(next) ? undefined : outsideArea} onConfirm={next => {
      const near = servedCity(next);
      if (!near) setError(outsideArea);
      else { setSelected(near); setPoint(next); edit(); }
      setPin(false);
    }} />}
    </View>
  </PlateRow>;
}
