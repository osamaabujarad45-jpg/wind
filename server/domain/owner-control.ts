import type { IncomingMessage } from 'node:http';

export const privateAdminEnabled = () => process.env.NODE_ENV === 'production' || process.env.WIND_CONTROL_OWNER_ID !== undefined;

export const suppressAdminPush = (role: string) => role === 'admin' && privateAdminEnabled();

// Caddy sets the marker only on the private listener reached through the operator's SSH tunnel.
// The public listener strips it. Check the immediate peer and private Host independently.
export function adminRequestAllowed(id: number, role: string, req: IncomingMessage, status: string) {
  if (role !== 'admin') return true;
  const owner = process.env.WIND_CONTROL_OWNER_ID;
  if (!privateAdminEnabled()) return true;
  const peer = req.socket.remoteAddress;
  return status === 'active' && Number.isSafeInteger(id) && id > 0 && String(id) === owner
    && (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1')
    && req.headers.host === '127.0.0.1:4142'
    && req.headers['x-wind-control'] === 'owner-pc';
}
