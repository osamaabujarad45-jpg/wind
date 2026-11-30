import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { api } from './api';
import { city, isolate, servedCity, type CityId, type Point } from './model';
import { BaselinePin } from './scene-map';
import { Button, Card, Check, ErrorText, Field, Header, Screen, Txt, useCopy } from './ui';
import { themedStyles, useTheme } from './theme-context';

export type PlaceSuggestionDraft = { city: CityId; point: Point | null; nameAr?: string; nameEn?: string };

export function PlaceSuggestionForm({ draft }: { draft: PlaceSuggestionDraft }) {
  const { c, language, err } = useCopy();
  const { palette } = useTheme();
  const styles = useStyles();
  const [nameAr, setNameAr] = useState(draft.nameAr ?? '');
  const [nameEn, setNameEn] = useState(draft.nameEn ?? '');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [hours, setHours] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The spot is the pin the customer sees on the map, never a silent guess: the map opens on the given point (or the town)
  // and the place is wherever they leave the pin. Its town follows the pin, so a pin and a town can never disagree.
  const [point, setPoint] = useState<Point | null>(draft.point);
  // The pin counts once the customer has moved the map and it has settled: the spot is theirs, not a carried-over one.
  const touched = useRef(false); // a ref: the map may keep the first callback it was given
  const [placed, setPlaced] = useState(false);
  const [existing, setExisting] = useState<{ id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string }[]>([]);
  const placeCity = point ? servedCity(point) : null;
  const start = draft.point ?? { latitude: city(draft.city).latitude, longitude: city(draft.city).longitude };
  useEffect(() => { api<{ suggestions: typeof existing }>('/me/place-suggestions').then(result => setExisting(result.suggestions)).catch(() => undefined); }, []);

  async function submit() {
    if (busy) return;
    setError('');
    if (!placed || !point || !placeCity) return setError(c.placeSuggestLocation);
    if (!nameAr.trim()) return setError(c.err_invalid_input);
    if (!consent) return setError(c.err_consent_required);
    setBusy(true);
    Keyboard.dismiss();
    try {
      const result = await api<{ suggestion?: { id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string } }>('/me/place-suggestions', { city: placeCity, latitude: point.latitude, longitude: point.longitude,
        nameAr: nameAr.trim(), nameEn: nameEn.trim(), phone: phone.trim(), website: website.trim(), hours: hours.trim(), consent: true });
      const added = result.suggestion; // absent when someone else already proposed this place
      if (!added) { setError(c.placeSuggestPending); return; } // already proposed by someone else: it waits for review; the form keeps its text
      setExisting(current => [added, ...current.filter(item => item.id !== added.id)]);
      setNameAr(''); setNameEn(''); setPhone(''); setWebsite(''); setHours(''); setConsent(false);
    } catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }

  return <Screen footer={<Button title={c.placeSuggestSend} onPress={() => void submit()} loading={busy} disabled={busy || !consent || !placeCity || !placed} />}>
    <Header title={c.placeSuggest} back />
    <ErrorText>{error}</ErrorText>
    {existing.length > 0 && <Card>
      {existing.slice(0, 5).map(item => <Txt key={item.id} variant="caption">{`${isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)} · ${item.status === 'pending' ? c.placeSuggestPending : item.status === 'approved' ? c.placeSuggestApproved : c.placeSuggestHidden}${item.reviewReason ? ` · ${isolate(item.reviewReason)}` : ''}`}</Txt>)}
    </Card>}
    <View style={styles.map}>
      <BaselinePin center={start} height={220} onFail={() => { touched.current = false; setPlaced(false); }} onGesture={() => { touched.current = true; setPlaced(false); }} onChange={next => { setPoint(next); if (touched.current) setPlaced(true); }} />
    </View>
    <Txt variant="micro" style={{ marginBottom: 12 }}>{placed && point && placeCity ? isolate(`${city(placeCity)[language]} · ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`) : c.placeSuggestLocation}</Txt>
    <Card>
      <Field label={c.placeSuggestArabic} value={nameAr} onChangeText={setNameAr} maxLength={90} autoCorrect={false} />
      <Field label={c.placeSuggestEnglish} value={nameEn} onChangeText={setNameEn} maxLength={90} autoCorrect={false} />
      <Field label={c.placeSuggestPhone} value={phone} onChangeText={setPhone} maxLength={40} keyboardType="phone-pad" />
      <Field label={c.placeSuggestWebsite} value={website} onChangeText={setWebsite} maxLength={240} autoCorrect={false} />
      <Field label={c.placeSuggestHours} value={hours} onChangeText={setHours} maxLength={120} />
      <View style={[styles.consent, { borderTopColor: palette.line }]}>
        <Check checked={consent} onChange={setConsent} label={c.placeSuggestConsent} disabled={busy} />
      </View>
    </Card>
  </Screen>;
}

const useStyles = themedStyles(() => StyleSheet.create({
  map: { borderRadius: 16, overflow: 'hidden', marginBottom: 6 },
  consent: { borderTopWidth: 1, marginTop: 4, paddingTop: 8 },
}));
