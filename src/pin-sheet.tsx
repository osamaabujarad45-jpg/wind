// Full-screen pin (Uber-style, MAP.md §3) for checkpoint positions on Roads, the shop delivery address, the merchant's shop,
// a destination change, and place suggestions: a full-screen map with three pieces that never move. A plate on top names the task,
// one strip holds the map's controls, and one panel of a fixed height (src/pin-layout.ts) holds the place and Confirm.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { isolate, type Point, aloud } from './model';
import { pickupErrorKey } from './customer-location';
import { placeDetail, type EnrichedMapHit } from './place-detail';
import { useAerialMode } from './map-aerial';
import { PostcodeLine } from './postcode-line';
import { reverseKey, reversePlace } from './reverse-place';
import { PinMap, usePinZoom } from './route-map';
import { Button, fill, IconButton, Txt, useCopy } from './ui';
import { useReducedMotion } from './motion';
import { useModalA11y } from './use-modal-a11y';
import { useTextScale } from './use-text-scale';
import { mapReadyMs } from './runtime-config';
import { layers, sheet, sizes, space } from './theme';
import { pinPanel } from './pin-layout';
import { ControlStrip, Skeleton } from './wind-kit';
import { themedStyles, useTheme } from './theme-context';

const ZOOM = { start: 16, min: 8, max: 19 };

// RN Web can report the previous orientation while the document and map have already rotated.
// The panel, its floating notice and the map must agree on the same viewport.
function usePinViewport() {
  const size = useWindowDimensions();
  const viewport = Platform.OS === 'web' && typeof document !== 'undefined' ? document.documentElement : undefined;
  return { height: viewport?.clientHeight || size.height, width: viewport?.clientWidth || size.width };
}

export default function PinSheet({ title, hint, unavailable, start, onClose, onConfirm, pointIssue, onLocate, autoLocate = false }: {
  title: string; hint?: string; unavailable?: string; start: Point; onClose: () => void; onConfirm: (point: Point) => void;
  pointIssue?: (point: Point) => string | undefined;
  onLocate?: (signal: AbortSignal, canRequest: boolean) => Promise<Point>; autoLocate?: boolean;
}) {
  const { palette, sheetShadow } = useTheme();
  const styles = useStyles();
  const { c, language, rtl, row } = useCopy();
  const still = useReducedMotion();
  useModalA11y(true, onClose);
  const { height, width } = usePinViewport();
  const fontScale = useTextScale();
  const safe = useSafeAreaInsets();
  const [point, setPoint] = useState<Point>({ latitude: start.latitude, longitude: start.longitude });
  const dragged = useRef(false);
  const request = useRef<AbortController | null>(null);
  const shown = useRef(start);
  const cameraTarget = useRef<Point | null>(null);
  const [positioning, setPositioning] = useState<'gps' | 'gesture' | false>(false);
  const locateCallback = useRef(onLocate);
  useEffect(() => { locateCallback.current = onLocate; });
  const [locating, setLocating] = useState(autoLocate);
  const [locationError, setLocationError] = useState('');
  const [selected, setSelected] = useState(!autoLocate);
  const [zoom, setZoom] = useState(ZOOM.start);
  const { aerial, toggle: toggleAerial, fallback: aerialFallback } = useAerialMode();
  const [answer, setAnswer] = useState<{ key: string; hit: EnrichedMapHit | null } | null>(null);
  const [topHeight, setTopHeight] = useState(0);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo?.isScreenReaderEnabled?.().then(on => { if (live) setScreenReader(on); }).catch(() => {});
    const sub = AccessibilityInfo?.addEventListener?.('screenReaderChanged', on => setScreenReader(on));
    return () => { live = false; sub?.remove?.(); };
  }, []);
  const nudgePin = (dLat: number, dLng: number) => {
    dragged.current = true;
    request.current?.abort();
    setPositioning(false);
    setLocating(false);
    setLocationError('');
    setSelected(true);
    setPoint(prev => {
      const next = {
        latitude: Math.max(-85, Math.min(85, Number((prev.latitude + dLat).toFixed(6)))),
        longitude: Math.max(-180, Math.min(180, Number((prev.longitude + dLng).toFixed(6)))),
      };
      cameraTarget.current = Math.abs(shown.current.latitude - next.latitude) + Math.abs(shown.current.longitude - next.longitude) > 0.000001 ? next : null;
      return next;
    });
  };
  const zoomable = usePinZoom(); // Apple and Google pins zoom by pinch only: no buttons that would do nothing
  useEffect(() => {
    if (positioning !== 'gps' || locating) return;
    const target = cameraTarget.current;
    const timer = setTimeout(() => {
      if (cameraTarget.current !== target) return;
      cameraTarget.current = null; setPositioning(false); setSelected(false); setLocationError(c.pinPositionFailed);
    }, mapReadyMs());
    return () => clearTimeout(timer);
  }, [positioning, locating, c.pinPositionFailed]);
  async function locate(canRequest = true) {
    if (!locateCallback.current) return;
    request.current?.abort();
    const next = new AbortController(); request.current = next;
    const before = selected; // a failed retry gives back the pin the user already had
    setLocating(true); setLocationError(''); setSelected(false);
    try {
      const found = await locateCallback.current(next.signal, canRequest);
      if (!next.signal.aborted) {
        cameraTarget.current = Math.abs(shown.current.latitude - found.latitude) + Math.abs(shown.current.longitude - found.longitude) > 0.000001 ? found : null;
        setPositioning(cameraTarget.current ? 'gps' : false); setPoint(found); setSelected(true);
      }
    } catch (error) {
      if (!next.signal.aborted) setSelected(before);
      if (!next.signal.aborted) setLocationError(error instanceof Error && error.message === 'prompt' ? '' : c[pickupErrorKey(error)]);
    } finally { if (!next.signal.aborted) setLocating(false); }
  }
  const firstLocate = useRef(locate);
  useEffect(() => {
    if (autoLocate) void firstLocate.current(false);
    return () => { request.current?.abort(); setLocating(false); };
  }, [autoLocate]);
  useEffect(() => { if (!dragged.current) setPoint({ latitude: start.latitude, longitude: start.longitude }); }, [start.latitude, start.longitude]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false); // a map that never showed must not confirm a pin nobody saw
  const settled = ready && !failed && !locating && !positioning;
  // What is under the pin, once it rests: cached per ~11 m (src/reverse-place.ts); dragging again or closing aborts the request.
  // The answer is kept with the spot it names, so a moved pin never shows the last spot's name while its own is on the way.
  const spot = reverseKey(point, language);
  useEffect(() => {
    if (!settled) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      reversePlace(point, language, request.signal).then(hit => { if (!request.signal.aborted) setAnswer({ key: spot, hit }); })
        .catch(() => { if (!request.signal.aborted) setAnswer({ key: spot, hit: null }); });
    }, 100);
    return () => { request.abort(); clearTimeout(timer); };
  }, [settled, spot]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = settled && answer?.key === spot ? answer.hit : null;
  const scale = Math.min(fontScale, 2);
  const panel = pinPanel({ scale, width, height, bottom: safe?.bottom ?? 0, horizontal: (safe?.left ?? 0) + (safe?.right ?? 0), labels: [c.confirmPin] }), pinFloat = panel.height;
  const dragging = positioning === 'gesture';
  const busy = locating || !!positioning || (!ready && !failed);
  const issue = settled && selected ? pointIssue?.(point) : undefined;
  const confirmable = settled && selected && !issue;
  const detail = label ? placeDetail(label, language) : '';
  // Match the booking picker and map.html so the credits always occupy the opposite edge.
  const shortLandscape = height < 520 && width > height;
  const end = shortLandscape || rtl ? { left: space[1] + (safe?.left ?? 0) } : { right: space[1] + (safe?.right ?? 0) };
  const railRoom = Math.max(sizes.control, height - topHeight - pinFloat - space[6]);
  const spoken = fill(c.pinCoordinatesSpoken, { lat: point.latitude.toFixed(5), lng: point.longitude.toFixed(5) });
  const zoomTo = (next: number) => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)));
  // Keyboard panning can move the map without dragstart. Both events are manual selection.
  const movePin = () => {
    dragged.current = true; request.current?.abort(); cameraTarget.current = null; setPositioning('gesture'); setLocating(false); setLocationError('');
  };
  return <Modal visible transparent animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={styles.frame} accessibilityViewIsModal aria-modal>
      {/* The map mounts at once and fills the entire screen; no bottom slide covers it. */}
      <View style={StyleSheet.absoluteFill}>
        <PinMap fill height={height} center={point} zoom={zoom} aerial={aerial} onAerialFallback={aerialFallback} onCredits={setCreditsOpen} insets={{ top: topHeight, bottom: pinFloat, left: safe?.left, right: safe?.right }} onZoom={next => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)))}
          onChange={next => {
            const target = cameraTarget.current;
            if (target && Math.abs(target.latitude - next.latitude) + Math.abs(target.longitude - next.longitude) > 0.000001) return;
            cameraTarget.current = null; shown.current = next; setPositioning(false); setPoint(next);
            if (dragged.current) { setSelected(true); setLocationError(''); }
          }} onMoving={movePin} onGesture={movePin} onLoading={() => { cameraTarget.current = null; setPositioning(false); setReady(false); setFailed(false); setCreditsOpen(false); }} onReady={() => { setReady(true); setFailed(false); }} onFail={() => { cameraTarget.current = null; setPositioning(false); setReady(false); setFailed(true); setCreditsOpen(false); }} />
      </View>
      <SafeAreaView edges={['top', 'left', 'right']} pointerEvents="box-none" style={styles.top} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); setTopHeight(prev => prev === h ? prev : h); }}>
        <ControlStrip across style={styles.plate}>
          <IconButton icon="close" label={c.cancel} onPress={onClose} />
          <Txt variant="title" header style={styles.title}>{title}</Txt>
        </ControlStrip>
      </SafeAreaView>
      {!!locationError && !creditsOpen && <PinLocationNotice message={locationError} top={topHeight} bottom={pinFloat} onError={setLocationError} />}
      {/* UX-03: one strip on the panel's top edge; it recedes while dragging so the full map stays open. */}
      <View pointerEvents={dragging ? 'none' : 'box-none'} accessibilityElementsHidden={dragging} importantForAccessibility={dragging ? 'no-hide-descendants' : 'auto'}
        style={[styles.controls, end, { bottom: pinFloat + space[1] }, dragging && styles.hidden]}>
        <ScrollView style={{ maxHeight: railRoom, flexGrow: 0 }} contentContainerStyle={{ padding: space[2] }} showsVerticalScrollIndicator={false}>
          <ControlStrip>
            {onLocate && <IconButton icon={locating ? 'hourglass-outline' : 'locate'} label={locating ? c.locating : c.useLocation} disabled={locating} onPress={() => { void locate(); }} />}
            {zoomable && <IconButton icon="add" label={c.pinZoomIn} disabled={!ready || zoom >= ZOOM.max} onPress={() => zoomTo(Math.floor(zoom) + 1)} />}
            {zoomable && <IconButton icon="remove" label={c.pinZoomOut} disabled={!ready || zoom <= ZOOM.min} onPress={() => zoomTo(Math.ceil(zoom) - 1)} />}
            {zoomable && <IconButton icon="layers-outline" tone={aerial ? 'forest' : 'card'} pressed={aerial} label={c.mapPhotoLabel} disabled={!ready} onPress={() => { if (!aerial && zoom < 15) zoomTo(16); toggleAerial(); }} />}
            {screenReader && <IconButton icon="chevron-up" label={c.pinNudgeNorth} disabled={!ready} onPress={() => nudgePin(0.0004, 0)} />}
            {screenReader && <IconButton icon="chevron-down" label={c.pinNudgeSouth} disabled={!ready} onPress={() => nudgePin(-0.0004, 0)} />}
            {screenReader && <IconButton icon="chevron-forward" label={c.pinNudgeEast} disabled={!ready} onPress={() => nudgePin(0, 0.00045)} />}
            {screenReader && <IconButton icon="chevron-back" label={c.pinNudgeWest} disabled={!ready} onPress={() => nudgePin(0, -0.00045)} />}
          </ControlStrip>
        </ScrollView>
      </View>
      {/* One panel of a fixed height: what is under the pin, its postcode, and the one action. */}
      <View style={[styles.panel, sheetShadow, { height: panel.height, paddingBottom: space[3] + (safe?.bottom ?? 0), paddingLeft: space[4] + (safe?.left ?? 0), paddingRight: space[4] + (safe?.right ?? 0) }]}>
        <View style={[styles.panelRow, panel.inline && { flexDirection: row, alignItems: 'center', gap: space[4] }]}>
          <View style={panel.inline && { flex: 1, minWidth: 0 }}>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1, height: panel.address }} keyboardShouldPersistTaps="handled">
              <View accessible accessibilityLiveRegion="polite" style={[styles.address, { minHeight: panel.address }]}
                accessibilityLabel={aloud(failed ? [title, unavailable ?? c.pinSheetUnavailable].filter(Boolean).join('. ') : busy ? [title, c.pin_wait].filter(Boolean).join('. ') : issue ? [title, issue, spoken].filter(Boolean).join('. ') : [title, label?.name, detail || hint || c.pinSheetHint, spoken].filter(Boolean).join('. '))}>
                {failed ? <Txt variant="label">{unavailable ?? c.pinSheetUnavailable}</Txt>
                  : busy ? <>
                    <Skeleton width="62%" height={16} style={{ alignSelf: rtl ? 'flex-end' : 'flex-start' }} />
                    <Skeleton width="38%" height={11} style={{ marginTop: space[2], alignSelf: rtl ? 'flex-end' : 'flex-start' }} />
                  </>
                  : issue ? <Txt variant="label" style={{ color: palette.error }}>{issue}</Txt>
                  : label?.name ? <>
                    <Txt variant="title" clamp={1}>{isolate(label.name)}</Txt>
                    {!!detail && <Txt variant="caption" numberOfLines={1}>{detail}</Txt>}
                  </> : <Txt variant="caption" numberOfLines={2}>{detail || (hint ?? c.pinSheetHint)}</Txt>}
              </View>
            </ScrollView>
            <View style={{ height: panel.slot, justifyContent: 'center' }}>
              {settled && !issue && !locationError && !creditsOpen && <PostcodeLine point={point} address={label?.name || title} tone="subtle" compact />}
            </View>
          </View>
          <View style={[styles.confirm, { height: panel.confirm }, panel.inline && { flex: 1 }]}>
            {!failed && <Button title={c.confirmPin} disabled={!confirmable}
              hint={issue ?? (locating ? c.locating : !selected ? c.locationChooseOnMap : c.pin_wait)} onPress={() => { if (confirmable) onConfirm(point); }} />}
          </View>
        </View>
      </View>
    </View>
  </Modal>;
}

/** Keep location recovery above the pin. A settings action needs its own row at large type. */
export function PinLocationNotice({ message, top, bottom, onError }: {
  message: string; top: number; bottom: number; onError: (message: string) => void;
}) {
  const styles = useStyles();
  const { shadow } = useTheme();
  const { c } = useCopy();
  const safe = useSafeAreaInsets();
  const { height, width } = usePinViewport();
  const gap = height - top - bottom;
  const beside = gap < 200 && width - safe.left - safe.right >= 400;
  const maxHeight = Math.max(48, beside ? gap - 12 : gap / 2 - 52);
  const left = beside ? (width + safe.left - safe.right) / 2 + 28 : safe.left + 60;
  const settings = Platform.OS !== 'web' && [c.locationPermissionBlocked, c.locationInaccurate, c.locationServicesDisabled].includes(message);
  return <View testID="pin-notice" style={[styles.notice, shadow, { top: top + 4, left, right: safe.right + 60 }]}>
    <ScrollView style={{ maxHeight, flexGrow: 0 }} contentContainerStyle={styles.noticeCard}>
      <View accessibilityLiveRegion="polite"><Txt variant="caption" center>{message}</Txt></View>
      {settings && <Button title={c.presence_open_settings} size="sm" variant="ghost" onPress={() => {
        void (Platform.OS === 'android' && message === c.locationServicesDisabled ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS') : Linking.openSettings()).catch(() => onError(c.locationSettingsFailed));
      }} />}
    </ScrollView>
  </View>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  frame: { flex: 1, backgroundColor: palette.paper },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: space[3], paddingTop: space[2] },
  plate: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' },
  title: { flex: 1, paddingHorizontal: space[3], paddingVertical: space[2] },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: layers.dock, paddingTop: space[3], backgroundColor: palette.card, borderTopLeftRadius: sheet.radius, borderTopRightRadius: sheet.radius },
  panelRow: { width: '100%', maxWidth: sizes.contentMax, alignSelf: 'center' },
  confirm: { marginTop: space[1], justifyContent: 'flex-end' },
  notice: { position: 'absolute', borderRadius: 12, backgroundColor: palette.card },
  noticeCard: { gap: 8, padding: 8 },
  controls: { position: 'absolute' },
  address: { justifyContent: 'center' },
  hidden: { opacity: 0 },
}));
