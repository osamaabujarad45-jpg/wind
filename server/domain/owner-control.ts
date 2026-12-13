import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const privateAdminEnabled = () => process.env.NODE_ENV === 'production' || process.env.WIND_CONTROL_OWNER_ID !== undefined;

export const suppressAdminPush = (role: string) => role === 'admin' && privateAdminEnabled();

const SHA256_HEX = /^[0-9a-f]{64}$/;
const DEVICE_TOKEN_FORMAT = /^[A-Za-z0-9_-]{32,256}$/;

function ownerDeviceTokenValid(req: IncomingMessage): boolean {
  const expected = process.env.WIND_CONTROL_DEVICE_TOKEN_HASH?.trim().toLowerCase();
  if (!expected || !SHA256_HEX.test(expected)) return false;
  const distinct = req.headersDistinct?.['x-wind-control-device'];
  if (distinct !== undefined && distinct.length !== 1) return false;
  const supplied = distinct ? distinct[0] : req.headers['x-wind-control-device'];
  if (typeof supplied !== 'string' || !DEVICE_TOKEN_FORMAT.test(supplied)) return false;
  const actual = createHash('sha256').update(supplied).digest();
  const want = Buffer.from(expected, 'hex');
  return actual.length === want.length && timingSafeEqual(actual, want);
}

// Caddy sets the marker only on the private listener reached through the operator's SSH tunnel.
// The public listener strips it. Check the immediate peer and private Host independently, or a
// timing-safe 256-bit device token hash reserved for the owner's private Android control build.
export function adminRequestAllowed(id: number, role: string, req: IncomingMessage, status: string) {
  if (role !== 'admin') return true;
  const owner = process.env.WIND_CONTROL_OWNER_ID;
  if (!privateAdminEnabled()) return true;
  if (!(status === 'active' && Number.isSafeInteger(id) && id > 0 && String(id) === owner)) return false;
  const peer = req.socket.remoteAddress;
  const ownerPc = (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')
    && req.headers.host === '127.0.0.1:4142'
    && req.headers['x-wind-control'] === 'owner-pc';
  return ownerPc || ownerDeviceTokenValid(req);
}
