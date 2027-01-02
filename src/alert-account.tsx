import { useState } from 'react';
import { View } from 'react-native';
import { AdminActions, AdminLine } from './admin-layout';
import { api, useApi } from './api';
import { isolate, ltr } from './model';
import { useOnce } from './use-once';
import { Button, confirm, ErrorText, Field, haptic, Txt, useCopy } from './ui';

type AlertAccount = { source: string | null; accountId: number | null; name: string | null; phone: string | null;
  problem: 'not_set' | 'not_an_account' | 'missing' | 'administrator' | 'inactive' | 'no_notifications' | null };

function reviewedAlertAccount(data: AlertAccount | undefined) {
  return { expectedAccountId: data?.accountId, expectedSource: data?.source };
}

function canSaveAlertAccount(data: AlertAccount | undefined, phone: string) {
  return !!data && phone.trim().length >= 7;
}

/** Whose phone rings when someone reports danger. Administrators get no push, so this is an ordinary account the owner names. */
export function AlertAccountSettings() {
  const { c, err } = useCopy();
  const { data, error, setData, reload } = useApi<AlertAccount>('/admin/alert-account', 60_000);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | null>(null);
  const [failure, setFailure] = useState('');
  const [message, setMessage] = useState('');
  const once = useOnce();
  if (error === 'forbidden') return null; // the owner's choice only
  const run = (kind: 'save' | 'test' | 'clear', path: string, body: object, done: string) => once(async () => {
    setBusy(kind); setFailure(''); setMessage('');
    try {
      setData(await api<AlertAccount>(path, body));
      haptic.success();
      if (kind !== 'test') setPhone('');
      setMessage(done);
    } catch (e) { haptic.error(); setFailure(err(e)); void reload(); }
    finally { setBusy(null); }
  });
  return <AdminLine>
    <Txt variant="h2" header>{c.alertPhoneTitle}</Txt>
    {data?.phone && <Txt variant="label" selectable>{`${data.name ? `${isolate(data.name)} · ` : ''}${ltr(data.phone)}`}</Txt>}
    {data?.problem && <ErrorText>{c[`alertProblem_${data.problem}`]}</ErrorText>}
    <Field label={c.alertPhoneField} value={phone} onChangeText={value => { setPhone(value); setFailure(''); }} keyboardType="phone-pad" maxLength={20} disabled={!!busy} />
    <ErrorText>{failure || (error && err(error))}</ErrorText>
    {!!message && <View accessibilityLiveRegion="polite"><Txt variant="caption">{message}</Txt></View>}
    <AdminActions>
      <Button title={c.save} label={`${c.save}: ${c.alertPhoneTitle}`} size="sm" loading={busy === 'save'} disabled={!!busy || !canSaveAlertAccount(data, phone)}
        onPress={() => void run('save', '/admin/alert-account', { phone: phone.trim(), ...reviewedAlertAccount(data) }, c.saved)} />
      {data && !data.problem && <Button title={c.alertPhoneTest} size="sm" variant="outline" icon="notifications-outline" loading={busy === 'test'} disabled={!!busy}
        onPress={() => void run('test', '/admin/alert-account/test', {}, c.alertPhoneTested)} />}
      {data?.source === 'dashboard' && <Button title={c.alertPhoneRemove} label={`${c.alertPhoneRemove}: ${c.alertPhoneTitle}`} size="sm" variant="ghost" loading={busy === 'clear'} disabled={!!busy}
        onPress={() => confirm(c.alertPhoneRemoveConfirm, () => void run('clear', '/admin/alert-account',
          { phone: null, ...reviewedAlertAccount(data) }, c.saved), c.alertPhoneRemove, c.cancel)} />}
    </AdminActions>
  </AdminLine>;
}
