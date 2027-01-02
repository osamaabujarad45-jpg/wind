import { View } from 'react-native';
import type { Dispatch, SetStateAction } from 'react';
import { api } from './api';
import { deadlineSeconds } from './api-clock';
import { city, isServiceCity, servedCity, serviceCities, type CityId, type DestinationChange, type Order, type Point } from './model';
import PinSheet from './pin-sheet';
import { canPin } from './route-map';
import { PlateRow } from './order-plates';
import { space } from './theme';
import { Button, ErrorText, Field, FilterChips, fill, ListRow, Row, Txt, useCopy } from './ui';

export type DestinationChangeDraft = {
  orderId: number | null;
  editing: boolean;
  selected: CityId;
  note: string;
  point: Point | null;
  preview: { quote: DestinationChange; updatedAt: number } | null;
  pin: boolean;
  busy: string;
  error: string;
};

type Props = {
  order: Order;
  customer: boolean;
  driver: boolean;
  now: number;
  onChange: (order: Order) => void;
  draft: DestinationChangeDraft;
  onDraftChange: Dispatch<SetStateAction<DestinationChangeDraft>>;
};

/** A proposal is never an order update until its assigned driver accepts it. */
export function DestinationChangeCard({ order, customer, driver, now, onChange, draft, onDraftChange }: Props) {
  const { c, language, money, err } = useCopy();
  const selected = isServiceCity(draft.selected) ? draft.selected : (isServiceCity(order.dropoffCity) ? order.dropoffCity : serviceCities[0]!.id);
  const { pin, busy, error } = draft;
  const editing = draft.editing;
  const note = draft.note;
  const point = draft.point;
  const preview = draft.preview;
  const updateDraft = (patch: Partial<DestinationChangeDraft>) => onDraftChange(previous => ({ ...previous, ...patch }));
  const pending = order.destinationChange;
  const change = pending ?? preview?.quote;
  const expired = !!change && deadlineSeconds(change.expiresAt, undefined, now) === 0;
  const stale = !!preview && preview.updatedAt !== order.updatedAt;
  const selectedAvailable = isServiceCity(selected);
  const endpoint = `/orders/${order.id}/destination`;

  async function requestQuote() {
    if (busy || !note.trim() || !selectedAvailable) return;
    updateDraft({ busy: 'quote', error: '' });
    try {
      const quote = await api<DestinationChange>(`${endpoint}/quote`, { city: selected, note, point });
      updateDraft({ preview: { quote, updatedAt: order.updatedAt } });
    } catch (e) { updateDraft({ error: err(e) }); }
    finally { updateDraft({ busy: '' }); }
  }
  async function command(action: 'propose' | 'decision' | 'withdraw', id: string, decision?: 'accept' | 'decline') {
    if (busy) return;
    updateDraft({ busy: action, error: '' });
    try {
      const updated = await api<Order>(`${endpoint}/${action}`, { id, ...(decision && { decision }) });
      onChange(updated); updateDraft({ preview: null, editing: false });
    } catch (e) { updateDraft({ error: err(e) }); }
    finally { updateDraft({ busy: '' }); }
  }

  if ((!customer && !driver) || !['assigned', 'at_pickup', 'in_transit'].includes(order.status)) return null;
  if (!pending && !customer) return null;
  if (customer && !order.canChangeDestination && !pending) return <PlateRow pad><Txt variant="label">{c.changeDestination}</Txt>
    <Txt variant="caption">{c.changeDestinationUnavailable}</Txt></PlateRow>;

  const edit = () => { updateDraft({ preview: null, error: '' }); };
  const outsideArea = c.pinOutsideArea;
  // At rest it is one row among the order's others; a proposal waiting on someone stays open.
  if (!pending && !editing) return <PlateRow><ListRow label={c.changeDestination} icon="location-outline" expanded={false} onPress={() => updateDraft({ editing: true })} /></PlateRow>;
  return <PlateRow>
    {!pending && <ListRow label={c.changeDestination} icon="location-outline" expanded disabled={!!busy} onPress={() => { updateDraft({ editing: false }); edit(); }} />}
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
        disabled={!!busy} onChange={value => { updateDraft({ selected: value, point: null }); edit(); }} />
      <Field label={c.destinationLandmark} value={note} onChangeText={value => { updateDraft({ note: value }); edit(); }} maxLength={200} disabled={!!busy} />
      {canPin && <Button title={point ? c.destinationPinSet : c.destinationPin} variant="outline" disabled={!!busy || !selectedAvailable} reason={busy ? c.wait_busy : c.err_invalid_city} onPress={() => updateDraft({ pin: true })} />}
      {/* A new landmark is a new place: an unpinned one prices as city to city, so say how to keep the local fare. */}
      {canPin && order.service === 'parcel' && !!order.pickupPoint && selected === order.pickupCity && !point && <Txt variant="caption">{c.standardParcelHint}</Txt>}
      <Button title={c.destinationQuote} variant="outline" loading={busy === 'quote'} disabled={!!busy || !note.trim() || !selectedAvailable} reason={busy ? c.wait_busy : !selectedAvailable ? c.err_invalid_city : c.fieldRequired} onPress={requestQuote} />
      {preview && <Button title={c.destinationRequest} loading={busy === 'propose'} disabled={!!busy || expired || stale} reason={busy ? c.wait_busy : stale ? c.err_order_changed : c.destinationExpired}
        onPress={() => command('propose', preview.quote.id)} />}
      <Button title={c.cancel} variant="ghost" disabled={!!busy} reason={c.wait_busy} onPress={() => { updateDraft({ editing: false }); edit(); }} />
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
    {pin && <PinSheet title={c.destinationPin} start={point ?? city(selected)} onClose={() => updateDraft({ pin: false })} pointIssue={next => servedCity(next) ? undefined : outsideArea} onConfirm={next => {
      const near = servedCity(next);
      if (!near) updateDraft({ error: outsideArea });
      else { updateDraft({ selected: near, point: next }); edit(); }
      updateDraft({ pin: false });
    }} />}
    </View>
  </PlateRow>;
}
