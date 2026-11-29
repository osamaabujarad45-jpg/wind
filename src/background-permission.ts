/** Why background sharing is or is not on after the driver's tap: each cause has its own words and recovery. */
export type BackgroundResult = 'granted' | 'refused' | 'device_off' | 'unavailable';

/** Called only from a driver action after explaining why background access is optional. */
export async function requestBackgroundTracking(io:{foreground:()=>Promise<boolean>;current:()=>Promise<{granted:boolean}>;
  request:()=>Promise<{granted:boolean}>;provider:()=>Promise<{locationServicesEnabled:boolean;backgroundModeEnabled:boolean}>;
  services:()=>Promise<boolean>}):Promise<BackgroundResult> {
  // Foreground authority fails for a refusal or for location switched off on the phone; only the second is fixed in Settings > Location.
  if(!await io.foreground())return await io.services().catch(()=>true)?'refused':'device_off';
  const existing=await io.current(),permission=existing.granted?existing:await io.request();
  if(!permission.granted)return 'refused';
  const status=await io.provider();
  if(!status.locationServicesEnabled)return 'device_off';
  return status.backgroundModeEnabled?'granted':'unavailable';
}
