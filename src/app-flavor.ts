// Pure flavor & permission contract shared by runtime checks, scripts, and tests (no RN/Expo imports).
export type AppFlavor = 'consumer' | 'captain' | 'control';

export const CONSUMER_PACKAGE = 'ps.wind.app';
export const CAPTAIN_PACKAGE = 'ps.wind.app.captain';
export const CONTROL_PACKAGE = 'ps.wind.app.control';

export const CONSUMER_BLOCKED_LOCATION_PERMISSIONS = [
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
] as const;

export function flavorSupportsBackgroundLocation(flavor: AppFlavor): boolean {
  return flavor === 'captain';
}

export function expectedAndroidPackageForFlavor(flavor: AppFlavor): string {
  if (flavor === 'captain') return CAPTAIN_PACKAGE;
  if (flavor === 'control') return CONTROL_PACKAGE;
  return CONSUMER_PACKAGE;
}
