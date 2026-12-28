// DRV-01: only an online or assigned captain gets periodic map fixes. A one-off foreground
// preview never starts a watch. The driver's map never reads or populates a customer's pickup cache.
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { cities, type Point } from './model';
import { pickupLocation } from './pickup-location';
import { SceneMap } from './scene-map';
import { SIDE_SHEET, useSideSheet } from './map-sheet';
import { useCopy } from './ui';

export function DriverMap({ active, preview, top = 60, bottom, label, onHere, onLocationError }: { active: boolean; preview: Point | null; top?: number; bottom: number; label: string; onHere: (point: Point | null) => void; onLocationError?: (failed: boolean) => void }) {
  const side = useSideSheet();
  const { rtl } = useCopy();
  const [center, setCenter] = useState<Point | null>(null);
  const [dot, setDot] = useState<Point | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState == null || AppState.currentState === 'active');
  const report = useRef(onHere);
  const reportError = useRef(onLocationError);
  useEffect(() => { report.current = onHere; reportError.current = onLocationError; });
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!active) {
      setCenter(null); setDot(null); report.current(null); reportError.current?.(false);
    }
    return () => { setCenter(null); setDot(null); report.current(null); reportError.current?.(false); };
  }, [active]);
  useEffect(() => {
    const request = new AbortController();
    const read = () => pickupLocation(request.signal, false).then(fix => {
      if (request.signal.aborted) return;
      setCenter(fix.point); setDot(fix.point); report.current(fix.point); reportError.current?.(false);
    }).catch(() => {
      if (!request.signal.aborted) {
        setDot(null); report.current(null); reportError.current?.(true);
      }
    });
    if (active && foreground) void read();
    else if (!active) reportError.current?.(false);
    const timer = active && foreground ? setInterval(() => { void read(); }, 45_000) : undefined;
    return () => { request.abort(); clearInterval(timer); };
  }, [active, foreground]);
  const shown = preview ?? (active ? center : null);
  const at = shown ?? cities[0];
  return <SceneMap fill mode="browse" center={{ latitude: at.latitude, longitude: at.longitude }} zoom={shown ? 15 : 9} user={preview ?? (active ? dot : null)} controlsSide={rtl ? 'left' : 'right'} insets={{ top, bottom, ...(side && (rtl ? { left: SIDE_SHEET } : { right: SIDE_SHEET })) }} label={label} />;
}
