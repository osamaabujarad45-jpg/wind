import { useEffect, useState } from 'react';
import { AccessibilityInfo, BackHandler, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { api, useApi } from '../api';
import { city, isolate, isServiceStop, servedCity, type Places, type Point, type SavedPlace, aloud } from '../model';
import PinSheet from '../pin-sheet';
import { useSession } from '../session';
import { Button, Choices, confirm, Empty, ErrorText, Field, fill, haptic, Header, ListGroup, ListRow, Loading, Screen, Txt, useCopy } from '../ui';
import { SkeletonList } from '../wind-kit';
import { space } from '../theme';
import { pickupLocation, rememberedHere } from '../pickup-location';

type Draft = { label: SavedPlace['label']; note: string; point?: Point };

const placeIcon = (label: SavedPlace['label']) => label === 'home' ? 'home-outline' : label === 'work' ? 'briefcase-outline' : 'star-outline';

export default function SavedPlaces() {
  const { me } = useSession();
  const { c, err, language } = useCopy();
  const { add } = useLocalSearchParams<{ add?: string }>();
  const addLabel = add === 'home' || add === 'work' || add === 'other' ? add : null;
  const { data, error, reload, setData } = useApi<Places>(me?.user.role === 'customer' ? '/me/places' : null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pinFor, setPinFor] = useState<{ start: Point } | null>(null);
  const [pointChanged, setPointChanged] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [failure, setFailure] = useState('');
  const [addStarted, setAddStarted] = useState(false);
  const editing = editingId === null ? undefined : data?.saved.find(place => place.id === editingId);
  useEffect(() => {
    if (!data || !addLabel || addStarted) return;
    const remembered = me ? rememberedHere(me.user.id) : null;
    const start = remembered?.point ?? city('ramallah');
    const timer = setTimeout(() => {
      setDraft({ label: addLabel, note: '', point: start });
      setAddStarted(true);
      setPinFor({ start });
    }, 0);
    return () => clearTimeout(timer);
  }, [data, addLabel, addStarted, me]);
  useEffect(() => {
    if (addLabel) return;
    const timer = setTimeout(() => setAddStarted(false), 0);
    return () => clearTimeout(timer);
  }, [addLabel]);
  const detailFor = (place: SavedPlace) => {
    const town = city(place.city)[language];
    const location = place.label === 'other' ? town : `${town} · ${place.note}`;
    if (!isServiceStop(place.city, place.point)) return [!place.pinSaved && c.placeNoPin, c.placeOutsideArea].filter(Boolean).join(' · ');
    return `${!place.pinSaved ? `${c.placeNoPin} · ` : ''}${location}`;
  };

  const open = (place: SavedPlace) => {
    setEditingId(place.id);
    setDraft({ label: place.label, note: place.note, point: place.point });
    setPointChanged(false);
    setFailure('');
  };
  const close = () => {
    if (busy) return;
    setEditingId(null);
    setDraft(null);
    setPointChanged(false);
    setFailure('');
    router.setParams({ add: undefined });
    if (!addLabel) setAddStarted(false);
  };
  async function save() {
    if ((!editing && !addLabel) || !draft || busy || !draft.note.trim()) return;
    const issue = addLabel ? pinIssue(draft.point ?? city('ramallah')) : undefined;
    if (issue) { setFailure(issue); return; }
    setBusy('save'); setFailure('');
    try {
      const next = editing ? await api<Places>(`/me/places/${editing.id}`, {
        label: draft.label, note: draft.note.trim(), ...(pointChanged && { point: draft.point ?? null }),
      }, 'PATCH') : await api<Places>('/me/places', {
        label: draft.label, city: servedCity(draft.point ?? city('ramallah')) ?? 'ramallah', note: draft.note.trim(), point: draft.point,
      });
      setData(next);
      setEditingId(null); setDraft(null); setPointChanged(false); router.setParams({ add: undefined }); if (!addLabel) setAddStarted(false); setPinFor(null);
      haptic.success();
      AccessibilityInfo.announceForAccessibility(aloud(c.placeSaved));
    } catch (cause) {
      haptic.error();
      setFailure(err(cause));
    } finally { setBusy(null); }
  }
  function requestSave() {
    if ((!editing && !addLabel) || !draft || busy || !draft.note.trim()) return;
    const { label } = draft;
    // The server keeps one Home and one Work: replacing one removes the old saved row.
    if (label !== 'other' && data?.saved.some(place => place.id !== editing?.id && place.label === label)) {
      confirm(fill(c.savedPlaceReplaceConfirm, { label: c[`place_${label}`] }), () => { void save(); }, c.savedPlaceReplace, c.cancel);
    } else void save();
  }
  const pinIssue = (point: Point) => {
    return editing
      ? (isServiceStop(editing.city, point) ? undefined : fill(c.savedPlacePinInsideCity, { city: city(editing.city)[language] }))
      : (servedCity(point) ? undefined : c.placeOutsideArea);
  };
  async function remove(place: SavedPlace) {
    if (busy) return;
    setBusy('delete'); setFailure('');
    try {
      const next = await api<Places>(`/me/places/${place.id}`, undefined, 'DELETE');
      setData(next);
      setEditingId(null); setDraft(null); setPointChanged(false);
      haptic.success();
      AccessibilityInfo.announceForAccessibility(aloud(c.placeDeleted));
    } catch (cause) {
      haptic.error();
      setFailure(err(cause));
    } finally { setBusy(null); }
  }

  // Android Back inside an edit draft returns to the saved-places list instead of popping the screen and discarding the edits
  // unseen. While the pin sheet is open it owns Back; while a save/delete runs the draft stays put.
  useEffect(() => {
    if (editingId === null && !addLabel) return;
    const onBack = () => {
      if (pinFor) return false; // the modal's own Back handler closes the pin sheet and keeps the draft
      if (busy) return true; // keep the draft under an in-flight action
      setEditingId(null); setDraft(null); setPointChanged(false); setFailure(''); router.setParams({ add: undefined }); if (!addLabel) setAddStarted(false); setPinFor(null);
      return true;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => subscription.remove();
  }, [editingId, pinFor, busy, addLabel]);

  if (me && me.user.role !== 'customer') return <Redirect href="/" />;
  return <Screen onRefresh={reload}>
    <Header title={c.savedPlaces} back />
    <ErrorText>{failure || (data && error && err(error))}</ErrorText>
    {!data ? (error ? <Loading failed onRetry={reload} error={error} /> : <SkeletonList rows={4} />) : (editing || addLabel) && draft ? <>
      <Txt variant="h2" style={{ marginBottom: space[3] }}>{editing ? (editing.label === 'other' ? isolate(editing.note) : c[`place_${editing.label}`]) : c[`place_${draft.label}`]}</Txt>
      <Choices label={c.savedPlaces} value={draft.label} disabled={!!busy}
        items={(['home', 'work', 'other'] as const).map(label => ({ key: label, label: c[`place_${label}`] }))}
        onChange={label => setDraft(current => current && { ...current, label })} />
      <Field label={c.placeNote} value={draft.note} onChangeText={note => setDraft(current => current && { ...current, note })}
        placeholder={c.landmarkHint} multiline maxLength={200} disabled={!!busy} />
      <View style={{ gap: space[2] }}>
        <Button title={c.setOnMap} icon="location-outline" variant="outline" disabled={!!busy}
          onPress={() => setPinFor({ start: draft.point ?? (editing ? city(editing.city) : city('ramallah')) })} />
        <Button title={c.save} icon="checkmark-outline" loading={busy === 'save'} disabled={!!busy || !draft.note.trim()} onPress={requestSave} />
        <Button title={c.cancel} variant="ghost" disabled={!!busy} onPress={close} />
        {editing && <Button title={c.forgetPlace} variant="danger" disabled={!!busy}
          onPress={() => confirm(c.forgetPlaceConfirm, () => { void remove(editing); }, c.forgetPlace, c.no)} />}
      </View>
    </> : data.saved.length ? <ListGroup>
      {data.saved.map(place => <ListRow key={place.id} icon={placeIcon(place.label)}
        label={place.label === 'other' ? isolate(place.note) : c[`place_${place.label}`]}
        value={isolate(detailFor(place))} below multiline onPress={() => open(place)} />)}
    </ListGroup> : <Empty icon="bookmark-outline" title={c.noSavedPlaces}
      action={<Button title={c.bookAction} onPress={() => router.replace('/book')} />} />}
    {pinFor && (editing || addLabel) && <PinSheet title={c.setOnMap} start={pinFor.start} autoLocate={false}
      onLocate={(signal, canRequest) => pickupLocation(signal, canRequest).then(fix => fix.point)} onClose={() => setPinFor(null)}
      pointIssue={pinIssue}
      onConfirm={point => {
        const issue = pinIssue(point);
        if (issue) { setFailure(issue); return; }
        setPinFor(null); setDraft(current => current && { ...current, point }); setPointChanged(true);
      }} />}
  </Screen>;
}
