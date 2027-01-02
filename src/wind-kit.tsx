// Wind 5, "the sign": the shared pieces the screens are built from (docs/design/SYSTEM.md). Older primitives (Txt, Button, IconButton, Press,
// ListRow, Badge, Pulse, Radar, Empty, CodeField, Choices, FilterChips, Stepper, TabBar) stay in ./ui and are used as they are.
import { useTextScale } from './use-text-scale';
import { Children, Fragment, useEffect, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { OrderStatus, Service } from './model';
import { brandInk, journeyState, layers, lineOf, motion, radius, sizes, space, type Line } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Art, type ArtName, type HeroName } from './art';
import Moving, { css, cubicBezier, useReducedMotion } from './motion';
import { wrapAbove } from './text-scale';
import { Avatar, fill, focusRing, iconSize, isKeyboardFocus, Press, Pulse, RailContext, stateIcon, Txt, useCopy, webNoOutline, type IconName } from './ui';
import { aloud, isolate, ltr } from './model';

export const lineIcon: Record<Line, IconName> = { ride: 'car-outline', send: 'cube-outline', shop: 'bag-handle-outline' };

/** Every floating button of a map screen, joined in one upright strip in the end corner, clear of the sheet's resting edge.
 *  One strip means nothing can drift into its neighbour: a screen adds a button here, never beside it. */
export function MapControls({ bottom, sideInset = 0, children }: { bottom: number; sideInset?: number; children: React.ReactNode }) {
  const { rtl } = useCopy();
  return <View pointerEvents="box-none" style={[{ position: 'absolute', zIndex: layers.controls, bottom: bottom + space[3] }, rtl ? { left: space[3] + sideInset } : { right: space[3] + sideInset }]}>
    <ControlStrip>{children}</ControlStrip>
  </View>;
}

/** Buttons that share one plate, split by hairlines: upright beside the map, or `across` in a top bar. */
export function ControlStrip({ children, across = false, style }: { children: React.ReactNode; across?: boolean; style?: StyleProp<ViewStyle> }) {
  const { palette, floatShadow } = useTheme();
  const { row } = useCopy();
  const items = Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return <RailContext.Provider value>
    <View style={[{ borderRadius: radius.lg, backgroundColor: palette.card, flexDirection: across ? row : 'column', alignItems: 'center' }, floatShadow, style]}>
      {items.map((item, i) => <Fragment key={i}>
        {i > 0 && !across && <View style={{ height: 1, alignSelf: 'stretch', marginHorizontal: space[2], backgroundColor: palette.hair }} />}
        {item}
      </Fragment>)}
    </View>
  </RailContext.Provider>;
}

/** The white hero card of a journey: holds a single fact (the arrival, the price, the day's earnings) with clean type hierarchy
 *  and subtle shadow (hairline at Night). No filled hero blocks. */
export function SignPanel({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors, heroShadow } = useTheme();
  return <View style={[{ borderRadius: radius.lg, backgroundColor: colors.sign, paddingHorizontal: space[4], paddingVertical: space[4], gap: space[3] }, heroShadow, style]}>{children}</View>;
}

/** Where a trip starts (an open ring) and where it ends (a solid pin): the same two marks on the map, in lists and in forms. */
export function StopMark({ end = false, size = 16, color, hole }: { end?: boolean; size?: number; color?: string; hole?: string }) {
  const { palette } = useTheme();
  const ink = color ?? palette.forest, gap = hole ?? palette.card;
  if (!end) return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: size * 0.27, borderColor: ink, backgroundColor: gap }} />;
  return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: size * 0.9, height: size * 0.9, borderRadius: size * 0.45, borderBottomRightRadius: 1, backgroundColor: ink, transform: [{ rotate: '45deg' }] }} />
    <View style={{ position: 'absolute', width: size * 0.32, height: size * 0.32, borderRadius: size * 0.16, backgroundColor: gap }} />
  </View>;
}

/** A labelled plate floating on the map (identity, Roads, a step title). 48 tall, the float shadow, never a status. */
export function MapChip({ icon, label, onPress, leading, accessibilityLabel }: {
  icon?: IconName; label: string; onPress?: () => void; leading?: React.ReactNode; accessibilityLabel?: string;
}) {
  const { palette, floatShadow } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  // One line; in a browser, enlarged text may wrap instead of being cut.
  const body = <>{leading}{icon && <Ionicons name={icon} size={iconSize.md} color={palette.ink} />}<Txt variant="label" numberOfLines={1} clamp={Platform.OS === 'web' ? undefined : 1} style={{ flexShrink: 1 }}>{label}</Txt></>;
  return onPress
    ? <Press onPress={onPress} accessibilityLabel={accessibilityLabel ?? label} containerStyle={{ flexShrink: 1 }} style={[styles.chip, floatShadow, { flexDirection: row }]}>{body}</Press>
    : <View accessible={!!accessibilityLabel} style={[styles.chip, floatShadow, { flexDirection: row, flexShrink: 1 }]} accessibilityLabel={aloud(accessibilityLabel)}>{body}</View>;
}

/** Home's compact place rail. Saved places book immediately, while empty slots open the add flow. */
export function QuickChips({ items, onPress }: { items: { key: string; label: string; icon: IconName; saved: boolean; accessibilityLabel?: string }[]; onPress: (item: { key: string; saved: boolean }) => void }) {
  const { palette } = useTheme();
  const { row } = useCopy();
  return <View style={{ flexDirection: row, gap: space[2], minHeight: sizes.control }} accessibilityRole="toolbar">
    {items.map(item => <Press key={item.key} onPress={() => onPress(item)} accessibilityLabel={item.accessibilityLabel ?? item.label}
      containerStyle={item.key === 'other' ? { width: sizes.control } : { flex: 1 }}
      style={{ minHeight: sizes.control, width: item.key === 'other' ? sizes.control : undefined, flex: item.key === 'other' ? undefined : 1, borderRadius: radius.md, borderWidth: 1, borderColor: palette.field, backgroundColor: palette.card, paddingHorizontal: space[2], flexDirection: row, alignItems: 'center', justifyContent: 'center', gap: space[1] }}>
      <Ionicons name={item.icon} size={20} color={palette.ink} />
      {item.key !== 'other' && <Txt variant="label" numberOfLines={1}>{item.label}</Txt>}
    </Press>)}
  </View>;
}

/** What each line looks like, everywhere it is offered: Home, Welcome and the booking's own options. */
export const lineArt = { ride: 'car', send: 'parcel', shop: 'bag' } as const satisfies Record<Line, HeroName>;
// The chosen object arrives in its own way: the car drives in, the parcel drops, the bag swings on its handles.
const drive = (from: number) => ({ from: { transform: [{ translateX: from }] }, '70%': { transform: [{ translateX: -from / 9 }] }, to: { transform: [{ translateX: 0 }] } });
const arrival = {
  ride: drive(-26), rideRtl: drive(26),
  send: { from: { transform: [{ translateY: -18 }, { rotate: '-7deg' }] }, '60%': { transform: [{ translateY: 2 }, { rotate: '2deg' }] }, to: { transform: [{ translateY: 0 }, { rotate: '0deg' }] } },
  shop: { from: { transform: [{ rotate: '-13deg' }] }, '45%': { transform: [{ rotate: '8deg' }] }, '75%': { transform: [{ rotate: '-3deg' }] }, to: { transform: [{ rotate: '0deg' }] } },
} as const;
const { lift } = css.create({ lift: { transitionProperty: 'transform', transitionDuration: '260ms', transitionTimingFunction: cubicBezier(0.34, 1.45, 0.64, 1) } });

type ServiceTileSize = 'tall' | 'medium' | 'flat';
function serviceTileSizeStyle(styles: ReturnType<typeof useStyles>, size: ServiceTileSize, flat: boolean, row: 'row' | 'row-reverse') {
  if (flat) return [styles.serviceFlat, { flexDirection: row }];
  return size === 'medium' ? styles.serviceMedium : styles.serviceTall;
}
function serviceTileArtSize(size: ServiceTileSize, flat: boolean) {
  if (flat) return 36;
  return size === 'medium' ? 44 : 76;
}
function serviceTileBorderStyle(on: boolean, flat: boolean, colors: ReturnType<typeof useTheme>['colors'], palette: ReturnType<typeof useTheme>['palette']) {
  const frame = { backgroundColor: on ? colors.actionSoft : palette.card, borderColor: on ? palette.forest : palette.line, borderWidth: on ? 2 : 1 };
  if (on) return frame;
  return [frame, flat ? { paddingHorizontal: space[1] + 1, paddingVertical: space[1] + 1 } : { paddingHorizontal: space[1] + 1, paddingBottom: space[1] + 1 }];
}
function serviceArrivalStyle(line: Line, on: boolean, rtl: boolean, reduced: boolean) {
  if (!on || reduced) return undefined;
  const key = line === 'ride' && rtl ? 'rideRtl' : line;
  return { animationName: arrival[key], animationDuration: '460ms', animationTimingFunction: cubicBezier(0.22, 1, 0.36, 1) };
}
function serviceArtLiftStyle(opts: { styles: ReturnType<typeof useStyles>; size: ServiceTileSize; flat: boolean; on: boolean; reduced: boolean }) {
  const artSlot = opts.size === 'medium' ? opts.styles.serviceArtMedium : opts.styles.serviceArt;
  return [!opts.reduced && lift, !opts.flat && artSlot, !opts.flat && { transform: [{ translateY: opts.on ? -5 : 0 }, { scale: opts.on ? 1.1 : 0.94 }] }];
}

function serviceTilePressStyle(opts: { styles: ReturnType<typeof useStyles>; size: ServiceTileSize; flat: boolean; large: boolean; on: boolean; focused: boolean; pressed: boolean; reduced: boolean; row: 'row' | 'row-reverse'; colors: ReturnType<typeof useTheme>['colors']; palette: ReturnType<typeof useTheme>['palette'] }) {
  const widthStyle = opts.large ? opts.styles.serviceLarge : opts.styles.serviceEqual;
  return [
    webNoOutline, opts.styles.service, serviceTileSizeStyle(opts.styles, opts.size, opts.flat, opts.row), widthStyle,
    serviceTileBorderStyle(opts.on, opts.flat, opts.colors, opts.palette),
    opts.focused && focusRing(opts.colors.focus),
    !opts.reduced && opts.pressed && { transform: [{ scale: motion.press.scale }] },
  ];
}

/** The three lines on Home as a radio group of tiles (only enabled lines). The chosen one uses actionSoft fill with a 2 px ink
 *  border and its object stands taller, so the choice never depends on hue. `size` selects the tall, medium, or flat layout for the available room. */
export function ServiceTiles({ value, onChange, items, label: groupLabel, size = 'tall' }: { value: Line; onChange: (line: Line) => void; items: { line: Line; label: string }[]; label: string; size?: ServiceTileSize }) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const [focused, setFocused] = useState<Line | null>(null);
  const reduced = useReducedMotion();
  // Large text: tiles take the width their words need and wrap, instead of squeezing three labels into thirds.
  const large = useTextScale() > wrapAbove, flat = size === 'flat' || large;
  const wrap = flat || Platform.OS === 'web';
  // Browser text enlargement can leave fontScale at 1. Let flex layout measure each object and word together before
  // deciding how many equal tiles fit on the row.
  return <View accessibilityRole="radiogroup" accessibilityLabel={aloud(groupLabel)} style={[styles.tiles, !flat && styles.tilesTall, { flexDirection: row }, wrap && { flexWrap: 'wrap' }]}>
    {items.map(({ line, label }) => <ServiceTile key={line} line={line} label={label} on={line === value} onChange={onChange}
      focused={focused === line} setFocused={setFocused} styles={styles} size={size} flat={flat} large={large} reduced={reduced} row={row} rtl={rtl} colors={colors} palette={palette} />)}
  </View>;
}

function ServiceTile({ line, label, on, onChange, focused, setFocused, styles, size, flat, large, reduced, row, rtl, colors, palette }: {
  line: Line; label: string; on: boolean; onChange: (line: Line) => void; focused: boolean; setFocused: React.Dispatch<React.SetStateAction<Line | null>>;
  styles: ReturnType<typeof useStyles>; size: ServiceTileSize; flat: boolean; large: boolean; reduced: boolean; row: 'row' | 'row-reverse'; rtl: boolean;
  colors: ReturnType<typeof useTheme>['colors']; palette: ReturnType<typeof useTheme>['palette'];
}) {
  const widthStyle = large ? styles.serviceLarge : styles.serviceEqual;
  return <Pressable accessibilityRole="radio" accessibilityLabel={aloud(label)} accessibilityState={{ checked: on }} aria-checked={on} onPress={() => onChange(line)}
    onFocus={() => setFocused(isKeyboardFocus() ? line : null)} onBlur={() => setFocused(cur => cur === line ? null : cur)} onPressIn={() => { if (!isKeyboardFocus()) setFocused(null); }}
    style={({ pressed }) => [...serviceTilePressStyle({ styles, size, flat, large, on, focused, pressed, reduced, row, colors, palette }), widthStyle, focused && focusRing(colors.focus)]}>
    <Moving.View style={serviceArtLiftStyle({ styles, size, flat, on, reduced })}>
      <Moving.View style={serviceArrivalStyle(line, on, rtl, reduced)}>
        <Art name={lineArt[line]} size={serviceTileArtSize(size, flat)} rtl={rtl} />
      </Moving.View>
    </Moving.View>
    <Txt variant={flat ? 'label' : 'title'} center style={{ color: palette.ink }}>{label}</Txt>
  </Pressable>;
}

/** The question of the home screen ("Where to?"), opening Search: the destination mark, the question, and the way on. */
/** `accessibilityLabel` is the spoken question without bidi marks when `label` isolates user text; `clamp` caps a long address. */
export function SearchPill({ label, onPress, accessibilityLabel, clamp }: { label: string; onPress: () => void; accessibilityLabel?: string; clamp?: number }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  return <Press onPress={onPress} accessibilityLabel={accessibilityLabel ?? label} style={[styles.search, { flexDirection: row }]}>
    <StopMark end size={20} />
    <Txt variant="title" clamp={clamp} style={{ flex: 1 }}>{label}</Txt>
    <View style={styles.searchGo}><Ionicons name={rtl ? 'arrow-back' : 'arrow-forward'} size={iconSize.lg} color={palette.onFill} /></View>
  </Press>;
}

/** The mark of a journey state: a pulsing dot when live, an icon otherwise. Always next to the state's word. */
export function StateMark({ status }: { status: OrderStatus }) {
  const { stateLook } = useTheme();
  const state = journeyState[status];
  if (!state) return null; // a status newer than this build renders safely with no misleading check mark
  const look = stateLook[state] ?? stateLook.done;
  if (state === 'live') return <Pulse color={look.mark} size={10} />;
  const icon = stateIcon[state];
  return icon ? <Ionicons name={icon} size={iconSize.lg} color={look.mark} /> : null;
}

function liveStripLead(status: OrderStatus, waitsOnYou: boolean | undefined, attentionColor: string) {
  return waitsOnYou ? <Ionicons name="alert-circle-outline" size={iconSize.lg} color={attentionColor} /> : <StateMark status={status} />;
}
function liveStripStyle(styles: ReturnType<typeof useStyles>, opts: { compact: boolean; form: 'card' | 'short' | 'line'; row: 'row' | 'row-reverse' }) {
  const tight = opts.compact || opts.form === 'short';
  return [styles.strip, tight && { paddingVertical: space[1] }, opts.form === 'line' && { minHeight: sizes.touchMin, paddingVertical: 0 }, { flexDirection: opts.row }];
}

/** Home: one row per active order (at most two, then "N more"). The single card on Home, because it is live. */
/** `attention` marks an order that waits on this person even when its status does not (a shop asking about a change).
 *  `tight` is one 48 px line, the state alone, for a peek with no room for both lines; the spoken label keeps the rest. */
export function LiveStrip({ status, title, subtitle, onPress, accessibilityLabel, attention: waitsOnYou, compact = false, form = 'card' }: { compact?: boolean; form?: 'card' | 'short' | 'line'; status: OrderStatus; title: string; subtitle: string; onPress: () => void; accessibilityLabel?: string; attention?: boolean }) {
  const { palette, stateLook } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const attention = waitsOnYou || journeyState[status] === 'attention';
  const titleClamp = form === 'card' ? undefined : 1;
  return <Press onPress={onPress} accessibilityLabel={accessibilityLabel ?? `${title}. ${subtitle}`} style={liveStripStyle(styles, { compact, form, row })}>
    {liveStripLead(status, waitsOnYou, stateLook.attention.mark)}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="title" numberOfLines={2} clamp={titleClamp} style={attention ? { color: stateLook.attention.mark } : undefined}>{title}</Txt>
      {form !== 'line' && <Txt variant="caption" numberOfLines={1} clamp={form === 'short' ? 1 : undefined}>{subtitle}</Txt>}
    </View>
    <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} size={iconSize.md} color={palette.secondary} />
  </Press>;
}

function optionNeedsArt(art: ArtName | undefined, line: Line | null, icon: IconName | undefined) {
  if (art) return true;
  return line !== null && !icon;
}

function OptionVisual({ art, line, service, icon, subtitle, rtl }: { art?: ArtName; line: Line | null; service?: Service; icon?: IconName; subtitle?: string; rtl: boolean }) {
  const { palette, lines } = useTheme();
  const styles = useStyles();
  if (optionNeedsArt(art, line, icon)) {
    const fallback = service === 'freight' ? 'truck' : lineArt[line!];
    return <Art name={art ?? fallback} size={subtitle ? 52 : 40} rtl={rtl} />;
  }
  if (!icon) return null;
  const tileBg = line ? lines[line].tint : palette.muted;
  const iconColor = line ? lines[line].color : palette.ink;
  return <View style={[styles.tile, { backgroundColor: tileBg }]}>
    <Ionicons name={icon} size={iconSize.lg} color={iconColor} />
  </View>;
}

function optionRowStyle(opts: { styles: ReturnType<typeof useStyles>; row: 'row' | 'row-reverse'; subtitle?: string; selected: boolean; palette: ReturnType<typeof useTheme>['palette']; colors: ReturnType<typeof useTheme>['colors'] }) {
  const edge = opts.selected ? 2 : 1; // the padding gives back the thicker edge, so choosing a row does not move its content
  return [opts.styles.option, { flexDirection: opts.row, minHeight: opts.subtitle ? 72 : sizes.row,
    backgroundColor: opts.selected ? opts.colors.actionSoft : opts.palette.card, borderColor: opts.selected ? opts.palette.forest : opts.palette.field,
    borderWidth: edge, paddingHorizontal: 15 - edge, paddingVertical: 11 - edge }];
}

function OptionAmount({ price }: { price?: string }) {
  if (!price) return null;
  return <Txt variant="title" style={{ fontVariant: ['tabular-nums'], writingDirection: 'ltr' }}>{price}</Txt>;
}

/** A choice with a price (service option, parcel size). Radio semantics; the selected one has a 2 px action-colour edge on its tint. */
export function OptionRow({ service, icon, art, title, subtitle, price, selected, onPress, disabled, accessibilityLabel }: {
  service?: Service; icon?: IconName; art?: ArtName /* the thing itself, when it says more than its line does */; title: string; subtitle?: string; price?: string; selected: boolean; onPress: () => void; disabled?: boolean; accessibilityLabel?: string;
}) {
  const { palette, colors } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const large = useTextScale() > wrapAbove;
  const line = service ? lineOf[service] : null;
  const spoken = accessibilityLabel ?? [title, subtitle, price].filter(Boolean).join(', ');
  const rowStyle = optionRowStyle({ styles, row, subtitle, selected, palette, colors });
  // Numbers read left to right in Arabic too; at large text the price goes under the title so neither is cut.
  return <Press onPress={onPress} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={spoken} style={rowStyle}>
    <OptionVisual art={art} line={line} service={service} icon={icon} subtitle={subtitle} rtl={rtl} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <Txt variant="title" numberOfLines={1}>{title}</Txt>
      {!!subtitle && <Txt variant="caption">{subtitle}</Txt>}
      {large && <OptionAmount price={price} />}
    </View>
    {!large && <OptionAmount price={price} />}
  </Press>;
}

/** The other person on a job: optional title, name, verified badge, rating, plate (LTR) and vehicle, with message and call. */
export function PersonRow({ title, name, initial, detail, plate, approved, approvedLabel, onMessage, onCall, messageLabel, callLabel }: {
  title?: string; name: string; initial: string; detail?: string; plate?: string; approved?: boolean; approvedLabel?: string; onMessage?: () => void; onCall?: () => void; messageLabel?: string; callLabel?: string;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  return <View style={[styles.person, { flexDirection: row }]}>
    <Avatar name={initial} size={44} />
    <View style={{ flex: 1, minWidth: 0 }}>
      {!!title && <Txt variant="caption">{title}</Txt>}
      <View style={{ flexDirection: row, alignItems: 'center', gap: space[2] }}>
        <Txt variant="title" numberOfLines={2} style={{ flexShrink: 1 }}>{isolate(name)}</Txt>
        {approved && <Ionicons name="shield-checkmark" size={16} color={palette.blue} accessibilityLabel={aloud(approvedLabel)} accessibilityRole="image" />}
      </View>
      {(!!plate || !!detail) && <View style={{ flexDirection: row, alignItems: 'center', flexWrap: 'wrap', gap: space[2] }}>
        {!!plate && <View style={styles.plate}><Txt variant="label" style={styles.plateText}>{ltr(plate)}</Txt></View>}
        {!!detail && <Txt variant="caption" numberOfLines={1} style={{ flexShrink: 1 }}>{detail}</Txt>}
      </View>}
    </View>
    {onMessage && <Press onPress={onMessage} accessibilityLabel={aloud(messageLabel)} style={[styles.round, { backgroundColor: palette.muted }]}><Ionicons name="chatbubble-ellipses-outline" size={iconSize.lg} color={palette.ink} /></Press>}
    {onCall && <Press onPress={onCall} accessibilityLabel={aloud(callLabel)} style={[styles.round, { backgroundColor: palette.muted }]}><Ionicons name="call-outline" size={iconSize.lg} color={palette.ink} /></Press>}
  </View>;
}

/** The awning over a shop: out in the Shop line's stripes while it takes orders, rolled up to a bar when it is closed.
 *  A picture of the state only; the word (Badge) always stands beside it. */
export function Awning({ open, stripes, drop }: { open: boolean; stripes: number; drop: number }) {
  const { palette, lines } = useTheme();
  const { row } = useCopy();
  const { shop } = lines;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: open ? drop + 4 : 8 }}>
    <View style={{ height: open ? 4 : 8, backgroundColor: open ? shop.color : palette.dash }} />
    {open && <View style={{ flexDirection: row, height: drop }}>
      {Array.from({ length: stripes }, (_, i) => <View key={i} style={{ flex: 1, height: drop, borderBottomLeftRadius: drop, borderBottomRightRadius: drop,
        backgroundColor: i % 2 ? shop.tint : shop.color }} />)}
    </View>}
  </View>;
}

const { roadEase } = css.create({ roadEase: { transitionProperty: 'flexGrow', transitionDuration: `${motion.cameraFit}ms`, transitionTimingFunction: 'ease-out' } });

function journeyRailGlyph({ done, live, ground, attentionMark, rtl }: { done: boolean; live: boolean; ground: string; attentionMark: string; rtl: boolean }) {
  if (done) return <Ionicons name="checkmark" size={iconSize.sm} color={ground} />;
  if (live) return <Ionicons name="car-sport" size={iconSize.sm} color={brandInk} style={rtl && { transform: [{ scaleX: -1 }] }} />;
  return <Ionicons name="eye-outline" size={iconSize.sm} color={attentionMark} />;
}

/** The trip as a road, shared by Ride, Send and Shop (booked, matched, on the way, arrived, done): the solid line is behind, the
 *  lane dashes are ahead, the yellow vehicle is now, and the pin is where it is going. `sign` draws it on a SignPanel. */
export function JourneyRail({ step, label, live = false, sign = false }: { step: 0 | 1 | 2 | 3 | 4; label: string; live?: boolean; sign?: boolean }) {
  const { palette, colors, stateLook } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const still = useReducedMotion();
  const done = step === 4;
  const road = palette.forest, ahead = palette.line, ground = sign ? colors.sign : palette.card;
  return <View accessibilityRole="progressbar" accessibilityLabel={aloud(label)} accessibilityValue={{ min: 0, max: 4, now: step }} style={[styles.road, { flexDirection: row }]}>
    {step > 0 && <StopMark size={14} color={road} hole={ground} />}
    <Moving.View style={[styles.roadDone, { backgroundColor: road }, !still && roadEase, { flexGrow: step }]} />
    <View style={[styles.roadHere, { backgroundColor: live ? palette.clay : done ? road : stateLook.attention.bg }]}>
      {journeyRailGlyph({ done, live, ground, attentionMark: stateLook.attention.mark, rtl })}
    </View>
    {!done && <Moving.View style={[styles.roadAhead, { flexDirection: row }, !still && roadEase, { flexGrow: 4 - step }]}>
      {Array.from({ length: (4 - step) * 3 }, (_, i) => <View key={i} style={[styles.roadDash, { backgroundColor: ahead }]} />)}
    </Moving.View>}
    {!done && <StopMark end size={18} color={road} hole={ground} />}
  </View>;
}

/** A running deadline. The outcome sentence is required text (SRS A11Y-08): what happens when it ends, and how to extend it. */
/** `total` is the share of the window still left, 0 to 1. */
export function Countdown({ label, left, total, outcome, tone = 'attention' }: { label: string; left: string; total: number; outcome: string; tone?: 'attention' | 'live' | 'problem' }) {
  const { palette, stateLook } = useTheme();
  const { row } = useCopy();
  const color = tone === 'problem' ? palette.error : tone === 'attention' ? stateLook.attention.mark : palette.forest;
  return <View>
    <View style={{ flexDirection: row, justifyContent: 'space-between', alignItems: 'center', gap: space[2] }}>
      <Txt variant="label" style={{ color, flexShrink: 1 }}>{label}</Txt>
      <Txt variant="title" style={{ color, fontVariant: ['tabular-nums'], flexShrink: 0 }}>{left}</Txt>
    </View>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ height: 6, borderRadius: 3, backgroundColor: palette.muted, marginTop: space[2], overflow: 'hidden' }}>
      <View style={{ width: `${Math.round(Math.max(0, Math.min(1, total)) * 100)}%` as `${number}%`, height: 6, borderRadius: 3, backgroundColor: color }} />
    </View>
    {!!outcome && <Txt variant="caption" style={{ marginTop: space[2] }}>{outcome}</Txt>}
  </View>;
}

function bannerLook(tone: 'attention' | 'neutral' | 'problem', theme: ReturnType<typeof useTheme>) {
  if (tone === 'attention') return { bg: theme.stateLook.attention.bg, fg: theme.stateLook.attention.fg };
  if (tone === 'problem') return { bg: theme.stateLook.problem.bg, fg: theme.stateLook.problem.fg };
  return { bg: theme.palette.muted, fg: theme.palette.ink };
}

/** The blocker and its fix, in one line ("Location is off · Turn on"). Never a paragraph. */
export function Banner({ icon, text, action, onAction, tone = 'attention', role }: { icon: IconName; text: string; action?: string; onAction?: () => void; tone?: 'attention' | 'neutral' | 'problem'; role?: 'alert' }) {
  const theme = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  const scale = useTextScale(); // at large text the action stacks on its own row so narrow 320dp screens never overflow
  const hasAction = !!(action && onAction);
  const stack = hasAction && scale > 1.2;
  const look = bannerLook(tone, theme);
  return <View style={[styles.banner, { backgroundColor: look.bg, flexDirection: stack ? 'column' : row, alignItems: stack ? 'stretch' : 'center' }]} accessibilityRole={role} accessibilityLiveRegion="polite">
    <View style={{ flexDirection: row, alignItems: 'center', gap: space[3], flex: stack ? undefined : 1, minWidth: 0 }}>
      <Ionicons name={icon} size={iconSize.lg} color={look.fg} />
      <Txt variant="label" style={{ flex: 1, minWidth: 0, color: look.fg }}>{text}</Txt>
    </View>
    {hasAction && <Press onPress={onAction} accessibilityLabel={action} style={styles.bannerAction}
      containerStyle={stack && { alignSelf: rtl ? 'flex-start' : 'flex-end' }}><Txt variant="label" style={{ color: look.fg }}>{action}</Txt></Press>}
  </View>;
}

/** A required fact in flow (cash, custody, consent): icon and one sentence, no box. */
export function Note({ icon, children, tone }: { icon: IconName; children: string; tone?: 'attention' | 'problem' }) {
  const { palette, stateLook } = useTheme();
  const { row } = useCopy();
  const color = tone === 'attention' ? stateLook.attention.mark : tone === 'problem' ? palette.error : palette.secondary;
  return <View style={{ flexDirection: row, gap: space[3], alignItems: 'flex-start' }}>
    <Ionicons name={icon} size={iconSize.md} color={color} style={{ marginTop: 3 }} />
    <Txt variant="label" style={{ flex: 1, color }}>{children}</Txt>
  </View>;
}

/** Safety surface (safety, trust, cash certainty, privacy, custody): calm neutral fill + ink copy; amber only for attention. */
export function SafetyRow({ icon = 'shield-checkmark-outline', children, tone = 'safety' }: {
  icon?: IconName; children: string; tone?: 'safety' | 'warn' | 'muted';
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { row } = useCopy();
  const look = tone === 'warn' ? { bg: palette.warnPale, fg: palette.warn }
    : tone === 'muted' ? { bg: palette.muted, fg: palette.secondary }
    : { bg: palette.muted, fg: palette.ink };
  return <View style={[styles.safetyRow, { backgroundColor: look.bg, flexDirection: row }]}>
    <Ionicons name={icon} size={iconSize.md} color={look.fg} style={{ marginTop: 2 }} />
    <Txt variant="caption" style={{ flex: 1, color: palette.ink }}>{children}</Txt>
  </View>;
}

/** One line of a cash breakdown card: label at reading start, tabular-nums amount at end, optional strikethrough old value. */
export function MoneyLine({ label, value, strikeValue, strong, divider, tone = 'default' }: {
  label: string; value: string; strikeValue?: string; strong?: boolean; divider?: boolean; tone?: 'default' | 'olive' | 'warn';
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  const color = tone === 'olive' ? palette.olive : tone === 'warn' ? palette.warn : palette.ink;
  return <View accessible accessibilityLabel={aloud(`${label}: ${strikeValue ? fill(c.moneyWas, { to: value, from: strikeValue }) : value}`)}
    style={[styles.moneyLine, { flexDirection: row }, divider && { borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: space[3], marginTop: 2 }]}>
    <Txt variant={strong ? 'label' : 'body'} style={{ flexShrink: 1, color: strong ? palette.ink : palette.secondary }}>{label}</Txt>
    <View style={{ flexDirection: row, flexWrap: 'wrap', alignItems: 'center', gap: 6, flexShrink: 1, maxWidth: '100%' }}>
      {!!strikeValue && <Txt variant="body" style={{ color: palette.secondary, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] }}>{strikeValue}</Txt>}
      <Txt variant={strong ? 'title' : 'body'} style={{ color, fontVariant: ['tabular-nums'] }}>{value}</Txt>
    </View>
  </View>;
}

/** Reserves the exact height of the text it stands for, so nothing moves when the text arrives. */
export function Skeleton({ width, height, style }: { width: `${number}%` | number; height: number; style?: StyleProp<ViewStyle> }) {
  const { palette } = useTheme();
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(reduced ? 1 : 0.45));
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      return;
    }
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: motion.livePulse, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(opacity, { toValue: 0.45, duration: motion.livePulse, useNativeDriver: Platform.OS !== 'web' }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [opacity, reduced]);
  return <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[{ width, height, borderRadius: radius.sm, backgroundColor: palette.muted, opacity }, style]} />;
}

/** Calm shimmer rows for loading lists, announced once as a progressbar (pass `decorative` when paired with `SkeletonCard`). */
export function SkeletonList({ rows = 4, decorative = false }: { rows?: number; decorative?: boolean }) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  return <View accessible={!decorative} accessibilityRole={decorative ? undefined : 'progressbar'} accessibilityLabel={aloud(decorative ? undefined : c.loadingState)}
    accessibilityElementsHidden={decorative} importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
    style={{ gap: space[3], paddingVertical: space[3] }}>
    {Array.from({ length: rows }, (_, i) => (
      <View key={i} style={[styles.skeletonRow, { flexDirection: row, borderBottomColor: palette.hair }]}>
        <Skeleton width={sizes.controlSm} height={sizes.controlSm} style={{ borderRadius: radius.md }} />
        <View style={{ flex: 1, gap: space[2] }}>
          <Skeleton width="64%" height={16} />
          <Skeleton width="42%" height={12} />
        </View>
      </View>
    ))}
  </View>;
}

/** Elevated card shimmer for hero summary and live order first loads. */
export function SkeletonCard() {
  const { shadow } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={aloud(c.loadingState)} style={[styles.skeletonCard, shadow]}>
    <Skeleton width="52%" height={22} />
    <Skeleton width="38%" height={32} />
    <Skeleton width="82%" height={14} />
    <Skeleton width="60%" height={14} />
  </View>;
}

/** A handover, trip, pickup or return code to show (not type): one digit per cell, always left to right. */
export function CodeCells({ code, label, size = 'md', tone = 'muted' }: { code: string; label: string; size?: 'md' | 'lg'; tone?: 'muted' | 'clay' }) {
  const { palette } = useTheme();
  const big = size === 'lg';
  const bg = tone === 'clay' ? palette.clayPale : palette.muted;
  return <View accessible accessibilityLabel={aloud(`${label}: ${code.split('').join(' ')}`)} style={{ flexDirection: 'row', gap: space[2], direction: 'ltr' }}>{/* ltr: a code is read digit by digit, left to right, in both languages */}
    {code.split('').map((digit, i) => <View key={i} style={{ minWidth: big ? 56 : 40, minHeight: big ? 64 : 48, paddingHorizontal: space[1], borderRadius: radius.md, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Txt variant="display" style={{ fontSize: big ? 28 : 22, lineHeight: big ? 48 : 38 }}>{digit}</Txt>
    </View>)}
  </View>;
}

/** Who is using the app, on the map's top start corner; opens the profile switcher. A dot means another profile needs you. */
export function ProfileChip({ initial, name, state, dot, onPress, label }: { initial: string; name: string; state?: React.ReactNode; dot?: boolean; onPress: () => void; label: string }) {
  const { palette, floatShadow } = useTheme();
  const styles = useStyles();
  const { row, rtl } = useCopy();
  return <Press onPress={onPress} accessibilityLabel={label} containerStyle={{ flexShrink: 1 }} style={[styles.chip, floatShadow, { flexDirection: row, paddingHorizontal: space[2] }]}>
    <View>
      {/* The shared Avatar: its letter does not scale with text size, so it stays inside the 32 px disc at 200%. */}
      <Avatar name={initial} size={32} />
      {dot && <View style={[styles.dot, rtl ? { left: -1 } : { right: -1 }, { backgroundColor: palette.error, borderColor: palette.card }]} />}
    </View>
    {/* With a state beside the Roads chip a phone has no room for the name too: it was cut to one letter. The avatar and the label carry it. */}
    {state ?? <Txt variant="label" clamp={1} style={{ flexShrink: 1 }}>{name}</Txt>}
    <Ionicons name="chevron-down" size={14} color={palette.secondary} style={rtl ? { marginLeft: 6 } : { marginRight: 6 }} />
  </Press>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  chip: { minHeight: sizes.control, borderRadius: radius.lg, backgroundColor: palette.card, alignItems: 'center', gap: space[2], paddingHorizontal: space[3], paddingVertical: space[1] },
  tiles: { gap: space[2] },
  tilesTall: { paddingTop: space[3] }, // the objects stand taller than their tiles
  // Equal thirds, or (large text) each tile as wide as its words. Never both: on native, `flex: 1` overrides flexBasis 'auto'.
  service: { borderWidth: 2, borderRadius: radius.xl, alignItems: 'center' },
  serviceTall: { minHeight: 96, justifyContent: 'flex-end', paddingHorizontal: space[1], paddingBottom: space[1] },
  serviceMedium: { minHeight: 68, justifyContent: 'flex-end', paddingHorizontal: space[1], paddingTop: space[2], paddingBottom: space[1] },
  serviceFlat: { minHeight: sizes.control, minWidth: 96, justifyContent: 'center', gap: space[1], paddingHorizontal: space[1], paddingVertical: space[1], borderRadius: radius.lg },
  serviceEqual: { flex: 1, ...(Platform.OS === 'web' && { minWidth: 'max-content' }) } as object,
  serviceLarge: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' },
  serviceArt: { marginTop: -space[4] },
  serviceArtMedium: { marginTop: -12 },
  search: { minHeight: 60, borderRadius: radius.lg, borderWidth: 1.5, borderColor: palette.field, backgroundColor: palette.card, alignItems: 'center', gap: space[3], paddingHorizontal: space[3], paddingVertical: 6 },
  searchGo: { width: sizes.controlSm, height: sizes.controlSm, borderRadius: radius.md, backgroundColor: palette.forest, alignItems: 'center', justifyContent: 'center' },
  strip: { minHeight: sizes.rowTall, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.field, backgroundColor: palette.card, alignItems: 'center', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3] },
  option: { borderRadius: radius.md, alignItems: 'center', gap: space[3] }, // height, edge and padding are set per row (OptionRow)
  tile: { width: sizes.controlSm, height: sizes.controlSm, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  road: { height: 28, alignItems: 'center' },
  roadDone: { flexBasis: 0, height: 5 },
  roadHere: { width: 28, height: 28, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  roadAhead: { flexBasis: 0, alignItems: 'center', gap: 6, paddingHorizontal: 6 },
  roadDash: { flex: 1, height: 4, borderRadius: 2 },
  person: { minHeight: sizes.rowTall, alignItems: 'center', gap: space[3] },
  dot: { position: 'absolute', top: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  plate: { minHeight: 28, borderRadius: 6, borderWidth: 1.5, borderColor: palette.ink, backgroundColor: palette.card, paddingHorizontal: space[2], justifyContent: 'center' },
  plateText: { writingDirection: 'ltr', letterSpacing: 1.2, fontVariant: ['tabular-nums'], color: palette.ink },
  round: { width: sizes.control, height: sizes.control, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  banner: { minHeight: sizes.control, borderRadius: radius.md, alignItems: 'center', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3] },
  bannerAction: { minHeight: sizes.touchMin, justifyContent: 'center', paddingHorizontal: space[1] },
  safetyRow: { borderRadius: radius.md, alignItems: 'flex-start', gap: space[3], paddingHorizontal: space[4], paddingVertical: space[3] },
  moneyLine: { alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space[2], paddingVertical: space[1] },
  skeletonRow: { alignItems: 'center', gap: space[3], paddingBottom: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  skeletonCard: { borderRadius: radius.lg, backgroundColor: palette.card, padding: space[4], gap: space[3] },
}));
