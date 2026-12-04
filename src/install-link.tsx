import { useEffect, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { API_URL } from './api';
import { IosInstallSheet } from './guide-coach';
import { hasSeenGuide, markGuideSeen } from './guides';
import { Button, useCopy } from './ui';

type Device = 'ios' | 'android' | 'other' | null; // null: nothing to install here (native app, or already on the Home Screen)
function installTarget(): Device {
  if (Platform.OS !== 'web') return null;
  const agent = navigator.userAgent;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches) return null;
  if (/iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(agent) ? 'android' : 'other';
}

/** The web app's way to the real install: the APK on Android, Safari's Add to Home Screen on iPhone, the download page elsewhere.
 *  Hidden inside the native app and inside an installed Home Screen app. iPadOS reports as a Mac with touch. On iPhone the
 *  three Safari taps open over the page (guide `ios_a2hs`); until they have been seen once the link is an outline, then text. */
export function InstallLink() {
  const { c } = useCopy();
  const [device] = useState(installTarget);
  const [steps, setSteps] = useState(false);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    let live = true;
    if (device === 'ios') void hasSeenGuide('ios_a2hs').then(value => { if (live) setSeen(value); });
    return () => { live = false; };
  }, [device]);
  if (!device) return null;
  if (device === 'ios') return <>
    <Button title={c.installIphone} icon="phone-portrait-outline" variant={seen ? 'ghost' : 'soft'} size="sm"
      onPress={() => { setSteps(true); setSeen(true); void markGuideSeen('ios_a2hs'); }} />
    <IosInstallSheet visible={steps} onClose={() => setSteps(false)} />
  </>;
  const android = device === 'android';
  return <Button title={android ? c.installAndroid : c.getTheApp} icon={android ? 'logo-android' : 'phone-portrait-outline'}
    variant={android ? 'soft' : 'ghost'} size="sm"
    onPress={() => { void Linking.openURL(`${API_URL}/install.html${android ? '#android' : ''}`).catch(() => undefined); }} />;
}
