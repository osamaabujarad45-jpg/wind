import { useCallback, useEffect, useRef, useState } from 'react';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { api, ApiError, SUPPORT_URL } from '../api';
import { isolate, type AccountMode } from '../model';
import { captainStateLabel, shopStateLabel, useProfileSwitch } from '../profile-switch';
import { useSession } from '../session';
import { Avatar, BoundedFooter, Button, ErrorText, Field, fill, Header, ListGroup, ListRow, Row, Screen, Txt, useCopy } from '../ui';

const home = { personal: '/', captain: '/driver', shop: '/merchant' } as const;

export default function Profiles() {
  const { me, refreshAccount } = useSession();
  const { c, err, openLink } = useCopy();
  const switcher = useProfileSwitch();
  const profile = me?.accountProfile;
  const { notice: noticeRef } = useLocalSearchParams<{ notice?: string }>();
  const [done, setDone] = useState<AccountMode | null>(null);
  const { select, confirm, setConfirm, error: switchError, busy: switchBusy, done: switchDone } = switcher;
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
  useEffect(() => { if (switchDone) setDone(switchDone); }, [switchDone]);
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
  }, [done, mode, validNotice, refreshOnce, c.profileUpdateUnavailable]);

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
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Screen footer={footer ? <BoundedFooter>{footer}</BoundedFooter> : undefined}>
      <Header title={c.profiles} back />
      {me && <Row gap={12} style={{ paddingVertical: 12, marginBottom: 12 }}>
        <Avatar name={me.user.name} size={52} />
        <Txt variant="display" header style={{ flex: 1 }}>{isolate(me.user.name)}</Txt>
      </Row>}
      <ProfileDiscs profile={profile} name={me?.user.name ?? ''} c={c} current={profile.mode} selected={confirm ?? undefined} onSelect={mode => { void select(mode); }} />
      {primary !== 'update' && switchUpdate}
      {!noticeRef && profile.updates?.ref && <ListGroup bare><ListRow icon="notifications-outline"
        label={fill(c.profileUpdatesWaiting, { n: profile.updates.count })} disabled={busy}
        onPress={() => router.replace({ pathname: '/profiles', params: { notice: profile.updates!.ref! } })} /></ListGroup>}
      {workInHand && <ErrorText>{c.err_work_in_hand}</ErrorText>}
      <ListGroup bare>
        <ListRow below icon="person-circle-outline" label={c.profilePersonal} value={rowState('personal')} disabled={busy} onPress={() => select('personal')} />
        {profile.captain && <View>
          <ListRow below icon="car-outline" label={c.profileCaptain} value={rowState('captain', captainState)} disabled={busy}
            expanded={profile.captain.available ? undefined : statusOpen}
            onPress={() => { if (profile.captain?.available) void select('captain'); else setStatusOpen(open => !open); }} />
          {statusOpen && !profile.captain.available && <ListRow
            label={SUPPORT_URL?.startsWith('https://wa.me/') ? c.whatsappSupport : c.support}
            icon={SUPPORT_URL?.startsWith('https://wa.me/') ? 'logo-whatsapp' : 'chatbubble-ellipses-outline'} disabled={busy}
            onPress={() => { if (SUPPORT_URL) openLink(SUPPORT_URL); else router.push('/support'); }} />}
        </View>}
        {profile.shop && <ListRow below multiline icon="storefront-outline" label={isolate(profile.shop.name)} value={rowState('shop',
          shopStateLabel(c, profile.shop.state), profile.shopOrdersOpen ? fill(c.profileShopOrders, { n: profile.shopOrdersOpen }) : undefined)}
          disabled={busy} onPress={() => select('shop')} />}
      </ListGroup>
      {confirm && !workInHand && primary !== 'confirm' && <View style={{ gap: 8, marginBottom: 16 }}>
        {switchWarning}
        {submitSwitch}
        <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => setConfirm(null)} />
      </View>}
      {profile.mode === 'personal' && (!profile.captain || (!profile.shop && me?.capabilities?.enabledServices.includes('shop'))) && <ListGroup bare>
        {!profile.captain && <ListRow icon="car-outline" label={c.profileApplyCaptain} disabled={busy}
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
        {signingOut && <View style={{ paddingHorizontal: 14 }}>
          <Field label={c.password} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" disabled={busy} onSubmitEditing={endOtherSessions} />
          {submitSignOut}
          <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => { setPassword(''); setSigningOut(false); }} />
        </View>}
      </ListGroup>
      <ErrorText>{workInHand && (switchError || pageError) === c.err_work_in_hand ? '' : (switchError || pageError)}</ErrorText>
      {!!notice && <View accessibilityLiveRegion="polite"><Txt>{notice}</Txt></View>}
    </Screen>
  </KeyboardAvoidingView>;
}

/** The page keeps the same thumb-sized profile choices visible before the settings rows. */
function ProfileDiscs({ profile, name, c, current, selected, onSelect }: {
  profile: NonNullable<ReturnType<typeof useSession>['me']>['accountProfile']; name: string; c: ReturnType<typeof useCopy>['c'];
  current: AccountMode; selected?: AccountMode; onSelect: (mode: AccountMode) => void;
}) {
  if (!profile) return null;
  const choices: { mode: AccountMode; label: string; state?: string }[] = [{ mode: 'personal', label: name }];
  if (profile.captain) choices.push({ mode: 'captain', label: c.profileCaptain,
    state: profile.captain.state === 'approved' ? profile.captainOnline ? c.captainOnline : c.captainOffline : captainStateLabel(c, profile.captain.state) });
  if (profile.shop) choices.push({ mode: 'shop', label: profile.shop.name,
    state: shopStateLabel(c, profile.shop.state) ?? (profile.shopOrdersOpen ? fill(c.profileShopOrders, { n: profile.shopOrdersOpen }) : undefined) });
  return <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
    {choices.map(choice => <Button key={choice.mode} title={`${choice.label}${choice.state ? ` · ${choice.state}` : ''}`} size="lg"
      variant={choice.mode === (selected ?? current) ? 'primary' : 'outline'} onPress={() => onSelect(choice.mode)} />)}
  </Row>;
}
