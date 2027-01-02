// Wind 4 cash pricing views for rides (Group 4): B-RideReview, D-SharedJob, and R-ReceiptCash.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { aloud, city, distanceKm, isolate, offerRange, seatsOf, sharedRideSummary, type Order, type Vehicle } from './model';
import { space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Badge, Button, Card, ErrorText, fill, Press, Row, Stepper, Txt, useCopy } from './ui';
import { StarText } from './parts';
import { OptionRow, SafetyRow } from './wind-kit';

/** B-RideReview: private vs shared-seat cards (shared shown only on Tulkarm <-> Nablus), seat stepper, and cash/offer rule. */
export function RideReviewSection({ dropoffTitle, km, etaText, privatePrice, seatPrice, quotedTotal, seats, shared, sharedEligible,
  payAmount, disabled, onSelectShared, onSeats, cashPayment = true }: {
  dropoffTitle: string; km: number | null; etaText: string | null;
  privatePrice: number; seatPrice: number; quotedTotal: number; seats: number; shared: boolean; sharedEligible: boolean;
  payAmount: number; disabled?: boolean; onSelectShared: (next: boolean) => void; onSeats: (next: number) => void;
  /** False for a non-cash rail (Horizon 2 Pillar 4): the rule keeps the offers and checkpoint facts without the cash terms. */
  cashPayment?: boolean;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const sharedActive = shared && sharedEligible;
  const [lo, hi] = offerRange(quotedTotal, sharedActive ? seats : 1);
  const summaryMeta = [km != null && km > 0 ? `${km} ${c.km}` : null, etaText].filter(Boolean).join(' · ');

  return <View style={styles.stack}>
    <Row gap={8} style={styles.headRow}>
      <Txt variant="title" style={{ flex: 1 }}>{fill(c.rideReviewTo, { to: isolate(dropoffTitle) })}</Txt>
      {!!summaryMeta && <Txt variant="caption" style={styles.num}>{summaryMeta}</Txt>}
    </Row>
    <View accessibilityRole="radiogroup" accessibilityLabel={aloud(c.rideKind)} style={styles.options}>
      <OptionRow service="ride" title={c.ridePrivateTitle} subtitle={c.ridePrivateDesc}
        price={money(privatePrice)} selected={!sharedActive} disabled={disabled} onPress={() => onSelectShared(false)} />
      {sharedEligible && <OptionRow service="ride" art="van" title={c.rideSharedTitle} subtitle={c.rideSharedDesc}
        price={`${money(seatPrice)} · ${c.ridePerSeat}`} selected={sharedActive} disabled={disabled} onPress={() => onSelectShared(true)} />}
    </View>
    <Row gap={8} style={styles.stepperRow}>
      <Txt variant="label" style={{ flex: 1, minWidth: 0 }}>{sharedActive ? c.seats : c.passengers}</Txt>
      <Stepper label={sharedActive ? c.seats : c.passengers} value={seats} min={1} max={4} onChange={onSeats} disabled={disabled} />
    </Row>
    <SafetyRow tone="muted" icon="information-circle-outline">
      {cashPayment ? fill(c.rideReviewRule, { lo: money(lo), hi: money(hi), p: money(payAmount) }) : fill(c.rideRuleRail, { lo: money(lo), hi: money(hi) })}
    </SafetyRow>
  </View>;
}

/** D-SharedJob: per-seat shared ride breakdown inside the captain's decision card. */
export function CaptainSharedJobCard({ order, carrying, vehicle, commissionRate }: {
  order: Order; carrying: readonly Order[]; vehicle: Vehicle | null | undefined; commissionRate: number;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, language, money, rtl } = useCopy();
  const summary = sharedRideSummary(order, carrying, vehicle, commissionRate);
  const from = city(order.pickupCity)[language];
  const to = city(order.dropoffCity)[language];
  const km = order.routeKm ?? distanceKm(city(order.pickupCity), city(order.dropoffCity));
  const riders = [...summary.activeRiders, order];

  return <View style={styles.sharedWrap}>
    <Row gap={8} style={styles.headRow}>
      <Txt variant="label" style={{ flex: 1 }}>{`${c.shared} · ${from} ${rtl ? '←' : '→'} ${to}`}</Txt>
      <Badge label={c.sharedJobFilling} status="in_transit" />
    </Row>
    <Row gap={8} style={styles.headRow}>
      <Txt variant="caption" style={styles.num}>
        {fill(c.sharedJobSeatsCount, { booked: summary.bookedSeats, free: summary.freeSeatsAfter })}
      </Txt>
      <Txt variant="h2" style={styles.num}>{money(summary.totalFare)}</Txt>
    </Row>
    <View style={styles.stops}>
      {riders.map(rider => {
        const riderSeats = seatsOf(rider);
        const riderName = rider.customerName ? isolate(rider.customerName) : c.customer;
        const rawStop = rider.pickupArea || rider.pickupNote;
        const stopDetail = [rawStop ? isolate(rawStop) : city(rider.pickupCity)[language],
          rider.pickupKm != null ? `${rider.pickupKm} ${c.km}` : null].filter(Boolean).join(' · ');
        return <Row key={rider.id} gap={10} style={styles.stopRow}>
          <View style={[styles.dot, { backgroundColor: palette.ink }]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="label">{fill(c.sharedJobSeatLabel, { name: riderName, n: riderSeats })}</Txt>
            <Txt variant="caption">{stopDetail}</Txt>
          </View>
          <Txt variant="caption" style={styles.num}>{money(rider.price)}</Txt>
        </Row>;
      })}
      <Row gap={10} style={styles.stopRow}>
        <View style={[styles.square, { backgroundColor: palette.forest }]} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="label">{order.dropoffArea || order.dropoffNote ? isolate(order.dropoffArea || order.dropoffNote) : to}</Txt>
          <Txt variant="caption">{`${c.sharedJobDropHere} · ${km} ${c.km}`}</Txt>
        </View>
      </Row>
    </View>
    <Row gap={8} style={styles.earnRow}>
      <Txt variant="caption" style={{ flex: 1 }}>
        {fill(c.sharedJobCommissionLine, { seat: money(summary.perSeatPrice), pct: summary.pct, fee: money(summary.fee) })}
      </Txt>
      <Txt variant="label" style={{ color: palette.olive, fontVariant: ['tabular-nums'] }}>
        {fill(c.sharedJobYouEarn, { earn: money(summary.earn) })}
      </Txt>
    </Row>
    {summary.freeSeatsAfter > 0 && <Txt variant="caption">
      {fill(c.sharedJobFootnote, { seat: money(summary.perSeatPrice), lo: money(summary.seatOfferRange[0]), hi: money(summary.seatOfferRange[1]) })}
    </Txt>}
  </View>;
}

/** R-ReceiptCash hero amount + truthful cash caption. */
export function ReceiptCashHeader({ amount, subtitle }: { amount: string; subtitle: string }) {
  const styles = useStyles();
  return <View style={styles.receiptHero}>
    <Txt variant="display" center style={styles.num}>{amount}</Txt>
    <Txt variant="caption" center>{subtitle}</Txt>
  </View>;
}

/** R-ReceiptCash PAY-08 tips disclosure: tips are cash outside Wind, never on a receipt. */
export function ReceiptTipNote() {
  const { c } = useCopy();
  return <View style={{ marginBottom: space[3] }}><SafetyRow tone="muted" icon="information-circle-outline">{c.receiptTipNote}</SafetyRow></View>;
}

/** R-ReceiptCash inline 1–5 rating picker for customers on completed orders (ride, delivery, or shop). */
export function ReceiptRatingCard({ driverName, service, prompt: customPrompt, thanksLabel, rating, busy, error, buttonVariant = 'primary', onSubmit }: {
  driverName?: string; service?: Order['service']; prompt?: string; thanksLabel?: string; rating: number | null;
  busy: boolean; error: string; buttonVariant?: 'primary' | 'outline' | 'soft'; onSubmit: (stars: number) => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const [selected, setSelected] = useState(5);

  if (rating) {
    return <Card style={styles.rateCard}>
      <Row gap={8} style={styles.headRow}>
        <Txt variant="label">{thanksLabel ?? c.thanksDriver}</Txt>
        <StarText variant="title" style={styles.num}>{`★ ${rating} / 5`}</StarText>
      </Row>
    </Card>;
  }
  const captainTemplate = service && service !== 'ride' ? c.receiptRateDelivery : c.receiptRatePrompt;
  const prompt = customPrompt ?? (driverName ? fill(captainTemplate, { name: isolate(driverName) }) : c.rateDriver);
  return <View style={styles.rateWrap}>
    <Txt variant="title">{prompt}</Txt>
    <View accessibilityRole="radiogroup" accessibilityLabel={aloud(prompt)}>
      <Row gap={8} style={styles.chipsRow}>
        {[1, 2, 3, 4, 5].map(n => {
          const on = selected === n;
          return <Press key={n} accessibilityRole="radio" accessibilityLabel={aloud(`${prompt} ${n} / 5`)}
            accessibilityState={{ checked: on }}
            style={[styles.rateChip, on && { backgroundColor: palette.forest, borderColor: palette.forest }]}
            disabled={busy} onPress={() => setSelected(n)}>
            <StarText variant="label" style={{ fontVariant: ['tabular-nums'], color: on ? palette.onFill : palette.ink }}>{n === 1 ? '★ 1' : String(n)}</StarText>
          </Press>;
        })}
      </Row>
    </View>
    <ErrorText>{error}</ErrorText>
    <Button title={c.receiptSendRating} variant={buttonVariant} loading={busy} disabled={busy} onPress={() => onSubmit(selected)} />
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 10, paddingVertical: 8 },
  headRow: { flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' },
  options: { gap: 8 },
  stepperRow: { justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  num: { fontVariant: ['tabular-nums'] },
  sharedWrap: { gap: 10, paddingTop: 4 },
  stops: { gap: 8 },
  stopRow: { alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, flexShrink: 0 },
  square: { width: 10, height: 10, borderRadius: 2, flexShrink: 0 },
  earnRow: { flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, paddingTop: 8 },
  receiptHero: { alignItems: 'center', paddingVertical: 8, gap: 2 },
  rateCard: { marginBottom: 12 },
  rateWrap: { gap: 10, marginBottom: 16 },
  chipsRow: { flexWrap: 'wrap' },
  rateChip: { minHeight: 48, minWidth: 52, flexGrow: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, paddingHorizontal: 12 },
}));
