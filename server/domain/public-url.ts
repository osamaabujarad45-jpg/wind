// One rule for every web address the map shows, whether a customer typed it or it came from OpenStreetMap (WP18).
// http(s) only; a dotted host name (no IP address, no bare word); nothing before the host (no user name, password or e-mail) and
// no backslash; at most 240 characters once parsed. The parsed form is what is stored and opened, so the app, Android's Uri parser
// and a browser all read the same host.
import { PLACE_LIMITS } from '../../src/place-rules.ts';

export const MAX_PUBLIC_WEBSITE = PLACE_LIMITS.website;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const OTHER_SCHEME = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|vbscript|file|mailto|tel|sms|intent|content|blob):)/i;

/** The address in its parsed form, or '' when it is not a plain public web address. */
export function publicWebsite(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || /[\s\\<>"]/.test(text)) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : OTHER_SCHEME.test(text) ? '' : `https://${text}`;
  if (!withScheme) return '';
  let url: URL;
  try { url = new URL(withScheme); } catch { return ''; }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !HOST.test(url.hostname)) return '';
  return url.href.length <= MAX_PUBLIC_WEBSITE ? url.href : '';
}
