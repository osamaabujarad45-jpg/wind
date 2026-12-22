import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Modal, Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useProfileSwitch, captainStateLabel, shopStateLabel } from './profile-switch';
import { useSession } from './session';
import { aloud, type AccountMode } from './model';
import { haptic, Button, Txt, useCopy, type IconName } from './ui';
import { useTheme } from './theme-context';
import { face, radius, sizes, space } from './theme';
import { maxScale } from './text-scale';
import { fill } from './copy';

export type DockGestureState = 'idle' | 'holding' | 'open' | 'selected' | 'cancelled';
export type DockGestureEvent =
  | { type: 'press' }
  | { type: 'hold' }
  | { type: 'move'; index: number | null }
  | { type: 'release'; index: number | null }
  | { type: 'cancel' }
  | { type: 'secondFinger' }
  | { type: 'unmount' };

/** The dock gesture has no UI dependencies, so a cancelled touch cannot commit a switch. */
export function dockGestureTransition(state: DockGestureState, event: DockGestureEvent): DockGestureState {
  if (event.type === 'unmount' || event.type === 'cancel' || event.type === 'secondFinger') return 'cancelled';
  if (state === 'idle' && event.type === 'press') return 'holding';
  if (state === 'holding' && event.type === 'hold') return 'open';
  if (state === 'open' && event.type === 'move' && event.index !== null) return 'selected';
  if (state === 'selected' && event.type === 'move') return event.index === null ? 'open' : 'selected';
  if ((state === 'open' || state === 'selected') && event.type === 'release') return event.index === null ? 'open' : 'selected';
  return state;
}

type ProfileEntry = {
  key: string;
  mode?: AccountMode;
  name: string;
  state?: string;
  icon: 'person' | 'car' | 'storefront' | 'add';
  disabled?: boolean;
};

export function buildProfileEntries(me: ReturnType<typeof useSession>['me'], c: ReturnType<typeof useCopy>['c']): ProfileEntry[] {
  if (!me?.accountProfile) return [];
  const profile = me.accountProfile;
  const entries: ProfileEntry[] = [{ key: 'personal', mode: 'personal', name: me.user.name, icon: 'person' }];
  if (profile.captain) entries.push({ key: 'captain', mode: 'captain', name: c.profileCaptain, icon: 'car',
    state: profile.captain.state === 'approved' ? profile.captainOnline ? c.captainOnline : c.captainOffline : captainStateLabel(c, profile.captain.state),
    disabled: !profile.captain.available });
  if (profile.shop) entries.push({ key: 'shop', mode: 'shop', name: profile.shop.name, icon: 'storefront',
    state: shopStateLabel(c, profile.shop.state) ?? (profile.shopOrdersOpen ? fill(c.profileShopOrders, { n: profile.shopOrdersOpen }) : undefined) });
  if (profile.mode === 'personal' && (!profile.captain || (!profile.shop && me.capabilities?.enabledServices.includes('shop'))))
    entries.push({ key: 'add', name: c.profileApplyCaptain, icon: 'add', state: c.merchantApplyTitle });
  return entries;
}

const home: Record<AccountMode, '/' | '/driver' | '/merchant'> = { personal: '/', captain: '/driver', shop: '/merchant' };

function Disc({ entry, current, selected, onPress, onHover, large = false }: {
  entry: ProfileEntry; current: boolean; selected: boolean; onPress: () => void; onHover?: () => void; large?: boolean;
}) {
  const { palette, colors } = useTheme();
  const { rtl, c } = useCopy();
  const disabled = !!entry.disabled;
  const size = large ? 88 : 64;
  const label = entry.mode ? entry.name : `${c.profileApplyCaptain}, ${entry.state}`;
  const icon: IconName = (entry.icon === 'person' ? 'person' : entry.icon === 'car' ? 'car-sport' : entry.icon === 'storefront' ? 'storefront' : 'add') as IconName;
  return <Pressable accessibilityRole="radio" accessibilityLabel={aloud(label)} accessibilityState={{ selected: current || selected, disabled }} disabled={disabled}
    onPress={onPress} onHoverIn={onHover} style={[styles.discPress, { flexDirection: rtl ? 'row-reverse' : 'row' }, rtl ? { alignItems: 'flex-start' } : { alignItems: 'flex-end' }]}>
    <View style={[styles.disc, { width: size, height: size, borderRadius: size / 2, backgroundColor: current || selected ? palette.forest : palette.card,
      borderColor: selected ? colors.focus : palette.field, transform: [{ scale: selected ? 1.08 : current ? 1 : 0.94 }], opacity: disabled ? 0.48 : 1 }]}> 
      {entry.icon === 'person' && <Text maxFontSizeMultiplier={maxScale} style={[styles.initial, { color: current || selected ? palette.lime : palette.ink }]}>{Array.from(entry.name.trim())[0] || '•'}</Text>}
      {entry.icon !== 'person' && <Ionicons name={icon} size={large ? 32 : 24} color={current || selected ? palette.lime : palette.ink} />}
    </View>
    <View style={styles.discCopy}>
      <Txt variant="label" numberOfLines={2} style={{ textAlign: rtl ? 'right' : 'left' }}>{entry.name}</Txt>
      {!!entry.state && <Txt variant="caption" numberOfLines={2} style={{ textAlign: rtl ? 'right' : 'left' }}>{entry.state}</Txt>}
    </View>
  </Pressable>;
}

export function ProfileDiscs({ entries, current, selected, onSelect, onPreview, large = true }: {
  entries: ProfileEntry[]; current?: AccountMode; selected?: AccountMode; onSelect: (entry: ProfileEntry) => void; onPreview?: (entry: ProfileEntry) => void; large?: boolean;
}) {
  return <View accessibilityRole="radiogroup" style={styles.stack}>{entries.map(entry => <Disc key={entry.key} entry={entry} current={entry.mode === current}
    selected={entry.mode !== undefined && entry.mode === selected} large={large} onPress={() => onSelect(entry)} onHover={onPreview ? () => onPreview(entry) : undefined} />)}</View>;
}

export function ProfileDock({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { me } = useSession();
  const { c, rtl } = useCopy();
  const { palette } = useTheme();
  const { select, confirm, setConfirm, error, busy, done, setDone, profile } = useProfileSwitch();
  const entries = useMemo(() => buildProfileEntries(me, c), [me, c]);
  const [selected, setSelected] = useState<AccountMode | undefined>(profile?.mode);
  const [transitioning, setTransitioning] = useState<AccountMode | null>(null);
  const state = useRef<DockGestureState>('idle');
  const target = entries.find(entry => entry.mode === selected);
  useEffect(() => { if (!visible) return; state.current = dockGestureTransition(state.current, { type: 'hold' }); haptic.tap();
    AccessibilityInfo.announceForAccessibility?.(c.profileSwitch); return () => { state.current = dockGestureTransition(state.current, { type: 'unmount' }); }; }, [visible, c.profileSwitch]);
  useEffect(() => {
    if (!done || done === profile?.mode) return;
    setTransitioning(done);
    const timer = setTimeout(() => { router.replace(home[done]); onClose(); setDone(null); }, 180);
    return () => clearTimeout(timer);
  }, [done, onClose, profile?.mode, setDone]);
  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose, visible]);
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [onClose, visible]);
  if (!me?.accountProfile) return null;
  const activeProfile = me.accountProfile;
  const choose = (entry: ProfileEntry) => {
    if (!entry.mode || entry.disabled) {
      if (!entry.mode) router.push('/captain-apply');
      return;
    }
    const previous = selected;
    setSelected(entry.mode);
    if (previous !== entry.mode) haptic.tap();
    state.current = dockGestureTransition(state.current, { type: 'move', index: entries.indexOf(entry) });
    void select(entry.mode);
  };
  const preview = (entry: ProfileEntry) => {
    if (!entry.mode || entry.disabled) return;
    if (selected !== entry.mode) haptic.tap();
    setSelected(entry.mode);
    state.current = dockGestureTransition(state.current, { type: 'move', index: entries.indexOf(entry) });
  };
  const confirmTarget = entries.find(entry => entry.mode === confirm);
  const sentence = confirmTarget ? fill(c.profileSwitchTo, { profile: confirmTarget.name }) : '';
  const warning = profile?.mode === 'shop' ? fill(c.profileShopSwitch, { n: profile.shopOrdersOpen ?? 0 }) : c.profileOfflineSwitch;
  const ground = transitioning === 'captain' ? palette.bluePale : transitioning === 'shop' ? palette.olivePale : palette.paper;
  return <Modal transparent visible={visible} animationType="none" onRequestClose={onClose} accessibilityViewIsModal>
    <View style={styles.modal}>
      <Pressable accessibilityRole="button" accessibilityLabel={c.close} onPress={onClose} style={styles.backdrop} />
      <View style={[styles.dock, rtl ? { left: space[3] } : { right: space[3] }]} accessible accessibilityLabel={c.profiles}>
        <View style={[styles.dockHeader, { flexDirection: rtl ? 'row-reverse' : 'row' }]}>
          <Txt variant="h2" header style={{ flex: 1 }}>{c.profiles}</Txt>
          <Pressable accessibilityRole="button" accessibilityLabel={c.close} onPress={onClose} style={styles.close}><Ionicons name="close" size={22} color={palette.ink} /></Pressable>
        </View>
        <ProfileDiscs entries={entries} current={activeProfile.mode} selected={selected} onSelect={choose} onPreview={preview} />
        {!!confirm && <View style={styles.confirm} accessibilityLiveRegion="polite">
          <Txt variant="label">{sentence}</Txt><Txt variant="caption">{warning}</Txt>
          <View style={{ flexDirection: rtl ? 'row-reverse' : 'row', gap: space[2] }}>
            <Button title={c.profileSwitch} loading={busy} disabled={busy} onPress={() => { if (confirm) void select(confirm, true); }} />
            <Button title={c.cancel} variant="ghost" disabled={busy} onPress={() => setConfirm(null)} />
          </View>
        </View>}
        {!!error && <Txt variant="caption" style={{ color: palette.error }}>{error}</Txt>}
        <Txt variant="caption" style={{ color: palette.secondary }}>{target?.name ?? c.profileSwitch}</Txt>
      </View>
      {!!transitioning && <View style={[StyleSheet.absoluteFill, styles.transition, { backgroundColor: ground }]} accessibilityLiveRegion="polite">
        <View style={styles.transitionDisc}><Txt variant="display" style={{ color: palette.ink }}>{entries.find(entry => entry.mode === transitioning)?.name}</Txt></View>
      </View>}
    </View>
  </Modal>;
}

export function dockMoveFromTouch(event: GestureResponderEvent) {
  return event.nativeEvent.pageY;
}

const styles = StyleSheet.create({
  modal: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(26,22,18,0.34)' },
  dock: { marginBottom: 76, width: 320, maxWidth: '92%', borderRadius: radius.lg, padding: space[3], backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  dockHeader: { minHeight: sizes.touchMin, alignItems: 'center', gap: space[2], marginBottom: space[2] },
  close: { width: sizes.touchMin, height: sizes.touchMin, alignItems: 'center', justifyContent: 'center' },
  stack: { gap: space[2] },
  discPress: { minHeight: 72, alignItems: 'center', gap: space[2] },
  disc: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  initial: { fontSize: 30, lineHeight: 52, fontFamily: face.semibold },
  discCopy: { flex: 1, minWidth: 0 },
  confirm: { gap: space[2], paddingTop: space[3], marginTop: space[2], borderTopWidth: 1, borderTopColor: '#E8E0D5' },
  transition: { alignItems: 'center', justifyContent: 'center' },
  transitionDisc: { maxWidth: '80%', alignItems: 'center' },
});
