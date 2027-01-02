// Edit profile: display name (POST /api/me). The phone card proves control with a code and changes the number only with the current password.
import { cloneElement, useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, apiSessionRevision } from '../api';
import { announce } from '../announcements';
import { ltr, normalizeEmail } from '../model';
import { useEntraReauth, useFormat } from '../parts';
import { signInWithEntra } from '../entra-auth';
import { PhoneCard, type ContactAction, type ContactLayout } from '../phone-card';
import { codeInput } from '../phone/flow';
import { useSession, type Me } from '../session';
import { Avatar, Button, ErrorText, Field, FilterChips, fill, haptic, Header, Row, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';
import { face, radius, space } from '../theme';

export default function Profile() {
  const { palette, shadow } = useTheme();
  const { me, refresh } = useSession();
  const { c, err } = useCopy();
  const { date } = useFormat();
  const [typedName, setTypedName] = useState<{ id?: number; name: string } | null>(null); // typed for one account only
  const name = typedName && typedName.id === me?.user.id ? typedName.name : me?.user.name ?? '';
  const setName = (next: string) => setTypedName({ id: me?.user.id, name: next });
  const [busy, setBusy] = useState(false);
  const [savingOffer, setSavingOffer] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  if (!me) return null;
  const { user } = me;
  const showVehicle = me.accountProfile ? me.accountProfile.mode === 'captain' : user.role === 'driver';
  const profileBits = [user.role !== 'customer' && c[user.role], showVehicle && user.vehicle && c[user.vehicle]].filter(Boolean);
  const changed = name.trim() !== user.name && name.trim().length > 0;

  async function save() {
    if (busy || !changed) return;
    setBusy(true);
    setError('');
    try {
      await api<Me>('/me', { name: name.trim() });
      await refresh();
      haptic.success();
      setSaved(true);
      announce(c.nameSaved); // the confirmation is drawn under the field; a screen reader hears it too
    } catch (e) {
      haptic.error();
      setError(err(e));
    }
    setBusy(false);
  }

  async function saveOffer(seconds: '20' | '30' | '40') {
    if (savingOffer || Number(seconds) === me?.rideOfferSeconds) return;
    setSavingOffer(true);
    setError('');
    try {
      await api('/driver/ride-offer-settings', { seconds: Number(seconds) });
      await refresh();
      haptic.success();
    } catch (e) {
      haptic.error();
      setError(err(e));
    } finally { setSavingOffer(false); }
  }

  const section = [{ backgroundColor: palette.card, borderRadius: radius.lg, padding: space[4], marginBottom: space[3] }, shadow];
  return <PhoneCard key={user.id} layout={(phoneContent, phoneAction, phoneEditing) =>
    <EmailCard key={user.id} layout={(emailContent, emailAction, emailEditing) => {
      const saveName = <Button title={c.save} icon="checkmark-outline" onPress={save} loading={busy} />;
      const primary = (phoneEditing && phoneAction) || (emailEditing && emailAction)
        || (changed && saveName) || phoneAction || emailAction;
      const inline = (action?: ContactAction) => action && (action === primary ? action : cloneElement(action, { variant: 'outline' }));
      return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Screen>
            <Header title={c.profile} back />
            <Row gap={space[3]} style={{ alignItems: 'flex-end', marginBottom: space[2] }}>
              <View style={{ marginBottom: space[3] }}><Avatar name={name.trim() || user.name} size={50} /></View>
              <View style={{ flex: 1 }}>
                <Field label={c.name} value={name} onChangeText={next => { setName(next); setSaved(false); }} placeholder={c.nameHint} autoComplete="name" disabled={busy}
                  onSubmitEditing={changed ? save : undefined} />
              </View>
            </Row>
            {profileBits.length > 0 && <Txt variant="caption" style={{ marginBottom: space[3] }}>
              {profileBits.join(' · ')}
            </Txt>}
            <ErrorText>{error}</ErrorText>
            {saved && !changed && <Txt variant="caption" style={{ color: palette.olive, fontFamily: face.semibold, marginBottom: space[3] }}>{c.nameSaved}</Txt>}
            {changed && <View style={{ marginBottom: space[4] }}>{inline(saveName)}</View>}
            <View style={section}>{phoneContent(inline(phoneAction))}</View>
            <View style={section}>{emailContent(inline(emailAction))}</View>
            {me.rideOfferSeconds !== undefined && <View style={section}>
              <Txt variant="title" header>{c.dispatchOfferSettings}</Txt>
              <FilterChips label={c.dispatchOfferSettings} disabled={savingOffer}
                items={(['20', '30', '40'] as const).map(key => ({ key, label: fill(c.dispatchOfferSeconds, { n: key }) }))}
                value={String(me.rideOfferSeconds) as '20' | '30' | '40'} onChange={seconds => { void saveOffer(seconds); }} />
            </View>}
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', paddingHorizontal: space[4], paddingVertical: space[2] }}>
              <Txt variant="caption">{c.memberSince}</Txt>
              <Txt variant="caption">{date(user.createdAt)}</Txt>
            </Row>
          </Screen>
        </KeyboardAvoidingView>;
    }} />
  } />;
}

function EmailCard({ layout }: { layout: ContactLayout }) {
  const { palette } = useTheme();
  const { me, refresh, language } = useSession();
  const { c, err } = useCopy();
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [current, setCurrent] = useState('');
  const [action, setAction] = useState<'send' | 'confirm' | 'change' | null>(null);
  const [changing, setChanging] = useState<string | null>(null); // a new address being typed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const entra = useEntraReauth('/me/email/challenge', action !== null);
  if (!me) return null;
  const { email, emailVerifiedAt } = me.user;
  const linkMode = !!me.capabilities?.emailVerificationLink;
  const codeMode = !!me.capabilities?.emailVerification;
  const nextEmail = normalizeEmail(changing);

  async function submit(microsoft = false) {
    if (busy || !action) return;
    setBusy(true); setError('');
    const revision = apiSessionRevision();
    try {
      const proof = microsoft && entra.request ? await signInWithEntra(entra.request) : { current };
      if (!proof || revision !== apiSessionRevision()) return;
      if (action === 'send') {
        if (linkMode) await api('/me/email/link', { ...proof, lang: language });
        else await api('/me/email/code', proof);
        setSent(true); setCode('');
      } else if (action === 'confirm') {
        if (linkMode) await api('/me/email/link/confirm', { ...proof, mailboxProof: code.trim() });
        else await api('/me/email/verify', { ...proof, code });
        await refresh();
      } else if (nextEmail && nextEmail !== email) {
        await api('/me/email', { ...proof, email: nextEmail });
        await refresh();
        setChanging(null); setSent(false); setCode('');
      }
      setAction(null); setCurrent('');
      haptic.success();
    } catch (e) {
      haptic.error();
      setError(err(e));
    } finally {
      setBusy(false);
      if (microsoft) entra.retry();
    }
  }
  const choose = (next: typeof action) => { setAction(next); setCurrent(''); setError(''); };
  const canVerify = !!email && !emailVerifiedAt && changing === null && !action && (codeMode || linkMode);
  const codeConfirm = <Button title={c.emailConfirm} icon="checkmark-outline" onPress={() => choose('confirm')}
    disabled={code.length !== 6} reason={c.code_six_digits} />;
  const linkConfirm = <Button title={c.emailConfirm} icon="checkmark-outline" onPress={() => choose('confirm')}
    disabled={!/^[A-Za-z0-9_-]{32}$/.test(code)} reason={c.emailLinkProof} />;
  const codeRequest = <Button title={sent ? c.emailResend : c.emailSendCode} icon="mail-outline"
    onPress={() => choose('send')} disabled={busy} reason={c.wait_busy} />;
  const linkRequest = <Button title={sent ? c.emailResendLink : c.emailSendLink} icon="mail-outline" onPress={() => choose('send')} />;
  const requestFirst = canVerify && !sent && !code;
  let primary: ContactAction | undefined;
  if (action) primary = <Button title={c.continue} onPress={() => submit()} loading={busy} disabled={!current} reason={c.phone_reason_password} />;
  else if (changing !== null) primary = <Button title={c.emailChangeSave} icon="checkmark-outline" onPress={() => choose('change')}
    disabled={!nextEmail || nextEmail === email} reason={err(nextEmail === email && nextEmail ? 'email_unchanged' : 'invalid_email')} />;
  else if (canVerify) primary = requestFirst ? linkMode ? linkRequest : codeRequest : linkMode ? linkConfirm : codeConfirm;

  return layout(inlineAction => <View>
    <Txt variant="label" header>{c.email}</Txt>
    <Row gap={10} style={{ minHeight: 44, flexWrap: 'wrap' }}>
      {/* One unit, so the icon never sits alone. minWidth 0: on the web a flex text will not shrink below an unbreakable
          address, which pushed the badge past the field edge. The row wraps, so the badge moves down before the address
          splits mid-word; only an address wider than the field wraps. */}
      <Row gap={10} style={{ flex: 1, minWidth: 180 }}>
        <Ionicons name={emailVerifiedAt ? 'checkmark-circle' : 'mail-outline'} size={16} color={emailVerifiedAt ? palette.olive : palette.secondary} />
        <Txt variant="title" selectable={!!email} style={{ flexShrink: 1, minWidth: 0 }}>{email ? ltr(email) : c.emailNotAdded}</Txt>
      </Row>
      {!!email && <Txt variant="caption" style={{ color: emailVerifiedAt ? palette.olive : palette.warn }}>{emailVerifiedAt ? c.verified : c.unverified}</Txt>}
    </Row>
    {canVerify && codeMode && <View style={{ marginTop: 12 }}>
      <Txt variant="caption" style={{ marginBottom: 10 }}>{fill(sent ? c.emailCodeSent : c.emailVerifyBody, { email })}</Txt>
      <Field label={c.emailCodeLabel} value={code} onChangeText={next => setCode(codeInput(next))} keyboardType="number-pad"
        autoComplete="one-time-code" maxLength={6} disabled={busy} onSubmitEditing={code.length === 6 ? () => choose('confirm') : undefined} />
      {linkMode || requestFirst ? cloneElement(codeConfirm, { variant: 'outline' }) : inlineAction}
      {!linkMode && requestFirst ? inlineAction : cloneElement(codeRequest, { variant: 'ghost' })}
    </View>}
    {canVerify && linkMode && <View style={{ marginTop: 12 }}>
      {sent && <View accessibilityLiveRegion="polite"><Txt variant="caption">{fill(c.emailLinkSent, { email })}</Txt></View>}
      <Field label={c.emailLinkProof} value={code} onChangeText={next => setCode(next.trim())}
        autoCorrect={false} maxLength={32} disabled={busy} />
      {requestFirst && cloneElement(linkConfirm, { variant: 'outline' })}
      {inlineAction}
      {!requestFirst && cloneElement(linkRequest, { variant: 'ghost' })}
    </View>}
    {!action && !emailVerifiedAt && (!!email || codeMode || linkMode) && <View style={{ marginTop: 8 }}>
      {changing === null
        ? <Button title={email ? c.emailChange : c.emailAdd} icon="create-outline" variant={email ? 'ghost' : 'soft'} onPress={() => setChanging(email ?? '')} disabled={busy} reason={c.wait_busy} />
        : <>
          <Field label={c.email} value={changing} onChangeText={setChanging} keyboardType="email-address" autoComplete="email" maxLength={254} disabled={busy} onSubmitEditing={nextEmail && nextEmail !== email ? () => choose('change') : undefined} />
          {inlineAction}
          <Button title={c.cancel} variant="ghost" onPress={() => { setChanging(null); setError(''); }} disabled={busy} reason={c.wait_busy} />
        </>}
    </View>}
    {!!action && <View style={{ marginTop: 12 }}>
      <Field label={c.currentPassword} value={current} onChangeText={setCurrent} secureTextEntry revealable autoComplete="password"
        maxLength={100} disabled={busy} onSubmitEditing={current ? () => void submit() : undefined} />
      {inlineAction}
      {!!entra.request && <Button title={c.deleteMicrosoft} variant="soft" disabled={busy} onPress={() => submit(true)} />}
      {entra.failed && <Button title={c.retry} variant="soft" disabled={busy} onPress={entra.retry} />}
      <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => choose(null)} />
    </View>}
    <ErrorText>{error}</ErrorText>
  </View>, primary, !!action || changing !== null || !!code);
}
