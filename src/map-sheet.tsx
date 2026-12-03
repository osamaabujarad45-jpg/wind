// The sheet over a full-screen map: a summary and its action stay on screen, drag up (or tap the grip) for everything else.
// Height comes from what the summary needs, so large text and a pending-booking card grow it instead of clipping it.
import { useEffect, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from './motion';
import { useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';

const GRIP = 48;
const nativeDriver = Platform.OS !== 'web';
/** A measured height and the layout it was measured in (true: side sheet); null until measured. */
type Box = { height: number; side: boolean | null };
/** A sideways phone has no height to spare: the sheet stands beside the map instead of over it. */
export const SIDE_SHEET = 340;
export function useSideSheet() {
  const { width, height } = useWindowDimensions();
  return width > height && height < 520;
}

export function MapSheet({ header, footer, children, open, onOpenChange, onPeek, safeBottom = true, scrollRef, expandedRatio = 0.86, onRefresh, scrollHeader = false }: {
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
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, rtl } = useCopy();
  const still = useReducedMotion();
  const { height: screen } = useWindowDimensions();
  const side = useSideSheet();
  const insets = useSafeAreaInsets();
  // Each size remembers the layout (side or bottom) it was measured in, so a rotation can tell stale sizes from fresh ones.
  // Unmeasured, a box has no layout, so a sheet that mounts open waits for its footer before holding a peek.
  const [headerBox, setHeaderBox] = useState<Box>({ height: 0, side: null }), [footerBox, setFooterBox] = useState<Box>({ height: 0, side: null });
  const headerHeight = headerBox.height, footerHeight = footerBox.height;
  const box = (height: number) => (prev: Box): Box => prev.height === height && prev.side === side ? prev : { height, side };
  // The footer carries the bottom inset itself; a sheet without one must still clear the system navigation bar.
  const padBottom = safeBottom ? insets.bottom : 0;
  const sideStyle = side && (rtl ? styles.sideLeft : styles.side);
  const peek = GRIP + headerHeight + (footer ? footerHeight : padBottom);
  const [room, setRoom] = useState(0); // the height above the keyboard, so an open sheet's top stays below the status bar
  const headerLimit = Math.max(0, Math.floor(((room || screen) - insets.top) * (open ? 0.36 : 0.65)) - GRIP - padBottom);
  const expanded = Math.min((room || screen) - insets.top, side ? screen : Math.max(peek, Math.round(screen * expandedRatio)));
  const travel = Math.max(0, expanded - peek);
  const keyboardUp = room > 0 && room < screen - 150; // only footers read this, and no sheet with a footer sits inside tabs
  const [y] = useState(() => new Animated.Value(0)); // 0 is fully open
  const latest = useRef({ travel, open, onOpenChange, still });
  useEffect(() => { latest.current = { travel, open, onOpenChange, still }; });
  const at = useRef(0);
  const settle = (next: boolean, animate = !still) => {
    const to = next ? 0 : latest.current.travel;
    at.current = to;
    if (animate) Animated.spring(y, { toValue: to, useNativeDriver: nativeDriver, damping: 26, stiffness: 240, mass: 0.9 }).start();
    else y.setValue(to);
  };
  const settleRef = useRef(settle);
  useEffect(() => { settleRef.current = settle; });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh && (async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } });
  // The body stays mounted for the slide. On web, inert keeps its hidden controls out of the tab order.
  const webBody = nativeDriver ? undefined : { inert: !open };
  const measured = headerHeight > 0;
  useEffect(() => { if (measured) settleRef.current(open, false); }, [measured, travel]); // eslint-disable-line react-hooks/exhaustive-deps -- a remeasure repositions; it never animates
  useEffect(() => { if (measured) settleRef.current(open); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only a change of state animates
  const onPeekRef = useRef(onPeek);
  useEffect(() => { onPeekRef.current = onPeek; });
  // The layout of the last report, and whether its sizes were measured in that layout; null before the first.
  const reported = useRef<{ side: boolean; settled: boolean } | null>(null);
  const fresh = headerBox.side === side && (!footer || footerBox.side === side);
  // A rotation can leave a box's size unchanged, and then onLayout never fires: measure both boxes in the new layout
  // so their sizes are confirmed there (mount needs no measure; onLayout delivers the first sizes).
  const headerRef = useRef<View>(null), footerRef = useRef<View>(null);
  const layoutSide = useRef(side);
  useEffect(() => {
    if (layoutSide.current === side) return;
    layoutSide.current = side;
    headerRef.current?.measure((_x, _y, _width, height) => { if (height > 0) setHeaderBox(box(Math.ceil(height))); });
    footerRef.current?.measure((_x, _y, _width, height) => { if (height > 0) setFooterBox(box(Math.ceil(height))); });
  }, [side]); // eslint-disable-line react-hooks/exhaustive-deps -- box tags each size with this render's layout; only a layout change re-measures
  // DOT-R5 sheet framing policy: report the collapsed footprint while closed (or 0 in side mode).
  // Expanding a portrait sheet covers ~86% of the screen (and with scrollHeader shrinks headerLimit 0.65 -> 0.36),
  // so intentionally hold the collapsed peek while open instead of emitting a bogus smaller inset or squeezing
  // markers into a thin top slit; collapsing restores the exact collapsed peek without moving a panned camera.
  // A rotation between side and bottom layouts reports at once and keeps reporting until the new layout's own
  // measurements arrive (onLayout or the measure above), so an open bottom sheet keeps neither the side sheet's 0 nor its sizes.
  useEffect(() => {
    if (!measured) return;
    const last = reported.current;
    if (side || !open || last?.side !== side || !last.settled) {
      reported.current = { side, settled: fresh };
      onPeekRef.current?.(side ? 0 : peek);
    }
  }, [measured, open, peek, side, fresh]);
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
  return <KeyboardAvoidingView pointerEvents="box-none" style={StyleSheet.absoluteFill} behavior="padding">
    <View pointerEvents="box-none" style={{ flex: 1, justifyContent: 'flex-end' }} onLayout={e => setRoom(Math.floor(e.nativeEvent.layout.height))}>
      <Animated.View style={[styles.sheet, sideStyle, { height: expanded, transform: [{ translateY: y }] }]}>
        <View {...(!scrollHeader && pan.panHandlers)} style={[styles.handleArea, scrollHeader && styles.scrollableHandleArea]}>
          <View {...(scrollHeader && pan.panHandlers)} style={styles.grab}>
            <Pressable onPress={() => onOpenChange(!open)} accessibilityRole="button" accessibilityLabel={open ? c.sheetCollapse : c.sheetExpand} accessibilityState={{ expanded: open }} aria-expanded={open} style={styles.gripArea}>
              <View style={styles.grip} />
            </Pressable>
          </View>
          <View ref={headerRef} onLayout={e => setHeaderBox(box(Math.ceil(e.nativeEvent.layout.height)))}>
            {scrollHeader ? <ScrollView style={{ maxHeight: headerLimit, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">{header}</ScrollView> : header}
          </View>
          {!footer && !open && <View style={{ height: padBottom }} />}{/* the closed sheet's content stays above the system navigation bar; open, the same space would be a dead band mid-sheet */}
        </View>
        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 + (footer ? 0 : padBottom) }} keyboardShouldPersistTaps="handled"
          refreshControl={refresh && <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.olive} />}
          showsVerticalScrollIndicator={false} aria-hidden={!open} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          {...webBody}>
          {children}
        </ScrollView>
        {/* React Native Web also applies the scroll style to its refresh wrapper. Reserve the footer height only once. */}
        {footer && <View style={{ height: footerHeight, flexShrink: 0 }} />}
      </Animated.View>
      {footer && <View style={[styles.footer, sideStyle, { paddingBottom: 10 + (keyboardUp ? 0 : padBottom) }]} ref={footerRef} onLayout={e => setFooterBox(box(Math.ceil(e.nativeEvent.layout.height)))}>{footer}</View>}
    </View>
  </KeyboardAvoidingView>;
}

const useStyles = themedStyles((palette, { sheetShadow }) => StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', maxWidth: 640, alignSelf: 'center', backgroundColor: palette.paper, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    ...sheetShadow },
  side: { left: 'auto', right: 0, width: SIDE_SHEET, alignSelf: 'auto' },
  sideLeft: { left: 0, right: 'auto', width: SIDE_SHEET, alignSelf: 'auto' },
  handleArea: { paddingHorizontal: 16, cursor: 'grab', touchAction: 'none' } as object,
  scrollableHandleArea: { cursor: 'auto', touchAction: 'auto' } as object,
  grab: { cursor: 'grab', touchAction: 'none' } as object,
  gripArea: { height: GRIP, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 40, height: 4, borderRadius: 2, backgroundColor: palette.dash },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 10, backgroundColor: palette.paper,
    borderTopWidth: 1, borderTopColor: palette.hair },
}));
