import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { api, ApiError, SUPPORT_URL, useApi } from '../api';
import { isolate, type AccountMode } from '../model';
import { captainStateLabel, shopStateLabel, useProfileSwitch } from '../profile-switch';
import { ProfileRow } from '../profile-row';
import { useSession } from '../session';
import { space } from '../theme';
import { BoundedFooter, Button, ErrorText, Field, fill, Header, ListGroup, ListRow, Screen, Txt, useCopy } from '../ui';

const home = { personal: '/', captain: '/driver', shop: '/merchant' } as const;

export default function Profiles() {
  const { me, refreshAccount } = useSession();
  const { c, err, openLink } = useCopy();
  const switcher = useProfileSwitch();
  const profile = me?.accountProfile;
  const application = useApi<{ declined: boolean }>(profile?.mode === 'personal' && !profile.captain ? '/captain/application' : null);
  const { notice: noticeRef } = useLocalSearchParams<{ notice?: string }>();
  const { select, confirm, setConfirm, error: switchError, busy: switchBusy, done, setDone } = switcher;
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
  const [targetNotice, setTargetNotice] = useState<{ ref: string; mode: AccountMode } | null>(null);
  const noticeMode = targetNotice?.ref === noticeRef ? targetNotice?.mode : undefined;
  const [password, setPassword] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const busy = sessionBusy || switchBusy;
  const sending = useRef(false);
  const refreshing = useRef(false);
  const mounted = useRef(true);
  const focused = useRef(false);
  const pendingRefresh = useRef<null | 'focused' | 'always'>(null);
  const validNotice = typeof noticeRef === 'string' && /^[A-Za-z0-9_-]{24}$/.test(noticeRef) ? noticeRef : null;
  const hasProfile = !!profile;
  const focusGate = useRef({ hasProfile, validNotice, done });
  useEffect(() => { focusGate.current = { hasProfile, validNotice, done }; });
  useEffect(() => () => { mounted.current = false; }, []);
  const refreshOnce = useCallback((onlyWhileFocused = false) => {
    if (sending.current) return;
    if (refreshing.current) {
      pendingRefresh.current = pendingRefresh.current === 'always' ? 'always' : onlyWhileFocused ? 'focused' : 'always';
      return;
    }
    refreshing.current = true;
    pendingRefresh.current = null;
    void (async () => {
      try {
        while (true) {
          try { await Promise.resolve(refreshAccount()); } catch {}
          const queued = pendingRefresh.current;
          pendingRefresh.current = null;
          const gate = focusGate.current;
          if (!queued || !mounted.current || !focused.current || sending.current || !gate.hasProfile || gate.done) break;
          if (queued === 'focused' && gate.validNotice) break;
        }
      } finally {
        refreshing.current = false;
      }
    })();
  }, [refreshAccount]);

  useEffect(() => {
    if (done && profile?.mode === done && !noticeRef) router.replace(home[done]);
  }, [done, profile?.mode, noticeRef]);

  // Refocusing the mounted switcher pulls fresh server-authorized Captain/Shop state without polling or duplicating in-flight refreshes.
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const gate = focusGate.current;
    if (gate.hasProfile && !gate.validNotice && !gate.done) refreshOnce(true);
    return () => {
      focused.current = false;
      pendingRefresh.current = null;
    };
  }, [refreshOnce]));

  const mode = profile?.mode;
  useEffect(() => {
    if (!mode || !validNotice) return;
    let current = true;
    void api<{ mode: AccountMode; path: string | null }>(`/session/notifications?ref=${validNotice}`).then(target => {
      if (!current) return;
      if (target.path) router.replace(target.path as never);
      else { setTargetNotice({ ref: validNotice, mode: target.mode }); refreshOnce(); }
    }, cause => {
      if (!current) return;
      if (cause instanceof ApiError && cause.status === 404) {
        setDone(null);
        setTargetNotice(null);
        setPageError(c.profileUpdateUnavailable);
        router.setParams({ notice: undefined });
        refreshOnce();
      } else if (done === mode) router.replace(home[mode]);
      else {
        setTargetNotice(null);
        setPageError(c.profileUpdateUnavailable);
        router.setParams({ notice: undefined });
        refreshOnce();
      }
    });
    return () => { current = false; };
  }, [done, setDone, mode, validNotice, refreshOnce, c.profileUpdateUnavailable]);

  if (!profile) return <Redirect href="/" />;
  // "Current · Online": which profile is in use, then what is happening in it.
  const rowState = (mode: AccountMode, ...state: (string | undefined)[]) =>
    [profile.mode === mode ? c.profileInUse : undefined, ...state].filter(Boolean).join(' · ') || undefined;
  const captainState = !profile.captain ? undefined : profile.captain.state === 'approved' && profile.mode === 'captain'
    ? profile.captainOnline ? c.captainOnline : c.captainOffline : captainStateLabel(c, profile.captain.state);
  async function endOtherSessions() {
    if (sending.current || !password) return;
    sending.current = true; setSessionBusy(true); setPageError('');
    try { await api('/session/other-phones', { password }); setSigningOut(false); setNotice(c.profileEndSessionsDone); }
    catch (e) { setPageError(err(e)); }
    finally { setPassword(''); sending.current = false; setSessionBusy(false); }
  }
  const workInHand = profile.mode === 'captain' && profile.workInHand;
  const updateTitle = noticeMode && noticeMode !== profile.mode
    ? fill(c.profileOpenUpdate, { profile: noticeMode === 'captain' ? c.profileCaptain : noticeMode === 'shop' ? c.profileShop : c.profilePersonal }) : undefined;
  const primary = workInHand ? 'work' : confirm ? 'confirm' : !signingOut && updateTitle ? 'update' : null;
  const switchUpdate = updateTitle && noticeMode && <Button title={updateTitle} variant={primary === 'update' ? 'primary' : 'outline'}
    loading={busy} disabled={busy || workInHand} onPress={() => select(noticeMode)} />;
  const submitSignOut = <Button title={c.profileEndSessions} disabled={!password || busy} loading={busy} onPress={endOtherSessions} />;
  const submitSwitch = confirm && <Button title={c.profileSwitch} variant={primary === 'confirm' ? 'primary' : 'outline'}
    loading={busy} disabled={busy} onPress={() => select(confirm, true)} />;
  const switchWarning = confirm && <View accessibilityLiveRegion="polite" style={{ marginBottom: 8 }}>
    <Txt variant="label">{fill(c.profileSwitchTo, { profile: confirm === 'captain' ? c.profileCaptain : confirm === 'shop' ? isolate(profile.shop?.name ?? c.profileShop) : c.profilePersonal })}</Txt>
    <Txt variant="label">{profile.mode === 'shop' ? fill(c.profileShopSwitch, { n: profile.shopOrdersOpen ?? 0 }) : c.profileOfflineSwitch}</Txt>
  </View>;
  const footer = primary === 'work' ? <Button title={c.captainResumeWork} onPress={() => router.replace('/driver/trips')} />
    : primary === 'confirm' ? <>{switchWarning}{submitSwitch}<Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => setConfirm(null)} /></>
    : primary === 'update' ? switchUpdate : null;
  // The profile in use leads, on the sign; the others wait under it in their usual order.
  const rows = ([
    { mode: 'personal', node: <ProfileRow icon="person" label={c.profilePersonal} name={me?.user.name} current={mode === 'personal'} value={rowState('personal')} disabled={busy} onPress={() => select('personal')} /> },
    profile.captain && { mode: 'captain', node: <>
      <ProfileRow icon="car-sport" label={c.profileCaptain} current={mode === 'captain'} value={rowState('captain', captainState)} disabled={busy}
        expanded={profile.captain.available ? undefined : statusOpen}
        onPress={() => { if (profile.captain?.available) void select('captain'); else setStatusOpen(open => !open); }} />
      {statusOpen && !profile.captain.available && <ListGroup bare><ListRow
        label={SUPPORT_URL?.startsWith('https://wa.me/') ? c.whatsappSupport : c.support}
        icon={SUPPORT_URL?.startsWith('https://wa.me/') ? 'logo-whatsapp' : 'chatbubble-ellipses-outline'} disabled={busy}
        onPress={() => { if (SUPPORT_URL) openLink(SUPPORT_URL); else router.push('/support'); }} /></ListGroup>}
    </> },
    profile.shop && { mode: 'shop', node: <ProfileRow icon="storefront" label={profile.shop.name} current={mode === 'shop'} value={rowState('shop',
      shopStateLabel(c, profile.shop.state), profile.shopOrdersOpen ? fill(c.profileShopOrders, { n: profile.shopOrdersOpen }) : undefined)}
      disabled={busy} onPress={() => select('shop')} /> },
  ] as ({ mode: AccountMode; node: React.ReactNode } | null | undefined | false)[]).filter(row => !!row).sort((a, b) => Number(b.mode === mode) - Number(a.mode === mode));
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen footer={footer ? <BoundedFooter>{footer}</BoundedFooter> : undefined}>
      <Header title={c.profiles} back />
      {primary !== 'update' && switchUpdate}
      {workInHand && <ErrorText>{c.err_work_in_hand}</ErrorText>}
      <View style={{ marginBottom: space[3] }}>
        {rows.map(row => <Fragment key={row.mode}>{row.node}</Fragment>)}
      </View>
      {!noticeRef && profile.updates?.ref && <ListGroup bare><ListRow icon="notifications-outline"
        label={fill(c.profileUpdatesWaiting, { n: profile.updates.count })} disabled={busy}
        onPress={() => router.replace({ pathname: '/profiles', params: { notice: profile.updates!.ref! } })} /></ListGroup>}
      {confirm && !workInHand && primary !== 'confirm' && <View style={{ gap: 8, marginBottom: 16 }}>
        {switchWarning}
        {submitSwitch}
        <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => setConfirm(null)} />
      </View>}
      {profile.mode === 'personal' && (!profile.captain || (!profile.shop && me?.capabilities?.enabledServices.includes('shop'))) && <ListGroup bare>
        {!profile.captain && <ListRow icon="car-outline" label={c.profileApplyCaptain} value={application.data?.declined ? c.profileState_rejected : undefined} below disabled={busy}
          onPress={() => router.push('/captain-apply')} />}
        {!profile.shop && me?.capabilities?.enabledServices.includes('shop') &&
          <ListRow icon="add-circle-outline" label={c.merchantApplyTitle} disabled={busy} onPress={() => router.push('/merchant')} />}
      </ListGroup>}
      <ListGroup bare>
        <ListRow icon="log-out-outline" label={c.profileEndSessions} multiline expanded={signingOut} disabled={busy}
          onPress={() => {
            if (!signingOut) { setPageError(''); setNotice(''); setSigningOut(true); }
            else if (!busy) { setPassword(''); setSigningOut(false); }
          }} />
        {signingOut && <View style={{ paddingHorizontal: space[4], paddingBottom: space[3] }}>
          <Field label={c.password} value={password} onChangeText={setPassword} secureTextEntry revealable autoComplete="password" disabled={busy} onSubmitEditing={endOtherSessions} />
          {submitSignOut}
          <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => { setPassword(''); setSigningOut(false); }} />
        </View>}
      </ListGroup>
      <ErrorText>{workInHand && (switchError || pageError) === c.err_work_in_hand ? '' : (switchError || pageError)}</ErrorText>
      {!!notice && <View accessibilityLiveRegion="polite"><Txt>{notice}</Txt></View>}
    </Screen>
  </KeyboardAvoidingView>;
}
