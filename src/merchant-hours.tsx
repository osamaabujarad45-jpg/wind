import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { api, errorCode } from './api';
import { dayMode, invalid, readDay, readWeek, shiftMinute, toDays, type Day, type Draft } from './merchant-hours-draft';
import { hhmm, ltr, type Merchant } from './model';
import { Button, Choices, confirm, ErrorText, Field, Press, Row, Txt, useCopy } from './ui';
import { sizes, space } from './theme';
import { weekKey } from './merchant-schedule';
import { wrapAbove } from './text-scale';
import { useTextScale } from './use-text-scale';
import { useOnce } from './use-once';

const daysInOrder = (language: string) => Array.from({ length: 7 }, (_, weekday) =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar' : 'en', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + weekday))));

function ShiftField({ edge, value, busy, change }: {
  edge: keyof Draft; value: string; busy: boolean; change: (text: string) => void;
}) {
  const { c } = useCopy();
  const [touched, setTouched] = useState(false);
  const minute = shiftMinute(value, edge);
  const blur = () => {
    setTouched(true);
    if (Number.isFinite(minute)) change(hhmm(minute));
  };
  return <Field label={edge === 'open' ? c.merchantOpens : c.merchantCloses} value={value} disabled={busy}
    keyboardType="number-pad" onChangeText={change} onBlur={blur}
    error={touched && !Number.isFinite(minute) ? c.merchantTimeInvalid : undefined} />;
}

function ShiftFields({ value, busy, change }: {
  value: Draft; busy: boolean; change: (edge: keyof Draft, text: string) => void;
}) {
  const large = useTextScale() > wrapAbove;
  return <Row gap={space[2]} style={{ alignItems: 'stretch', ...(large && { flexDirection: 'column' }) }}>
    {(['open', 'close'] as const).map(edge => <View key={edge} style={large ? undefined : { flex: 1 }}>
      <ShiftField edge={edge} value={value[edge]} busy={busy} change={text => change(edge, text)} />
    </View>)}
  </Row>;
}

function preset(value: 'closed' | 'open' | 'all'): Day {
  if (value === 'closed') return [];
  return value === 'all' ? [{ open: '00:00', close: '24:00' }] : [{ open: '08:00', close: '22:00' }];
}

type DayControlsProps = {
  day: Day; name: string; choice: ReturnType<typeof dayMode>; busy: boolean; bad: boolean; label: string;
  update: (day: Day) => void; copy: () => void;
};

function DayControls({ day, name, choice, busy, bad, label, update, copy }: DayControlsProps) {
  const { c } = useCopy();
  return <>
    <Choices label={name} value={choice} columns={2} disabled={busy} onChange={value => { if (value !== choice) update(preset(value)); }}
      items={[{ key: 'closed', label: c.shopClosed }, { key: 'all', label: c.merchantHours24 },
        { key: 'open', label: choice === 'open' ? label : ltr('08:00–22:00') }]} />
    {day.map((shift, index) => <ShiftFields key={index} value={shift} busy={busy}
      change={(edge, text) => update(day.map((s, i) => i === index ? { ...s, [edge]: text } : s))} />)}
    {day.length === 1 && <Button title={c.merchantAddShift} variant="ghost" size="sm" disabled={busy}
      onPress={() => update([...day, { open: '15:00', close: '18:00' }])} />}
    {day.length === 2 && <Button title={c.merchantRemoveShift} variant="ghost" size="sm" disabled={busy}
      onPress={() => update(day.slice(0, 1))} />}
    {!!day.length && <Button title={c.merchantCopyDays} variant="ghost" size="sm" disabled={busy || bad}
      hint={c.merchantHoursBad} onPress={copy} />}
  </>;
}

function DayHours({ day, weekday, name, editing, busy, toggle, update, copy }: {
  day: Day; weekday: number; name: string; editing: boolean; busy: boolean;
  toggle: () => void; update: (day: Day) => void; copy: () => void;
}) {
  const { c } = useCopy();
  const shifts = readDay(day, weekday);
  const choice = dayMode(shifts);
  const bad = shifts.some(invalid);
  const label = bad ? c.merchantTimeInvalid : shifts.map(s => ltr(hhmm(s.openMinute) + '–' + hhmm(s.closeMinute))).join(' · ');
  const summary = choice === 'closed' ? c.shopClosed : choice === 'all' ? c.merchantHours24 : label;
  const action = editing ? c.hide : c.edit;
  return <View style={{ gap: space[1] }}>
    <Press accessibilityLabel={[action, name, summary].join(' · ')} accessibilityState={{ expanded: editing }}
      style={{ minHeight: sizes.row, justifyContent: 'center' }} disabled={busy} onPress={toggle}>
      <Row>
        <View style={{ flex: 1 }}>
          <Txt variant="title">{name}</Txt>
          {!editing && <Txt variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{summary}</Txt>}
        </View>
        <Txt variant="label">{action}</Txt>
      </Row>
    </Press>
    {editing && <DayControls day={day} name={name} choice={choice} busy={busy} bad={bad} label={label} update={update} copy={copy} />}
    {!bad && shifts.some(s => s.closeMinute < s.openMinute) && <Txt variant="caption">{c.merchantNextDay}</Txt>}
  </View>;
}

export function WeekFields({ days, busy, update }: { days: Day[]; busy: boolean; update: (next: Day[]) => void }) {
  const { c, language } = useCopy();
  const labels = useMemo(() => daysInOrder(language), [language]);
  const [editing, edit] = useState<number | null>(null);
  return <>
    {days.map((day, weekday) => <DayHours key={weekday} day={day} weekday={weekday} name={labels[weekday]!}
      editing={editing === weekday} busy={busy} toggle={() => edit(editing === weekday ? null : weekday)}
      update={next => update(days.map((d, i) => i === weekday ? next : d))}
      copy={() => confirm(c.merchantCopyConfirm, () => update(days.map(() => day)), c.merchantCopyDays, c.cancel)} />)}
  </>;
}

type WeekDraft = { original: Merchant['hours']; days: Day[] };

function useWeekDraft(merchant: Merchant) {
  const { c } = useCopy();
  const [draft, setDraft] = useState<WeekDraft>();
  const days = draft?.days ?? toDays(merchant.hours);
  const original = draft?.original ?? merchant.hours;
  const changed = weekKey(original) !== weekKey(merchant.hours);
  const { hours, issue } = readWeek(days);
  const reason = issue === 'merchantOverlap' ? c.merchantOverlap : issue && c.merchantHoursBad;
  return { days, original, changed, hours, reason, setDraft };
}

export function MerchantHoursEditor({ merchant, onSaved }: { merchant: Merchant; onSaved: (saved?: Merchant) => void }) {
  const { c, err } = useCopy();
  const { days, original, changed, hours, reason, setDraft } = useWeekDraft(merchant);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const once = useOnce();
  const update = (next: Day[]) => {
    setError('');
    setDraft({ original, days: next });
  };
  const replace = () => confirm(c.merchantReplaceHours, () => {
    setError('');
    setDraft(undefined);
  }, c.merchantLoadChanges, c.cancel);
  const save = () => once(async () => {
    if (reason || changed) return;
    setError('');
    setBusy(true);
    try {
      const result = await api<{ merchant: Merchant }>('/merchant/settings', { hours, expectedHours: original });
      onSaved(result.merchant);
      setDraft(undefined);
    } catch (e) {
      if (errorCode(e) === 'shop_hours_changed') {
        onSaved();
      }
      setError(err(e));
    } finally { setBusy(false); }
  });
  return <View style={{ gap: space[2], paddingBottom: space[4] }}>
    <WeekFields days={days} busy={busy} update={update} />
    <ErrorText>{error || reason}</ErrorText>
    {changed ? <Button title={c.merchantLoadChanges} onPress={replace} loading={busy} />
      : <Button title={c.merchantSaveHours} disabled={!!reason} hint={reason} loading={busy} onPress={save} />}
  </View>;
}
