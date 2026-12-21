import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copy } from '../src/copy.ts';
import { orderRecoveryBanner } from '../src/order-recovery-banner.ts';

const base = {
  mine: true,
  hasRecovery: true,
  recoveryState: 'empty',
  recoveryOrderId: undefined,
  actionError: '',
  pendingMessage: copy.en.err_driver_command_pending,
  otherOrderMessage: copy.en.err_driver_command_other_order,
};

test('orderRecoveryBanner returns null for non-assigned viewers, non-recovery orders, and settled states', () => {
  assert.equal(orderRecoveryBanner({ ...base, mine: false, recoveryState: 'pending', actionError: base.pendingMessage }), null);
  assert.equal(orderRecoveryBanner({ ...base, mine: false, recoveryState: 'other_order', recoveryOrderId: 42 }), null);
  assert.equal(orderRecoveryBanner({ ...base, hasRecovery: false, recoveryState: 'checking' }), null);
  assert.equal(orderRecoveryBanner({ ...base, hasRecovery: false, recoveryState: 'pending', actionError: base.pendingMessage }), null);

  for (const recoveryState of ['empty', 'applied', 'rejected', 'conflict']) {
    assert.equal(orderRecoveryBanner({ ...base, recoveryState }), null, `${recoveryState} without pending error hides banner`);
    assert.equal(orderRecoveryBanner({ ...base, recoveryState, actionError: copy.en.err_wrong_code }), null);
  }
  assert.equal(orderRecoveryBanner({ ...base, recoveryState: 'other_order', recoveryOrderId: undefined }), null);
  assert.equal(orderRecoveryBanner({ ...base, recoveryState: 'other_order', recoveryOrderId: 0 }), null);
});

test('orderRecoveryBanner maps checking, pending, and other_order states and deduplicates ErrorText', () => {
  assert.deepEqual(
    orderRecoveryBanner({ ...base, recoveryState: 'checking' }),
    { kind: 'checking', icon: 'sync-outline', tone: 'neutral', suppressActionError: false },
  );

  // Pending from hook alone (e.g. background focus check failed offline)
  assert.deepEqual(
    orderRecoveryBanner({ ...base, recoveryState: 'pending' }),
    { kind: 'pending', icon: 'cloud-upload-outline', tone: 'attention', suppressActionError: false },
  );

  // Pending from actionError suppresses duplicate <ErrorText>, even while background retry checks
  for (const recoveryState of ['empty', 'checking', 'pending']) {
    assert.deepEqual(
      orderRecoveryBanner({ ...base, recoveryState, actionError: base.pendingMessage }),
      { kind: 'pending', icon: 'cloud-upload-outline', tone: 'attention', suppressActionError: true },
    );
  }

  // Other-order queued command offers direct navigation and suppresses matching ErrorText
  assert.deepEqual(
    orderRecoveryBanner({ ...base, recoveryState: 'other_order', recoveryOrderId: 88 }),
    { kind: 'other_order', icon: 'alert-circle-outline', tone: 'attention', orderId: 88, suppressActionError: false },
  );
  assert.deepEqual(
    orderRecoveryBanner({ ...base, recoveryState: 'other_order', recoveryOrderId: 88, actionError: base.otherOrderMessage }),
    { kind: 'other_order', icon: 'alert-circle-outline', tone: 'attention', orderId: 88, suppressActionError: true },
  );

  // Empty error copy never accidentally triggers suppression when actionError is empty
  assert.equal(orderRecoveryBanner({ ...base, pendingMessage: '', otherOrderMessage: '' }), null);
});

test('order screen uses Wind kit Banner for paused updates and captain recovery with zero duplicate errors', () => {
  for (const language of ['ar', 'en']) {
    for (const key of ['updatesPaused', 'retry', 'loadingState', 'err_driver_command_pending', 'err_driver_command_other_order']) {
      assert.ok(copy[language][key]?.trim(), `${language}.${key} is non-empty`);
    }
  }

  const source = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.match(source, /import \{[^}]*\bBanner\b[^}]*\} from '\.\.\/\.\.\/wind-kit';/);
  assert.doesNotMatch(source, /<ErrorText>\s*\{c\.updatesPaused\}\s*<\/ErrorText>/, 'no passive ErrorText for updatesPaused remains');

  const liveHeader = source.slice(source.indexOf('<MapSheet open={sheetShown}'), source.indexOf('footer={focusedPanel ? undefined : accept && dockAccept ?'));
  const nonLiveScreen = source.slice(source.indexOf('<Screen onRefresh={reload} footer={repeat}>'));
  const pausedBannerPattern = /\{error && <View accessibilityLiveRegion="polite" style=\{\{ marginBottom: space\[2\] \}\}><Banner icon="refresh-outline" text=\{c\.updatesPaused\} tone="attention" action=\{c\.retry\} onAction=\{\(\) => \{ void reload\(\); \}\} \/><\/View>\}/;
  assert.match(liveHeader, pausedBannerPattern, 'live MapSheet header upgrades updatesPaused to kit Banner with retry');
  assert.match(nonLiveScreen, pausedBannerPattern, 'non-live Screen header upgrades updatesPaused to kit Banner with retry');

  assert.match(source, /const driverRecovery = useDriverRecovery\([\s\S]*?setAdvanceLocked\(null\);\s*setActionError\(''\);/, 'captures driverRecovery and clears stale actionError when recovery completes');
  assert.match(liveHeader, /<ErrorText>\{recoveryBanner\?\.suppressActionError \? '' : \(rideStep\(order\) === 'locked' \|\| order\.safetyHold\) && actionError === c\.err_wrong_boarding_code \? c\.rideBoardingPinWrong : actionError\}<\/ErrorText>/, 'live header deduplicates actionError when recovery banner already shows it');
  assert.match(liveHeader, /\{recoveryBanner\?\.kind === 'checking' && <View accessibilityLiveRegion="polite" style=\{\{ marginBottom: space\[2\] \}\}><Banner icon="sync-outline" text=\{c\.bookingRecoveryChecking\} tone="neutral" \/><\/View>\}/);
  assert.match(liveHeader, /\{recoveryBanner\?\.kind === 'pending' && <View accessibilityLiveRegion="polite" style=\{\{ marginBottom: space\[2\] \}\}><Banner icon="cloud-upload-outline" text=\{c\.err_driver_command_pending\} tone="attention" action=\{c\.retry\} onAction=\{\(\) => \{ setActionError\(''\); void \(error \? reload\(\) : driverRecovery\.retry\(\)\); \}\} \/><\/View>\}/);
  assert.match(liveHeader, /\{recoveryBanner\?\.kind === 'other_order' && <View accessibilityLiveRegion="polite" style=\{\{ marginBottom: space\[2\] \}\}><Banner icon="alert-circle-outline" text=\{c\.err_driver_command_other_order\} tone="attention" action=\{orderCode\(recoveryBanner\.orderId\)\} onAction=\{\(\) => router\.push\(`\/order\/\$\{recoveryBanner\.orderId\}`\)\} \/><\/View>\}/);
});
