import type { DriverRecoveryState } from './use-driver-recovery';

export type OrderRecoveryBannerInput = {
  mine: boolean;
  hasRecovery: boolean;
  recoveryState: DriverRecoveryState['state'];
  recoveryOrderId?: number;
  actionError: string;
  pendingMessage: string;
  otherOrderMessage: string;
};

export type OrderRecoveryBannerState =
  | { kind: 'checking'; icon: 'sync-outline'; tone: 'neutral'; suppressActionError: false }
  | { kind: 'pending'; icon: 'cloud-upload-outline'; tone: 'attention'; suppressActionError: boolean }
  | { kind: 'other_order'; icon: 'alert-circle-outline'; tone: 'attention'; orderId: number; suppressActionError: boolean };

/** Derives the captain queued-command recovery banner state and whether it supersedes <ErrorText> ("say it once"). */
export function orderRecoveryBanner({
  mine,
  hasRecovery,
  recoveryState,
  recoveryOrderId,
  actionError,
  pendingMessage,
  otherOrderMessage,
}: OrderRecoveryBannerInput): OrderRecoveryBannerState | null {
  if (!mine || !hasRecovery) return null;
  const matchesPending = !!pendingMessage && actionError === pendingMessage;
  if (recoveryState === 'pending' || matchesPending) {
    return {
      kind: 'pending',
      icon: 'cloud-upload-outline',
      tone: 'attention',
      suppressActionError: matchesPending,
    };
  }
  if (recoveryState === 'other_order' && typeof recoveryOrderId === 'number' && Number.isSafeInteger(recoveryOrderId) && recoveryOrderId > 0) {
    return {
      kind: 'other_order',
      icon: 'alert-circle-outline',
      tone: 'attention',
      orderId: recoveryOrderId,
      suppressActionError: !!otherOrderMessage && actionError === otherOrderMessage,
    };
  }
  if (recoveryState === 'checking') {
    return {
      kind: 'checking',
      icon: 'sync-outline',
      tone: 'neutral',
      suppressActionError: false,
    };
  }
  return null;
}
