import { Platform } from 'react-native';
import { clearSharedPayloads, getSharedPayloads } from 'expo-sharing';
import { OWNER_PROVISION_PREFIX } from '../owner-device';
import { incomingShareBookPath } from '../shared-location';

// REA 07 (G-U-52): Android `ACTION_SEND` (text/plain) shares land here via `expo-sharing` (`<scheme>://expo-sharing`).
// Parse through the shared location parser and hand off to `/book` (pin-confirm step, or existing "not a place" error).
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (typeof path === 'string' && path.startsWith(OWNER_PROVISION_PREFIX)) {
    return '/';
  }
  if (Platform.OS !== 'web') {
    const isShareRoute = typeof path === 'string' && /(?:^|\/)expo-sharing(?:[/?#]|$)/i.test(path);
    const payloads = getSharedPayloads();
    if (isShareRoute || payloads.length > 0) {
      const textPayload = payloads.find(p => (p.shareType === 'text' || p.shareType === 'url') && typeof p.value === 'string' && p.value.trim().length > 0);
      clearSharedPayloads();
      return incomingShareBookPath(textPayload?.value ?? '');
    }
  }
  return path;
}
