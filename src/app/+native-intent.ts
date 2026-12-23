import { Platform } from 'react-native';
import { clearSharedPayloads, getSharedPayloads } from 'expo-sharing';
import { OWNER_PROVISION_PREFIX } from '../owner-device';
import { incomingShareBookPathResolved } from '../shared-location';

// S-14: strict deep-link allowlist — external links may only open safe public/customer entry routes.
const ALLOWED_DEEP_LINK = /^(?:\/|\/track\/[a-f0-9]{64}|\/order\/\d+|\/book|\/auth|\/recovery-email|\/help|\/tour)(?:\?[^#]*)?$/i;

export function sanitizeIncomingPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith(OWNER_PROVISION_PREFIX)) return '/';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' && u.protocol !== 'wind:' && u.protocol !== 'wind-control:') return '/';
      const combined = `${u.pathname || '/'}${u.search}`;
      return ALLOWED_DEEP_LINK.test(combined) ? combined : '/';
    } catch { return '/'; }
  }
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return ALLOWED_DEEP_LINK.test(normalized) ? normalized : '/';
}

// REA 07 (G-U-52): Android `ACTION_SEND` (text/plain) shares land here via `expo-sharing` (`<scheme>://expo-sharing`).
// Incoming sharing is configured for Android only (calling getSharedPayloads on iOS without an app-group throws in SDK 57).
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | Promise<string> {
  if (typeof path === 'string' && path.startsWith(OWNER_PROVISION_PREFIX)) {
    return '/';
  }
  if (Platform.OS === 'android') {
    const isShareRoute = typeof path === 'string' && /(?:^|\/)expo-sharing(?:[/?#]|$)/i.test(path);
    let payloads: ReturnType<typeof getSharedPayloads> = [];
    try { payloads = getSharedPayloads(); } catch { payloads = []; }
    if (isShareRoute || payloads.length > 0) {
      const textPayload = payloads.find(p => (p.shareType === 'text' || p.shareType === 'url') && typeof p.value === 'string' && p.value.trim().length > 0);
      try { clearSharedPayloads(); } catch { /* ignore */ }
      return incomingShareBookPathResolved(textPayload?.value ?? '');
    }
  }
  return sanitizeIncomingPath(path);
}
