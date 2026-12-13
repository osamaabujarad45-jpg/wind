// Private Wind Control Android app (ps.wind.app.control) runtime device-token gate.
// Pure module (no React Native / Expo imports) so both src/api.ts and Node behavioral tests execute the exact same logic.
export const OWNER_CONTROL_PACKAGE = 'ps.wind.app.control';
export const OWNER_DEVICE_TOKEN_KEY = 'wind.ownerControlDeviceToken';
export const OWNER_PROVISION_PREFIX = 'wind-control://provision#token=';
export const OWNER_DEVICE_TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;
export const OWNER_DEVICE_LOCK = 'wind.owner.device';

export type OwnerDeviceStorage = {
  exclusive: <T>(run: () => Promise<T>, lock?: string) => Promise<T>;
  get: (key: string, required?: boolean) => Promise<string | null>;
  set: (key: string, value: string | null, required?: boolean) => Promise<unknown>;
};

/** Only the private locally-built Android Wind Control package may load or provision an owner-device token. */
export function isOwnerControlAndroidTarget(platformOs: string, androidPackage?: string | null): boolean {
  return platformOs === 'android' && androidPackage === OWNER_CONTROL_PACKAGE;
}

export function parseOwnerProvisionUrl(url: string | null | undefined): string | null {
  if (!url?.startsWith(OWNER_PROVISION_PREFIX)) return null;
  const candidate = url.slice(OWNER_PROVISION_PREFIX.length).trim();
  return OWNER_DEVICE_TOKEN_RE.test(candidate) ? candidate : null;
}

/**
 * Serialized initial load or one-time provisioning for the private Wind Control Android app.
 * - Never touches storage or linking when `enabled` is false (public ps.wind.app / web / iOS).
 * - Permits writes ONLY when the stored keystore value is strictly `null` (never overwrites existing valid or malformed values).
 */
export async function loadOrProvisionOwnerDeviceToken(options: {
  enabled: boolean;
  storage: OwnerDeviceStorage;
  getInitialUrl: () => Promise<string | null>;
  configure: (token: string | null) => void;
}): Promise<void> {
  if (!options.enabled) return;
  try {
    await options.storage.exclusive(async () => {
      const stored = await options.storage.get(OWNER_DEVICE_TOKEN_KEY);
      if (stored !== null) {
        if (OWNER_DEVICE_TOKEN_RE.test(stored)) options.configure(stored);
        return; // fail closed on malformed existing values; never overwrite
      }
      const candidate = parseOwnerProvisionUrl(await options.getInitialUrl());
      if (!candidate) return;
      await options.storage.set(OWNER_DEVICE_TOKEN_KEY, candidate);
      options.configure(candidate);
    }, OWNER_DEVICE_LOCK);
  } catch { /* fail closed: never grant owner-device access without a verified keystore read */ }
}

/**
 * Serialized one-time runtime link provisioning (`wind-control://provision#token=...`).
 * Serialized on the same lock as initial load so concurrent initial + runtime links cannot overwrite each other.
 */
export async function provisionOwnerDeviceTokenFromUrl(options: {
  enabled: boolean;
  url: string | null | undefined;
  storage: OwnerDeviceStorage;
  configure: (token: string | null) => void;
}): Promise<void> {
  if (!options.enabled) return;
  const candidate = parseOwnerProvisionUrl(options.url);
  if (!candidate) return;
  try {
    await options.storage.exclusive(async () => {
      const existing = await options.storage.get(OWNER_DEVICE_TOKEN_KEY);
      if (existing !== null) return; // one-time provisioning only; never overwrite an existing or malformed value
      await options.storage.set(OWNER_DEVICE_TOKEN_KEY, candidate);
      options.configure(candidate);
    }, OWNER_DEVICE_LOCK);
  } catch { /* fail closed */ }
}
