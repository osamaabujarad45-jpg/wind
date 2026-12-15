// Wind 4 cash pricing views for parcel booking: B-ParcelPrice, B-PinNeeded, B-Unavailable.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { IN_CITY_DELIVERY_FARE, isolate, ltr, offerRange, PARCEL_PIECE_MAX, PARCEL_PIECE_MIN, type CashPayer, type Point } from './model';
import { themedStyles, useTheme } from './theme-context';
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

/** B-ParcelPrice: area tier summary, effective-tariff size rows, who-pays chips, and truthful area-price assurance. */
export function ParcelPriceSection({ local, option, parcelPrice, parcelLarge, smallPrice, largePrice, payAmount, plus, offersAllowed,
  cashPayer, recipientName, pieceCount, disabled, onSelectOption, onSelectPayer, onPieceCount, cashPayment = true }: {
  local: boolean; option: string; parcelPrice: number; parcelLarge: number;
  smallPrice: number; largePrice: number; payAmount: number; plus?: boolean; offersAllowed?: boolean;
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
      <Txt variant="caption" style={{ flexShrink: 1 }}>
        {fill(c.parcelTierSummary, { local: money(IN_CITY_DELIVERY_FARE), inter: money(parcelPrice) })}
      </Txt>
    </Row>
    <View accessibilityRole="radiogroup" accessibilityLabel={c.size} style={styles.options}>
      <OptionRow service="parcel" title={c.parcelSizeSmallMed} subtitle={c.parcelSizeSmallMedDesc}
        price={money(smallPrice)} selected={!large} disabled={disabled} onPress={() => onSelectOption('small')} />
      <OptionRow service="parcel" title={c.large} subtitle={fill(c.parcelSizeLargeDesc, { extra: money(parcelLarge) })}
        price={money(largePrice)} selected={large} disabled={disabled} onPress={() => onSelectOption('large')} />
    </View>
    <Row gap={12} style={styles.pieces}>
      <Txt variant="label" style={{ flex: 1 }}>{c.parcelPieces}</Txt>
      <Stepper value={pieceCount} min={PARCEL_PIECE_MIN} max={PARCEL_PIECE_MAX} onChange={onPieceCount} label={c.parcelPieces} disabled={disabled} />
    </Row>
    {plus && <Txt variant="caption">{c.plusApplied}</Txt>}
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
export function ParcelPinNeededCard({ cityName, parcelPrice, onAskWind, disabled }: {
  cityName: string; parcelPrice: number; onAskWind: () => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  return <Card tone="warn" style={styles.card}>
    <Badge label={c.pinNeededTag} status="on_hold" />
    <Txt variant="h2" header>{fill(c.pinNeededTitle, { city: cityName })}</Txt>
    <Txt variant="body">{fill(c.pinNeededBody, { city: cityName, local: money(IN_CITY_DELIVERY_FARE), inter: money(parcelPrice) })}</Txt>
    <Row gap={8} style={styles.chipsRow}>
      <View style={[styles.areaChip, styles.areaChipOn]}><Txt variant="label" style={styles.areaChipOnText}>{`${cityName} · ${money(IN_CITY_DELIVERY_FARE)}`}</Txt></View>
      <View style={styles.areaChip}><Txt variant="label">{`${c.parcelTierInter} · ${money(parcelPrice)}`}</Txt></View>
    </Row>
    <Txt variant="caption">{fill(c.pinNeededFootnote, { city: cityName })}</Txt>
    <Button title={c.pinNeededAskWind} variant="ghost" disabled={disabled} onPress={onAskWind} />
  </Card>;
}

/** B-PinNeeded map overlay on the pin step: dashed town boundary ring + live area price chips. */
export function ParcelPinOverlay({ townName, insideTown, parcelPrice, compact, bottomOffset = 138, topInset = 0, bottomInset = 0, onChipsHeight }: {
  townName: string; insideTown: boolean; parcelPrice: number; compact?: boolean; bottomOffset?: number; topInset?: number; bottomInset?: number; onChipsHeight?: (height: number) => void;
}) {
  const styles = useStyles();
  const { c, money, rtl } = useCopy();
  const { floatShadow } = useTheme();
  const { width, height } = useWindowDimensions();
  const clearSpan = Math.min(width, Math.max(220, height - topInset - bottomInset));
  const ring = Math.min(200, Math.round(clearSpan * 0.52));
  return <>
    <View pointerEvents="none" style={[styles.boundaryWrap, { top: topInset, bottom: bottomInset }]}>
      <View style={[styles.boundaryRing, { width: ring, height: ring, borderRadius: ring / 2 }]} />
    </View>
    <View pointerEvents="none" style={[styles.pinChips, rtl ? { left: 68, right: 16 } : { left: 16, right: 68 }, { bottom: bottomOffset }]}
      onLayout={e => onChipsHeight?.(Math.ceil(e.nativeEvent.layout.height))}>
      {/* One line, never a wrapped stack: two stacked chips at 320 dp / large text pushed the drag coach out of the map
          strip (15 Dec review). At large text only the tier that matches the pin shows (compact), and both shrink over truncating. */}
      <Row gap={8} style={styles.chipsLine}>
        {(!compact || insideTown) && <View style={[styles.areaChip, styles.areaChipFit, floatShadow, insideTown && styles.areaChipOn]}>
          <Txt variant="caption" numberOfLines={1} style={insideTown ? styles.areaChipOnText : undefined}>{`${townName} · ${money(IN_CITY_DELIVERY_FARE)}`}</Txt>
        </View>}
        {(!compact || !insideTown) && <View style={[styles.areaChip, styles.areaChipFit, floatShadow, !insideTown && styles.areaChipOn]}>
          <Txt variant="caption" numberOfLines={1} style={!insideTown ? styles.areaChipOnText : undefined}>{`${c.parcelTierInter} · ${money(parcelPrice)}`}</Txt>
        </View>}
      </Row>
    </View>
  </>;
}

export type RouteUnavailableMode = 'not_open' | 'closed' | 'prohibited' | 'outside_area';

/** B-Unavailable: route not open, closed lane, prohibited route, or out-of-area stop. Primary CTA lives in the docked footer. */
export function RouteUnavailableCard({ mode, parcelPrice, roadName, detail, onTellMe, onChangeDestination }: {
  mode: RouteUnavailableMode; parcelPrice: number; roadName?: string; detail?: string;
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
    {mode !== 'closed' && <Card style={styles.card}>
      <Txt variant="title">{c.routesOpenToday}</Txt>
      <Txt variant="caption">{fill(c.routesOpenLocal, { p: money(IN_CITY_DELIVERY_FARE) })}</Txt>
      <Txt variant="caption">{fill(c.routesOpenInter, { p: money(parcelPrice) })}</Txt>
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
  chipsLine: { flexWrap: 'nowrap' },
  areaChipFit: { flexShrink: 1 },
  areaChip: { minHeight: 36, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, justifyContent: 'center' },
  areaChipOn: { backgroundColor: palette.ink, borderColor: palette.ink },
  areaChipOnText: { color: palette.card },
  boundaryWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  boundaryRing: { borderWidth: 2, borderStyle: 'dashed', borderColor: palette.secondary, opacity: 0.7 },
  pinChips: { position: 'absolute', alignItems: 'center' },
}));
