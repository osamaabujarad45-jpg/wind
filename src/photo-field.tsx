// Take or choose a photo and see it in place (the shop's cover, an item). The photo uploads as soon as it is picked, already turned
// upright and shrunk on the phone (src/photo-upload.ts), so saving the form afterwards is instant. An installed app too old to pick
// photos shows no button at all, never one that fails.
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { pickPhoto, photoSupported, preparePhoto, uploadPhoto, type PhotoSource } from './photo-upload';
import { MediaPhoto } from './shop-pictures';
import { radius, sizes, space } from './theme';
import { useTheme } from './theme-context';
import { Button, ErrorText, iconSize, Press, Row, Txt, useCopy } from './ui';
import { useOnce } from './use-once';

/** The file name a form sends for a photo the server showed as `/media/<name>`. */
export const photoName = (photo: string | null | undefined) => photo ? photo.slice(photo.lastIndexOf('/') + 1) : null;

/** `children` stand where the photo will be. `onBusy` lets a form hold its save until the upload has an answer. */
export function PhotoField({ photo, onChange, onBusy, label, height, disabled, children }: {
  photo: string | null; onChange: (photo: string | null) => void | Promise<unknown>; onBusy?: (busy: boolean) => void; label: string; height: number; disabled?: boolean; children: React.ReactNode;
}) {
  const { palette, colors } = useTheme();
  const { c, err, row } = useCopy();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const once = useOnce();
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const busy = progress !== null, off = disabled || busy;
  const take = (source: PhotoSource) => once(async () => {
    setError('');
    const abort = stop.current = new AbortController();
    try {
      const picked = await pickPhoto(source);
      if (!picked) return;
      setProgress(0); onBusy?.(true);
      const { photo: saved } = await uploadPhoto(await preparePhoto(picked), setProgress, abort.signal);
      if (!abort.signal.aborted) await onChange(saved);
    } catch (cause) { if (!abort.signal.aborted) setError(err(cause)); }
    finally { if (!abort.signal.aborted) { setProgress(null); onBusy?.(false); } }
  });
  const remove = () => once(async () => {
    setError('');
    try { await onChange(null); } catch (cause) { setError(err(cause)); }
  });
  const library = photoSupported('library'), camera = Platform.OS !== 'web' && photoSupported('camera'); // a phone's browser offers the camera inside its own chooser
  const well = <View style={[styles.well, { height, backgroundColor: palette.muted }]}>
    {children}
    {!!photo && <MediaPhoto photo={photo} label={label} />}
    {library && !busy && <View style={[styles.pill, { flexDirection: row, backgroundColor: colors.inverse }]}>
      <Ionicons name={photo ? 'camera-reverse-outline' : 'camera-outline'} size={iconSize.md} color={colors.onInverse} />
      <Txt variant="label" style={{ color: colors.onInverse }}>{photo ? c.merchantChangePhoto : c.merchantAddPhoto}</Txt>
    </View>}
    {busy && <View accessibilityRole="progressbar" accessibilityLabel={c.merchantUploading} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }} style={[styles.track, { backgroundColor: palette.card, flexDirection: row }]}>
      <View style={{ width: `${Math.max(6, progress * 100)}%`, backgroundColor: colors.action, borderRadius: radius.pill }} />
    </View>}
  </View>;
  return <View style={{ marginBottom: space[4] }}>
    {library ? <Press onPress={() => { void take('library'); }} disabled={off} dim={false} accessibilityLabel={`${photo ? c.merchantChangePhoto : c.merchantAddPhoto}. ${label}`}>{well}</Press> : well}
    {(camera || !!photo) && <Row style={{ flexWrap: 'wrap', marginTop: space[1] }}>
      {camera && <Button size="sm" variant="ghost" icon="camera-outline" title={c.merchantTakePhoto} disabled={off} onPress={() => { void take('camera'); }} />}
      {!!photo && <Button size="sm" variant="ghost" icon="trash-outline" title={c.merchantRemovePhoto} disabled={off} onPress={() => { void remove(); }} />}
    </Row>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

const styles = StyleSheet.create({
  well: { borderRadius: radius.xl, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  pill: { position: 'absolute', bottom: space[3], alignSelf: 'center', minHeight: sizes.controlSm, paddingHorizontal: space[4], borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', gap: space[2] },
  track: { position: 'absolute', bottom: space[4], left: space[6], right: space[6], height: 8, borderRadius: radius.pill, overflow: 'hidden' },
});
