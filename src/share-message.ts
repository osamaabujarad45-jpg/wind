// What a customer sends about an order (SPEC-trip-share-link.md, SPEC-parcel-recipient.md): the words follow the service, and
// only a parcel or shop order may carry its handover code, and only in a message the customer sends on purpose. The public
// /track link never shows it. Pure so the rules are testable without React Native.
import { fill } from './copy.ts';
import { normalizePhone, type Service } from './model.ts';

export type ShareStrings = Record<'shareMessage' | 'shareMessageParcel' | 'shareMessageShop' | 'shareCodeLine', string>;

/** The code the customer sees on the order screen: four digits, parcels and shop orders only (never a ride's trip code). */
export const shareableCode = (service: Service, code: string | null | undefined) =>
  service !== 'ride' && typeof code === 'string' && /^\d{4}$/.test(code) ? code : null;

/** Link text for the service; the handover code follows on its own line when one is given and the service allows it. */
export function shareMessage(c: ShareStrings, service: Service, url: string, code?: string | null) {
  const head = fill(service === 'ride' ? c.shareMessage : service === 'shop' ? c.shareMessageShop : c.shareMessageParcel, { url });
  const safe = shareableCode(service, code);
  return safe ? `${head}\n${fill(c.shareCodeLine, { code: safe })}` : head;
}

/** wa.me link for a West Bank mobile written +970, +972, 00970, 00972 or 05x: all one line, so all one link. Null for anything else. */
export function whatsappLink(phone: string | null | undefined, text: string) {
  const local = phone ? normalizePhone(phone) : null;
  return local ? `https://wa.me/970${local.slice(1)}?text=${encodeURIComponent(text)}` : null;
}

/** Opens WhatsApp; when it cannot open (not installed, blocked, or no number) the system share sheet takes the same text. */
export async function sendToRecipient(phone: string | null | undefined, text: string,
  io: { open: (url: string) => Promise<unknown>; share: (message: string) => Promise<unknown> }) {
  const link = whatsappLink(phone, text);
  if (link) {
    try { await io.open(link); return 'whatsapp' as const; } catch { /* fall through to the system sheet */ }
  }
  await io.share(text);
  return 'share' as const;
}
