// The pieces of the booking screen: the route plate over the map, the price sign, and choices that share one plate so their
// prices stand in one column. The screen (src/app/book.tsx) owns every value and action.
import { Children } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Art, type ArtName } from './art';
import { aloud, isolate, type Service } from './model';
import { wrapAbove } from './text-scale';
import { radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { IconButton, Press, RailContext, Txt, useCopy } from './ui';
import { useTextScale } from './use-text-scale';
import { SignPanel, Skeleton, StopMark } from './wind-kit';

/** Back, the two stops joined by the road, and swap, on one plate. A stop is a row to tap; `stacked` puts swap under back on a narrow phone. */
export function RoutePlate({ from, to, onFrom, onTo, onBack, onSwap, swapDisabled, stacked, maxHeight }: {
  from: { label: string; place: string; empty: boolean }; to: { label: string; place: string; empty: boolean };
  onFrom?: () => void; onTo?: () => void; onBack: () => void; onSwap: () => void; swapDisabled: boolean; stacked: boolean; maxHeight: number;
}) {
  const { palette, floatShadow } = useTheme();
  const styles = useStyles();
  const { c, row, rtl } = useCopy();
  const swap = <IconButton icon="swap-vertical" label={c.swap} disabled={swapDisabled} onPress={onSwap} />;
  // A short map's two route rows already have a 48dp minimum and the full text line height.
  // Reclaim their extra vertical padding at large text without squeezing the text or the action sheet.
  const compactStops = maxHeight <= 220;
  const lines = useTextScale() > wrapAbove && !compactStops ? 2 : 1; // a place name keeps its words at large text; the plate scrolls
  const stop = (end: boolean, { label, place, empty }: typeof from, onPress?: () => void) => {
    const body = <View style={[styles.stop, compactStops && { paddingVertical: 0 }, { flexDirection: row }, end && { borderTopWidth: 1, borderTopColor: palette.hair }]}>
      <Txt variant="title" clamp={lines} style={[{ flex: 1 }, empty && { color: palette.secondary }]}>{isolate(place)}</Txt>
    </View>;
    return onPress ? <Press accessibilityLabel={`${label}: ${place}`} onPress={onPress}>{body}</Press>
      : <View accessible accessibilityLabel={aloud(`${label}: ${place}`)}>{body}</View>;
  };
  return <RailContext.Provider value><View style={[styles.plate, floatShadow, { flexDirection: row }]}>
    <View style={styles.plateEdge}>
      <IconButton icon={rtl ? 'arrow-forward' : 'arrow-back'} label={c.back} onPress={onBack} />
      {stacked && swap}
    </View>
    <ScrollView style={{ flex: 1, maxHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: row }}>
        <Road />
        <View style={{ flex: 1, minWidth: 0 }}>{stop(false, from, onFrom)}{stop(true, to, onTo)}</View>
      </View>
    </ScrollView>
    {!stacked && <View style={styles.plateEdge}>{swap}</View>}
  </View></RailContext.Provider>;
}

/** The start ring and the end pin with the road between them, beside two rows of equal height. */
export function Road() {
  const { palette } = useTheme();
  const styles = useStyles();
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.road}>
    <View style={[styles.roadLine, { backgroundColor: palette.forest }]} />
    <View style={styles.roadEnd}><StopMark size={16} /></View>
    <View style={styles.roadEnd}><StopMark end size={18} /></View>
  </View>;
}

/** The price: the one fact of the review. `children` are the terms the person must see before they confirm. */
export function PriceSign({ label, amount, loading, children }: { label: string; amount: string; loading?: boolean; children?: React.ReactNode }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const large = useTextScale() > wrapAbove; // the label keeps a line of its own, instead of breaking beside the price
  return <SignPanel style={styles.sign}>
    <View accessibilityLiveRegion="polite" style={[styles.signPrice, large ? { flexDirection: 'column', alignItems: 'stretch' } : { flexDirection: row }]}>
      <Txt variant="label" style={[!large && { flex: 1, minWidth: 110 }, { color: colors.onSign }]}>{label}</Txt>
      {loading ? <Skeleton width={96} height={36} style={{ backgroundColor: colors.signDeep }} />
        : <Txt variant="display" header style={[styles.amount, { color: colors.onSign }]}>{amount}</Txt>}
    </View>
    {children}
  </SignPanel>;
}

/** One plate for a set of choices or settings: rows split by hairlines, nothing in a box of its own. */
export function Plate({ children, label, radio = false }: { children: React.ReactNode; label?: string; radio?: boolean }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return <View accessibilityRole={radio ? 'radiogroup' : undefined} accessibilityLabel={aloud(label)} style={styles.choices}>
    {rows.map((item, i) => <View key={i} style={i > 0 && { borderTopWidth: 1, borderTopColor: palette.hair }}>{item}</View>)}
  </View>;
}

/** A choice inside a Plate: its picture at its own size, what it takes, and the price in the shared end column. */
export function PriceChoice({ art, artSize = 44, title, subtitle, price, unit, selected, disabled, onPress }: {
  art?: ArtName; artSize?: number; title: string; subtitle?: string; price?: string; unit?: string; selected: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const large = useTextScale() > wrapAbove;
  const amount = !!price && <View style={!large && styles.priceEnd}>
    <Txt variant="title" style={[styles.num, !large && { textAlign: rtl ? 'left' : 'right' }]}>{price}</Txt>
    {!!unit && <Txt variant="micro" style={!large && { textAlign: rtl ? 'left' : 'right' }}>{unit}</Txt>}
  </View>;
  return <Press onPress={onPress} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: selected }}
    accessibilityLabel={[title, subtitle, price, unit].filter(Boolean).join(', ')} style={[styles.choice, { flexDirection: row }, selected && { backgroundColor: colors.actionSoft }]}>
    {selected && <View style={[styles.chosen, rtl ? { right: 0 } : { left: 0 }, { backgroundColor: palette.forest }]} />}
    {art && <View style={styles.artBox}><Art name={art} size={artSize} rtl={rtl} /></View>}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="title">{title}</Txt>
      {!!subtitle && <Txt variant="caption">{subtitle}</Txt>}
      {large && amount}
    </View>
    {!large && amount}
  </Press>;
}

export interface Pick { key: string; label: string; art: ArtName; artSize: number; note?: string }
/** What is travelling, told apart by its picture: side by side while the words fit, else one under the other. */
export function PictureChoices({ items, value, onChange, disabled, label }: { items: Pick[]; value: string; onChange: (key: string) => void; disabled?: boolean; label: string }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const { width } = useWindowDimensions();
  const flat = useTextScale() > wrapAbove || width < 340;
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(label)} style={[styles.choices, { flexDirection: flat ? 'column' : row }]}>
    {items.map((item, i) => {
      const on = item.key === value;
      return <Press key={item.key} onPress={() => { if (!on) onChange(item.key); }} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: on }}
        accessibilityLabel={[item.label, item.note].filter(Boolean).join(', ')} containerStyle={!flat && { flex: 1 }}
        style={[styles.picture, flat && [styles.pictureFlat, { flexDirection: row }], on ? { backgroundColor: colors.actionSoft, borderBottomColor: palette.forest } : i > 0 && !flat && (rtl ? styles.splitRight : styles.splitLeft)]}>
        <View style={flat ? styles.artBox : styles.pictureArt}><Art name={item.art} size={flat ? Math.min(item.artSize, 44) : item.artSize} rtl={rtl} /></View>
        <View style={flat && { flex: 1 }}>
          <Txt variant="label" center={!flat} style={{ color: on ? colors.onActionSoft : palette.ink }}>{item.label}</Txt>
          {!!item.note && <Txt variant="micro" center={!flat} style={styles.num}>{item.note}</Txt>}
        </View>
      </Press>;
    })}
  </View>;
}

/** What each booking carries, as a picture: a parcel's size is the size it is drawn at. */
export const sizeArt = (service: Service, option: string): { art: ArtName; artSize: number } => service === 'freight'
  ? { art: option === 'small' ? 'van' : 'truck', artSize: option === 'large' ? 56 : 44 } : { art: 'parcel', artSize: option === 'large' ? 56 : 34 };

const useStyles = themedStyles(palette => StyleSheet.create({
  plate: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', alignItems: 'center', backgroundColor: palette.card, borderRadius: radius.lg, overflow: 'hidden' },
  plateEdge: { justifyContent: 'center' },
  stop: { minHeight: sizes.control, alignItems: 'center', paddingVertical: space[2] },
  road: { width: 32, alignSelf: 'stretch' },
  roadEnd: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  roadLine: { position: 'absolute', top: '25%', bottom: '25%', left: 14.5, width: 3 },
  sign: { gap: space[1], paddingVertical: space[3] },
  signPrice: { flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space[3], minHeight: 68 },
  amount: { flexShrink: 0, fontSize: 40, lineHeight: 68, writingDirection: 'ltr' },
  choices: { backgroundColor: palette.card, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.line, overflow: 'hidden' },
  choice: { alignItems: 'center', gap: space[3], minHeight: 68, paddingHorizontal: space[3], paddingVertical: space[2] },
  chosen: { position: 'absolute', top: 0, bottom: 0, width: 5 },
  artBox: { width: 56, alignItems: 'center', justifyContent: 'center' },
  priceEnd: { minWidth: 64 },
  num: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  picture: { flexGrow: 1, alignItems: 'center', justifyContent: 'flex-end', gap: space[1], paddingHorizontal: space[2], paddingTop: space[3], paddingBottom: space[2], borderBottomWidth: 3, borderBottomColor: 'transparent' },
  pictureArt: { height: 56, justifyContent: 'flex-end' },
  pictureFlat: { justifyContent: 'flex-start', gap: space[3], minHeight: sizes.controlLg, paddingTop: space[2] },
  splitRight: { borderRightWidth: 1, borderRightColor: palette.hair },
  splitLeft: { borderLeftWidth: 1, borderLeftColor: palette.hair },
}));
