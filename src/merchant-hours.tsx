import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api } from './api';
import { hhmm, ltr, minuteFromText, type Merchant } from './model';
import { Button, Choices, ErrorText, Field, Row, Txt, useCopy } from './ui';
import { space } from './theme';

type Shift = { weekday: number; openMinute: number; closeMinute: number };
type Day = { closed: boolean; shifts: Shift[] };
const daysInOrder = (language: string) => Array.from({ length: 7 }, (_, weekday) =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar' : 'en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + weekday))));

const toDays = (hours: Merchant['hours']): Day[] => Array.from({ length: 7 }, (_, weekday) => ({
  closed: !hours.some(h => h.weekday === weekday),
  shifts: hours.filter(h => h.weekday === weekday).map(h => ({ weekday, openMinute: h.openMinute, closeMinute: h.closeMinute })),
}));

const overlaps = (days: Day[]) => {
  const intervals: [number, number][] = [];
  for (const day of days) for (const shift of day.shifts) {
    const start = shift.weekday * 1440 + shift.openMinute;
    if (shift.closeMinute > shift.openMinute) intervals.push([start, shift.weekday * 1440 + shift.closeMinute]);
    else intervals.push([start, (shift.weekday + 1) * 1440], [((shift.weekday + 1) % 7) * 1440, ((shift.weekday + 1) % 7) * 1440 + shift.closeMinute]);
  }
  return intervals.some(([start, end], i) => intervals.some(([otherStart, otherEnd], j) => i < j && start < otherEnd && otherStart < end));
};

export function MerchantHoursEditor({ merchant, onSaved }: { merchant: Merchant; onSaved: (saved: boolean) => void }) {
  const { c, err, language } = useCopy();
  const labels = useMemo(() => daysInOrder(language), [language]);
  const [days, setDays] = useState(() => toDays(merchant.hours));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const next = toDays(merchant.hours);
    void Promise.resolve().then(() => {
      setDays(next);
      setDrafts(Object.fromEntries(next.flatMap(day => day.shifts.flatMap((shift, index) => [
        [`${shift.weekday}-${index}-open`, hhmm(shift.openMinute)], [`${shift.weekday}-${index}-close`, hhmm(shift.closeMinute)],
      ]))));
    });
  }, [merchant.hours]);
  const clearDrafts = (weekdays: number[]) => setDrafts(current => {
    const next = { ...current };
    for (const weekday of weekdays) for (const key of Object.keys(next)) if (key.startsWith(`${weekday}-`)) delete next[key];
    return next;
  });
  const setDay = (weekday: number, next: Day) => setDays(current => current.map((day, index) => index === weekday ? next : day));
  const save = async () => {
    setError('');
    if (Object.values(drafts).some(value => {
      const minute = minuteFromText(value);
      return !/^\d{2}:\d{2}$/.test(value) || !Number.isFinite(minute) || minute < 0 || minute > 1440;
    })) { setError(c.merchantHoursBad); return; }
    if (days.every(day => day.closed)) { setError(c.merchantHoursBad); return; }
    if (days.some(day => day.shifts.some(shift => shift.openMinute === shift.closeMinute))) { setError(c.merchantHoursBad); return; }
    if (overlaps(days)) { setError(c.merchantOverlap); return; }
    setBusy(true);
    try {
      const hours = days.flatMap((day, weekday) => day.closed ? [] : day.shifts.map(shift => ({ weekday, openMinute: shift.openMinute, closeMinute: shift.closeMinute })));
      await api('/merchant/settings', { hours });
      onSaved(true);
    } catch (e) { setError(err(e)); }
    finally { setBusy(false); }
  };
  const copyToAll = (weekday: number) => {
    const source = days[weekday]!;
    setDays(days.map((_, index) => index === weekday ? source : { closed: source.closed, shifts: source.shifts.map(shift => ({ ...shift, weekday: index })) }));
    clearDrafts(Array.from({ length: 7 }, (_, index) => index));
  };
  return <View style={{ gap: space[2], paddingBottom: space[4] }}>
    {days.map((day, weekday) => <View key={weekday} style={{ gap: space[1] }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Txt variant="title">{labels[weekday]!}</Txt>
        <Button title={editing === weekday ? c.save : c.edit} variant="ghost" size="sm" onPress={() => setEditing(editing === weekday ? null : weekday)} />
      </Row>
      {(() => {
        const fullDay = day.shifts.length === 1 && day.shifts[0]!.openMinute === 0 && day.shifts[0]!.closeMinute === 1440;
        const openLabel = day.closed || fullDay ? ltr('08:00–22:00') : day.shifts.map(shift => `${hhmm(shift.openMinute)}–${hhmm(shift.closeMinute)}`).join(' · ');
        return <Choices label={labels[weekday]!} value={day.closed ? 'closed' : fullDay ? 'all' : 'open'}
         onChange={value => {
           if (value === 'closed') { setDay(weekday, { closed: true, shifts: [] }); clearDrafts([weekday]); setEditing(null); }
           else if (value === 'all') { setDay(weekday, { closed: false, shifts: [{ weekday, openMinute: 0, closeMinute: 1440 }] }); clearDrafts([weekday]); setEditing(weekday); }
           else {
             setEditing(weekday);
             if (!day.shifts.length || fullDay) { setDay(weekday, { closed: false, shifts: [{ weekday, openMinute: 8 * 60, closeMinute: 22 * 60 }] }); clearDrafts([weekday]); }
           }
         }}
         items={[{ key: 'closed', label: c.shopClosed }, { key: 'all', label: c.merchantHours24 }, { key: 'open', label: openLabel }]} />;
      })()}
      {!day.closed && editing === weekday && day.shifts.map((shift, index) => {
        const updateTime = (kind: 'open' | 'close', value: string) => {
          const key = `${weekday}-${index}-${kind}`;
          setDrafts(current => ({ ...current, [key]: value }));
          if (!/^\d{2}:\d{2}$/.test(value)) return;
          const minute = minuteFromText(value);
          if (Number.isFinite(minute) && minute <= 1440) setDay(weekday, { ...day, shifts: day.shifts.map((item, itemIndex) => itemIndex === index ? { ...item, [kind === 'open' ? 'openMinute' : 'closeMinute']: minute } : item) });
        };
        const commitTime = (kind: 'open' | 'close') => {
          const key = `${weekday}-${index}-${kind}`, minute = minuteFromText(drafts[key] ?? '');
          if (/^\d{2}:\d{2}$/.test(drafts[key] ?? '') && Number.isFinite(minute) && minute <= 1440) setDrafts(current => ({ ...current, [key]: hhmm(minute) }));
          else setDrafts(current => ({ ...current, [key]: hhmm(kind === 'open' ? shift.openMinute : shift.closeMinute) }));
        };
        return <Row key={`${weekday}-${index}`} gap={space[2]}>
          <View style={{ flex: 1 }}><Field label={c.merchantOpens} value={drafts[`${weekday}-${index}-open`] ?? hhmm(shift.openMinute)} keyboardType="number-pad" onChangeText={value => updateTime('open', value)} onBlur={() => commitTime('open')} /></View>
          <View style={{ flex: 1 }}><Field label={c.merchantCloses} value={drafts[`${weekday}-${index}-close`] ?? hhmm(shift.closeMinute)} keyboardType="number-pad" onChangeText={value => updateTime('close', value)} onBlur={() => commitTime('close')} /></View>
        </Row>; })}
      {!day.closed && editing === weekday && day.shifts.length < 2 && <Button title={c.merchantAddShift} variant="ghost" size="sm" onPress={() => { setDay(weekday, { ...day, shifts: [...day.shifts, { weekday, openMinute: 15 * 60, closeMinute: 18 * 60 }] }); clearDrafts([weekday]); }} />}
      {editing === weekday && <Button title={c.merchantCopyDays} variant="ghost" size="sm" onPress={() => copyToAll(weekday)} />}
      {!day.closed && day.shifts.some(shift => shift.closeMinute < shift.openMinute) && <Txt variant="caption">{c.merchantNextDay}</Txt>}
    </View>)}
    {overlaps(days) && <Txt variant="label">{c.merchantOverlap}</Txt>}
    <ErrorText>{error}</ErrorText>
    <Button title={c.merchantSaveHours} loading={busy} onPress={save} />
  </View>;
}
