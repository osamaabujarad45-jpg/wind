// Hold your picture in the tab bar and your profiles slide open above it. Keep the finger down, slide to one, let go: the app
// turns into that profile. Letting go in place leaves the rows open to tap; the account tab itself still opens with a tap.
// It stands over the whole app (src/app/_layout.tsx), so it outlives the navigation it causes.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Art, type ArtName, type HeroName } from './art';
import { ArtScene } from './art-scene';
import type { Copy } from './copy';
import { isolate, type AccountMode } from './model';
import Moving, { cubicBezier, useReducedMotion } from './motion';
import { dockRelease, profileDock, type DockRow } from './profile-dock-state';
import { captainStateLabel, shopStateLabel, useProfileSwitch } from './profile-switch';
import { useSession, type Me } from './session';
import { apiSessionRevision } from './api';
import { motion, radius, space } from './theme';
import { useTheme } from './theme-context';
import { Avatar, Button, fill, haptic, Press, Txt, useCopy } from './ui';

const home = { personal: '/', captain: '/driver', shop: '/merchant' } as const;
/** The scene each profile opens with. */
const scene: Record<AccountMode, { main: HeroName; side: ArtName }> = { personal: { main: 'pin', side: 'bag' }, captain: { main: 'car', side: 'key' }, shop: { main: 'store', side: 'basket' } };

export interface DockEntry { key: string; mode?: AccountMode; to?: '/captain-apply' | '/merchant'; name: string; state?: string; art?: ArtName; disabled?: boolean }

/** Always in the same places: Personal nearest the thumb, then Captain, then the shop. One not opened yet offers to open. */
export function dockEntries(me: Me | null, c: Copy): DockEntry[] {
  const profile = me?.accountProfile;
  if (!me || !profile) return [];
  const personal = profile.mode === 'personal';
  const entries: (DockEntry | false)[] = [
    profile.shop ? { key: 'shop', mode: 'shop', art: 'store', name: profile.shop.name,
      state: shopStateLabel(c, profile.shop.state) ?? (profile.shopOrdersOpen ? fill(c.profileShopOrders, { n: profile.shopOrdersOpen }) : c.profileShop) }
      : personal && !!me.capabilities?.enabledServices?.includes('shop') && { key: 'open-shop', to: '/merchant', art: 'store', name: c.merchantApplyTitle },
    profile.captain ? { key: 'captain', mode: 'captain', art: 'car', name: c.profileCaptain, disabled: !profile.captain.available && profile.mode !== 'captain',
      state: profile.captain.state === 'approved' ? profile.mode === 'captain' ? profile.captainOnline ? c.captainOnline : c.captainOffline : profile.captain.available ? undefined : c.err_captain_elsewhere : captainStateLabel(c, profile.captain.state) }
      : personal && { key: 'open-captain', to: '/captain-apply', art: 'car', name: c.profileApplyCaptain },
    { key: 'personal', mode: 'personal', name: me.user.name, state: c.profilePersonal },
  ];
  return entries.filter((entry): entry is DockEntry => !!entry);
}

const rise = { from: { opacity: 0, transform: [{ translateY: 46 }, { scale: 0.86 }] }, to: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] } };
const appear = { from: { opacity: 0 }, to: { opacity: 1 } }, vanish = { from: { opacity: 1 }, to: { opacity: 0 } };
const ease = cubicBezier(...motion.ease);
/** The row under the finger comes forward. */
const lift = { transitionProperty: 'transform', transitionDuration: '140ms', transitionTimingFunction: ease } as const;
const TURN_MS = 460, LEAVE_MS = 260;

export function ProfileDock() {
  const { phase, over, anchor } = useSyncExternalStore(profileDock.subscribe, profileDock.get, profileDock.get);
  const { me } = useSession();
  const { c, row, rtl } = useCopy();
  const { palette, colors, lines, floatShadow } = useTheme();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const { select, confirm, setConfirm, error, clearError, pending, done, setDone, profile } = useProfileSwitch();
  const entries = useMemo(() => dockEntries(me, c), [me, c]);
  const [leaving, setLeaving] = useState<AccountMode | null>(null);
  const stack = useRef<View>(null), boxes = useRef(new Map<string, { y: number; height: number }>()), started = useRef(0), before = useRef<HTMLElement | null>(null);
  const shown = phase !== 'closed' || !!confirm || !!error;

  const close = useCallback(() => { setConfirm(null); clearError(); profileDock.close(); }, [clearError, setConfirm]);
  const choose = useCallback((key: string) => {
    const entry = entries.find(item => item.key === key);
    if (!entry || entry.disabled) return;
    if (entry.to) { close(); router.push(entry.to); return; }
    if (!entry.mode || entry.mode === profile?.mode) { close(); return; }
    haptic.tap();
    void select(entry.mode);
  }, [close, entries, profile?.mode, select]);
  useEffect(() => { dockRelease.current = choose; return () => { dockRelease.current = null; }; }, [choose]);
  useEffect(() => () => profileDock.close(), []); // a gated or replaced session must not leave the shared gesture open

  // The rows tell the gesture where they stand; the finger is compared with that on every move, without a render.
  const placeSeq = useRef(0);
  const place = useCallback(() => {
    const node = stack.current, revision = apiSessionRevision(), seq = ++placeSeq.current;
    node?.measureInWindow((_x, top) => {
      // Native measurements can arrive after the modal was replaced, or after a newer layout.
      if (stack.current !== node || revision !== apiSessionRevision() || seq !== placeSeq.current) return;
      profileDock.place(entries.flatMap((entry): DockRow[] => {
        const box = boxes.current.get(entry.key);
        return box ? [{ key: entry.key, top: top + box.y, bottom: top + box.y + box.height, disabled: entry.disabled }] : [];
      }));
    });
  }, [entries]);

  // A tick under the finger for every profile it crosses.
  useEffect(() => { if (over) haptic.tap(); }, [over]);

  // The new profile fills the screen while the server answers, then the app is already there behind it.
  useEffect(() => { if (pending) started.current = Date.now(); }, [pending]);
  useEffect(() => {
    if (!done) return;
    const turned = setTimeout(() => {
      router.replace(home[done]);
      haptic.success();
      setLeaving(done); setDone(null); close();
    }, reduced ? 0 : Math.max(0, TURN_MS - (Date.now() - started.current)));
    return () => clearTimeout(turned);
  }, [close, done, reduced, setDone]);
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), reduced ? 0 : LEAVE_MS + 120);
    return () => clearTimeout(timer);
  }, [leaving, reduced]);

  useEffect(() => {
    if (!shown || Platform.OS !== 'android') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { if (!pending) close(); return true; });
    return () => back.remove();
  }, [close, pending, shown]);
  // Web: Escape closes, the first row takes the keyboard when the rows are buttons, and focus goes back where it was.
  useEffect(() => {
    if (Platform.OS !== 'web' || !shown) return;
    before.current = document.activeElement as HTMLElement | null;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); before.current?.focus?.({ preventScroll: true }); };
  }, [close, shown]);
  useEffect(() => {
    if (Platform.OS === 'web' && phase === 'open') (stack.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
  }, [phase]);

  const turning = pending ?? done ?? leaving;
  const target = entries.find(entry => entry.mode === turning);
  const asked = entries.find(entry => entry.mode === confirm);
  if (!profile || (!shown && !turning)) return null;
  const ground = turning === 'captain' ? lines.ride.tint : turning === 'shop' ? lines.shop.tint : palette.paper;
  const slide = (index: number) => reduced ? undefined : { animationName: rise, animationDuration: `${motion.appear.ms + 60}ms`,
    animationDelay: `${(entries.length - 1 - index) * 34}ms`, animationTimingFunction: ease, animationFillMode: 'both' as const };

  return <View style={[StyleSheet.absoluteFill, { zIndex: 20 }]} pointerEvents={leaving ? 'none' : 'auto'} accessibilityViewIsModal={!leaving}>
    {shown && !turning && <>
      <Moving.View style={[StyleSheet.absoluteFill, { backgroundColor: palette.shade }, !reduced && { animationName: appear, animationDuration: '180ms' }]}>
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={c.close} style={{ flex: 1 }} />
      </Moving.View>
      <View pointerEvents="box-none" style={[styles.place, { bottom: Math.max(space[4], height - (anchor || height) + space[2]) }]}>
        {asked ? <View style={[styles.panel, { backgroundColor: palette.card }, floatShadow]} accessibilityLiveRegion="polite">
          <Txt variant="title">{fill(c.profileSwitchTo, { profile: isolate(asked.name) })}</Txt>
          <Txt>{profile.mode === 'shop' ? fill(c.profileShopSwitch, { n: profile.shopOrdersOpen ?? 0 }) : c.profileOfflineSwitch}</Txt>
          <Button title={c.profileSwitch} onPress={() => { if (confirm) void select(confirm, true); }} />
          <Button title={c.cancel} variant="ghost" onPress={close} />
        </View> : <>
          {!!error && <View style={[styles.panel, { backgroundColor: palette.card }, floatShadow]} accessibilityLiveRegion="assertive"><Txt style={{ color: palette.error }}>{error}</Txt></View>}
          <View ref={stack} onLayout={place} accessibilityRole="radiogroup" accessibilityLabel={c.profileSwitch} style={{ gap: space[2] }}>
            {entries.map((entry, index) => {
              const current = entry.mode === profile.mode, under = over === entry.key;
              return <View key={entry.key} onLayout={event => { boxes.current.set(entry.key, event.nativeEvent.layout); place(); }}>
                <Moving.View style={slide(index)}>
                  {/* The card itself stays solid: a profile that cannot open yet dims its words, never lets the page show through. */}
                  <Moving.View style={[styles.card, { backgroundColor: under ? colors.action : palette.card, transform: [{ scale: under ? 1.05 : 1 }] }, floatShadow, !reduced && lift]}>
                    <Press onPress={() => choose(entry.key)} disabled={entry.disabled} accessibilityRole={entry.to ? 'button' : 'radio'} accessibilityState={entry.to ? undefined : { checked: current }}
                      accessibilityLabel={[entry.name, entry.state, current ? c.profileInUse : undefined].filter(Boolean).join(', ')}
                      style={[styles.row, { flexDirection: row }]}>
                      <Moving.View style={[styles.face, { transform: [{ scale: under ? 1.16 : 1 }] }, !reduced && lift]}>
                        {entry.art ? <Art name={entry.art} size={60} rtl={rtl} /> : <Avatar name={entry.name} size={48} />}
                      </Moving.View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Txt variant="title" numberOfLines={2} style={under && { color: colors.onAction }}>{isolate(entry.name)}</Txt>
                        {!!entry.state && <Txt variant="caption" numberOfLines={2} style={under && { color: colors.onAction }}>{entry.state}</Txt>}
                      </View>
                      {current ? <Ionicons name="checkmark-circle" size={24} color={under ? colors.onAction : palette.forest} />
                        : entry.to ? <Ionicons name="add" size={24} color={under ? colors.onAction : palette.secondary} /> : null}
                    </Press>
                  </Moving.View>
                </Moving.View>
              </View>;
            })}
          </View>
        </>}
      </View>
    </>}
    {!!turning && <Moving.View accessibilityLiveRegion="polite" style={[StyleSheet.absoluteFill, styles.turn, { backgroundColor: ground },
      !reduced && { animationName: leaving ? vanish : appear, animationDuration: `${leaving ? LEAVE_MS : 160}ms`, animationFillMode: 'both' as const, animationTimingFunction: ease }]}>
      <ArtScene {...scene[turning]} size={196} rtl={rtl} />
      <Txt variant="h1" style={{ textAlign: 'center' }}>{isolate(target?.name ?? '')}</Txt>
    </Moving.View>}
  </View>;
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: space[4], right: space[4], maxWidth: 440, gap: space[2] },
  card: { borderRadius: radius.xl },
  row: { minHeight: 80, borderRadius: radius.xl, paddingHorizontal: space[4], paddingVertical: space[2], alignItems: 'center', gap: space[3] },
  face: { width: 60, height: 60, alignItems: 'center', justifyContent: 'center' },
  panel: { borderRadius: radius.xl, padding: space[5], gap: space[3] },
  turn: { alignItems: 'center', justifyContent: 'center', gap: space[4], padding: space[6] },
});
