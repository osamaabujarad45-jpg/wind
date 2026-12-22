import { useRef, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import { API_URL } from './api';
import { apiSessionCredential } from './api-client';
import { ApiError } from './api';
import type { ArtName } from './art';
import { Art } from './art';
import { Button, ErrorText, useCopy } from './ui';
import { radius, space } from './theme';

const absolute = (value?: string) => value ? (value.startsWith('http') ? value : `${API_URL}${value.startsWith('/') ? value : `/media/${value}`}`) : undefined;

export function Photo({ uri, alt, art = 'store', size = 88 }: { uri?: string; alt?: string; art?: ArtName; size?: number }) {
  const { palette } = useTheme();
  return <View style={{ width: size, height: size, borderRadius: radius.md, overflow: 'hidden', backgroundColor: palette.muted, alignItems: 'center', justifyContent: 'center' }}>
    {absolute(uri) ? <Image source={{ uri: absolute(uri) }} resizeMode="cover" accessibilityLabel={alt} style={{ width: size, height: size }} /> : <Art name={art} size={Math.round(size * 0.68)} />}
  </View>;
}

async function upload(bytes: Blob, contentType: string) {
  const token = apiSessionCredential();
  const response = await fetch(`${API_URL}/api/merchant/photos`, { method: 'POST', body: bytes,
    headers: { 'Content-Type': contentType, 'X-Wind-Client': '10119', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!response.ok) throw new ApiError((await response.json().catch(() => ({ error: 'upload_failed' }))).error ?? 'upload_failed', response.status);
  return response.json() as Promise<{ id: string; url: string }>;
}

export function PhotoInput({ value, onChange, disabled = false, label }: { value?: string | null; onChange: (value: string | null) => void; disabled?: boolean; label?: string }) {
  const { c, err } = useCopy(); const input = useRef<HTMLInputElement | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const choose = async () => {
    setError(''); setBusy(true);
    try {
      if (Platform.OS === 'web') input.current?.click();
      else {
        const picker = require('expo-image-picker') as { launchImageLibraryAsync: (options: object) => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }> };
        const result = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.8 });
        if (result.canceled || !result.assets?.[0]) return;
        const response = await fetch(result.assets[0].uri); const uploaded = await upload(await response.blob(), 'image/jpeg'); onChange(`${uploaded.id}.${uploaded.url.endsWith('.webp') ? 'webp' : 'jpg'}`);
      }
    } catch (cause) { setError(err(cause)); } finally { setBusy(false); }
  };
  const picked = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return; setBusy(true); setError('');
    try { const uploaded = await upload(file, file.type); onChange(`${uploaded.id}.${uploaded.url.endsWith('.webp') ? 'webp' : 'jpg'}`); } catch (cause) { setError(err(cause)); } finally { setBusy(false); event.target.value = ''; }
  };
  return <View style={{ gap: space[2] }}>
    <Photo uri={value ?? undefined} alt={label} size={128} />
    {Platform.OS === 'web' && <input ref={input} type="file" accept="image/jpeg,image/webp" onChange={picked} style={{ display: 'none' }} />}
    <Button title={value ? c.edit : c.merchantAddPhoto} onPress={() => { void choose(); }} disabled={disabled || busy} loading={busy} />
    {!!value && <Button title={c.remove} variant="ghost" onPress={() => onChange(null)} disabled={disabled || busy} />}
    {!!error && <ErrorText>{error}</ErrorText>}
  </View>;
}
