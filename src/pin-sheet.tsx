// Full-screen pin (Uber-style, MAP.md §3) for checkpoint positions on Roads, the shop delivery address, the merchant's shop,
// a destination change, and place suggestions: the map is 100% full screen with no bottom slide covering it. The resolved place
// sits in a compact floating top pill, and only Confirm floats at the bottom (receding while dragging).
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
import { Button, fill, IconButton, Txt, useCopy, webClamp } from './ui';
import { useReducedMotion } from './motion';
import { mapReadyMs } from './runtime-config';
import { radius } from './theme';
import { themedStyles, useTheme } from './theme-context';

/** Reserved bottom clearance for the floating Confirm pill at 100% text; grows with OS text size only. */
export const PIN_SHEET_FLOAT = 76, PIN_SHEET_FLOAT_GROWTH = 18;
const PIN_SHEET_ADDRESS = 48;
const ZOOM = { start: 16, min: 8, max: 19 };

export default function PinSheet({ title, hint, unavailable, start, onClose, onConfirm, pointIssue, onLocate, autoLocate = false }: {
  title: string; hint?: string; unavailable?: string; start: Point; onClose: () => void; onConfirm: (point: Point) => void;
  pointIssue?: (point: Point) => string | undefined;
  onLocate?: (signal: AbortSignal, canRequest: boolean) => Promise<Point>; autoLocate?: boolean;
}) {
  const { shadow } = useTheme();
  const styles = useStyles();
  const { c, language, rtl, row } = useCopy();
  const still = useReducedMotion();
  const { height, fontScale } = useWindowDimensions();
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
  const scale = Math.min(fontScale ?? 1, 2);
  const pinFloat = Math.round(PIN_SHEET_FLOAT + PIN_SHEET_FLOAT_GROWTH * (scale - 1)) + (safe?.bottom ?? 0);
  const dragging = positioning === 'gesture';
  const busy = locating || !!positioning || (!ready && !failed);
  const issue = settled && selected ? pointIssue?.(point) : undefined;
  const confirmable = settled && selected && !issue;
  const detail = label ? placeDetail(label, language) : '';
  const short = height < 520;
  const end = short || rtl ? { left: 8 + (safe?.left ?? 0) } : { right: 8 + (safe?.right ?? 0) };
  const railRoom = Math.max(48, height - topHeight - pinFloat - (short || rtl ? 12 : 64));
  const spoken = fill(c.pinCoordinatesSpoken, { lat: point.latitude.toFixed(5), lng: point.longitude.toFixed(5) });
  const zoomTo = (next: number) => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)));
  return <Modal visible animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={styles.frame} accessibilityViewIsModal>
      {/* The map mounts at once and fills the entire screen; no bottom slide covers it. */}
      <View style={StyleSheet.absoluteFill}>
        <PinMap fill height={height} center={point} zoom={zoom} aerial={aerial} onAerialFallback={aerialFallback} onCredits={setCreditsOpen} insets={{ top: topHeight, bottom: pinFloat, left: safe?.left, right: safe?.right }} onZoom={next => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)))}
          onChange={next => {
            const target = cameraTarget.current;
            if (target && Math.abs(target.latitude - next.latitude) + Math.abs(target.longitude - next.longitude) > 0.000001) return;
            cameraTarget.current = null; shown.current = next; setPositioning(false); setPoint(next);
            if (dragged.current) { setSelected(true); setLocationError(''); }
          }} onGesture={() => {
            dragged.current = true; request.current?.abort(); cameraTarget.current = null; setPositioning('gesture'); setLocating(false); setLocationError('');
          }} onLoading={() => { setReady(false); setFailed(false); }} onReady={() => { setReady(true); setFailed(false); }} onFail={() => { setReady(false); setFailed(true); setCreditsOpen(false); }} />
      </View>
      <SafeAreaView edges={['top', 'left', 'right']} pointerEvents="box-none" style={styles.top} onLayout={e => { const h = Math.ceil(e.nativeEvent.layout.height); setTopHeight(prev => prev === h ? prev : h); }}>
        <View pointerEvents="box-none" style={[styles.topRow, { flexDirection: row }]}>
          <IconButton compact icon="close" label={c.cancel} onPress={onClose} />
          <View style={[styles.topCard, shadow]}>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1, height: Math.round(PIN_SHEET_ADDRESS * scale) }} keyboardShouldPersistTaps="handled">
              <View accessible accessibilityLiveRegion="polite" style={[styles.address, { minHeight: Math.round(PIN_SHEET_ADDRESS * scale) }]}
                accessibilityLabel={aloud(failed ? [title, unavailable ?? c.pinSheetUnavailable].filter(Boolean).join('. ') : busy ? [title, c.pin_wait].filter(Boolean).join('. ') : issue ? [title, issue, spoken].filter(Boolean).join('. ') : [title, label?.name, detail || hint || c.pinSheetHint, spoken].filter(Boolean).join('. '))}>
                {failed ? <Txt variant="caption" numberOfLines={2} clamp={webClamp(2)}>{unavailable ?? c.pinSheetUnavailable}</Txt>
                  : busy ? <>
                    <View style={[styles.skeleton, { width: '62%', height: 16, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} />
                    <View style={[styles.skeleton, { width: '38%', height: 11, marginTop: 8, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} />
                  </>
                  : issue ? <Txt variant="label" numberOfLines={2} clamp={webClamp(2)}>{issue}</Txt>
                  : <>
                    <Txt variant="label" header numberOfLines={1} clamp={webClamp(1)}>{label?.name ? isolate(label.name) : title}</Txt>
                    <Txt variant="caption" numberOfLines={label?.name ? 1 : 2} clamp={webClamp(label?.name ? 1 : 2)}>{detail || (label?.name ? title : hint ?? c.pinSheetHint)}</Txt>
                  </>}
              </View>
            </ScrollView>
          </View>
        </View>
      </SafeAreaView>
      {!!locationError && !creditsOpen && <PinLocationNotice message={locationError} top={topHeight} bottom={pinFloat} onError={setLocationError} />}
      {!locationError && !creditsOpen && !dragging && !failed && settled && !issue && <View pointerEvents="box-none" style={[styles.postcodeDock, { top: topHeight + 4, left: 60 + (safe?.left ?? 0), right: 16 + (safe?.right ?? 0) }]}>
        <PostcodeLine point={point} address={label?.name || title} tone="pill" compact />
      </View>}
      {/* UX-03: locate and zoom float in the end corner above Confirm and recede while dragging so the full map stays open. */}
      <View pointerEvents={dragging ? 'none' : 'box-none'} accessibilityElementsHidden={dragging} importantForAccessibility={dragging ? 'no-hide-descendants' : 'auto'}
        style={[styles.controls, end, { bottom: pinFloat + 4 }, dragging && styles.hidden]}>
        <ScrollView style={{ maxHeight: railRoom, flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
        {onLocate && <IconButton compact icon={locating ? 'hourglass-outline' : 'locate'} label={locating ? c.locating : c.useLocation} disabled={locating} onPress={() => { void locate(); }} />}
        {zoomable && <IconButton compact icon="add" label={c.pinZoomIn} disabled={!ready || zoom >= ZOOM.max} onPress={() => zoomTo(Math.floor(zoom) + 1)} />}
        {zoomable && <IconButton compact icon="remove" label={c.pinZoomOut} disabled={!ready || zoom <= ZOOM.min} onPress={() => zoomTo(Math.ceil(zoom) - 1)} />}
        {zoomable && <IconButton compact icon="layers-outline" tone={aerial ? 'forest' : 'card'} pressed={aerial} label={c.mapPhotoLabel} disabled={!ready} onPress={() => { if (!aerial && zoom < 15) zoomTo(16); toggleAerial(); }} />}
        {screenReader && <>
          <IconButton compact icon="chevron-up" label={c.pinNudgeNorth} disabled={!ready} onPress={() => nudgePin(0.0004, 0)} />
          <IconButton compact icon="chevron-down" label={c.pinNudgeSouth} disabled={!ready} onPress={() => nudgePin(-0.0004, 0)} />
          <IconButton compact icon="chevron-forward" label={c.pinNudgeEast} disabled={!ready} onPress={() => nudgePin(0, 0.00045)} />
          <IconButton compact icon="chevron-back" label={c.pinNudgeWest} disabled={!ready} onPress={() => nudgePin(0, -0.00045)} />
        </>}
        </ScrollView>
      </View>
      {!failed && <View pointerEvents={dragging ? 'none' : 'box-none'} accessibilityElementsHidden={dragging} importantForAccessibility={dragging ? 'no-hide-descendants' : 'auto'}
        style={[styles.action, { paddingBottom: 12 + (safe?.bottom ?? 0) }, dragging && styles.hidden]}>
        <View pointerEvents="box-none" style={[styles.actionInner, shadow]}>
          <Button title={c.confirmPin} icon="checkmark" disabled={!confirmable}
            hint={issue ?? (locating ? c.locating : !selected ? c.locationChooseOnMap : c.pin_wait)} onPress={() => { if (confirmable) onConfirm(point); }} />
        </View>
      </View>}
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
  const { height, width } = useWindowDimensions();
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
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 10, paddingTop: 8 },
  topRow: { alignItems: 'center', gap: 8 },
  topCard: { flex: 1, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 22, backgroundColor: palette.card, borderWidth: 1, borderColor: palette.line },
  postcodeDock: { position: 'absolute', alignItems: 'flex-start' },
  notice: { position: 'absolute', borderRadius: 12, backgroundColor: palette.card },
  noticeCard: { gap: 8, padding: 8 },
  controls: { position: 'absolute' },
  action: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, alignItems: 'center' },
  actionInner: { width: '100%', maxWidth: 420, borderRadius: radius.xl },
  address: { justifyContent: 'center' },
  skeleton: { borderRadius: 6, backgroundColor: palette.hair },
  hidden: { opacity: 0 },
}));
