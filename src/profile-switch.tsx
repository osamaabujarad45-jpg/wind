// The switcher's entry points and row states (FLOWS-2026-11-26 §2.2). Everything here renders only when the server sends
// account profiles, so a single-profile build looks as before.
import { useCallback, useRef, useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import type { Copy } from './copy';
import type { AccountMode, CaptainProfileState, ProfilePreview } from './model';
import { useSession } from './session';
import { useTheme } from './theme-context';
import { fill, IconButton, useCopy } from './ui';

/** Updates waiting in a profile other than the one in use; the server counts only things the person can act on. */
export function useProfileUpdates() {
  return useSession().me?.accountProfile?.updates?.count ?? 0;
}

export const openProfiles = () => router.push('/profiles');

/** What a screen reader hears on any switcher entry point: what it opens, and whether something waits. */
export function profilesLabel(c: Copy, updates: number) {
  return updates ? `${c.profiles}, ${fill(c.profileUpdatesWaiting, { n: updates })}` : c.profiles;
}

export function ProfileDot() {
  const { palette } = useTheme();
  const { rtl } = useCopy();
  return <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
    style={[{ position: 'absolute', top: -2, width: 12, height: 12, borderRadius: 6, backgroundColor: palette.error, borderWidth: 2, borderColor: palette.card }, rtl ? { left: -2 } : { right: -2 }]} />;
}

/** The shortcut on a captain's map and on the shop's orders header. */
export function ProfileButton() {
  const { me } = useSession();
  const { c } = useCopy();
  const updates = useProfileUpdates();
  if (!me?.accountProfile) return null;
  return <View>
    <IconButton icon="person-circle-outline" label={profilesLabel(c, updates)} onPress={openProfiles} />
    {updates > 0 && <ProfileDot />}
  </View>;
}

/** Nothing for an approved captain: Online or Offline is known only for the session working in Captain mode. */
export function captainStateLabel(c: Copy, state: CaptainProfileState) {
  return state === 'approved' ? undefined : c[`profileState_${state}`];
}

/** Nothing for an approved shop: "Active" read as taking orders even while the owner had paused new ones. */
export function shopStateLabel(c: Copy, state: NonNullable<ProfilePreview['shop']>['state']) {
  return state === 'active' ? undefined : state === 'paused' ? c.profileState_paused : state === 'declined' ? c.profileState_rejected : c.profileState_under_review;
}

/** One guarded profile switch for the page, the account tab and the dock. */
export function useProfileSwitch() {
  const { me, switchMode } = useSession();
  const { c, err } = useCopy();
  const [confirm, setConfirm] = useState<AccountMode | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<AccountMode | null>(null);
  const [done, setDone] = useState<AccountMode | null>(null);
  const sending = useRef(false);

  const select = useCallback(async (mode: AccountMode, agreed = false) => {
    const profile = me?.accountProfile;
    if (!profile || sending.current) return false;
    setError('');
    if (profile.mode === mode) { setDone(mode); return true; }
    if (mode === 'captain' && profile.captain && !profile.captain.available) {
      setError(captainStateLabel(c, profile.captain.state) ?? c.err_captain_elsewhere);
      return false;
    }
    if (profile.mode === 'captain' && profile.workInHand) { setError(c.err_work_in_hand); return false; }
    if (profile.mode === 'captain' && profile.captainOnline && !agreed) { setConfirm(mode); return false; }
    if (profile.mode === 'shop' && (profile.shopOrdersOpen ?? 0) > 0 && !agreed) { setConfirm(mode); return false; }
    sending.current = true;
    setPending(mode);
    setConfirm(null);
    try {
      await switchMode(mode);
      setDone(mode);
      return true;
    } catch (cause) {
      setError(err(cause));
      return false;
    } finally {
      sending.current = false;
      setPending(null);
    }
  }, [c, err, me?.accountProfile, switchMode]);

  const clearError = useCallback(() => setError(''), []);
  /** `pending`: the profile the server is being asked for. `done`: the one it just gave. */
  return { select, confirm, setConfirm, error, clearError, pending, busy: !!pending, done, setDone, profile: me?.accountProfile };
}
