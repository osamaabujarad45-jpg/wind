// The sheet over a full-screen map: a summary and its action stay on screen, drag up (or tap the grip) for everything else.
// Height comes from what the summary needs, so large text and a pending-booking card grow it instead of clipping it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, BackHandler, KeyboardAvoidingView, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from 'expo-router';
import { useReducedMotion } from './motion';
import { useCopy, useViewportHeight } from './ui';
import { themedStyles, useTheme } from './theme-context';
import { layers, motion, sheet, sheetDepth, sizes, space } from './theme';
import { computeMapSheetLayout, isSideSheetViewport, restingPeek } from './map-sheet-geometry';
import { aloud } from './model';

const GRIP = sheet.grip.area;
const nativeDriver = Platform.OS !== 'web';

// The web layout viewport can resize before RN Web publishes its dimensions. Store the primitive
// snapshot synchronously so a closed, opt-in sheet cannot use the previous viewport's peek budget.
const emptyClosedViewport = () => '';
const noClosedViewportSubscription = () => () => {};
function readClosedViewport() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const width = document.documentElement.clientWidth || window.innerWidth;
  const height = document.documentElement.clientHeight || window.innerHeight;
  if (!(width > 0 && height > 0)) return '';
  const visual = window.visualViewport?.height;
  const visible = visual && Number.isFinite(visual) && visual > 0 ? Math.min(height, visual) : height;
  return `${width}:${height}:${Math.round(visible)}`;
}
function subscribeClosedViewport(notify: () => void) {
  if (typeof window === 'undefined') return () => {};
  const visual = window.visualViewport;
  window.addEventListener('resize', notify);
  visual?.addEventListener('resize', notify);
  visual?.addEventListener('scroll', notify);
  return () => {
    window.removeEventListener('resize', notify);
    visual?.removeEventListener('resize', notify);
    visual?.removeEventListener('scroll', notify);
  };
}
function parseClosedViewport(snapshot: string) {
  const [width, height, visible] = snapshot.split(':').map(Number);
  return width > 0 && height > 0 && visible > 0 ? { width, height, visible } : null;
}
/** A sideways phone has no height to spare: the sheet stands beside the map instead of over it. */
export const SIDE_SHEET = sheet.side;
export function useSideSheet() {
  const { width, height } = useWindowDimensions();
  return isSideSheetViewport(width, height);
}

// Keep the same interpolation attached through drags, reversals and both spring directions.
function SheetDim({ y, travel }: { y: Animated.Value; travel: number }) {
  const opacity = useMemo(() => y.interpolate({
    inputRange: [0, travel], outputRange: [1, 0], extrapolate: 'clamp',
  }), [y, travel]);
  return <Animated.View pointerEvents="none" accessible={false} aria-hidden
    style={[StyleSheet.absoluteFill, { backgroundColor: sheetDepth.dim, zIndex: layers.mapOverlay, opacity }]} />;
}

export function MapSheet({ header, notices, footer, children, open, onOpenChange, onPeek, onPeekSpace, safeBottom = true, scrollRef, onBodyHeight, onBodyScroll, expandedRatio = sheet.full, topClearance = 0, onRefresh, scrollHeader = false, openHeaderScrolls = false, compactFooter = false, expandable = true, synchronousClosedWeb = false }: {
  header: React.ReactNode; footer?: React.ReactNode; children?: React.ReactNode;
  /** Failures and warnings that lead the summary. With openHeaderScrolls they stay above the scrolling part, so a refused action always says why. */
  notices?: React.ReactNode;
  open: boolean; onOpenChange: (open: boolean) => void;
  /** The closed height: the map keeps its camera and pin clear of it. */
  onPeek?: (height: number) => void;
  /** Room for summary content after the grip and measured footer, independent of the summary itself. */
  onPeekSpace?: (height: number) => void;
  /** False inside tabs, where the tab bar already clears the system navigation bar. */
  safeBottom?: boolean;
  scrollRef?: React.RefObject<ScrollView | null>;
  /** The scrolling body changed height (keyboard, rotation, header). */
  onBodyHeight?: () => void;
  /** How much of the body is still below the visible part, as it scrolls. */
  onBodyScroll?: (left: number) => void;
  expandedRatio?: number;
  /** Keep an expanded portrait sheet below the screen's floating top chrome (back, order pill, safety, help). */
  topClearance?: number;
  onRefresh?: () => Promise<unknown>;
  /** Keep a growing summary reachable without covering the map or moving the drag handle off-screen. */
  scrollHeader?: boolean;
  /** Open, the summary leads the body and the whole sheet scrolls as one: nothing in it is cut to a third of the screen. */
  openHeaderScrolls?: boolean;
  /** In short windows reclaim padding for a status line, preserving the full action and safe inset. */
  compactFooter?: boolean;
  /** False: a peek-only sheet (no body to open into): no grip, no drag, never a tall empty sheet. */
  expandable?: boolean;
  /** Booking on web: clamp stale closed measurements and snap to the current viewport before paint. */
  synchronousClosedWeb?: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, rtl } = useCopy();
  const still = useReducedMotion();
  const focused = useIsFocused();
  const dimensions = useWindowDimensions();
  const viewportHeight = useViewportHeight();
  const defaultSide = useSideSheet();
  const closedWeb = synchronousClosedWeb && Platform.OS === 'web' && !open && scrollHeader;
  const closedSnapshot = useSyncExternalStore(
    closedWeb ? subscribeClosedViewport : noClosedViewportSubscription,
    closedWeb ? readClosedViewport : emptyClosedViewport,
    emptyClosedViewport,
  );
  const live = closedWeb ? parseClosedViewport(closedSnapshot) : null;
  const windowWidth = live?.width ?? dimensions.width, windowHeight = live?.height ?? dimensions.height;
  const screen = live?.visible ?? viewportHeight;
  // The layout viewport chooses portrait/side; the visual viewport only bounds available room (keyboard).
  const side = live ? isSideSheetViewport(live.width, live.height) : defaultSide;
  const insets = useSafeAreaInsets();
  const [headerHeight, setHeaderHeight] = useState(0), [footerHeight, setFooterHeight] = useState(0);
  // The footer carries the bottom inset itself; a sheet without one must still clear the system navigation bar.
  const padBottom = safeBottom ? insets.bottom : 0;
  const sideStyle = side && (rtl ? styles.sideLeft : styles.side);
  const [room, setRoom] = useState(0); // the height above the keyboard, so an open sheet's top stays below the status bar
  const footerPadding = compactFooter ? space[1] : space[3];
  // Unified MapSheet v2 detent & viewport solver (MAP.md §1 / COMPONENTS.md §4 / SYSTEM.md §7.5).
  // A scrolling header keeps one touch row beside a tall footer. Its measured height may predate a resize, so both are re-clamped.
  const geometry = computeMapSheetLayout({
    viewportWidth: windowWidth,
    viewportHeight: screen,
    roomHeight: room,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    topClearance,
    safeBottom,
    expandable,
    open,
    expandedRatio,
    headerHeight,
    footerHeight,
    hasFooter: !!footer,
    isWeb: Platform.OS === 'web',
    scrollHeader,
    side,
    rtl,
  });
  const { grip, footerMax, headerLimit, expanded, travel } = geometry;
  const rest = restingPeek(geometry, open && scrollHeader);
  const headerInBody = openHeaderScrolls && open && scrollHeader && expandable && !side;
  const peekMeasured = !open && room > 0 && (!footer || footerHeight > 0);
  useEffect(() => {
    if (peekMeasured) onPeekSpace?.(headerLimit);
  }, [peekMeasured, onPeekSpace, headerLimit]);
  const keyboardUp = Platform.OS === 'web'
    ? screen < windowHeight - 150
    : room > 0 && room < screen - 150; // only footers read this, and no sheet with a footer sits inside tabs
  const [y] = useState(() => new Animated.Value(open ? 0 : travel)); // 0 is fully open
  const canDim = expandable && !side;
  const animateDim = canDim && !still && travel > 0;
  const currentLayout = { travel, open, onOpenChange, still, expandable, side, windowWidth, screen, room, insetTop: insets.top, insetBottom: insets.bottom, topClearance, safeBottom, expandedRatio, headerHeight, footerHeight, hasFooter: !!footer, rtl, scrollHeader, closedWeb };
  const latest = useRef(currentLayout);
  useEffect(() => { latest.current = currentLayout; });
  useLayoutEffect(() => { if (closedWeb) latest.current = currentLayout; });
  const at = useRef(0);
  const settle = (next: boolean, animate = !still) => {
    const to = next ? 0 : latest.current.travel;
    at.current = to;
    if (animate) Animated.spring(y, { toValue: to, useNativeDriver: nativeDriver, ...motion.sheetSpring }).start();
    else y.setValue(to);
  };
  const snapClosedFromLayout = () => {
    const cur = latest.current;
    if (cur.open || !(cur.headerHeight > 0 || (cur.hasFooter && cur.footerHeight > 0))) return;
    const frame = cur.closedWeb ? parseClosedViewport(readClosedViewport()) : null;
    const nextTravel = computeMapSheetLayout({
      viewportWidth: frame?.width ?? cur.windowWidth,
      viewportHeight: frame?.visible ?? cur.screen,
      roomHeight: cur.room,
      insetTop: cur.insetTop,
      insetBottom: cur.insetBottom,
      topClearance: cur.topClearance,
      safeBottom: cur.safeBottom,
      expandable: cur.expandable,
      open: false,
      expandedRatio: cur.expandedRatio,
      headerHeight: cur.headerHeight,
      footerHeight: cur.footerHeight,
      hasFooter: cur.hasFooter,
      isWeb: Platform.OS === 'web',
      scrollHeader: cur.scrollHeader,
      side: frame ? isSideSheetViewport(frame.width, frame.height) : cur.side,
      rtl: cur.rtl,
    }).travel;
    at.current = nextTravel;
    y.setValue(nextTravel);
  };
  const measureHeader = (e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (h === latest.current.headerHeight) return;
    latest.current.headerHeight = h; snapClosedFromLayout(); setHeaderHeight(h);
  };
  // The summary starts at the top of the body it just joined, wherever that was left.
  useEffect(() => { if (headerInBody) scrollRef?.current?.scrollTo({ y: 0, animated: false }); }, [headerInBody, scrollRef]);
  const settleRef = useRef(settle);
  useEffect(() => { settleRef.current = settle; });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh && (async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } });
  // The body stays mounted for the slide. On web, inert keeps its hidden controls out of the tab order.
  const webBody = nativeDriver ? undefined : { inert: !open };
  // A sheet with a footer and an empty header (e.g. Home with no active orders) is still measured once its footer lays out.
  const measured = headerHeight > 0 || (!!footer && footerHeight > 0);
  const lastClosed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!closedWeb) { lastClosed.current = null; return; }
    const previous = lastClosed.current, next = `${closedSnapshot}:${travel}:${measured}`;
    lastClosed.current = next;
    // A resize or remeasure while already closed must not paint the previous translateY.
    // A new open/close transition still takes the existing spring path below.
    if (previous !== null && previous !== next && measured) {
      at.current = travel;
      y.setValue(travel);
    }
  }, [closedWeb, closedSnapshot, measured, travel, y]);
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
    const last = reported.current, value = side ? 0 : rest;
    if (side || !open || last?.side !== side || value > last.peek) {
      reported.current = { side, peek: value };
      onPeekRef.current?.(value);
    }
  }, [measured, open, rest, side]);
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
    <KeyboardAvoidingView pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: layers.sheet }]} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
    <View pointerEvents="box-none" style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center' }} onLayout={e => { const h = Math.floor(e.nativeEvent.layout.height); if (h === latest.current.room) return; latest.current.room = h; snapClosedFromLayout(); setRoom(h); }}>
      <Animated.View style={[styles.sheet, sideStyle, { height: expanded, transform: [{ translateY: y }] }]}>
        {/* A border on the rounded Android background exposes a hairline of map down both sides. */}
        {Platform.OS === 'android' && <View pointerEvents="none" style={styles.rim} />}
        {/* On resize the summary can grow before its new height reaches the detent.
            Keep the visible portion above the pinned action until the measurement catches up. */}
        <View {...(expandable && !scrollHeader && pan.panHandlers)} style={[styles.handleArea, (scrollHeader || !expandable) && styles.scrollableHandleArea,
          closedWeb && measured && { maxHeight: grip + geometry.clampedHeaderHeight, overflow: 'hidden' }]}>
          {expandable ? <View {...(scrollHeader && pan.panHandlers)} style={styles.grab}>
            <Pressable onPress={() => onOpenChange(!open)} accessibilityRole="button" accessibilityLabel={aloud(open ? c.sheetCollapse : c.sheetExpand)} accessibilityState={{ expanded: open }} aria-expanded={open} style={styles.gripArea}>
              <View style={styles.grip} />
            </Pressable>
          </View> : <View style={{ height: grip }} />}
          {/* The closed summary also opens the sheet. Its controls answer first and keep their own actions. */}
          {!headerInBody && <View onStartShouldSetResponder={() => expandable && !open} onResponderRelease={() => onOpenChange(true)}
            onLayout={measureHeader} style={open && scrollHeader && styles.scrolledHeaderDivider}>
            {scrollHeader ? <ScrollView style={{ maxHeight: headerLimit, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">{notices}{header}</ScrollView> : <>{notices}{header}</>}
          </View>}
          {headerInBody && notices && <ScrollView style={{ maxHeight: headerLimit, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">{notices}</ScrollView>}
          {!footer && !open && <View style={{ height: padBottom }} />}{/* the closed sheet's content stays above the system navigation bar; open, the same space would be a dead band mid-sheet */}
        </View>
        {expandable && <ScrollView ref={scrollRef} onLayout={onBodyHeight} onContentSizeChange={onBodyHeight} scrollEventThrottle={100}
          onScroll={onBodyScroll && (({ nativeEvent: { contentSize, contentOffset, layoutMeasurement } }) => onBodyScroll(contentSize.height - contentOffset.y - layoutMeasurement.height))} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space[4], paddingBottom: space[4] + (footer ? 0 : padBottom) }} keyboardShouldPersistTaps="handled"
          refreshControl={refresh && <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.forest} />}
          showsVerticalScrollIndicator={false} aria-hidden={!open} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          {...webBody}>
          {headerInBody && <View onLayout={measureHeader} style={styles.bodyHeader}>{header}</View>}
          {children}
        </ScrollView>}
        {/* React Native Web also applies the scroll style to its refresh wrapper. Reserve the footer height only once. */}
        {footer && <View style={{ height: footerHeight, flexShrink: 0 }} />}
      </Animated.View>
      {footer && <View style={[styles.footer, sideStyle, { paddingTop: footerPadding, paddingBottom: footerPadding + (keyboardUp ? 0 : padBottom) }, !side && { maxHeight: footerMax }]} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); if (h === latest.current.footerHeight) return; latest.current.footerHeight = h; snapClosedFromLayout(); setFooterHeight(h); }}>{footer}</View>}
    </View>
  </KeyboardAvoidingView>
  </>;
}

const useStyles = themedStyles((palette, { name, sheetShadow }) => StyleSheet.create({
  // The rim: a 1 px highlight on the top edge lifts the sheet off the map by day; at night it is the line colour.
  // Omit left/right in portrait so alignItems:'center' + maxWidth centers the sheet on wide tablets (>640dp); side/sideLeft pin to an edge in landscape.
  sheet: { position: 'absolute', bottom: 0, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', backgroundColor: palette.paper, borderTopLeftRadius: sheet.radius, borderTopRightRadius: sheet.radius,
    ...(Platform.OS === 'android' ? { paddingTop: 1 } : { borderTopWidth: 1, borderTopColor: sheetDepth.rim[name] }), ...sheetShadow },
  rim: { ...StyleSheet.absoluteFill, borderTopLeftRadius: sheet.radius, borderTopRightRadius: sheet.radius,
    borderTopWidth: 1, borderTopColor: sheetDepth.rim[name] },
  dim: { backgroundColor: sheetDepth.dim },
  side: { left: 'auto', right: 0, width: SIDE_SHEET, alignSelf: 'auto' },
  sideLeft: { left: 0, right: 'auto', width: SIDE_SHEET, alignSelf: 'auto' },
  handleArea: { paddingHorizontal: space[4], cursor: 'grab', touchAction: 'none' } as object,
  scrollableHandleArea: { cursor: 'auto', touchAction: 'auto' } as object,
  scrolledHeaderDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.hair, marginBottom: space[2] },
  bodyHeader: { marginBottom: space[2] },
  grab: { cursor: 'grab', touchAction: 'none' } as object,
  gripArea: { height: GRIP, minHeight: sheet.grip.touch, justifyContent: 'center', alignItems: 'center' },
  grip: { width: sheet.grip.width, height: sheet.grip.height, borderRadius: 3, backgroundColor: palette.field },
  // Chromium can cull the top of the WebGL map by the height of this opaque footer.
  // Paint up to the divider. React Native Web only forwards unprefixed backgroundClip for text.
  footer: { position: 'absolute', bottom: 0, width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center', paddingHorizontal: space[4], backgroundColor: palette.paper,
    ...(Platform.OS === 'web' && { WebkitBackgroundClip: 'padding-box' }),
    borderTopWidth: 1, borderTopColor: palette.hair },
}));
