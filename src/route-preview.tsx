import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Point, Vehicle } from './model';
import { fill as fillIn, maxScale, useCopy } from './ui'; // `fill` is also this component's full-screen prop
import { face } from './theme';
import { themedStyles } from './theme-context';
import { aloud } from './model';

/** What the app's own chrome covers at the map's edges, in points: the camera and the pin keep clear of it. */
export type MapInsets = { top?: number; bottom?: number; left?: number; right?: number };
export type UserDot = Point & { accuracy?: number | null };
export type RouteMapProps = {
  pickup: Point; dropoff: Point; pickupTitle: string; dropoffTitle: string;
  driver?: (Point & { heading?: number | null; accuracy?: number | null }) | null; driverTitle?: string;
  /** Draws the captain as the vehicle they drive; without it the map keeps its plain arrow. */
  driverVehicle?: Vehicle | null;
  /** The fix is old (lost signal): the marker fades so it reads as "last seen here", not live. */
  stale?: boolean;
  /** Which stop the live view frames with the driver: pickup before collection, dropoff after. */
  focus?: 'pickup' | 'dropoff'; height?: number;
  /** Road geometry [lng, lat][] pickup→dropoff from /api/route. Without it no line is drawn (never a straight one). */
  road?: [number, number][] | null;
  /** Road geometry from the live driver to the next stop, drawn in the driver colour. */
  approach?: [number, number][] | null;
  /** Closed checkpoints the route goes around (or still crosses), drawn as no-entry markers. */
  closed?: Point[] | null;
  /** Anonymous and public surfaces draw the free baseline only: no paid route, no Google tiles (T15). */
  forceBaseline?: boolean;
  /** Fill the parent instead of a fixed height, with the app's chrome over it. */
  fill?: boolean; insets?: MapInsets; padding?: number;
  /** Insets for the fallback route column when camera framing needs extra clearance. */
  fallbackInsets?: MapInsets;
  /** The camera stays on the car at street level (the driver) instead of framing the car with the next stop. */
  follow?: boolean;
  /** Baseline live trip with a fresh, on-route fix. Manual exploration temporarily restores context. */
  journey?: boolean;
  /** The customer's own position, as a blue dot. */
  user?: UserDot | null;
  /** Minutes on the next stop's label, and names over the stops. */
  eta?: string | null; stopLabels?: { pickup?: string; dropoff?: string } | null;
  /** Internal adapter failure signal; the shared provider boundary owns fallback and retry. */
  onFail?: () => void;
  /** Baseline only: draw in the persistent map host (FLOWS D7), and offer the 3D/2D control. Other renderers ignore both. */
  shared?: boolean; tilt?: boolean; tiltHidden?: boolean;
};
export type PinMapProps = { center: Point; onChange: (point: Point) => void; onGesture?: () => void; onMoving?: () => void; onLoading?: () => void; onReady?: () => void; onFail?: () => void; height?: number;
  fill?: boolean; insets?: MapInsets; user?: UserDot | null; onCredits?: (open: boolean) => void;
  /** Baseline only: the camera zoom, and the zoom the user's pinch settled on (the zoom buttons of a full-screen pin). */
  zoom?: number; onZoom?: (zoom: number) => void;
  /** Baseline pin only: show the GeoMOLG aerial orthophoto raster layer under roads and labels. */
  aerial?: boolean; onAerialFallback?: () => void;
  /** Public surfaces draw the baseline renderer only. */
  forceBaseline?: boolean };

// Diagram only: GPS is displayed by the native map, never placed at an invented point on this route.
// In a card it draws shapes only: the card's screen names both stops below it (RouteLine). On a full-screen map those
// names are in a sheet that may be closed, so the words show here too, with Retry, in one column that fills only what
// the top bar and the sheet leave uncovered. Text scales to 200% (SRS A11Y-03); if the room is too small the column
// scrolls, so nothing overlaps or hides under the sheet. A screen reader hears the route once: from a card's drawing,
// or from the full screen's words.
// `plain` is the placeholder behind a loading map, so it announces nothing.
export default function RoutePreview({ pickupTitle, dropoffTitle, fill, insets, plain = false, onRetry }: RouteMapProps & { plain?: boolean; onRetry?: () => void }) {
  const styles = useStyles();
  const { rtl, row, align, c, language } = useCopy();
  const [{ w, h }, setBox] = useState({ w: 0, h: 0 });
  const a = { x: w * (rtl ? 0.8 : 0.2), y: h * 0.68 }, b = { x: w * (rtl ? 0.2 : 0.8), y: h * 0.34 };
  const len = Math.hypot(b.x - a.x, b.y - a.y), angle = Math.atan2(b.y - a.y, b.x - a.x);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  // What the app's chrome leaves uncovered of a full-screen map; the whole card otherwise.
  const uncovered = { top: insets?.top ?? 0, bottom: insets?.bottom ?? 0, left: insets?.left ?? 0, right: insets?.right ?? 0 };
  // One readable copy of the route: the drawing's label on a card, the words themselves on a full screen.
  const labelled = !plain && !fill;
  return <View style={[styles.preview, fill && styles.fullScreenPreview]}>
    <View style={[styles.road, { top: '22%', left: -20, right: -20, height: 10 }]} />
    <View style={[styles.road, { top: -20, bottom: -20, left: '36%', width: 8 }]} />
    <View style={[styles.road, { top: '78%', left: -20, right: -20, height: 6, opacity: 0.5 }]} />
    <View style={[styles.road, { top: -20, bottom: -20, left: '71%', width: 6, opacity: 0.5 }]} />
    {/* The route is drawn inside what the app's chrome leaves uncovered: on a full-screen map, between the top bar and the sheet. */}
    <View style={[styles.drawing, uncovered]} onLayout={e => { const nw = e.nativeEvent.layout.width, nh = e.nativeEvent.layout.height; setBox(prev => prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }); }}
      accessible={labelled} accessibilityRole={labelled ? 'image' : undefined}
      accessibilityLabel={aloud(labelled ? `${c.routeDiagram}: ${fillIn(c.routeFromTo, { from: pickupTitle, to: dropoffTitle })}` : undefined)}>
      {w > 0 && h > 0 && <>
        <View style={[styles.line, { left: mid.x - len / 2, top: mid.y - 3, width: len, transform: [{ rotate: `${angle}rad` }] }]} />
        <View style={[styles.pickup, { left: a.x - 8, top: a.y - 8 }]} />
        <View style={[styles.dropoff, { left: b.x - 8, top: b.y - 8 }]} />
      </>}
    </View>
    {!plain && fill && <ScrollView style={[styles.overlay, uncovered]} contentContainerStyle={styles.column} testID="route-preview-column">
      <View style={styles.words}>
        <Text key={`diagram-${language}`} maxFontSizeMultiplier={maxScale} style={[styles.diagram, { textAlign: align }]}>{c.routeDiagram}</Text>
        {([[styles.pickupMark, pickupTitle], [styles.dropoffMark, dropoffTitle]] as const).map(([mark, title], stop) =>
          <View key={`${stop}-${language}`} style={[styles.stop, { flexDirection: row }]}>
            <View style={mark} />
            <Text maxFontSizeMultiplier={maxScale} style={[styles.label, { textAlign: align }]}>{title}</Text>
          </View>)}
      </View>
      {onRetry && <Pressable accessibilityRole="button" accessibilityLabel={c.retry} onPress={onRetry} style={styles.retry}>
        <Text maxFontSizeMultiplier={maxScale} style={styles.retryText}>{c.retry}</Text>
      </Pressable>}
    </ScrollView>}
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  // It fills whatever slot the map had (a card, a taller tracking map, the full screen), also inside a centring wrapper.
  preview: { alignSelf: 'stretch', width: '100%', height: '100%', minHeight: 156, backgroundColor: palette.mapWash, overflow: 'hidden' },
  fullScreenPreview: { minHeight: 0 },
  drawing: { position: 'absolute' },
  // Pin the fallback overlay to both horizontal edges as well as the uncovered vertical slot. Without explicit
  // edges, browser layout keeps the first measured auto-width/height when the sheet or viewport resizes.
  overlay: { position: 'absolute', left: 0, right: 0 },
  column: { flexGrow: 1, justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  words: { backgroundColor: palette.card, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  retry: { alignSelf: 'center', minHeight: 48, minWidth: 48, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: palette.card, borderRadius: 12 },
  retryText: { fontSize: 14, lineHeight: 24, fontFamily: face.medium, color: palette.ink, textAlign: 'center' },
  stop: { alignItems: 'center', gap: 8 },
  pickupMark: { width: 14, height: 14, borderRadius: 7, borderWidth: 4, borderColor: palette.forest, backgroundColor: palette.card },
  dropoffMark: { width: 14, height: 14, borderRadius: 7, borderBottomRightRadius: 1, transform: [{ rotate: '45deg' }], backgroundColor: palette.forest },
  label: { flex: 1, fontSize: 15, lineHeight: 26, fontFamily: face.semibold, color: palette.ink },
  diagram: { fontSize: 13, lineHeight: 23, fontFamily: face.medium, color: palette.secondary },
  road: { position: 'absolute', backgroundColor: palette.card, opacity: 0.75, borderRadius: 4 },
  line: { position: 'absolute', height: 6, borderRadius: 3, backgroundColor: palette.forest },
  pickup: { position: 'absolute', width: 16, height: 16, borderRadius: 8, backgroundColor: palette.card, borderWidth: 4, borderColor: palette.forest },
  dropoff: { position: 'absolute', width: 16, height: 16, borderRadius: 8, borderBottomRightRadius: 1, transform: [{ rotate: '45deg' }], backgroundColor: palette.forest, borderWidth: 2, borderColor: palette.card },
}));
