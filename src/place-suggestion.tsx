import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { api } from './api';
import { city, isolate, type CityId, type Point } from './model';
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
  const [existing, setExisting] = useState<{ id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string }[]>([]);
  const title = language === 'ar' ? city(draft.city).ar : city(draft.city).en;
  useEffect(() => { api<{ suggestions: typeof existing }>('/me/place-suggestions').then(result => setExisting(result.suggestions)).catch(() => undefined); }, []);

  async function submit() {
    if (busy) return;
    setError('');
    if (!draft.point) return setError(c.placeSuggestLocation);
    if (!nameAr.trim()) return setError(c.err_invalid_input);
    if (!consent) return setError(c.err_consent_required);
    setBusy(true);
    Keyboard.dismiss();
    try {
      const result = await api<{ suggestion: { id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string } }>('/me/place-suggestions', { city: draft.city, latitude: draft.point.latitude, longitude: draft.point.longitude,
        nameAr: nameAr.trim(), nameEn: nameEn.trim(), phone: phone.trim(), website: website.trim(), hours: hours.trim(), consent: true });
      setExisting(current => [result.suggestion, ...current.filter(item => item.id !== result.suggestion.id)]);
      setNameAr(''); setNameEn(''); setPhone(''); setWebsite(''); setHours(''); setConsent(false);
    } catch (reason) { setError(err(reason)); }
    finally { setBusy(false); }
  }

  return <Screen footer={<Button title={c.placeSuggestSend} onPress={() => void submit()} loading={busy} disabled={busy || !consent || !draft.point} />}>
    <Header title={c.placeSuggest} back />
    <Txt variant="caption" style={{ marginBottom: 12 }}>{title}</Txt>
    <ErrorText>{error}</ErrorText>
    {existing.length > 0 && <Card>
      {existing.slice(0, 5).map(item => <Txt key={item.id} variant="caption">{`${isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)} · ${item.status === 'pending' ? c.placeSuggestPending : item.status === 'approved' ? c.placeSuggestApproved : c.placeSuggestHidden}${item.reviewReason ? ` · ${isolate(item.reviewReason)}` : ''}`}</Txt>)}
    </Card>}
    <Card>
      <Field label={c.placeSuggestArabic} value={nameAr} onChangeText={setNameAr} maxLength={90} autoCorrect={false} />
      <Field label={c.placeSuggestEnglish} value={nameEn} onChangeText={setNameEn} maxLength={90} autoCorrect={false} />
      <Field label={c.placeSuggestPhone} value={phone} onChangeText={setPhone} maxLength={40} keyboardType="phone-pad" />
      <Field label={c.placeSuggestWebsite} value={website} onChangeText={setWebsite} maxLength={240} autoCorrect={false} />
      <Field label={c.placeSuggestHours} value={hours} onChangeText={setHours} maxLength={120} />
      <View style={[styles.location, { borderTopColor: palette.line }]}>
        <Txt variant="micro">{draft.point ? isolate(`${draft.point.latitude.toFixed(5)}, ${draft.point.longitude.toFixed(5)}`) : c.placeSuggestLocation}</Txt>
      </View>
      <Check checked={consent} onChange={setConsent} label={c.placeSuggestConsent} disabled={busy} />
    </Card>
  </Screen>;
}

const useStyles = themedStyles(palette => StyleSheet.create({ location: { borderTopWidth: 1, marginTop: 4, paddingTop: 8 } }));
