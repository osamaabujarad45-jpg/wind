import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, TextInput, useWindowDimensions, View } from 'react-native';
import { useTextScale } from '../use-text-scale';
import { router, useIsFocused } from 'expo-router';
import { api, errorCode, privacyUrl, SUPPORT_URL, TERMS_URL } from '../api';
import { isValidPhone, normalizeEmail, normalizePhone, vehicles, type Vehicle } from '../model';
import { AuthSign } from '../auth-sign';
import { HelpLinks } from '../parts';
import { InstallLink } from '../install-link';
import { useSession, type Me } from '../session';
import { useOnce } from '../use-once';
import { useSecondTick } from '../use-second-tick';
import { PhoneRecovery } from '../phone-recovery';
import { entraConfigured, prepareEntraRequest, signInWithEntra, type EntraRequest } from '../entra-auth';
import { phoneApi } from '../phone/client';
import { clock, codeInput, gateOf, secondsUntil, type Capabilities } from '../phone/flow';
import { takeAuthNotice } from '../phone/notice';
import { Appear, BoundedFooter, Button, Check, Choices, ErrorText, Field, fill, haptic, Loading, Press, Row, Screen, touchTarget, Txt, useCopy } from '../ui';
import { useTheme } from '../theme-context';
import { face, sizes, space } from '../theme';

type AuthField = 'name' | 'phone' | 'email' | 'password' | 'plate' | 'code' | 'consent';
/** Refusals that are about one field. Anything else (wrong password, no connection, blocked) is about the whole form. */
const fieldOf: Partial<Record<string, AuthField>> = { invalid_phone: 'phone', phone_taken: 'phone', invalid_email: 'email', email_taken: 'email', weak_password: 'password', invalid_plate: 'plate', wrong_email_code: 'code', consent_required: 'consent' };

type ResetLoginResult = { data: (Me & { token: string }) | null; blockedError: unknown };

async function attemptResetAutoLogin(identifier: string, password: string): Promise<ResetLoginResult> {
  try {
    return { data: await api<Me & { token: string }>('/auth/login', { identifier, password }), blockedError: null };
  } catch (loginError) {
    return { data: null, blockedError: errorCode(loginError) === 'blocked' ? loginError : null };
  }
}

export default function Auth() {
  const { palette } = useTheme();
  const { signIn, language, setLanguage } = useSession();
  const { c, err, rtl, openLink } = useCopy();
  const { height, width } = useWindowDimensions(), fontScale = useTextScale();
  const focused = useIsFocused();
  const compact = height < 700 || fontScale > 1.4;
  const once = useOnce();
  const [mode, setMode] = useState<'in' | 'up' | 'reset' | 'phone'>('in');
  // Forgot password by email (server has email): ask for a code, then code + new password.
  const [emailReset, setEmailReset] = useState(false);
  const [emailResetLink, setEmailResetLink] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  // Both email endpoints return the same response even when delivery is suppressed.
  // Mirror CODE_GAP locally without revealing whether the account exists.
  const [phone, setPhone] = useState('');
  const resetKey = normalizeEmail(phone) ?? normalizePhone(phone) ?? phone.trim();
  const [resetDeadlines, setResetDeadlines] = useState<ReadonlyMap<string, number>>(() => new Map());
  const resendAt = resetDeadlines.get(resetKey) ?? 0;
  const { now } = useSecondTick(mode === 'reset' && resendAt > 0, resendAt);
  const wait = secondsUntil(resendAt, now);
  const [code, setCode] = useState('');
  const [blocked, setBlocked] = useState(false); // the server said so after a correct password; support is one tap away
  const [notice, setNotice] = useState(() => takeAuthNotice() ?? ''); // e.g. after a verified number change ended the last session
  // Phone-code reset: the server says whether the module exists and is switched on. A failed check is never shown as available.
  const [phoneCaps, setPhoneCaps] = useState<Capabilities | null>(null);
  const [phoneCapsFailed, setPhoneCapsFailed] = useState(false);
  const [phoneCapsTry, setPhoneCapsTry] = useState(0);
  const phoneGate = gateOf(phoneCaps, phoneCapsFailed);
  // With an email reset on offer, a note that phone codes are off only reads as if the link above it were broken.
  const phoneNote = phoneGate === 'failed' ? c.phone_status_failed
    : emailReset || emailResetLink ? null
    : phoneGate === 'unavailable' ? c.phone_recovery_unavailable
    : phoneGate === 'disabled' ? c.phone_recovery_disabled : null;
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
  // The field a message is about, when it is about one: the message then stands under that field, not over the button.
  const [errorAt, setErrorAt] = useState<AuthField | null>(null);
  const setError = (text: string, field: AuthField | null = null) => { setBlocked(false); setErrorText(text); setErrorAt(field); }; // every message but a blocked one drops the support button
  const at = (field: AuthField) => errorAt === field ? error : undefined;
  const typing = (field: AuthField, set: (text: string) => void) => (text: string) => { set(text); if (errorAt === field) setError(''); };
  // A build without its own support contact uses the server's, so a forgotten password or a suspended account always has a way back.
  const [servedSupport, setServedSupport] = useState<string | null>(null);
  const supportUrl = SUPPORT_URL ?? servedSupport;
  const showError = (e: unknown) => {
    const isBlocked = errorCode(e) === 'blocked';
    setErrorText(isBlocked && !supportUrl ? c.err_blocked_nosupport : err(e));
    setBlocked(isBlocked);
    setErrorAt(isBlocked ? null : fieldOf[errorCode(e)] ?? null);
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
    void api<{ registrationOpen: boolean; profiles?: true; emailReset?: boolean; emailResetLinkProof?: boolean; supportUrl?: string }>('/auth/options').then(options => {
      if (active) {
        setRegistration(options.registrationOpen ? 'open' : 'closed'); setProfileSignup(!!options.profiles);
        if (options.profiles) setRole('customer');
        setEmailReset(!!options.emailReset); setEmailResetLink(!!options.emailResetLinkProof); setServedSupport(options.supportUrl ?? null);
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

  async function reset(resend = false) {
    if (busy) return;
    if (!phone.trim()) return setError(err('invalid_input'), 'phone');
    const sending = !resetSent || resend;
    if (sending && Date.now() < resendAt) return;
    if (!sending && !(emailResetLink ? /^[A-Za-z0-9_-]{32}$/.test(code.trim()) : code.length === 6)) return setError(err('wrong_email_code'), 'code');
    if (!sending && (password.length < 12 || password.length > 100)) return setError(err('weak_password'), 'password');
    await once(async () => {
      setBusy(true);
      setError('');
      try {
        if (sending) {
          setSendingReset(true);
          await api(emailResetLink ? '/auth/reset/link/code' : '/auth/reset/code', emailResetLink ? { identifier: phone, lang: language } : { identifier: phone });
          // A generic OK does not guarantee delivery. Keep the current proof and
          // password until the user changes the identifier or leaves recovery.
          const requested = Date.now();
          setResetDeadlines(previous => {
            const next = new Map([...previous].filter(([, deadline]) => deadline > requested));
            next.set(resetKey, requested + 60_000);
            return next;
          });
          setResetSent(true);
          setBusy(false);
          return;
        }
        if (emailResetLink) await api('/auth/reset/link', { identifier: phone, mailboxProof: code.trim(), password });
        else await api('/auth/reset', { identifier: phone, code, password });
        // Then a normal sign-in, through every login gate. The code is spent either way: if this fails, say so on sign-in.
        const { data, blockedError } = await attemptResetAutoLogin(phone, password);
        if (data) { haptic.success(); return await signIn(data); }
        setMode('in'); setPassword(''); setResetSent(false); setCode('');
        if (blockedError) { haptic.error(); showError(blockedError); }
        else { haptic.success(); setNotice(c.resetDone); }
        setBusy(false);
      } catch (e) {
        haptic.error();
        showError(e);
        setBusy(false);
      } finally {
        if (sending) setSendingReset(false);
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
    if (mode === 'in' && (!phone.trim() || !password)) return setError(err('invalid_input'), phone.trim() ? 'password' : 'phone');
    if (mode === 'up') {
      if (!name.trim()) return setError(err('invalid_input'), 'name');
      if (invalidEmail) return setError(err('invalid_email'), 'email');
      if (!isValidPhone(phone)) return setError(err('invalid_phone'), 'phone');
      if (role === 'driver' && vehicle !== 'bicycle' && plate.trim().length < 2) return setError(err('invalid_plate'), 'plate');
      if (password.length < 12 || password.length > 100) return setError(err('weak_password'), 'password');
      if (!consent) return setError(err('consent_required'), 'consent');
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
      return !consent ? setError(err('consent_required'), 'consent') : !name.trim() ? setError(err('invalid_input'), 'name') : invalidEmail ? setError(err('invalid_email'), 'email')
        : !isValidPhone(phone) ? setError(err('invalid_phone'), 'phone') : setError(err('invalid_plate'), 'plate');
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
  // Never reuse a login secret, reset proof, registration draft or consent on another form.
  function changeMode(next: typeof mode) {
    if (busy) return;
    setMode(next);
    setPassword('');
    setCode('');
    setResetSent(false);
    setConsent(false);
    setError('');
    setNotice('');
    if (next !== 'up') {
      setName('');
      setEmail('');
      setPlate('');
      setRole('customer');
      setVehicle('car');
    } else if (!isValidPhone(phone)) {
      setPhone('');
    }
  }

  const authBlocked = blocked && !!error && !!supportUrl;
  // Android Back returns to sign-in from sign-up or a reset, as the on-screen link does, instead of closing Wind. A running sign-up or email reset keeps the screen.
  useEffect(() => {
    if (Platform.OS !== 'android' || !focused || mode === 'in') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { changeMode('in'); return true; });
    return () => sub.remove();
  });
  const submitButton = <Button title={mode === 'in' ? c.signIn : c.createAccount} onPress={submit}
    size="lg" variant={authBlocked ? 'outline' : 'primary'} loading={busy} disabled={!!upMissing} reason={upMissing ? err(upMissing) : undefined} />;
  const supportButton = supportUrl && <Button title={c.support} icon="mail-outline" onPress={() => openLink(supportUrl)} />;
  const backLink = <Press accessibilityRole="link" accessibilityLabel={c.backToSignIn} disabled={busy} onPress={() => changeMode('in')} style={{ minHeight: sizes.control, marginTop: space[2], alignItems: 'center', justifyContent: 'center' }}>
    <Txt variant="label" style={{ color: palette.forest }}>{c.backToSignIn}</Txt>
  </Press>;
  const renderScreen = (content: ReactNode, primary?: ReactNode) => <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen key={mode} footer={primary ? <BoundedFooter>{primary}</BoundedFooter> : undefined}>
      <View style={{ width: '100%', maxWidth: 448, alignSelf: 'center', paddingTop: width >= sizes.contentMax && !compact ? space[8] : 0 }}>
        <AuthSign title={mode === 'in' ? c.signIn : mode === 'up' ? c.signUp : mode === 'reset' ? c.resetTitle : c.phone_recovery_title}
          compact={compact || mode !== 'in'} language={language} onLanguage={() => setLanguage(language === 'ar' ? 'en' : 'ar')} />
        {content}
        <View style={{ marginTop: space[6], gap: space[1] }}>
          <HelpLinks privacy={!(mode === 'up' && registration === 'open')} support={false} />
          <InstallLink />
        </View>
      </View>
    </Screen>
  </KeyboardAvoidingView>;
  if (mode === 'phone') return <PhoneRecovery gate={phoneGate} onBack={() => changeMode('in')}
    onDone={text => { changeMode('in'); setNotice(text); }} layout={(content, action) => renderScreen(<>{content}{action}</>)} />;
  const waitReason = wait > 0 ? fill(c.phone_resend_wait, { t: clock(wait) }) : undefined;
  if (mode === 'reset') return renderScreen(<>
    <Txt style={{ marginBottom: space[4] }}>{emailResetLink ? (resetSent ? c.resetLinkSent : c.resetLinkBody) : resetSent ? c.resetSent : c.resetBody}</Txt>
    <Field label={c.identifier} value={phone} onChangeText={typing('phone', next => { setPhone(next); setResetSent(false); setCode(''); setPassword(''); })} error={at('phone')} autoComplete="username"
      maxLength={254} disabled={busy} onSubmitEditing={resetSent ? undefined : submit} />
    {resetSent && <Appear>
      <Field label={emailResetLink ? c.emailLinkProof : c.emailCodeLabel} value={code}
        onChangeText={typing('code', next => setCode(emailResetLink ? next.trim() : codeInput(next)))} error={at('code')} keyboardType={emailResetLink ? "default" : "number-pad"}
        autoCorrect={false} autoComplete={emailResetLink ? undefined : "one-time-code"} maxLength={emailResetLink ? 32 : 6} disabled={busy} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
      <Field label={c.newPassword} inputRef={passwordRef} value={password} onChangeText={typing('password', setPassword)} error={at('password')} hint={c.passwordMinimum} secureTextEntry revealable={focused}
        maxLength={100} disabled={busy} autoComplete="new-password" onSubmitEditing={submit} />
    </Appear>}
    <ErrorText>{errorAt ? undefined : error}</ErrorText>
    {resetSent && <Button title={c.resetSave} icon="key-outline" onPress={submit} loading={busy && !sendingReset} disabled={sendingReset} hint={c.wait_busy} />}
    <Button title={resetSent ? emailResetLink ? c.emailResendLink : c.emailResend : emailResetLink ? c.emailSendLink : c.resetSend}
      icon={resetSent ? undefined : 'mail-outline'} variant={resetSent ? 'ghost' : 'primary'} loading={sendingReset}
      disabled={busy || wait > 0} reason={waitReason ?? c.wait_busy} onPress={resetSent ? () => reset(true) : submit} />
    <Press accessibilityRole="link" accessibilityLabel={c.resetNoEmail} containerStyle={touchTarget} onPress={() => router.push({ pathname: '/help', params: { topic: 'password' } })}>
      <Txt variant="caption" style={{ color: palette.forest, fontFamily: face.semibold }}>{c.resetNoEmail}</Txt>
    </Press>
    {backLink}
  </>);
  const primary = mode === 'up' && registration === 'failed' ? <Button title={c.retry} onPress={() => { setRegistration(null); setPolicyTry(n => n + 1); }} />
    : authBlocked || mode === 'up' && registration === 'closed' ? supportButton : undefined;
  return renderScreen(<>
    {mode === 'up' && registration === null ? <Loading />
    : mode === 'up' && registration === 'failed' ? <ErrorText>{c.err_registration_check}</ErrorText>
    : mode === 'up' && registration === 'closed' ? <Txt style={{ marginBottom: 12 }}>{c.err_registration_closed}</Txt>
    : <>
    {mode === 'up' && !profileSignup && <Appear>
      <Txt variant="label" style={{ marginBottom: space[2] }}>{c.iAm}</Txt>
      <Choices label={c.iAm} items={[{ key: 'customer', label: c.customer }, { key: 'driver', label: c.driver }]} value={role} onChange={setRole} disabled={busy} />
      {role === 'driver' && <Appear>
        <Txt variant="label" style={{ marginVertical: space[2] }}>{c.vehicle}</Txt>
        <Choices label={c.vehicle} items={vehicles.map(v => ({ key: v, label: c[v] }))} value={vehicle} onChange={setVehicle} disabled={busy} />
        {vehicle !== 'bicycle' && <View style={{ marginTop: space[2] }}>
          <Field label={c.plate} value={plate} onChangeText={typing('plate', setPlate)} error={at('plate')} placeholder={c.plateHint} maxLength={12} disabled={busy} />
        </View>}
      </Appear>}
      <View style={{ height: space[2] }} />
    </Appear>}
    {mode === 'up' && <Appear>
      <Field label={c.name} value={name} onChangeText={typing('name', setName)} error={at('name')} autoComplete="name" maxLength={60} disabled={busy}
        returnKeyType="next" onSubmitEditing={() => phoneRef.current?.focus()} />
    </Appear>}
    <Field label={mode === 'in' ? c.identifier : c.phone} inputRef={phoneRef} value={phone} onChangeText={typing('phone', setPhone)} error={at('phone')}
      icon={mode === 'up' ? 'phone-portrait-outline' : 'person-outline'} autoCorrect={false}
      placeholder={mode === 'up' ? c.phoneHint : undefined} keyboardType={mode === 'up' ? 'phone-pad' : 'default'}
      autoComplete={mode === 'up' ? 'tel' : 'username'} maxLength={254} disabled={busy}
      returnKeyType="next" onSubmitEditing={() => (mode === 'up' ? emailRef : passwordRef).current?.focus()} />
    {mode === 'up' && <Field label={c.recoveryEmailOptional} inputRef={emailRef} value={email} onChangeText={typing('email', setEmail)} error={at('email')} keyboardType="email-address" autoComplete="email" maxLength={254} disabled={busy}
      returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />}
    <Field label={c.password} icon="lock-closed-outline" revealable={focused} inputRef={passwordRef} value={password} onChangeText={typing('password', setPassword)} error={at('password')} hint={mode === 'up' ? c.passwordMinimum : undefined} secureTextEntry maxLength={100} disabled={busy}
      autoComplete={mode === 'in' ? 'password' : 'new-password'} onSubmitEditing={submit} />
    {mode === 'up' && <Appear>
      <Check checked={consent} onChange={next => { setConsent(next); if (errorAt === 'consent') setError(''); }} error={at('consent')} label={c.consent} disabled={busy} />
      <Row gap={space[4]} style={{ ...(rtl ? { paddingRight: space[8] } : { paddingLeft: space[8] }), flexWrap: 'wrap', rowGap: space[2], marginBottom: space[2] }}>
        <Press accessibilityRole="link" accessibilityLabel={c.privacy} containerStyle={touchTarget} onPress={() => openLink(privacyUrl(language))}><Txt variant="caption" style={{ color: palette.forest }}>{c.privacy}</Txt></Press>
        <Press accessibilityRole="link" accessibilityLabel={c.terms} containerStyle={touchTarget} onPress={() => openLink(TERMS_URL)}><Txt variant="caption" style={{ color: palette.forest }}>{c.terms}</Txt></Press>
      </Row>
    </Appear>}
    {mode === 'in' && <Press accessibilityRole="link" disabled={busy} accessibilityLabel={emailReset || emailResetLink ? c.forgotPasswordEmail : c.forgotPassword} style={{ minHeight: sizes.touchMin, marginBottom: space[2], justifyContent: 'center' }}
      onPress={() => { if (emailReset || emailResetLink) changeMode('reset'); else router.push({ pathname: '/help', params: { topic: 'password' } }); }}>
      <Txt variant="label" style={{ color: palette.forest, fontFamily: face.semibold }}>{emailReset || emailResetLink ? c.forgotPasswordEmail : c.forgotPassword}</Txt>
    </Press>}
    {mode === 'in' && !!notice && <View accessibilityLiveRegion="polite"><Txt variant="caption" center style={{ color: palette.olive, fontFamily: face.semibold, marginBottom: 8 }}>{notice}</Txt></View>}
    <ErrorText>{errorAt ? undefined : error}</ErrorText>
    {submitButton}
    {entraConfigured && <Button title={entraPrepareFailed ? c.entraRetry : c.entraSignIn} variant="ghost"
      disabled={busy || (!entraRequest && !entraPrepareFailed)} reason={c.wait_busy}
      onPress={entraPrepareFailed ? () => { setError(''); setEntraPrepareFailed(false); setEntraTry(n => n + 1); } : entraSignIn} />}
    {mode === 'in' && <View style={{ marginTop: space[2] }}>
      <Button title={c.signUp} variant="outline" size="lg" disabled={busy} onPress={() => changeMode('up')} />
    </View>}
    {mode === 'up' && backLink}
    {mode === 'in' && phoneGate === 'ready' && <Press accessibilityRole="link" disabled={busy} accessibilityLabel={c.phone_recovery_open} containerStyle={touchTarget} onPress={() => changeMode('phone')}>
      <Txt variant="caption" style={{ color: palette.forest, fontFamily: face.semibold }}>{c.phone_recovery_open}</Txt>
    </Press>}
    {mode === 'in' && !!phoneNote && <Txt variant="caption" center style={{ paddingVertical: space[2] }}>{phoneNote}</Txt>}
    {mode === 'in' && phoneGate === 'failed' && <Button title={c.retry} variant="ghost" disabled={busy} reason={c.wait_busy}
      onPress={() => { setPhoneCapsFailed(false); setPhoneCapsTry(n => n + 1); }} />}
    </>}
  </>, primary);
}
