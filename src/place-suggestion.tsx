import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { api, apiSessionRevision, errorCode } from './api';
import { city, isolate, ltr, servedCity, type CityId, type Point } from './model';
import { placeFormProblems, placePhoneDigits, visibleText, type PlaceField } from './place-rules';
import PinSheet from './pin-sheet';
import { BaselinePin } from './scene-map';
import { Button, Card, Check, ErrorText, Field, Header, Screen, Txt, useCopy } from './ui';
import { radius, space } from './theme';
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
  // Fields that broke a rule (src/place-rules.ts, the server's own rules), each marked under itself until it is edited.
  const [problems, setProblems] = useState<PlaceField[]>([]);
  const edit = (field: PlaceField, set: (value: string) => void) => (value: string) => { set(value); setProblems(current => current.filter(item => item !== field)); };
  const problem = (field: PlaceField, message: string) => problems.includes(field) ? message : undefined;
  // The spot is the pin the customer sees on the map, never a silent guess: the map opens on the given point (or the town)
  // and the place is wherever they leave the pin. Its town follows the pin, so a pin and a town can never disagree.
  const [point, setPoint] = useState<Point | null>(draft.point);
  // The pin counts once the customer has moved the map and it has settled: the spot is theirs, not a carried-over one.
  const touched = useRef(false); // a ref: the map may keep the first callback it was given
  const [placed, setPlaced] = useState(false);
  const [picking, setPicking] = useState(false);
  const [existing, setExisting] = useState<{ id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string }[]>([]);
  const placeCity = point ? servedCity(point) : null;
  const start = draft.point ?? { latitude: city(draft.city).latitude, longitude: city(draft.city).longitude };
  const [previewCenter, setPreviewCenter] = useState<Point>(start);
  useEffect(() => {
    let active = true;
    const rev = apiSessionRevision();
    api<{ suggestions: typeof existing }>('/me/place-suggestions').then(result => {
      if (!active || rev !== apiSessionRevision()) return;
      setExisting(current => {
        // This initial list can resolve after a submission. Keep the newer receipt first and only fill older history.
        const received = new Set(current.map(item => item.id));
        return [...current, ...result.suggestions.filter(item => !received.has(item.id))];
      });
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function submit() {
    if (busy) return;
    setError('');
    if (!placed || !point || !placeCity) return setError(c.placeSuggestLocation);
    const broken = placeFormProblems({ nameAr, nameEn, phone, website, hours });
    setProblems(broken);
    if (broken.length) return;
    if (!consent) return setError(c.err_consent_required);
    setBusy(true);
    Keyboard.dismiss();
    try {
      const result = await api<{ suggestion?: { id: number; nameAr: string; nameEn: string; status: 'pending' | 'approved' | 'hidden'; reviewReason?: string } }>('/me/place-suggestions', { city: placeCity, latitude: point.latitude, longitude: point.longitude,
        // The text as the person sees it, as the server stores it: an invisible-only English name is simply no English name,
        // and localized phone digits leave the client as ASCII so rollback servers accept them too.
        nameAr: visibleText(nameAr), nameEn: visibleText(nameEn), phone: placePhoneDigits(visibleText(phone)), website: visibleText(website), hours: visibleText(hours), consent: true });
      const added = result.suggestion; // absent when someone else already proposed this place
      if (!added) { setError(c.placeSuggestPending); return; } // already proposed by someone else: it waits for review; the form keeps its text
      setExisting(current => [added, ...current.filter(item => item.id !== added.id)]);
      setNameAr(''); setNameEn(''); setPhone(''); setWebsite(''); setHours(''); setConsent(false);
    } catch (reason) {
      // Every field is filled by now, so the generic "fill in the required fields" would be false: say a value is not valid.
      setError(errorCode(reason) === 'invalid_input' ? c.err_invalid_setting : err(reason));
    }
    finally { setBusy(false); }
  }

  return <Screen footer={<Button title={c.placeSuggestSend} onPress={() => void submit()} loading={busy} disabled={busy || !consent || !placeCity || !placed}
    hint={!placed || !placeCity ? c.placeSuggestLocation : !consent ? c.placeSuggestConsent : undefined} />}>
    <Header title={c.placeSuggest} back />
    <ErrorText>{error}</ErrorText>
    {existing.length > 0 && <Card>
      {existing.slice(0, 5).map(item => <Txt key={item.id} variant="caption">{`${isolate(language === 'ar' ? item.nameAr : item.nameEn || item.nameAr)} · ${item.status === 'pending' ? c.placeSuggestPending : item.status === 'approved' ? c.placeSuggestApproved : c.placeSuggestHidden}${item.reviewReason ? ` · ${isolate(item.reviewReason)}` : ''}`}</Txt>)}
    </Card>}
    <View style={styles.map}>
      <BaselinePin center={previewCenter} height={220} onFail={() => { touched.current = false; setPlaced(false); }} onGesture={() => { touched.current = true; setPlaced(false); }} onChange={next => { setPoint(next); if (touched.current) setPlaced(true); }} />
    </View>
    <View style={styles.mapActions}>
      <Button title={c.setOnMap} icon="pin-outline" size="sm" variant="outline" onPress={() => { Keyboard.dismiss(); setPicking(true); }} />
    </View>
    <Txt variant="micro" style={{ marginBottom: 12 }}>{placed && point && placeCity
      ? `${isolate(city(placeCity)[language])} · ${ltr(`${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`)}` : c.placeSuggestLocation}</Txt>
    {picking && <PinSheet title={c.placeSuggest} hint={c.placeSuggestLocation} start={point ?? start} onClose={() => setPicking(false)}
      pointIssue={next => servedCity(next) ? undefined : c.err_invalid_city} onConfirm={next => { touched.current = true; setPoint(next); setPreviewCenter(next); setPlaced(true); setPicking(false); }} />}
    <Card>
      <Field label={c.placeSuggestArabic} value={nameAr} onChangeText={edit('nameAr', setNameAr)} maxLength={90} autoCorrect={false}
        error={problem('nameAr', visibleText(nameAr) ? c.err_invalid_setting : c.err_invalid_input)} />
      <Field label={c.placeSuggestEnglish} value={nameEn} onChangeText={edit('nameEn', setNameEn)} maxLength={90} autoCorrect={false} error={problem('nameEn', c.err_invalid_setting)} />
      <Field label={c.placeSuggestPhone} value={phone} onChangeText={edit('phone', setPhone)} maxLength={40} keyboardType="phone-pad" error={problem('phone', c.err_invalid_setting)} />
      <Field label={c.placeSuggestWebsite} value={website} onChangeText={edit('website', setWebsite)} maxLength={240} autoCorrect={false} error={problem('website', c.err_invalid_setting)} />
      <Field label={c.placeSuggestHours} value={hours} onChangeText={edit('hours', setHours)} maxLength={120} error={problem('hours', c.err_invalid_setting)} />
      <View style={[styles.consent, { borderTopColor: palette.line }]}>
        <Check checked={consent} onChange={setConsent} label={c.placeSuggestConsent} disabled={busy} />
      </View>
    </Card>
  </Screen>;
}

const useStyles = themedStyles(() => StyleSheet.create({
  map: { borderRadius: radius.lg, overflow: 'hidden', marginBottom: space[2] },
  mapActions: { marginBottom: space[2] },
  consent: { borderTopWidth: 1, marginTop: space[1], paddingTop: space[2] },
}));
