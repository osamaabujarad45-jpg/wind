// Driver presence card (WP07). Presentation only: the parent makes the server calls and passes the state it has confirmed.
// Nothing reads as online until the parent says so. Stale, reconnecting, blocked and pending states never look ready, and
// automatic requests stay "not active" until requestsOn is true (the server reports eligibleForMatching:false today).
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CopyKey } from './copy';
import type { BackgroundResult } from './background-permission';
import { AvailabilitySign } from './captain-availability';
import { CaptainDisclosure } from './captain-disclosure';
import { Button, iconSize, type IconName, Reason, Row, Txt, useCopy } from './ui';
import { Banner, Note } from './wind-kit';
import { themedStyles, useTheme } from './theme-context';
import { space } from './theme';
import { backgroundLocationEnabled } from './background-location';

// The server accepts only consentVersion 1; the consent text in copy.ts is version 1.
export const PRESENCE_CONSENT_VERSION = 1;

export type PresenceState = 'offline' | 'starting' | 'online' | 'stale' | 'reconnecting' | 'busy' | 'unavailable' | 'ineligible' | 'permission_denied';

export type DriverPresenceCardProps = {
  state: PresenceState;
  consentAccepted?: boolean; // consent recorded for PRESENCE_CONSENT_VERSION. When false, going online opens the consent panel first.
  requestsOn?: boolean; // true only when the server reports eligibleForMatching. Until then the card says requests are not active.
  pending?: boolean; // a command is in flight: both controls wait, with a reason under them.
  error?: string | null; // last command failure, already translated by the parent.
  startDisabled?: boolean; // the parent holds going online: job status not loaded yet, or a job in progress.
  startReason?: string; // why startDisabled holds, one sentence under the go-online control.
  lead?: boolean; // availability is the main decision on a board with no job to show.
  onConsentAndEnable: () => void; // the driver's go-online tap (consent recorded), or "Agree and go online". Never called on mount.
  onConsentOpenChange: (open: boolean) => void;
  onDisable: () => void; // go offline. Always allowed, even while stale, reconnecting or busy.
  onOpenSettings?: () => void; // permission_denied only: opens the OS settings for location.
};

const VIEW: Record<PresenceState, { icon: IconName; tone: 'muted' | 'blue' | 'olive' | 'warn' | 'error'; title: CopyKey; body: CopyKey }> = {
  offline: { icon: 'power-outline', tone: 'muted', title: 'presence_offline_title', body: 'presence_offline_body' },
  starting: { icon: 'sync-outline', tone: 'blue', title: 'presence_starting_title', body: 'presence_starting_body' },
  online: { icon: 'radio-outline', tone: 'olive', title: 'presence_online_title', body: 'presence_online_body' },
  stale: { icon: 'time-outline', tone: 'warn', title: 'presence_stale_title', body: 'presence_stale_body' },
  reconnecting: { icon: 'sync-outline', tone: 'blue', title: 'presence_reconnecting_title', body: 'presence_reconnecting_body' },
  busy: { icon: 'navigate-outline', tone: 'blue', title: 'presence_busy_title', body: 'presence_busy_body' },
  unavailable: { icon: 'cloud-offline-outline', tone: 'muted', title: 'presence_unavailable_title', body: 'presence_unavailable_body' },
  ineligible: { icon: 'shield-outline', tone: 'error', title: 'presence_ineligible_title', body: 'presence_ineligible_body' },
  permission_denied: { icon: 'location-outline', tone: 'warn', title: 'presence_permission_title', body: 'presence_permission_body' },
};

// Going online is blocked for these states; the reason sentence under the button says what would unblock it.
const BLOCKED: Partial<Record<PresenceState, CopyKey>> = {
  permission_denied: 'presence_reason_permission', ineligible: 'presence_reason_ineligible', unavailable: 'presence_reason_unavailable',
};

// The board keeps the consent controls after the disclosure in the scroll body.
export function useDriverPresencePanel({ state, consentAccepted = false, requestsOn = false, pending = false, error, startDisabled = false, startReason, lead,
  onConsentAndEnable, onConsentOpenChange, onDisable, onOpenSettings }: DriverPresenceCardProps, consenting: boolean) {
  const { tones } = useTheme();
  const styles = useStyles();
  const { c } = useCopy();
  const view = VIEW[state], tone = tones[view.tone];
  const waiting = pending || state === 'starting';
  const blocker = BLOCKED[state];
  const showConnect = state === 'offline' || !!blocker;
  const showDisconnect = state === 'online' || state === 'stale' || state === 'reconnecting' || state === 'busy' || state === 'starting';
  const connectHeld = waiting || !!blocker || startDisabled;
  const connectReason = waiting ? c.presence_reason_pending : blocker ? c[blocker] : startDisabled ? startReason : undefined;
  const showBackgroundConsent = Platform.OS === 'web' || backgroundLocationEnabled();

  const status = <View accessibilityLiveRegion="polite" style={{ gap: space[2] }}>
    {lead ? <AvailabilitySign on={state === 'online'} title={c[view.title]} icon={view.icon} tone={view.tone === 'muted' ? undefined : tone.fg}
      detail={[c[view.body], state === 'online' && (requestsOn ? c.presence_requests_on : c.presence_requests_off)].filter(Boolean).join(' ')} />
      : <View>
        <Row gap={space[2]}>
          <Ionicons name={view.icon} size={iconSize.md} color={tone.fg} />
          <Txt variant="title" style={{ flex: 1, color: tone.fg }}>{c[view.title]}</Txt>
        </Row>
        <Txt variant="caption">{c[view.body]}</Txt>
        {state === 'online' && <Txt variant="caption">{requestsOn ? c.presence_requests_on : c.presence_requests_off}</Txt>}
      </View>}
    {!!error && <Banner icon="alert-circle-outline" tone="problem" role="alert" text={error} />}
    {connectReason && (showConnect || showDisconnect && waiting) && <Reason>{connectReason}</Reason>}
  </View>;

  const disclosure = consenting && <View style={styles.consent}>
    <Txt variant="label" style={styles.gap}>{c.presence_consent_before_h}</Txt>
    <Txt variant="body">{c.presence_consent_before_body}</Txt>
    <Txt variant="label" style={styles.gap}>{c.presence_consent_job_h}</Txt>
    <Txt variant="body">{c.presence_consent_job_body}</Txt>
    <Txt variant="label" style={styles.gap}>{c.presence_consent_permission_h}</Txt>
    <Txt variant="body">{c.presence_consent_foreground}</Txt>
    {showBackgroundConsent && <>
      <Txt variant="label" style={styles.gap}>{c.presence_consent_background_h}</Txt>
      <Txt variant="body">{c.presence_consent_background}</Txt>
    </>}
    <View style={styles.actions}>
      <Button title={c.presence_consent_agree} icon="checkmark-circle-outline" disabled={connectHeld || state !== 'offline'}
        reason={connectReason} onPress={() => { onConsentOpenChange(false); onConsentAndEnable(); }} />
      <Button title={c.presence_consent_not_now} variant="ghost" onPress={() => onConsentOpenChange(false)} />
    </View>
  </View>;

  const connect = !consenting && (state === 'permission_denied' && onOpenSettings
    ? <Button title={c.presence_open_settings} icon="settings-outline" onPress={onOpenSettings} />
    : showConnect && <Button title={c.presence_go_online} icon="radio-outline" disabled={connectHeld}
      onPress={() => consentAccepted ? onConsentAndEnable() : onConsentOpenChange(true)} />);
  const disconnect = showDisconnect && <Button title={c.presence_go_offline} icon="power-outline" variant="ghost" disabled={waiting} onPress={onDisable} />;
  return { status, disclosure, connect, disconnect };
}

// Optional and tapped on its own: never requested from going online, mount or an effect. Denial, or a provider that is off,
// is a safe result that keeps foreground sharing. A granted permission still promises no background callbacks.
// Location switched off on the phone has its own words and Settings target. A refusal reads "not on" and offers Settings; a build
// without background mode reads "not on" too, but Settings cannot change that, so it offers nothing.
export function BackgroundLocationAction({ onRequest, onOpenSettings }: {
  onRequest: () => Promise<BackgroundResult>;
  /** Opens the phone's location switch when `deviceOff`, else the app's permission page. */
  onOpenSettings?: (deviceOff: boolean) => void;
}) {
  const styles = useStyles();
  const { c } = useCopy();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<BackgroundResult | null>(null);
  async function ask() {
    setAsking(true);
    try { setResult(await onRequest()); }
    catch { setResult('refused'); }
    finally { setAsking(false); }
  }
  return <View>
    <CaptainDisclosure icon="location-outline" label={c.presence_bg_title} expanded={open} onPress={() => setOpen(value => !value)} />
    {open && <View style={styles.consent}>
      <Txt variant="body">{c.presence_bg_body}</Txt>
      {Platform.OS === 'android' && <Txt variant="caption">{c.presence_bg_android}</Txt>}
      <Button title={c.presence_bg_action} icon="location-outline" variant="outline" loading={asking} onPress={() => { void ask(); }} />
      {result && <View accessibilityLiveRegion="polite">
        <Note icon={result === 'granted' ? 'checkmark-circle-outline' : 'alert-circle-outline'} tone={result === 'granted' ? undefined : 'attention'}>
          {result === 'granted' ? c.presence_bg_granted : result === 'device_off' ? c.presence_bg_device_off : c.presence_bg_not_on}
        </Note>
        {(result === 'refused' || result === 'device_off') && onOpenSettings && <Button title={c.presence_open_settings} variant="ghost" icon="settings-outline" onPress={() => onOpenSettings(result === 'device_off')} />}
      </View>}
    </View>}
  </View>;
}

const useStyles = themedStyles(() => StyleSheet.create({
  gap: { marginTop: space[1] },
  actions: { gap: space[2] },
  consent: { gap: space[2], paddingVertical: space[3] },
}));
