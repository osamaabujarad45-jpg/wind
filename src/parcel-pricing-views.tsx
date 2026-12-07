// Wind 4 cash pricing views for parcel booking: B-ParcelPrice, B-PinNeeded, B-Unavailable.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { StyleSheet, View } from 'react-native';
import { IN_CITY_DELIVERY_FARE, offerRange } from './model';
import { themedStyles } from './theme-context';
import { Badge, Button, Card, fill, Row, Txt, useCopy } from './ui';
import { OptionRow, SafetyRow } from './wind-kit';

/** B-ParcelPrice: area tier summary, Small/medium vs Large cards, and the Safety Sky area-price assurance. */
export function ParcelPriceSection({ local, option, parcelPrice, parcelLarge, currentPrice, disabled, onSelectOption }: {
  local: boolean; option: string; parcelPrice: number; parcelLarge: number; currentPrice: number;
  disabled?: boolean; onSelectOption: (next: 'small' | 'large') => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  const base = local ? IN_CITY_DELIVERY_FARE : parcelPrice;
  const [lo, hi] = offerRange(currentPrice);
  const large = option === 'large';
  return <View style={styles.stack}>
    <Row gap={8} style={styles.tierRow}>
      <Badge label={local ? c.parcelTierLocal : c.parcelTierInter} status="searching" />
      <Txt variant="caption" style={{ flexShrink: 1 }}>
        {fill(c.parcelTierSummary, { local: money(IN_CITY_DELIVERY_FARE), inter: money(parcelPrice) })}
      </Txt>
    </Row>
    <View accessibilityRole="radiogroup" accessibilityLabel={c.size} style={styles.options}>
      <OptionRow service="parcel" title={c.parcelSizeSmallMed} subtitle={c.parcelSizeSmallMedDesc}
        price={money(base)} selected={!large} disabled={disabled} onPress={() => onSelectOption('small')} />
      <OptionRow service="parcel" title={c.large} subtitle={fill(c.parcelSizeLargeDesc, { extra: money(parcelLarge) })}
        price={money(base + parcelLarge)} selected={large} disabled={disabled} onPress={() => onSelectOption('large')} />
    </View>
    <SafetyRow icon="cash-outline">
      {fill(c.parcelPriceRule, { lo: money(lo), hi: money(hi) })}
    </SafetyRow>
  </View>;
}

/** B-PinNeeded: when both parcel stops share one town name without verified pins, ask for the door pin before quoting ₪ 10. */
export function ParcelPinNeededCard({ cityName, parcelPrice, onSetPin, onAskWind, disabled }: {
  cityName: string; parcelPrice: number; onSetPin: () => void; onAskWind: () => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  return <Card tone="warn" style={styles.card}>
    <Badge label={c.pinNeededTag} status="on_hold" />
    <Txt variant="h2" header>{fill(c.pinNeededTitle, { city: cityName })}</Txt>
    <Txt variant="body">{fill(c.pinNeededBody, { city: cityName, local: money(IN_CITY_DELIVERY_FARE), inter: money(parcelPrice) })}</Txt>
    <Txt variant="caption">{c.pinNeededFootnote}</Txt>
    <View style={styles.actions}>
      <Button title={fill(c.pinNeededUse, { p: money(IN_CITY_DELIVERY_FARE) })} variant="outline" icon="pin-outline" disabled={disabled} onPress={onSetPin} />
      <Button title={c.pinNeededAskWind} variant="ghost" disabled={disabled} onPress={onAskWind} />
    </View>
  </Card>;
}

/** B-Unavailable: unopened route (including the off ₪ 70 Israel-side tier) or prohibited lane — nothing booked, nothing owed. */
export function RouteUnavailableCard({ parcelPrice, onChangeDestination, onTellMe }: {
  parcelPrice: number; onChangeDestination: () => void; onTellMe: () => void;
}) {
  const styles = useStyles();
  const { c, money } = useCopy();
  return <View style={styles.stack}>
    <View style={styles.head}>
      <Badge label={c.routeNotOpenTag} status="on_hold" />
      <Txt variant="h1" header>{c.routeNotOpenTitle}</Txt>
      <Txt variant="body">{c.routeNotOpenBody}</Txt>
    </View>
    <Card style={styles.card}>
      <Txt variant="title">{c.routesOpenToday}</Txt>
      <Txt variant="caption">{fill(c.routesOpenLocal, { p: money(IN_CITY_DELIVERY_FARE) })}</Txt>
      <Txt variant="caption">{fill(c.routesOpenInter, { p: money(parcelPrice) })}</Txt>
    </Card>
    <View style={styles.actions}>
      <Button title={c.routeChangeDestination} icon="search-outline" onPress={onChangeDestination} />
      <Button title={c.routeTellMeWhenOpen} variant="ghost" onPress={onTellMe} />
    </View>
  </View>;
}

/** B-Unavailable closed-road tip: warn-tinted notice telling the customer the road is closed right now. */
export function RouteClosedNotice({ roadName }: { roadName: string }) {
  const { c } = useCopy();
  return <SafetyRow icon="warning-outline" tone="warn">{fill(c.routeClosedTip, { road: roadName })}</SafetyRow>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  stack: { gap: 10, paddingVertical: 8 },
  head: { gap: 6, paddingVertical: 4 },
  tierRow: { flexWrap: 'wrap', justifyContent: 'space-between', paddingTop: 6, borderTopWidth: 1, borderTopColor: palette.hair },
  options: { gap: 8 },
  card: { gap: 8 },
  actions: { gap: 4, marginTop: 4 },
}));
