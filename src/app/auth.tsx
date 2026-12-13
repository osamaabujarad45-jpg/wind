import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Linking, Platform, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { api, errorCode, privacyUrl, SUPPORT_URL, TERMS_URL } from '../api';
import { isValidPhone, normalizeEmail, vehicles, type Vehicle } from '../model';
import { HelpLinks } from '../parts';
import { InstallLink } from '../install-link';
import { useSession, type Me } from '../session';
import { useOnce } from '../use-once';
import { PhoneRecovery } from '../phone-recovery';
import { entraConfigured, prepareEntraRequest, signInWithEntra, type EntraRequest } from '../entra-auth';
import { phoneApi } from '../phone/client';
import { codeInput, gateOf, type Capabilities } from '../phone/flow';
import { takeAuthNotice } from '../phone/notice';
import { Appear, BoundedFooter, Button, Check, Choices, ErrorText, Field, haptic, Loading, Logo, Press, Row, Screen, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';
import { face } from '../theme';

export default function Auth() {
  const { palette } = useTheme();
  const { signIn, language, setLanguage } = useSession();
  const { c, err, rtl } = useCopy();
  const once = useOnce();
  const [mode, setMode] = useState<'in' | 'up' | 'reset' | 'phone'>('in');
  // Forgot password by email (server has email): ask for a code, then code + new password.
  const [emailReset, setEmailReset] = useState(false);
  const [emailResetLink, setEmailResetLink] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [code, setCode] = useState('');
  const [blocked, setBlocked] = useState(false); // the server said so after a correct password; support is one tap away
  const [notice, setNotice] = useState(() => takeAuthNotice() ?? ''); // e.g. after a verified number change ended the last session
  // Phone-code reset: the server says whether the module exists and is switched on. A failed check is never shown as available.
  const [phoneCaps, setPhoneCaps] = useState<Capabilities | null>(null);
  const [phoneCapsFailed, setPhoneCapsFailed] = useState(false);
  const [phoneCapsTry, setPhoneCapsTry] = useState(0);
  const phoneGate = gateOf(phoneCaps, phoneCapsFailed);
  // With an email reset on offer, a note that phone codes are off only reads as if the link above it were broken.
  const phoneNote = emailReset || emailResetLink ? null : phoneGate === 'unavailable' ? c.phone_recovery_unavailable : phoneGate === 'disabled' ? c.phone_recovery_disabled
    : phoneGate === 'failed' ? c.phone_status_failed : null;
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [role, setRole] = useState<'customer' | 'driver'>('customer');
  const [vehicle, setVehicle] = useState<Vehicle>('car');
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState(false);
  const [entraRequest, setEntraRequest] = useState<EntraRequest | null>(null);
  const [entraPrepareFailed, setEntraPrepareFailed] = useState(false);
  const [entraTry, setEntraTry] = useState(0);
  const [error, setErrorText] = useState('');
  const setError = (text: string) => { setBlocked(false); setErrorText(text); }; // every message but a blocked one drops the support button
  const showError = (e: unknown) => {
    const isBlocked = errorCode(e) === 'blocked';
    setErrorText(isBlocked && !SUPPORT_URL ? c.err_blocked_nosupport : err(e));
    setBlocked(isBlocked);
  };
  // null while the policy loads; 'failed' when the server could not say, so a dropped request never reads as closed signup.
  const [registration, setRegistration] = useState<'open' | 'closed' | 'failed' | null>(null);
  const [profileSignup, setProfileSignup] = useState(false);
  const [policyTry, setPolicyTry] = useState(0);
  // Enter moves through the sign-up fields and submits from the password (web keyboard users).
  const emailRef = useRef<TextInput>(null);
  const phoneRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  useEffect(() => {
    let active = true;
    void api<{ registrationOpen: boolean; profiles?: true; emailReset?: boolean; emailResetLinkProof?: boolean }>('/auth/options').then(options => {
      if (active) {
        setRegistration(options.registrationOpen ? 'open' : 'closed'); setProfileSignup(!!options.profiles);
        if (options.profiles) setRole('customer');
        setEmailReset(!!options.emailReset); setEmailResetLink(!!options.emailResetLinkProof);
      }
    }).catch(() => { if (active) setRegistration('failed'); }); // signup stays shut until the server confirms its policy
    return () => { active = false; };
  }, [policyTry]);

  useEffect(() => {
    let active = true;
    void phoneApi.capabilities().then(next => { if (active) { setPhoneCaps(next); setPhoneCapsFailed(false); } }).catch(() => { if (active) setPhoneCapsFailed(true); });
    return () => { active = false; };
  }, [phoneCapsTry]);

  useEffect(() => {
    let active = true;
    if (entraConfigured) void prepareEntraRequest().then(request => { if (active) { setEntraRequest(request); setEntraPrepareFailed(false); } })
      .catch(() => { if (active) { setEntraPrepareFailed(true); setError(err('entra_unavailable')); } });
    return () => { active = false; };
  }, [entraTry]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reset() {
    if (busy) return;
    if (!phone.trim()) return setError(err('invalid_input'));
    if (resetSent && !(emailResetLink ? /^[A-Za-z0-9_-]{32}$/.test(code.trim()) : code.length === 6)) return setError(err('wrong_email_code'));
    if (resetSent && (password.length < 12 || password.length > 100)) return setError(err('weak_password'));
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        if (!resetSent) {
          await api(emailResetLink ? '/auth/reset/link/code' : '/auth/reset/code', emailResetLink ? { identifier: phone, lang: language } : { identifier: phone });
          setResetSent(true);
          setBusy(false);
          return;
        }
        if (emailResetLink) await api('/auth/reset/link', { identifier: phone, mailboxProof: code.trim(), password });
        else await api('/auth/reset', { identifier: phone, code, password });
        // Then a normal sign-in, through every login gate. The code is spent either way: if this fails, say so on sign-in.
        const data = await api<Me & { token: string }>('/auth/login', { identifier: phone, password }).catch(() => null);
        haptic.success();
        if (data) return await signIn(data);
        setMode('in'); setResetSent(false); setCode(''); setNotice(c.resetDone); setBusy(false);
      } catch (e) {
        haptic.error();
        showError(e);
        setBusy(false);
      }
    });
  }

  // Create account waits with the first missing field as its reason (design review D-05); submit still checks on tap.
  const registrationEmail = normalizeEmail(email);
  const invalidEmail = !!email.trim() && !registrationEmail;
  const upMissing = mode !== 'up' ? null : !name.trim() ? 'invalid_input' : invalidEmail ? 'invalid_email' : !isValidPhone(phone) ? 'invalid_phone'
    : role === 'driver' && vehicle !== 'bicycle' && plate.trim().length < 2 ? 'invalid_plate' : password.length < 12 || password.length > 100 ? 'weak_password' : !consent ? 'consent_required' : null;
  async function submit() {
    if (busy) return;
    setNotice('');
    if (mode === 'reset') return reset();
    if (mode === 'in' && (!phone.trim() || !password)) return setError(err('invalid_input'));
    if (mode === 'up') {
      if (!name.trim()) return setError(err('invalid_input'));
      if (invalidEmail) return setError(err('invalid_email'));
      if (!isValidPhone(phone)) return setError(err('invalid_phone'));
      if (role === 'driver' && vehicle !== 'bicycle' && plate.trim().length < 2) return setError(err('invalid_plate'));
      if (password.length < 12 || password.length > 100) return setError(err('weak_password'));
      if (!consent) return setError(err('consent_required'));
    }
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        const data = await api<Me & { token: string }>(mode === 'in' ? '/auth/login' : '/auth/register',
          mode === 'in' ? { identifier: phone, password } : { phone, password, name, ...(registrationEmail && { email: registrationEmail }), consent, registrationRole: role, vehicle, plate: plate.trim() || null });
        haptic.success();
        await signIn(data);
      } catch (e) {
        haptic.error();
        showError(e);
        setBusy(false);
      }
    });
  }

  async function entraSignIn() {
    if (busy || !entraRequest) return;
    setNotice('');
    if (mode === 'up' && (!consent || !name.trim() || invalidEmail || !isValidPhone(phone) || (role === 'driver' && vehicle !== 'bicycle' && plate.trim().length < 2))) {
      return setError(err(!consent ? 'consent_required' : !name.trim() ? 'invalid_input' : invalidEmail ? 'invalid_email' : !isValidPhone(phone) ? 'invalid_phone' : 'invalid_plate'));
    }
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        const request = entraRequest;
        setEntraRequest(null);
        const tokens = await signInWithEntra(request);
        if (!tokens) { setBusy(false); return; } // browser dismissed: stay on the form, no error noise
        const data = await api<Me & { token: string }>('/auth/entra', {
          idToken: tokens.idToken, nonce: tokens.nonce,
          consent: mode === 'up' ? consent : false,
          ...(mode === 'up' ? { registrationRole: role, vehicle, plate: plate.trim() || null, phone, name, ...(registrationEmail && { email: registrationEmail }) } : {}),
        });
        haptic.success();
        await signIn(data);
      } catch (e) {
        haptic.error();
        showError(e);
        setBusy(false);
      } finally {
        setEntraTry(n => n + 1); // never reuse a nonce, state, or PKCE verifier
      }
    });
  }
  const authBlocked = blocked && !!error && !!SUPPORT_URL;
  const supportUrl = SUPPORT_URL;
  const submitButton = <Button title={mode === 'in' ? c.signIn : c.createAccount} onPress={submit}
    variant={authBlocked ? 'outline' : 'primary'} loading={busy} disabled={!!upMissing} reason={upMissing ? err(upMissing) : undefined} />;
  const supportButton = supportUrl && <Button title={c.support} icon="mail-outline" onPress={() => Linking.openURL(supportUrl)} />;
  const renderScreen = (content: ReactNode, primary?: ReactNode) => <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen footer={primary ? <BoundedFooter>{primary}</BoundedFooter> : undefined}>
      <Row style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <Row gap={12} style={{ flex: 1, minWidth: 0 }}>
          <Logo size={40} decorative={mode === 'in' || mode === 'up'} />
          {(mode === 'in' || mode === 'up') && <Txt variant="display" header style={{ flexShrink: 1 }}>{c.brand}</Txt>}
        </Row>
        <Press accessibilityLabel={c.languageSwitch} accessibilityLanguage={language === 'ar' ? 'en' : 'ar'} onPress={() => setLanguage(language === 'ar' ? 'en' : 'ar')}
          style={{ minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' }}>
          <Txt variant="label" style={{ color: palette.olive }}>{c.language}</Txt>
        </Press>
      </Row>
      {content}
      <View style={{ marginTop: 20 }}>
        <HelpLinks privacy={!(mode === 'up' && registration === 'open')}
          support={!(mode === 'up' && registration === 'closed') && !((mode === 'in' || mode === 'up') && authBlocked)} />
        <InstallLink />
      </View>
    </Screen>
  </KeyboardAvoidingView>;
  if (mode === 'phone') return <PhoneRecovery gate={phoneGate} onBack={() => { setMode('in'); setError(''); }}
    onDone={text => { setMode('in'); setPassword(''); setError(''); setNotice(text); }} layout={(content, action) => renderScreen(<>{content}{action}</>)} />;
  if (mode === 'reset') return renderScreen(<>
    <Txt variant="display" header style={{ marginBottom: 4 }}>{c.resetTitle}</Txt>
    <Txt variant="caption" style={{ marginBottom: 12 }}>{emailResetLink ? (resetSent ? c.resetLinkSent : c.resetLinkBody) : resetSent ? c.resetSent : c.resetBody}</Txt>
    <Field label={c.identifier} value={phone} onChangeText={next => { setPhone(next); setResetSent(false); setCode(''); }} autoComplete="username"
      maxLength={254} disabled={busy} onSubmitEditing={resetSent ? undefined : submit} />
    {resetSent && <Appear>
      <Field label={emailResetLink ? c.emailLinkProof : c.emailCodeLabel} value={code}
        onChangeText={next => setCode(emailResetLink ? next.trim() : codeInput(next))} keyboardType={emailResetLink ? "default" : "number-pad"}
        autoCorrect={false} autoComplete={emailResetLink ? undefined : "one-time-code"} maxLength={emailResetLink ? 32 : 6} disabled={busy} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
      <Field label={c.newPassword} inputRef={passwordRef} value={password} onChangeText={setPassword} hint={c.passwordMinimum} secureTextEntry
        maxLength={100} disabled={busy} autoComplete="new-password" onSubmitEditing={submit} />
    </Appear>}
    <ErrorText>{error}</ErrorText>
    <Button title={resetSent ? c.resetSave : c.resetSend} icon={resetSent ? 'key-outline' : 'mail-outline'} onPress={submit} loading={busy} />
    {resetSent && <Button title={c.emailResend} variant="ghost" disabled={busy} reason={c.wait_busy} onPress={() => { setResetSent(false); setCode(''); }} />}
    <Press accessibilityRole="link" accessibilityLabel={c.resetNoEmail} style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => router.push({ pathname: '/help', params: { topic: 'password' } })}>
      <Txt variant="caption" style={{ color: palette.olive, fontFamily: face.semibold }}>{c.resetNoEmail}</Txt>
    </Press>
    <Press accessibilityRole="link" accessibilityLabel={c.backToSignIn} style={{ minHeight: 44, justifyContent: 'center' }}
      onPress={() => { setMode('in'); setError(''); setPassword(''); setCode(''); setResetSent(false); }}>
      <Txt variant="caption" style={{ color: palette.olive, fontFamily: face.semibold }}>{c.backToSignIn}</Txt>
    </Press>
  </>);
  const primary = mode === 'up' && registration === 'failed' ? <Button title={c.retry} onPress={() => { setRegistration(null); setPolicyTry(n => n + 1); }} />
    : authBlocked || mode === 'up' && registration === 'closed' ? supportButton : undefined;
  return renderScreen(<>
    <Choices tabs="underline" label={c.authMode} items={[{ key: 'in', label: c.signIn }, { key: 'up', label: c.signUp }]} value={mode}
      onChange={next => { setMode(next); setError(''); setNotice(''); }} />
    <View style={{ height: 10 }} />
    {mode === 'up' && registration === null ? <Loading />
    : mode === 'up' && registration === 'failed' ? <ErrorText>{c.err_registration_check}</ErrorText>
    : mode === 'up' && registration === 'closed' ? <Txt style={{ marginBottom: 12 }}>{c.err_registration_closed}</Txt>
    : <>
    {mode === 'up' && <Appear>
      <Field label={c.name} value={name} onChangeText={setName} autoComplete="name" maxLength={60} disabled={busy}
        returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} />
      <Field label={c.recoveryEmailOptional} inputRef={emailRef} value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={254} disabled={busy}
        returnKeyType="next" onSubmitEditing={() => phoneRef.current?.focus()} />
    </Appear>}
    <Field label={mode === 'in' ? c.identifier : c.phone} inputRef={phoneRef} value={phone} onChangeText={setPhone}
      placeholder={mode === 'up' ? c.phoneHint : undefined} keyboardType={mode === 'up' ? 'phone-pad' : 'default'}
      autoComplete={mode === 'up' ? 'tel' : 'username'} maxLength={254} disabled={busy}
      returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
    <Field label={c.password} inputRef={passwordRef} value={password} onChangeText={setPassword} hint={mode === 'up' ? c.passwordMinimum : undefined} secureTextEntry maxLength={100} disabled={busy}
      autoComplete={mode === 'in' ? 'password' : 'new-password'} onSubmitEditing={submit} />
    {mode === 'up' && <Appear>
      {!profileSignup && <>
        <Txt variant="label" style={{ marginBottom: 7 }}>{c.iAm}</Txt>
        <Choices items={[{ key: 'customer', label: c.customer }, { key: 'driver', label: c.driver }]} value={role} onChange={setRole} disabled={busy} />
      </>}
      {!profileSignup && role === 'driver' && <Appear>
        <Txt variant="label" style={{ marginVertical: 7 }}>{c.vehicle}</Txt>
        <Choices items={vehicles.map(v => ({ key: v, label: c[v] }))} value={vehicle} onChange={setVehicle} disabled={busy} />
        {vehicle !== 'bicycle' && <View style={{ marginTop: 12 }}>
          <Field label={c.plate} value={plate} onChangeText={setPlate} placeholder={c.plateHint} maxLength={12} disabled={busy} />
        </View>}
      </Appear>}
      <View style={{ height: 8 }} />
      <Check checked={consent} onChange={setConsent} label={c.consent} disabled={busy} />
      <Row gap={16} style={{ ...(rtl ? { paddingRight: 32 } : { paddingLeft: 32 }), flexWrap: 'wrap', marginBottom: 8 }}>
        <Press accessibilityRole="link" accessibilityLabel={c.privacy} style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => Linking.openURL(privacyUrl(language))}><Txt variant="caption" style={{ color: palette.olive }}>{c.privacy}</Txt></Press>
        <Press accessibilityRole="link" accessibilityLabel={c.terms} style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => Linking.openURL(TERMS_URL)}><Txt variant="caption" style={{ color: palette.olive }}>{c.terms}</Txt></Press>
      </Row>
    </Appear>}
    {mode === 'in' && !!notice && <View accessibilityLiveRegion="polite"><Txt variant="caption" center style={{ color: palette.olive, fontFamily: face.semibold, marginBottom: 8 }}>{notice}</Txt></View>}
    <ErrorText>{error}</ErrorText>
    {submitButton}
    {entraConfigured && <Button title={entraPrepareFailed ? c.entraRetry : c.entraSignIn} variant="ghost"
      disabled={busy || (!entraRequest && !entraPrepareFailed)} reason={c.wait_busy}
      onPress={entraPrepareFailed ? () => { setError(''); setEntraPrepareFailed(false); setEntraTry(n => n + 1); } : entraSignIn} />}
    {mode === 'in' && <Press accessibilityRole="link" accessibilityLabel={emailReset || emailResetLink ? c.forgotPasswordEmail : c.forgotPassword} style={{ minHeight: 44, justifyContent: 'center' }}
      onPress={() => { if (emailReset || emailResetLink) { setMode('reset'); setError(''); setNotice(''); setPassword(''); } else router.push({ pathname: '/help', params: { topic: 'password' } }); }}>
      <Txt variant="caption" style={{ color: palette.olive, fontFamily: face.semibold }}>{emailReset || emailResetLink ? c.forgotPasswordEmail : c.forgotPassword}</Txt>
    </Press>}
    {mode === 'in' && phoneGate === 'ready' && <Press accessibilityRole="link" accessibilityLabel={c.phone_recovery_open} style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => { setMode('phone'); setError(''); setNotice(''); setPassword(''); }}>
      <Txt variant="caption" style={{ color: palette.olive, fontFamily: face.semibold }}>{c.phone_recovery_open}</Txt>
    </Press>}
    {mode === 'in' && !!phoneNote && <Txt variant="caption" style={{ paddingVertical: 6 }}>{phoneNote}</Txt>}
    {mode === 'in' && phoneGate === 'failed' && <Button title={c.retry} variant="ghost" disabled={busy} reason={c.wait_busy}
      onPress={() => { setPhoneCapsFailed(false); setPhoneCapsTry(n => n + 1); }} />}
    </>}
  </>, primary);
}
