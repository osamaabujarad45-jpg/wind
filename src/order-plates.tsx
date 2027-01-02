// The plates an order is read from: grouped rows on one surface, the captain's card with a real number plate, and the tools a
// captain reaches for while driving. Presentation only; the screens pass the state and the actions.
import { useTextScale } from './use-text-scale';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { aloud, isolate, ltr, type Vehicle } from './model';
import { wrapAbove } from './text-scale';
import { palettes, radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { fill, type IconName, iconSize, Press, Txt, useCopy } from './ui';

/** Rows that belong together on one surface. The hairlines are the gaps between the rows that are really drawn, so a row that
 *  renders nothing leaves no line behind. Every direct child is a PlateRow (or renders one). */
export function Plate({ children, style, label }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; label?: string }) {
  const { shadow } = useTheme();
  const styles = useStyles();
  return <View accessibilityLabel={aloud(label)} style={[styles.plateOuter, shadow, style]}><View style={styles.plate}>{children}</View></View>;
}

/** One row of a plate. `pad` is for plain content; a ListRow brings its own padding. */
export function PlateRow({ children, pad = false, style, onLayout }: { children: React.ReactNode; pad?: boolean; style?: StyleProp<ViewStyle>; onLayout?: () => void }) {
  const styles = useStyles();
  return <View onLayout={onLayout} style={[styles.row, pad && styles.pad, style]}>{children}</View>;
}

/** A fact with its mark, on the same column as a ListRow's icon and label. */
export function FactRow({ icon, children, color, tone, strong }: { icon: IconName; children: string; color?: string; tone?: 'attention'; strong?: boolean }) {
  const { palette, stateLook } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const ink = tone === 'attention' ? stateLook.attention.mark : color;
  return <PlateRow style={[styles.fact, { flexDirection: row }]}>
    <View style={styles.factIcon}><Ionicons name={icon} size={iconSize.md} color={ink ?? palette.secondary} /></View>
    <Txt variant={strong ? 'label' : 'caption'} style={[styles.factText, { color: ink ?? (strong ? palette.ink : palette.secondary) }]}>{children}</Txt>
  </PlateRow>;
}

/** A rating: one drawn star and the figure. The font has no star, so a typed one falls back to another face. */
export function Stars({ value, variant = 'caption' }: { value: number; variant?: 'caption' | 'label' | 'title' }) {
  const { palette } = useTheme();
  const { row } = useCopy();
  return <View accessible accessibilityLabel={aloud(`${value} / 5`)} style={{ flexDirection: row, alignItems: 'center', gap: space[1] }}>
    <Ionicons name="star" size={variant === 'title' ? iconSize.md : iconSize.xs} color={palette.warn} />
    <Txt variant={variant} style={{ color: palette.ink, fontVariant: ['tabular-nums'] }}>{String(value)}</Txt>
  </View>;
}

/** A vehicle's number plate: white with a black edge by day and by night, as it is on the car. Read left to right. */
export function NumberPlate({ value }: { value: string }) {
  const styles = useStyles();
  return <View testID="number-plate" style={styles.numberPlate}><Txt variant="label" style={styles.numberPlateText}>{ltr(value)}</Txt></View>;
}

function CaptainBadge({ approved, label }: { approved?: boolean; label: string }) {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  return <View accessible accessibilityRole="image" style={[stylesStatic.captainBadge, { backgroundColor: palette.muted, borderColor: palette.line }]} accessibilityLabel={aloud(approved ? label : '')}>
    <Ionicons name="person" size={26} color={palette.ink} />
    {approved && <View style={[stylesStatic.approvalMark, rtl ? { left: -4 } : { right: -4 }, { backgroundColor: palette.card }]}><Ionicons name="shield-checkmark" size={12} color={palette.blue} /></View>}
  </View>;
}

/** Who is driving: name and approval, rating and vehicle, the plate to look for, then Message and Call. */
export function CaptainCard({ title, name, rating, vehicle, vehicleKind, plate, approved, onMessage, newMessages, onCall }: {
  title?: string; name: string; rating?: number | null; vehicle?: string; vehicleKind?: Vehicle | null; plate?: string; approved?: boolean; onMessage?: () => void; newMessages?: number; onCall?: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  const stacked = useTextScale() > wrapAbove;
  const tools = (onMessage || onCall) ? <View style={[styles.captainTools, { flexDirection: row }, stacked && styles.captainToolsStacked]}>
    {onMessage && <Tool icon="chatbubble-ellipses-outline" label={c.messages} count={newMessages} onPress={onMessage} />}
    {onCall && <Tool icon="call-outline" label={`${c.call} ${name}`} onPress={onCall} />}
  </View> : null;
  return <View style={[styles.captain, { flexDirection: row }]}>
    <View style={[styles.captainMain, { flexDirection: row }]}>
      <CaptainBadge approved={approved} label={c.driverApproved} />
      <View style={styles.captainText}>
        {!!title && <Txt variant="caption">{title}</Txt>}
        <View style={{ flexDirection: row, alignItems: 'center', gap: space[1], flex: 1, justifyContent: 'space-between' }}>
          <Txt variant="title" numberOfLines={2} style={{ flexShrink: 1 }}>{isolate(name)}</Txt>
          {rating != null && <Stars value={rating} />}
        </View>
        <View style={[styles.captainFacts, { flexDirection: row }]}>
          {!!plate ? <NumberPlate value={plate} /> : (vehicleKind ?? vehicle) !== 'bicycle' && <Txt variant="label" style={{ color: palette.warn }}>{`${c.plate}: —`}</Txt>}
          {!!vehicle && <Txt variant="caption">{vehicle}</Txt>}
        </View>
      </View>
    </View>
    {tools}
  </View>;
}

/** A square control on the sheet's ground: `big` is the driving size. `count`: what is new behind it, beside the icon so large text never covers it, and in the spoken name. */
export function Tool({ icon, label, count = 0, onPress, big }: { icon: IconName; label: string; count?: number; onPress: () => void; big?: boolean }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  return <Press onPress={onPress} accessibilityLabel={count ? aloud(`${label}: ${fill(c.chatNew, { n: count })}`) : label}
    style={[styles.tool, big && styles.toolBig, count > 0 && [styles.toolCounted, { flexDirection: row }]]}>
    <Ionicons name={icon} size={big ? 24 : iconSize.lg} color={palette.ink} />
    {count > 0 && <View style={styles.count}><Txt variant="micro" clamp={1} style={styles.countText}>{count > 9 ? '9+' : String(count)}</Txt></View>}
  </Press>;
}

/** What a captain needs at the wheel, on one line: the way there, then the person. Navigate is the filled one while driving is
 *  the job; once the captain has arrived the sheet's own button takes over and Navigate steps back. */
export function DrivingTools({ lead, onNavigate, onMessage, newMessages, onCall, callName }: {
  lead: boolean; onNavigate?: () => void; onMessage?: () => void; newMessages?: number; onCall?: () => void; callName: string;
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { c, row, rtl } = useCopy();
  const fg = lead ? palette.onFill : colors.onActionSoft;
  const stacked = useTextScale() > wrapAbove;
  return <View style={[styles.tools, { flexDirection: row }]}>
    {onNavigate && <Press onPress={onNavigate} accessibilityLabel={c.navigate} containerStyle={[styles.navigateWrap, stacked && styles.captainToolsStacked]}
      style={[styles.navigate, { flexDirection: row, backgroundColor: lead ? palette.forest : colors.actionSoft }]}>
      <Ionicons name="navigate" size={iconSize.xl} color={fg} style={rtl && { transform: [{ scaleX: -1 }] }} />
      <Txt variant="title" center style={{ color: fg, flexShrink: 1 }}>{c.navigate}</Txt>
    </Press>}
    {(onMessage || onCall) && <View style={[styles.captainTools, { flexDirection: row }, stacked && styles.captainToolsStacked]}>
      {onMessage && <Tool big icon="chatbubble-ellipses-outline" label={c.messages} count={newMessages} onPress={onMessage} />}
      {onCall && <Tool big icon="call-outline" label={`${c.call} ${callName}`} onPress={onCall} />}
    </View>}
  </View>;
}

/** Money in columns: the label at the reading start, the figure on the far edge in tabular digits, every figure on one line. */
export function MoneyRow({ label, amount, detail, strong, color }: { label: string; amount: string; detail?: string; strong?: boolean; color?: string }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const stacked = useTextScale() > wrapAbove;
  return <View accessible accessibilityLabel={aloud([`${label}: ${amount}`, detail].filter(Boolean).join(', '))}
    style={[styles.money, stacked ? styles.moneyStacked : { flexDirection: row }]}>
    <View style={[styles.moneyLabel, stacked && styles.moneyLabelStacked]}>
      <Txt variant={strong ? 'title' : 'body'} style={{ color: strong ? palette.ink : palette.secondary }}>{label}</Txt>
      {!!detail && <Txt variant="caption">{detail}</Txt>}
    </View>
    <Txt variant={strong ? 'h2' : 'title'} style={{ color: color ?? palette.ink, fontVariant: ['tabular-nums'], flexShrink: 0, textAlign: stacked === rtl ? 'right' : 'left' }}>{amount}</Txt>
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  plateOuter: { borderRadius: radius.xl, overflow: 'visible', marginBottom: space[3] },
  plate: { backgroundColor: palette.hair, borderRadius: radius.xl, overflow: 'hidden', gap: 1 },
  row: { backgroundColor: palette.card },
  pad: { paddingHorizontal: space[4], paddingVertical: space[3] },
  fact: { alignItems: 'flex-start', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3], minHeight: sizes.control },
  factIcon: { width: space[8], height: space[6], alignItems: 'center', justifyContent: 'center' },
  factText: { flex: 1 },
  numberPlate: { minHeight: 30, maxWidth: '100%', borderRadius: 6, borderWidth: 2, borderColor: palettes.day.ink, backgroundColor: palettes.day.card, paddingHorizontal: space[2], justifyContent: 'center' },
  numberPlateText: { writingDirection: 'ltr', letterSpacing: 1, fontVariant: ['tabular-nums'], color: palettes.day.ink },
  captain: { minHeight: sizes.rowTall, alignItems: 'center', flexWrap: 'wrap', rowGap: space[2], columnGap: space[3] },
  captainMain: { flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0, alignItems: 'center', gap: space[3] },
  captainTools: { alignItems: 'center', gap: space[2], flexShrink: 0 },
  captainToolsStacked: { flexBasis: '100%' },
  captainText: { flex: 1, minWidth: 0, gap: 2 },
  captainFacts: { alignItems: 'center', flexWrap: 'wrap', columnGap: space[2], rowGap: 2 },
  tool: { minWidth: sizes.control, minHeight: sizes.control, borderRadius: radius.md, backgroundColor: palette.muted, alignItems: 'center', justifyContent: 'center' },
  toolCounted: { paddingHorizontal: space[2], paddingVertical: space[1], gap: space[1] },
  count: { minWidth: 23, minHeight: 23, borderRadius: radius.sm, paddingHorizontal: space[1], backgroundColor: palette.forest, alignItems: 'center', justifyContent: 'center' },
  countText: { color: palette.onFill, fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  toolBig: { minWidth: sizes.controlLg, minHeight: sizes.controlLg },
  tools: { alignItems: 'stretch', flexWrap: 'wrap', gap: space[2] },
  navigateWrap: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 140 },
  navigate: { minHeight: sizes.controlLg, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', gap: space[2], paddingHorizontal: space[3] },
  money: { minHeight: sizes.touchMin, alignItems: 'center', justifyContent: 'space-between', gap: space[3] },
  moneyStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 0 },
  moneyLabel: { flex: 1, minWidth: 0 },
  moneyLabelStacked: { flex: 0 },
}));

const stylesStatic = StyleSheet.create({
  captainBadge: { width: sizes.control, height: sizes.control, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  approvalMark: { position: 'absolute', top: -4, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
