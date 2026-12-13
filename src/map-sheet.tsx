// The sheet over a full-screen map: a summary and its action stay on screen, drag up (or tap the grip) for everything else.
// Height comes from what the summary needs, so large text and a pending-booking card grow it instead of clipping it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, KeyboardAvoidingView, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from 'expo-router';
import { useReducedMotion } from './motion';
import { useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { layers, motion, sheet, sheetDepth, sizes, space } from './theme';
import { aloud } from './model';

const GRIP = sheet.grip.area;
const HEADER_MIN = 120;
const nativeDriver = Platform.OS !== 'web';
/** A sideways phone has no height to spare: the sheet stands beside the map instead of over it. */
export const SIDE_SHEET = sheet.side;
export function useSideSheet() {
  const { width, height } = useWindowDimensions();
  return width > height && height < 520;
}

// Keep the same interpolation attached through drags, reversals and both spring directions.
function SheetDim({ y, travel }: { y: Animated.Value; travel: number }) {
  const opacity = useMemo(() => y.interpolate({
    inputRange: [0, travel], outputRange: [1, 0], extrapolate: 'clamp',
  }), [y, travel]);
  return <Animated.View pointerEvents="none" accessible={false} aria-hidden
    style={[StyleSheet.absoluteFill, { backgroundColor: sheetDepth.dim, zIndex: layers.mapOverlay, opacity }]} />;
}

export function MapSheet({ header, footer, children, open, onOpenChange, onPeek, safeBottom = true, scrollRef, expandedRatio = sheet.full, onRefresh, scrollHeader = false, expandable = true }: {
  header: React.ReactNode; footer?: React.ReactNode; children?: React.ReactNode;
  open: boolean; onOpenChange: (open: boolean) => void;
  /** The closed height: the map keeps its camera and pin clear of it. */
  onPeek?: (height: number) => void;
  /** False inside tabs, where the tab bar already clears the system navigation bar. */
  safeBottom?: boolean;
  scrollRef?: React.RefObject<ScrollView | null>;
  expandedRatio?: number;
  onRefresh?: () => Promise<unknown>;
  /** Keep a growing summary reachable without covering the map or moving the drag handle off-screen. */
  scrollHeader?: boolean;
  /** False: a peek-only sheet (no body to open into): no grip, no drag, never a tall empty sheet. */
  expandable?: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, rtl } = useCopy();
  const still = useReducedMotion();
  const focused = useIsFocused();
  const { height: screen } = useWindowDimensions();
  const side = useSideSheet();
  const insets = useSafeAreaInsets();
  const [headerHeight, setHeaderHeight] = useState(0), [footerHeight, setFooterHeight] = useState(0);
  // The footer carries the bottom inset itself; a sheet without one must still clear the system navigation bar.
  const padBottom = safeBottom ? insets.bottom : 0;
  const sideStyle = side && (rtl ? styles.sideLeft : styles.side);
  const grip = expandable ? GRIP : 16;
  const peek = grip + headerHeight + (footer ? footerHeight : padBottom);
  const [room, setRoom] = useState(0); // the height above the keyboard, so an open sheet's top stays below the status bar
  // The scrolling header and the footer share the limit, so a tall footer cannot push the peek over the map's top bar;
  // the header still keeps HEADER_MIN (one option row and a bit of the next) and scrolls the rest.
  const share = Math.floor(((room || screen) - insets.top) * (open ? 0.36 : 0.65)) - grip;
  const headerLimit = Math.max(0, Math.min(HEADER_MIN, share - padBottom), share - (footer ? footerHeight : padBottom));
  const expanded = !expandable ? peek : Math.min((room || screen) - insets.top, side ? screen : Math.max(peek, Math.round(screen * expandedRatio)));
  const travel = Math.max(0, expanded - peek);
  const keyboardUp = room > 0 && room < screen - 150; // only footers read this, and no sheet with a footer sits inside tabs
  const [y] = useState(() => new Animated.Value(open ? 0 : travel)); // 0 is fully open
  const canDim = expandable && !side;
  const animateDim = canDim && !still && travel > 0;
  const latest = useRef({ travel, open, onOpenChange, still });
  useEffect(() => { latest.current = { travel, open, onOpenChange, still }; });
  const at = useRef(0);
  const settle = (next: boolean, animate = !still) => {
    const to = next ? 0 : latest.current.travel;
    at.current = to;
    if (animate) Animated.spring(y, { toValue: to, useNativeDriver: nativeDriver, ...motion.sheetSpring }).start();
    else y.setValue(to);
  };
  const settleRef = useRef(settle);
  useEffect(() => { settleRef.current = settle; });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh && (async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } });
  // The body stays mounted for the slide. On web, inert keeps its hidden controls out of the tab order.
  const webBody = nativeDriver ? undefined : { inert: !open };
  const measured = headerHeight > 0;
  useEffect(() => { if (measured) settleRef.current(open, false); }, [measured, travel, still]); // eslint-disable-line react-hooks/exhaustive-deps -- remeasure or motion preference changes snap to the current detent
  useEffect(() => { if (measured) settleRef.current(open); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only a change of state animates
  // COMPONENTS.md §4: Back (Android) collapses an open sheet first, only while this route is focused.
  useEffect(() => {
    if (Platform.OS !== 'android' || !focused || !open || !expandable || typeof BackHandler?.addEventListener !== 'function') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current.onOpenChange(false);
      return true;
    });
    return () => sub.remove();
  }, [focused, open, expandable]);
  const onPeekRef = useRef(onPeek);
  useEffect(() => { onPeekRef.current = onPeek; });
  const reported = useRef<{ side: boolean; peek: number } | null>(null); // the last report; null before the first
  // DOT-R5 sheet framing policy: report the collapsed footprint while closed (or 0 in side mode).
  // Expanding a portrait sheet covers ~92% of the screen (and with scrollHeader shrinks headerLimit 0.65 -> 0.36),
  // so intentionally hold the collapsed peek while open instead of emitting a bogus smaller inset or squeezing
  // markers into a thin top slit; collapsing restores the exact collapsed peek without moving a panned camera.
  // While open, only a larger footprint is reported: a smaller one is that bogus inset, while a larger one is real
  // (a rotation's portrait sizes, a room or footer measured late, header content that grew) and must not stay hidden.
  // A rotation between side and bottom layouts always reports, so an open bottom sheet never keeps the side sheet's 0.
  useEffect(() => {
    if (!measured) return;
    const last = reported.current, value = side ? 0 : peek;
    if (side || !open || last?.side !== side || value > last.peek) {
      reported.current = { side, peek: value };
      onPeekRef.current?.(value);
    }
  }, [measured, open, peek, side]);
  // eslint-disable-next-line react-hooks/refs -- the handlers read the refs only when a gesture arrives, never during render
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderMove: (_, gesture) => y.setValue(Math.max(0, Math.min(latest.current.travel, at.current + gesture.dy))),
    onPanResponderRelease: (_, gesture) => {
      const position = at.current + gesture.dy, range = latest.current.travel;
      const next = gesture.vy < -0.4 ? true : gesture.vy > 0.4 ? false : position < range / 2;
      settleRef.current(next);
      if (next !== latest.current.open) latest.current.onOpenChange(next);
    },
    onPanResponderTerminate: () => settleRef.current(latest.current.open),
  }));
  return <>
    {/* Open, the map behind dims a little and a tap on it collapses the sheet (COMPONENTS §4). The grip already names that
        action for screen readers, so the dim stays out of the accessibility tree. A side sheet leaves the map undimmed.
        layers.mapOverlay (1) sits behind screen top bars (layers.topBar, 4) and the sheet container (layers.sheet, 5), so visible top controls stay tappable. */}
    {animateDim && <SheetDim y={y} travel={travel} />}
    {open && canDim && <Pressable testID="map-sheet-dim" onPress={() => onOpenChange(false)} focusable={false} accessible={false}
      importantForAccessibility="no-hide-descendants" accessibilityElementsHidden aria-hidden
      style={[StyleSheet.absoluteFill, !animateDim && styles.dim, { zIndex: layers.mapOverlay }]} />}
    <KeyboardAvoidingView pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: layers.sheet }]} behavior="padding">
    <View pointerEvents="box-none" style={{ flex: 1, justifyContent: 'flex-end' }} onLayout={e => setRoom(Math.floor(e.nativeEvent.layout.height))}>
      <Animated.View style={[styles.sheet, sideStyle, { height: expanded, transform: [{ translateY: y }] }]}>
        <View {...(expandable && !scrollHeader && pan.panHandlers)} style={[styles.handleArea, (scrollHeader || !expandable) && styles.scrollableHandleArea]}>
          {expandable ? <View {...(scrollHeader && pan.panHandlers)} style={styles.grab}>
            <Pressable onPress={() => onOpenChange(!open)} accessibilityRole="button" accessibilityLabel={aloud(open ? c.sheetCollapse : c.sheetExpand)} accessibilityState={{ expanded: open }} aria-expanded={open} style={styles.gripArea}>
              <View style={styles.grip} />
            </Pressable>
          </View> : <View style={{ height: grip }} />}
          <View onLayout={e => setHeaderHeight(Math.ceil(e.nativeEvent.layout.height))}>
            {scrollHeader ? <ScrollView style={{ maxHeight: headerLimit, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">{header}</ScrollView> : header}
          </View>
          {!footer && !open && <View style={{ height: padBottom }} />}{/* the closed sheet's content stays above the system navigation bar; open, the same space would be a dead band mid-sheet */}
        </View>
        {expandable && <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space[4], paddingBottom: space[4] + (footer ? 0 : padBottom) }} keyboardShouldPersistTaps="handled"
          refreshControl={refresh && <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.olive} />}
          showsVerticalScrollIndicator={false} aria-hidden={!open} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          {...webBody}>
          {children}
        </ScrollView>}
        {/* React Native Web also applies the scroll style to its refresh wrapper. Reserve the footer height only once. */}
        {footer && <View style={{ height: footerHeight, flexShrink: 0 }} />}
      </Animated.View>
      {footer && <View style={[styles.footer, sideStyle, { paddingBottom: space[3] + (keyboardUp ? 0 : padBottom) }]} onLayout={e => setFooterHeight(Math.ceil(e.nativeEvent.layout.height))}>{footer}</View>}
    </View>
  </KeyboardAvoidingView>
  </>;
}

const useStyles = themedStyles((palette, { name, sheetShadow }) => StyleSheet.create({
  // The rim: a 1 px highlight on the top edge lifts the sheet off the map by day; at night it is the line colour.
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', backgroundColor: palette.paper, borderTopLeftRadius: sheet.radius, borderTopRightRadius: sheet.radius,
    borderTopWidth: 1, borderTopColor: sheetDepth.rim[name], ...sheetShadow },
  dim: { backgroundColor: sheetDepth.dim },
  side: { left: 'auto', right: 0, width: SIDE_SHEET, alignSelf: 'auto' },
  sideLeft: { left: 0, right: 'auto', width: SIDE_SHEET, alignSelf: 'auto' },
  handleArea: { paddingHorizontal: space[4], cursor: 'grab', touchAction: 'none' } as object,
  scrollableHandleArea: { cursor: 'auto', touchAction: 'auto' } as object,
  grab: { cursor: 'grab', touchAction: 'none' } as object,
  gripArea: { height: GRIP, alignItems: 'center', justifyContent: 'center' },
  grip: { width: sheet.grip.width, height: sheet.grip.height, borderRadius: 2, backgroundColor: palette.field },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', paddingHorizontal: space[4], paddingTop: space[3], backgroundColor: palette.paper,
    borderTopWidth: 1, borderTopColor: palette.hair },
}));
