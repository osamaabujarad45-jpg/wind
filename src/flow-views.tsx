// Wind 4 flow views (Group 6): D-Problem, D-NoShow, O-Cancel, and D-Call.
// Rebuilt with src/ui.tsx and src/wind-kit.tsx from tasks/WIND-DESIGN-HANDOFF-2026-12-07/screens/.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { cancelReasonsFor, type CancelReasonKey } from './cancel-reasons';
import { aloud, crowKm, isolate, ltr, orderCode, type Order } from './model';
import { kmLabel } from './map-math';
import { useReducedMotion } from './motion';
import { colors, palettes, radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { Avatar, Button, Card, fill, Press, Row, Txt, useCopy } from './ui';
import { MoneyLine, SafetyRow } from './wind-kit';

export const CAPTAIN_RELEASE_REASONS = ['traffic', 'emergency', 'too_far', 'other'] as const;
export type CaptainReleaseReasonKey = 'car_breakdown' | (typeof CAPTAIN_RELEASE_REASONS)[number];

/** Format a whole-second countdown as m:ss (tabular LTR), clamping negatives to 0:00. */
export function formatMmSs(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** D-Problem: captain's structured problem menu on the way to pickup or while waiting. */
export function ProblemSheetCard({ order, dueCents, waitingLeft, hasWaitingClock, canNoShow, busy, onCantFind, onNoShow, onRoadClosed, onRelease, onBack }: {
  order: Order;
  dueCents: number;
  waitingLeft: number;
  hasWaitingClock: boolean;
  canNoShow: boolean;
  busy: boolean;
  onCantFind: () => void;
  onNoShow: () => void;
  onRoadClosed: () => void;
  onRelease: (reason: CaptainReleaseReasonKey) => void;
  onBack: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money, row, rtl } = useCopy();
  const party = order.customerName ? isolate(order.customerName) : c.customer;
  const chevron = rtl ? 'chevron-back' : 'chevron-forward';
  const priceText = money(dueCents / 100);

  return <Card style={styles.sheetCard}>
    <Txt variant="h1" header>{c.problemTitle}</Txt>
    <Txt variant="caption" style={styles.num}>
      {`${ltr(orderCode(order.id))} · ${party} · ${priceText} ${c.cash}`}
    </Txt>
    <View style={styles.list}>
      {/* This sheet is for the way to the pickup and the pickup itself: for a shop order that is the shop, not the customer. */}
      {order.service !== 'shop' && <Press accessibilityRole="button" accessibilityLabel={aloud(fill(c.problemCantFind, { name: party }))}
        disabled={busy} onPress={onCantFind} style={[styles.menuRow, { flexDirection: row }]}>
        <View style={styles.menuGrow}>
          <Txt variant="title">{fill(c.problemCantFind, { name: party })}</Txt>
          <Txt variant="caption">{c.problemCantFindSub}</Txt>
        </View>
        <Ionicons name={chevron} size={20} color={palette.secondary} />
      </Press>}

      {order.service !== 'shop' && hasWaitingClock && <Press accessibilityRole="button"
        accessibilityLabel={aloud(fill(c.problemNotHere, { name: party }))}
        disabled={busy || !canNoShow} onPress={onNoShow}
        style={[styles.menuRow, { flexDirection: row }, styles.menuDivider, !canNoShow && styles.rowLocked]}>
        <View style={styles.menuGrow}>
          <Txt variant="title">{fill(c.problemNotHere, { name: party })}</Txt>
          <Txt variant="caption" style={styles.num}>
            {canNoShow ? c.problemNotHereReady : fill(c.problemNotHereLocked, { t: ltr(formatMmSs(waitingLeft)) })}
          </Txt>
        </View>
        {canNoShow && <Ionicons name={chevron} size={20} color={palette.secondary} />}
      </Press>}

      <Press accessibilityRole="button" accessibilityLabel={aloud(c.problemRoadClosed)}
        disabled={busy} onPress={onRoadClosed} style={[styles.menuRow, { flexDirection: row }, order.service !== 'shop' && styles.menuDivider]}>
        <View style={styles.menuGrow}>
          <Txt variant="title">{c.problemRoadClosed}</Txt>
          <Txt variant="caption">{fill(c.problemRoadClosedSub, { name: party })}</Txt>
        </View>
        <Ionicons name={chevron} size={20} color={palette.secondary} />
      </Press>

      {order.shop?.state !== 'handed_over' && <ReleaseActions party={party} priceText={priceText} busy={busy} onRelease={onRelease} />}
    </View>
    <SafetyRow icon="shield-outline">
      {fill(c.problemPriceSafe, { name: party })}
    </SafetyRow>
    <Button title={c.problemBack} variant="ghost" disabled={busy} hint={busy ? c.wait_busy : undefined} onPress={onBack} />
  </Card>;
}

function ReleaseActions({ party, priceText, busy, onRelease }: {
  party: string;
  priceText: string;
  busy: boolean;
  onRelease: (reason: CaptainReleaseReasonKey) => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row, rtl } = useCopy();
  const chevron = rtl ? 'chevron-back' : 'chevron-forward';
  const [pickingCancel, setPickingCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState<(typeof CAPTAIN_RELEASE_REASONS)[number] | null>(null);

  return <>
    <Press accessibilityRole="button" accessibilityLabel={aloud(c.problemCarBroke)}
      disabled={busy} onPress={() => onRelease('car_breakdown')} style={[styles.menuRow, { flexDirection: row }, styles.menuDivider]}>
      <View style={styles.menuGrow}>
        <Txt variant="title">{c.problemCarBroke}</Txt>
        <Txt variant="caption">{fill(c.problemCarBrokeSub, { name: party, p: priceText })}</Txt>
      </View>
      <Ionicons name={chevron} size={20} color={palette.secondary} />
    </Press>

    <Press accessibilityRole="button" accessibilityLabel={aloud(c.problemCancelJob)}
      accessibilityState={{ expanded: pickingCancel }}
      disabled={busy} onPress={() => setPickingCancel(open => !open)} style={[styles.menuRow, { flexDirection: row }, styles.menuDivider]}>
      <View style={styles.menuGrow}>
        <Txt variant="title" style={{ color: palette.error }}>{c.problemCancelJob}</Txt>
        <Txt variant="caption">{c.problemCancelJobSub}</Txt>
      </View>
      <Ionicons name={pickingCancel ? 'chevron-up' : chevron} size={20} color={palette.secondary} />
    </Press>

    {pickingCancel && <View style={styles.reasonPanel}>
      <Txt variant="label">{c.releaseWhyTitle}</Txt>
      <View accessibilityRole="radiogroup" accessibilityLabel={aloud(c.releaseWhyTitle)} style={[styles.chipsWrap, { flexDirection: row }]}>
        {CAPTAIN_RELEASE_REASONS.map(key => {
          const label = c[`releaseReason_${key}`];
          const on = cancelReason === key;
          return <Press key={key} accessibilityRole="radio" accessibilityLabel={aloud(label)}
            accessibilityState={{ checked: on }} disabled={busy}
            onPress={() => setCancelReason(key)}
            style={[styles.chip, on && { backgroundColor: palette.forest, borderColor: palette.forest }]}>
            <Txt variant="label" style={on ? { color: palette.onFill } : undefined}>{label}</Txt>
          </Press>;
        })}
      </View>
      <Button title={c.problemCancelJob} variant="danger" size="sm" loading={busy}
        disabled={busy || !cancelReason} reason={busy ? c.wait_busy : c.releaseWhyTitle}
        onPress={() => { if (cancelReason) onRelease(cancelReason); }} />
    </View>}
  </>;
}

/** D-NoShow: captain leaves without penalty once the free wait (5 minutes, or 7 when the rider extended it) finishes. */
export function NoShowDecisionCard({ riderName, waitedSeconds, callsTried, messagesSent, busy, onLeave, onWaitMore }: {
  riderName?: string | null;
  waitedSeconds: number;
  callsTried: number;
  messagesSent: number;
  busy: boolean;
  onLeave: () => void;
  onWaitMore: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, money } = useCopy();
  const party = riderName ? isolate(riderName) : c.customer;

  return <Card style={styles.sheetCard}>
    <Row gap={8}>
      <View style={[styles.dot, { backgroundColor: palette.warn }]} />
      <Txt variant="label" style={{ color: palette.warn }}>{c.noShowOver}</Txt>
    </Row>
    <Txt variant="display" style={styles.heroClock}>{ltr(formatMmSs(waitedSeconds))}</Txt>
    <Txt variant="h1" header>{fill(c.noShowTitle, { name: party })}</Txt>
    <Txt variant="body">{c.noShowBody}</Txt>
    <View style={styles.summaryBox}>
      <MoneyLine label={c.noShowCallsTried} value={String(callsTried)} />
      <MoneyLine label={c.noShowMessagesSent} value={String(messagesSent)} />
      <MoneyLine label={fill(c.noShowPays, { name: party })} value={money(0)} strong divider />
    </View>
    <SafetyRow tone="muted" icon="information-circle-outline">{fill(c.noShowCashRule, { name: party })}</SafetyRow>
    <Button title={fill(c.noShowLeave, { name: party })} loading={busy} disabled={busy} onPress={onLeave} />
    <Button title={c.noShowWaitMore} variant="outline" disabled={busy} hint={busy ? c.wait_busy : undefined} onPress={onWaitMore} />
  </Card>;
}

/** O-Cancel: rider/customer cancel panel showing free cash rule first, reason chips, Keep primary, Cancel error-text. */
export function CancelOrderCard({ order, busy, onKeep, onConfirmCancel }: {
  order: Order;
  busy: boolean;
  onKeep: () => void;
  onConfirmCancel: (reason: CancelReasonKey | null) => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles();
  const { c, row } = useCopy();
  const [picked, setReason] = useState<CancelReasonKey | null>(null);
  const reasons = cancelReasonsFor(order);
  const reason = picked && reasons.includes(picked) ? picked : null; // the captain can leave while this card is open
  const isRide = order.service === 'ride';
  const captain = order.driverName ? isolate(order.driverName) : '';
  const kmAway = order.driverId && order.driverLocation && order.pickupPoint
    ? crowKm(order.driverLocation, order.pickupPoint) : null;
  const captainLine = !captain ? ''
    : kmAway != null && kmAway >= 0.1
      ? fill(c.cancelCaptainKm, { name: captain, km: kmLabel(kmAway) })
      : fill(c.cancelCaptainOnWay, { name: captain });

  return <Card style={styles.sheetCard}>
    <Txt variant="h1" header>{isRide ? c.cancelRideTitle : c.cancelOrderTitle}</Txt>
    <Txt variant="body">
      {[isRide ? c.cancelFreeBody : c.cancelFreeOrderBody, captainLine].filter(Boolean).join(' ')}
    </Txt>
    <Txt variant="title">{c.cancelWhyTitle}</Txt>
    <View accessibilityRole="radiogroup" accessibilityLabel={aloud(c.cancelWhyTitle)} style={[styles.chipsWrap, { flexDirection: row }]}>
      {reasons.map(key => {
        const label = c[`cancelReason_${key}`];
        const on = reason === key;
        return <Press key={key} accessibilityRole="radio" accessibilityLabel={aloud(label)}
          accessibilityState={{ checked: on }} disabled={busy}
          onPress={() => setReason(on ? null : key)}
          style={[styles.chip, on && { backgroundColor: palette.forest, borderColor: palette.forest }]}>
          <Txt variant="label" style={on ? { color: palette.onFill } : undefined}>{label}</Txt>
        </Press>;
      })}
    </View>
    {!!order.driverId && <SafetyRow tone="muted" icon="information-circle-outline">{c.cancelPolicyNote}</SafetyRow>}
    <Button title={isRide ? c.keepMyRide : c.keepMyOrder} disabled={busy} hint={busy ? c.wait_busy : undefined} onPress={onKeep} />
    <Press accessibilityRole="button" accessibilityLabel={aloud(isRide ? c.cancelRideFree : c.cancelOrderFree)}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={() => onConfirmCancel(reason)} style={[styles.dangerTextBtn, { flexDirection: row, gap: 8 }]}>
      {busy && <ActivityIndicator size="small" color={palette.error} />}
      <Txt variant="title" style={{ color: palette.error }}>
        {isRide ? c.cancelRideFree : c.cancelOrderFree}
      </Txt>
    </Press>
  </Card>;
}

/** D-Call (Night surface): truthful trip-call sheet over native dialer with quick fallback to in-trip chat. */
export function TripCallModal({ visible, name, phone, onDial, onMessage, onClose }: {
  visible: boolean;
  name: string;
  phone: string;
  onDial: () => void;
  onMessage?: () => void;
  onClose: () => void;
}) {
  const { c, row } = useCopy();
  const styles = useStyles();
  const night = palettes.night;
  const party = name ? isolate(name) : c.customer;
  const still = useReducedMotion();
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose, visible]);

  return <Modal visible={visible} transparent animationType={still ? 'none' : 'fade'} onRequestClose={onClose}>
    <View accessibilityViewIsModal aria-modal style={[styles.callBackdrop, { backgroundColor: night.paper }]}>
      <View style={styles.callInner}>
        <Avatar name={name || c.customer} size={84} />
        <Txt variant="h1" center style={{ color: night.ink, marginTop: 12 }}>{party}</Txt>
        <Txt variant="body" center style={{ color: night.secondary }}>{c.callThroughWind}</Txt>
        <View style={[styles.callSkyBox, { flexDirection: row, backgroundColor: night.muted }]}>
          <Ionicons name="shield-outline" size={20} color={night.secondary} style={{ marginTop: 2 }} />
          <Txt variant="caption" style={{ flex: 1, color: night.ink }}>{c.callPrivacyNote}</Txt>
        </View>
        <View style={{ flex: 1 }} />
        <Row gap={16} style={{ justifyContent: 'center', alignItems: 'center' }}>
          <Press accessibilityRole="button" accessibilityLabel={aloud(`${c.callNow} ${party}`)}
            disabled={!phone} onPress={onDial} focusColor={colors.night.focus}
            style={[styles.callPrimaryBtn, { flexDirection: row, backgroundColor: night.forest }]}>
            <Ionicons name="call" size={24} color={night.onFill} />
            <Txt variant="title" style={{ color: night.onFill }}>{c.callNow}</Txt>
          </Press>
          <Press accessibilityRole="button" accessibilityLabel={aloud(c.close)} onPress={onClose} focusColor={colors.night.focus}
            style={[styles.callCloseBtn, { backgroundColor: night.error }]}>
            <Ionicons name="close" size={24} color={night.onFill} />
          </Press>
        </Row>
        {onMessage && <Press accessibilityRole="button" accessibilityLabel={aloud(c.callNoAnswerMsg)}
          onPress={onMessage} focusColor={colors.night.focus} style={styles.callMsgBtn}>
          <Txt variant="title" style={{ color: night.ink }}>{c.callNoAnswerMsg}</Txt>
        </Press>}
      </View>
    </View>
  </Modal>;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  sheetCard: { marginBottom: space[4], gap: space[3] },
  num: { fontVariant: ['tabular-nums'] },
  list: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair },
  menuRow: { alignItems: 'center', gap: space[3], paddingVertical: space[3], minHeight: sizes.row },
  menuDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair },
  menuGrow: { flex: 1, minWidth: 0, gap: 2 },
  rowLocked: { opacity: 0.6 },
  reasonPanel: { paddingVertical: space[3], gap: space[3], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair },
  dot: { width: space[2], height: space[2], borderRadius: space[1] },
  heroClock: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  summaryBox: { backgroundColor: palette.muted, borderRadius: radius.md, paddingHorizontal: space[4], paddingVertical: space[3] },
  chipsWrap: { flexWrap: 'wrap', gap: space[2] },
  chip: { minHeight: sizes.touchMin, paddingHorizontal: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: palette.secondary, backgroundColor: palette.card, alignItems: 'center', justifyContent: 'center' },
  dangerTextBtn: { minHeight: sizes.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[3] },
  callBackdrop: { flex: 1, paddingHorizontal: space[5], paddingTop: 72, paddingBottom: space[8] },
  callInner: { flex: 1, alignItems: 'center', gap: space[3] },
  callSkyBox: { alignItems: 'flex-start', gap: space[3], borderRadius: radius.md, padding: space[4], width: '100%', marginTop: space[2] },
  callPrimaryBtn: { alignItems: 'center', justifyContent: 'center', gap: space[2], minHeight: sizes.controlLg, paddingHorizontal: space[6], borderRadius: radius.pill },
  callCloseBtn: { width: sizes.controlLg, height: sizes.controlLg, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  callMsgBtn: { minHeight: sizes.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space[4], marginTop: space[2] },
}));
