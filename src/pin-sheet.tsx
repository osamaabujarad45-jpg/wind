// Full-screen pin (MAP.md §3, the booking pin step's contract) for checkpoint positions on Roads, the shop delivery address,
// the merchant's shop and a destination change: the map is the screen, the pin sits at the centre of the free area, and one
// fixed panel holds what is under the pin and Confirm. Nothing in the panel changes its height; only the OS text size does.
import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { isolate, type Point } from './model';
import { pickupErrorKey } from './customer-location';
import { placeDetail, type EnrichedMapHit } from './place-detail';
import { reverseKey, reversePlace } from './reverse-place';
import { PinMap, usePinZoom } from './route-map';
import { Button, fill, IconButton, Txt, useCopy } from './ui';
import { useReducedMotion } from './motion';
import { mapReadyMs } from './runtime-config';
import { themedStyles, useTheme } from './theme-context';

/** The panel's height at 100% text (address slot + Confirm); it grows with the OS text size only. */
export const PIN_SHEET_PANEL = 164, PIN_SHEET_GROWTH = 72;
const ZOOM = { start: 16, min: 8, max: 18 };

export default function PinSheet({ title, hint, unavailable, start, onClose, onConfirm, onLocate, autoLocate = false }: {
  title: string; hint?: string; unavailable?: string; start: Point; onClose: () => void; onConfirm: (point: Point) => void;
  onLocate?: (signal: AbortSignal, canRequest: boolean) => Promise<Point>; autoLocate?: boolean;
}) {
  const { palette, shadow } = useTheme();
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
  const [answer, setAnswer] = useState<{ key: string; hit: EnrichedMapHit | null } | null>(null);
  const [topHeight, setTopHeight] = useState(0);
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
  const panel = Math.round(PIN_SHEET_PANEL + PIN_SHEET_GROWTH * (scale - 1)) + (safe?.bottom ?? 0);
  const busy = locating || !!positioning || (!ready && !failed);
  const confirmable = ready && !locating && !positioning && selected;
  const detail = label ? placeDetail(label, language) : '';
  const end = rtl ? { left: 10 } : { right: 10 };
  // English keeps MapLibre's (i) attribution in the bottom-right corner clear; a sideways phone lays the controls in one row.
  const short = height < 520;
  const spoken = fill(c.pinCoordinatesSpoken, { lat: point.latitude.toFixed(5), lng: point.longitude.toFixed(5) });
  const zoomTo = (next: number) => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)));
  return <Modal visible animationType={still ? 'none' : 'slide'} onRequestClose={onClose}>
    <View style={styles.frame} accessibilityViewIsModal>
      {/* The map mounts at once and fills the screen: the pin is at the centre of what the top chip and the panel leave. */}
      <View style={StyleSheet.absoluteFill}>
        <PinMap fill height={height} center={point} zoom={zoom} insets={{ top: topHeight, bottom: panel }} onZoom={next => setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, next)))}
          onChange={next => {
            const target = cameraTarget.current;
            if (target && Math.abs(target.latitude - next.latitude) + Math.abs(target.longitude - next.longitude) > 0.000001) return;
            cameraTarget.current = null; shown.current = next; setPositioning(false); setPoint(next);
            if (dragged.current) { setSelected(true); setLocationError(''); }
          }} onGesture={() => {
            dragged.current = true; request.current?.abort(); cameraTarget.current = null; setPositioning('gesture'); setLocating(false); setLocationError('');
          }} onLoading={() => { setReady(false); setFailed(false); }} onReady={() => { setReady(true); setFailed(false); }} onFail={() => { setReady(false); setFailed(true); }} />
      </View>
      <SafeAreaView edges={['top']} pointerEvents="box-none" style={styles.top} onLayout={e => setTopHeight(Math.ceil(e.nativeEvent.layout.height))}>
        <View pointerEvents="box-none" style={[styles.topRow, { flexDirection: row }]}>
          <IconButton compact icon="close" label={c.cancel} onPress={onClose} />
          <View style={[styles.chip, shadow]}><Txt variant="label" header numberOfLines={1}>{title}</Txt></View>
        </View>
      </SafeAreaView>
      {!!locationError && <View pointerEvents="box-none" style={[styles.notice, { top: topHeight + 4 }]}>
        <View accessibilityLiveRegion="polite" style={[styles.noticeCard, shadow, { flexDirection: row }]}>
          <Txt variant="caption" numberOfLines={2} style={{ flex: 1, color: palette.ink }}>{locationError}</Txt>
          {Platform.OS !== 'web' && [c.locationPermissionBlocked, c.locationInaccurate, c.locationServicesDisabled].includes(locationError) &&
            <Button title={c.presence_open_settings} size="sm" variant="ghost" onPress={() => { void (Platform.OS === 'android' && locationError === c.locationServicesDisabled ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS') : Linking.openSettings()).catch(() => setLocationError(c.locationSettingsFailed)); }} />}
        </View>
      </View>}
      {/* UX-03: locate and zoom stay as map controls in the end corner, above the panel. */}
      <View pointerEvents="box-none" style={[styles.controls, end, { bottom: panel + (rtl ? 12 : 44), flexDirection: short ? row : 'column',
        alignItems: short ? 'center' : rtl ? 'flex-start' : 'flex-end' }]}>
        {onLocate && <Button title={locating ? c.locating : c.useLocation} icon="locate" size="sm" variant="outline" loading={locating} disabled={locating} onPress={() => { void locate(); }} />}
        {zoomable && <IconButton compact icon="add" label={c.pinZoomIn} disabled={!ready || zoom >= ZOOM.max} onPress={() => zoomTo(Math.floor(zoom) + 1)} />}
        {zoomable && <IconButton compact icon="remove" label={c.pinZoomOut} disabled={!ready || zoom <= ZOOM.min} onPress={() => zoomTo(Math.ceil(zoom) - 1)} />}
      </View>
      <View style={[styles.panel, { height: panel, paddingBottom: 12 + (safe?.bottom ?? 0) }]}>
        {/* At 200% text on a narrow phone the words scroll; Confirm below them always stays on screen. */}
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
          <View accessible accessibilityLiveRegion="polite" style={[styles.address, { minHeight: Math.round(62 * scale) }]}
            accessibilityLabel={failed ? unavailable ?? c.pinSheetUnavailable : busy ? c.pin_wait : [label?.name, detail || hint || c.pinSheetHint, spoken].filter(Boolean).join('. ')}>
            {failed ? <Txt variant="caption" numberOfLines={2}>{unavailable ?? c.pinSheetUnavailable}</Txt>
              : busy ? <>
                <View style={[styles.skeleton, { width: '62%', height: 20, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} />
                <View style={[styles.skeleton, { width: '38%', height: 12, marginTop: 12, alignSelf: rtl ? 'flex-end' : 'flex-start' }]} />
              </>
              : <>
                {!!label?.name && <Txt variant="h2" numberOfLines={1}>{isolate(label.name)}</Txt>}
                <Txt variant="caption" numberOfLines={label?.name ? 1 : 2}>{detail || (hint ?? c.pinSheetHint)}</Txt>
              </>}
          </View>
        </ScrollView>
        {!failed && <Button title={c.confirmPin} icon="checkmark" disabled={!confirmable}
          hint={locating ? c.locating : !selected ? c.locationChooseOnMap : c.pin_wait} onPress={() => { if (confirmable) onConfirm(point); }} />}
      </View>
    </View>
  </Modal>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  frame: { flex: 1, backgroundColor: palette.paper },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 10, paddingTop: 8 },
  topRow: { alignItems: 'center', gap: 8 },
  chip: { flexShrink: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 22, backgroundColor: palette.card },
  notice: { position: 'absolute', left: 10, right: 10 },
  noticeCard: { alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, backgroundColor: palette.card },
  controls: { position: 'absolute', gap: 8 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 14, gap: 10, backgroundColor: palette.paper,
    borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  address: { justifyContent: 'center' },
  skeleton: { borderRadius: 6, backgroundColor: palette.hair },
}));
