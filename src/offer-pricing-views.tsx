// Wind 4 cash pricing views for offers: O-Offers, D-OfferRange, O-PriceChanged.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import { captainEarningsBreakdown, isolate, OFFER_TTL_MS, offerCustomerCash, type Offer, type Order } from './model';
import { space } from './theme';
import { themedStyles } from './theme-context';
import { Avatar, Badge, Button, Card, fill, Reason, Row, Txt, useCopy } from './ui';
import { StarText } from './parts';
import { MoneyLine, SafetyRow } from './wind-kit';

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

/** Sort offers by cash the customer pays after promo, breaking ties by oldest first. */
export function sortOffersByCash(offers: Offer[], discount = 0): Offer[] {
  return [...offers].sort((a, b) =>
    offerCustomerCash(a.price, discount) - offerCustomerCash(b.price, discount)
    || a.price - b.price
    || a.createdAt - b.createdAt);
}

/** O-Offers: customer offers sorted by cash due, only first card filled, countdown, Safety Sky exact-amount rule. */
export function CustomerOffersPanel({ order, now, busy, onAccept }: {
  order: Order; now: number; busy: string | null; onAccept: (offer: Offer) => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const promoCap = order.promoAmount ?? order.discount;
  const sorted = sortOffersByCash(order.offers ?? [], promoCap);
  if (!sorted.length) return null;
  // Promote the cheapest still-live offer so an expired cheapest card never leaves every live offer demoted to outline.
  const firstLive = sorted.findIndex(o => o.createdAt + OFFER_TTL_MS - now > 0);
  return <View style={styles.stack}>
    <Txt variant="caption">{c.offersSortedCash}</Txt>
    {sorted.map((offer, index) => {
      const cash = offerCustomerCash(offer.price, promoCap);
      const promo = offer.price - cash;
      const endsAt = offer.createdAt + OFFER_TTL_MS;
      const expired = endsAt - now <= 0; // a 0:00 countdown means the offer lapsed; its Accept must not stay live
      const isTopLive = index === firstLive;
      const baseLine = order.recommendedPrice != null && offer.price === order.recommendedPrice
        ? fill(c.offerTakesPrice, { p: money(offer.price) })
        : fill(c.offerHisPrice, { p: money(offer.price) });
      const meta = [offer.vehicle && c[offer.vehicle], offer.rating == null ? c.newDriver : `★ ${offer.rating}`,
        offer.priceRating != null && fill(c.priceStars, { r: offer.priceRating }),
        !!offer.trips && fill(c.tripsCount, { n: offer.trips })].filter(Boolean).join(' · ');
      return <Card key={offer.driverId} style={[styles.offerCard, isTopLive && styles.offerCardTop]}>
        <Row gap={10}>
          <Avatar name={offer.name} size={36} />
          <View style={styles.grow}>
            <Txt variant="title">{isolate(offer.name)}</Txt>
            <StarText style={styles.meta}>{meta}</StarText>
          </View>
          <View style={styles.amountCol}>
            <Txt variant="h2" style={styles.tabular}>{money(cash)}</Txt>
            <Txt variant="micro">{c.offerYouPay}</Txt>
          </View>
        </Row>
        <Row gap={8} style={styles.subLine}>
          <Txt variant="caption" style={styles.grow}>
            {promo > 0 ? `${baseLine} · ${fill(c.offerWindPromo, { d: money(promo) })}` : baseLine}
          </Txt>
          <Txt variant="caption" style={styles.tabular}>
            {fill(c.offerEndsIn, { t: formatCountdown(endsAt - now) })}
          </Txt>
        </Row>
        <Button title={fill(c.offerAcceptCash, { p: money(cash) })} variant={isTopLive ? 'primary' : 'outline'}
          loading={busy === `offer${offer.driverId}`} disabled={!!busy || expired} reason={expired ? c.err_offer_expired : busy ? c.wait_busy : undefined}
          onPress={() => onAccept(offer)} />
      </Card>;
    })}
    <SafetyRow icon="shield-checkmark-outline">{c.offerExactRule}</SafetyRow>
  </View>;
}

/** O-PriceChanged: after a captain releases, any higher offer requires an explicit new yes from the customer. */
export function ReassignedHigherOfferCard({ order, offer, now, busy, onAccept, onKeepLooking, onCancel }: {
  order: Order; offer: Offer; now: number; busy: string | null;
  onAccept: (offer: Offer) => void; onKeepLooking: (offer: Offer) => void; onCancel: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const prev = order.reassignedFrom!;
  const promoCap = order.promoAmount ?? order.discount;
  const cash = offerCustomerCash(offer.price, promoCap);
  const promo = offer.price - cash;
  const diff = offer.price - prev.agreedPrice;
  const endsAt = offer.createdAt + OFFER_TTL_MS;
  const expired = endsAt - now <= 0; // at 0:00 the higher offer has lapsed; its Accept must not stay live
  const meta = [offer.vehicle && c[offer.vehicle], offer.rating == null ? c.newDriver : `★ ${offer.rating}`,
    fill(c.offerEndsIn, { t: formatCountdown(endsAt - now) })].filter(Boolean).join(' · ');
  return <View style={styles.stack}>
    <Badge label={c.priceChangedTag} status="on_hold" />
    <Txt variant="h1" header>{fill(c.priceChangedTitle, { prev: isolate(prev.driverName), captain: isolate(offer.name), p: money(offer.price) })}</Txt>
    <Txt variant="body">{fill(c.priceChangedBody, { diff: money(diff), old: money(prev.agreedPrice) })}</Txt>
    <Card style={styles.breakdownCard}>
      <MoneyLine label={c.priceChangedAgreed} value={money(prev.agreedPrice)} />
      <MoneyLine label={fill(c.priceChangedCaptain, { captain: isolate(offer.name) })} value={money(offer.price)} />
      {promo > 0 && <MoneyLine label={c.priceChangedPromo} value={money(-promo)} />}
      <MoneyLine label={c.priceChangedPay} value={money(cash)} strong divider />
    </Card>
    <Row gap={10}>
      <Avatar name={offer.name} />
      <View style={styles.grow}>
        <Txt variant="title">{isolate(offer.name)}</Txt>
        <StarText style={styles.meta}>{meta}</StarText>
      </View>
    </Row>
    <View style={styles.actions}>
      <Button title={fill(c.offerAcceptCash, { p: money(cash) })} variant={expired ? 'outline' : 'primary'} loading={busy === `offer${offer.driverId}`} disabled={!!busy || expired}
        hint={expired ? c.err_offer_expired : busy ? c.wait_busy : undefined} onPress={() => onAccept(offer)} />
      {expired && <Reason>{c.err_offer_expired}</Reason>}
      <Button title={fill(c.priceChangedKeep, { old: money(prev.agreedPrice) })} variant="outline"
        loading={busy === `decline${offer.driverId}`} disabled={!!busy} onPress={() => onKeepLooking(offer)} />
      <Button title={c.priceChangedCancel} variant="ghost" loading={busy === 'cancel'} disabled={!!busy} onPress={onCancel} />
    </View>
  </View>;
}

/** D-OfferRange: live captain offer earnings breakdown (Your price / Wind's 15% / You earn), promo note, and withdraw action. */
export function CaptainOfferBreakdown({ order, proposed, priceOK, commissionRate, busy, onWithdraw }: {
  order: Order; proposed: number; priceOK: boolean; commissionRate: number;
  busy: boolean; onWithdraw?: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  // No figures for a price that cannot be sent: earnings of another price beside a typed one would mislead the captain.
  const shownPrice = priceOK ? proposed : 0;
  const amount = (value: number) => priceOK ? money(value) : '—';
  const { fee, earn } = captainEarningsBreakdown(shownPrice, commissionRate);
  const pct = Math.round(commissionRate * 100);
  const promoCap = order.promoAmount ?? order.discount;
  const customerCash = offerCustomerCash(shownPrice, promoCap);
  const promo = shownPrice - customerCash;
  return <View style={styles.stack}>
    <View style={styles.breakdown}>
      <MoneyLine label={c.offerBreakdownPrice} value={amount(shownPrice)} />
      <MoneyLine label={fill(c.offerBreakdownWindFee, { pct })} value={amount(-fee)} />
      <MoneyLine label={c.offerBreakdownEarn} value={amount(earn)} strong divider tone="olive" />
    </View>
    <Txt variant="caption">
      {promo > 0 ? `${fill(c.offerPromoNote, { cash: money(customerCash), promo: money(promo) })} ${c.offerOpenNote}` : c.offerOpenNote}
    </Txt>
    {!!order.myOffer && onWithdraw && <Button title={c.offerWithdraw} variant="outline" size="sm" disabled={busy} onPress={onWithdraw} />}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: space[2], paddingVertical: 0 },
  offerCard: { gap: space[1], padding: space[3] },
  offerCardTop: { borderWidth: 2, borderColor: palette.ink },
  grow: { flex: 1, minWidth: 0 },
  amountCol: { alignItems: 'flex-end' },
  meta: { color: palette.secondary },
  tabular: { fontVariant: ['tabular-nums'] },
  subLine: { justifyContent: 'space-between', flexWrap: 'wrap' },
  breakdown: { gap: 2 },
  breakdownCard: { gap: 2, borderWidth: 1, borderColor: palette.hair },
  actions: { gap: space[2], marginTop: space[1] },
}));
