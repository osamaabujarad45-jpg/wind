// Wind 4 cash pricing views for parcel booking: B-ParcelPrice, B-PinNeeded, B-Unavailable.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import { isolate, ltr, offerRange, PARCEL_PIECE_MAX, PARCEL_PIECE_MIN, type CashPayer, type Point } from './model';
import { radius, space } from './theme';
import { themedStyles } from './theme-context';
import { Badge, Button, Card, Choices, fill, Row, Stepper, Txt, useCopy } from './ui';
import { OptionRow, SafetyRow } from './wind-kit';
import type { Copy } from './copy';

export function parcelCashTerms(c: Copy, cashPayer: CashPayer, recipientName: string) {
  if (cashPayer === 'sender') return c.parcelCashTermsSender;
  const name = recipientName.trim();
  return name ? fill(c.parcelCashTermsRecipientNamed, { name: isolate(name) }) : c.parcelCashTermsRecipient;
}

export function pinSupportDraft(c: Copy, location: string | Point | null, note: string) {
  // Only the same-town review card knows the town. A preview pin may be nowhere near either saved stop.
  if (typeof location === 'string') return fill(c.pinNeededSupportDraft, { city: location, note: note.trim() || location });
  const coords = location ? ltr(`(${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)})`) : '';
  const details = [coords, isolate(note.trim())].filter(Boolean).join(' ');
  return details ? `${c.pinPreviewSupportDraft}: ${details}` : c.pinPreviewSupportDraft;
}

export function routeSupportDraft(c: Copy, fromLabel: string, toLabel: string) {
  return fill(c.routeNotifySupportDraft, { from: fromLabel, to: toLabel });
}

type ParcelTiers = { local: number; inter: number };

/** B-ParcelPrice: area tier summary, effective-tariff size rows, who-pays chips, and truthful area-price assurance. */
export function ParcelPriceSection({ local, option, tiers, smallPrice, largePrice, payAmount, offersAllowed,
  cashPayer, recipientName, pieceCount, disabled, onSelectOption, onSelectPayer, onPieceCount, cashPayment = true }: {
  local: boolean; option: string; tiers: ParcelTiers;
  smallPrice: number; largePrice: number; payAmount: number; offersAllowed?: boolean;
  cashPayer: CashPayer; recipientName: string; pieceCount: number;
  /** False for a non-cash rail: the booker pays in the app, so the cash who-pays choice is not offered. */
  cashPayment?: boolean;
  disabled?: boolean; onSelectOption: (next: 'small' | 'large') => void; onSelectPayer: (next: CashPayer) => void; onPieceCount: (next: number) => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const large = option === 'large';
  const [lo, hi] = offerRange(large ? largePrice : smallPrice);
  const trimmedRecipient = recipientName.trim();
  const recipientLabel = trimmedRecipient
    ? fill(c.parcelPayerRecipientNamed, { name: isolate(trimmedRecipient) })
    : c.parcelPayerRecipient;
  return <View style={styles.stack}>
    <Row gap={8} style={styles.tierRow}>
      <Badge label={local ? c.parcelTierLocal : c.parcelTierInter} status="searching" />
      <Txt variant="caption" style={{ flex: 1, minWidth: 160 }}>
        {fill(c.parcelTierSummary, { local: money(tiers.local), inter: money(tiers.inter) })}
      </Txt>
    </Row>
    <View accessibilityRole="radiogroup" accessibilityLabel={c.size} style={styles.options}>
      <OptionRow service="parcel" title={c.parcelSizeSmallMed} subtitle={c.parcelSizeSmallMedDesc}
        price={money(smallPrice)} selected={!large} disabled={disabled} onPress={() => onSelectOption('small')} />
      <OptionRow service="parcel" title={c.large} subtitle={fill(c.parcelSizeLargeDesc, { extra: money(largePrice - smallPrice) })}
        price={money(largePrice)} selected={large} disabled={disabled} onPress={() => onSelectOption('large')} />
    </View>
    <Row gap={12} style={styles.pieces}>
      <Txt variant="label" style={{ flex: 1 }}>{c.parcelPieces}</Txt>
      <Stepper value={pieceCount} min={PARCEL_PIECE_MIN} max={PARCEL_PIECE_MAX} onChange={onPieceCount} label={c.parcelPieces} disabled={disabled} />
    </Row>
    {cashPayment && <View style={styles.payer}>
      <Txt variant="label">{fill(c.parcelWhoPays, { p: money(payAmount) })}</Txt>
      <Choices label={fill(c.parcelWhoPays, { p: money(payAmount) })}
        items={[{ key: 'sender', label: c.parcelPayerSender }, { key: 'recipient', label: recipientLabel }]}
        value={cashPayer} onChange={onSelectPayer} disabled={disabled} />
    </View>}
    <SafetyRow icon="cash-outline">
      {offersAllowed ? `${c.parcelPriceRule} ${fill(c.parcelPriceOffers, { lo: money(lo), hi: money(hi) })}` : c.parcelPriceRule}
    </SafetyRow>
  </View>;
}

/** B-PinNeeded: when a same-town parcel lacks a door pin, suppress pricing and make pin placement the primary footer action. */
export function ParcelPinNeededCard({ cityName, tiers, onAskWind, disabled }: {
  cityName: string; tiers: ParcelTiers; onAskWind: () => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  return <Card tone="warn" style={styles.card}>
    <Badge label={c.pinNeededTag} status="on_hold" />
    <Txt variant="h2" header>{fill(c.pinNeededTitle, { city: cityName })}</Txt>
    <Txt variant="body">{c.pinNeededBody}</Txt>
    <Row gap={8} style={styles.chipsRow}>
      <View style={[styles.areaChip, styles.areaChipOn]}><Txt variant="label" style={styles.areaChipOnText}>{`${cityName} · ${money(tiers.local)}`}</Txt></View>
      <View style={styles.areaChip}><Txt variant="label">{`${c.parcelTierInter} · ${money(tiers.inter)}`}</Txt></View>
    </Row>
    <Button title={c.pinNeededAskWind} variant="ghost" disabled={disabled} onPress={onAskWind} />
  </Card>;
}

export type RouteUnavailableMode = 'not_open' | 'closed' | 'prohibited' | 'outside_area';

/** B-Unavailable: route not open, closed lane, prohibited route, or out-of-area stop. Primary CTA lives in the docked footer. */
export function RouteUnavailableCard({ mode, tiers, roadName, detail, onTellMe, onChangeDestination }: {
  mode: RouteUnavailableMode; tiers: ParcelTiers | null; roadName?: string; detail?: string;
  onTellMe?: () => void; onChangeDestination?: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const tag = mode === 'closed' ? c.routeClosedTag
    : mode === 'prohibited' ? c.routeProhibitedTag
    : mode === 'outside_area' ? c.routeOutsideAreaTag
    : c.routeNotOpenTag;
  const title = mode === 'closed' && roadName ? fill(c.routeClosedTitle, { road: isolate(roadName) })
    : mode === 'not_open' ? c.routeNotOpenTitle
    : tag;
  const body = mode === 'closed' && roadName ? fill(c.routeClosedTip, { road: isolate(roadName) })
    : mode === 'not_open' ? c.routeNotOpenBody
    : detail || c.routeNotOpenBody;
  return <View style={styles.stack}>
    <View style={styles.head}>
      <Badge label={tag} status="on_hold" />
      <Txt variant="h1" header>{title}</Txt>
      <Txt variant="body">{body}</Txt>
    </View>
    {tiers && mode !== 'closed' && <Card style={styles.card}>
      <Txt variant="title">{c.routesOpenToday}</Txt>
      <Txt variant="caption">{fill(c.routesOpenLocal, { p: money(tiers.local) })}</Txt>
      <Txt variant="caption">{fill(c.routesOpenInter, { p: money(tiers.inter) })}</Txt>
    </Card>}
    {mode === 'not_open' && onTellMe && <Button title={c.routeTellMeWhenOpen} variant="ghost" onPress={onTellMe} />}
    {mode === 'closed' && onChangeDestination && <Button title={c.routeChangeDestination} variant="ghost" onPress={onChangeDestination} />}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 10, paddingVertical: 8 },
  head: { gap: 6, paddingVertical: 4 },
  tierRow: { flexWrap: 'wrap', justifyContent: 'space-between', paddingTop: 6, borderTopWidth: 1, borderTopColor: palette.hair },
  options: { gap: 8 },
  payer: { gap: 6, paddingTop: 4 },
  pieces: { alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 },
  card: { gap: 8 },
  chipsRow: { flexWrap: 'wrap' },
  areaChip: { minHeight: 36, paddingHorizontal: space[3], paddingVertical: space[1], borderRadius: radius.md, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, justifyContent: 'center' },
  areaChipOn: { backgroundColor: palette.forest, borderColor: palette.forest },
  areaChipOnText: { color: palette.onFill },
}));
