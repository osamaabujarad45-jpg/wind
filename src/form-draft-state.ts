// What a half-filled form keeps, and what may come back from it. Pure, so the tests read it without a browser.
import { clampParcelPieceCount, isServiceCity, isServiceStop, optionsFor, type CashPayer, type CityId, type Point, type Service } from './model.ts';
import { shopCheckoutLimits } from './shop-checkout.ts';

export type DraftStop = { city: CityId; chosen: boolean; point: Point | null; note: string };
export type BookingDraft = { service: Service; from: DraftStop; to: DraftStop; contact: string; detail: string; option: string;
  recipientName: string; recipientPhone: string; rider: string | null; when: 'now' | 'later'; slot: number | null;
  pieces: number; loadingHelp: boolean; payer: CashPayer };
export type DeliveryDraft = { address: { point: Point | null; note: string } | null; contact: string | null; limit: number; shopNote?: string };

const words = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
const place = (value: unknown): Point | null => {
  const { latitude, longitude } = (value ?? {}) as Partial<Point>;
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude!) <= 90 && Math.abs(longitude!) <= 180 ? { latitude: latitude!, longitude: longitude! } : null;
};
function stop(value: unknown): DraftStop | null {
  const saved = (value ?? {}) as Partial<DraftStop>, point = place(saved.point);
  if (!isServiceCity(saved.city) || (point && !isServiceStop(saved.city, point))) return null; // the served towns can change meanwhile
  return { city: saved.city, chosen: saved.chosen === true, point, note: words(saved.note, 200) };
}

/** Null when any part of the route is no longer served. Consents (prohibited goods, the rider's agreement) are never kept: they are given again. */
export function readBookingDraft(raw: unknown, services: readonly Service[], now: number): BookingDraft | null {
  const saved = (raw ?? {}) as Partial<BookingDraft>, from = stop(saved.from), to = stop(saved.to);
  if (!from || !to || !saved.service || saved.service === 'shop' || !services.includes(saved.service)) return null;
  const options = optionsFor(saved.service) as readonly string[];
  const slot = saved.when === 'later' && Number.isSafeInteger(saved.slot) && saved.slot! > now ? saved.slot! : null;
  return { service: saved.service, from, to, contact: words(saved.contact, 20), detail: words(saved.detail, 300),
    option: options.includes(saved.option ?? '') ? saved.option! : options[0]!, recipientName: words(saved.recipientName, 60), recipientPhone: words(saved.recipientPhone, 20),
    rider: typeof saved.rider === 'string' ? words(saved.rider, 20) : null, when: saved.when === 'later' ? 'later' : 'now', slot,
    pieces: clampParcelPieceCount(Number(saved.pieces) || 1), loadingHelp: saved.loadingHelp === true, payer: saved.payer === 'recipient' ? 'recipient' : 'sender' };
}

export function readDeliveryDraft(raw: unknown): DeliveryDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const saved = raw as Partial<DeliveryDraft>;
  return { address: saved.address ? { point: place(saved.address.point), note: words(saved.address.note, 200) } : null,
    contact: typeof saved.contact === 'string' ? words(saved.contact, 20) : null,
    limit: typeof saved.limit === 'number' && Number.isFinite(saved.limit) && saved.limit >= 0 && saved.limit <= 0.5 ? saved.limit : shopCheckoutLimits[1],
    ...(typeof saved.shopNote === 'string' && saved.shopNote ? { shopNote: words(saved.shopNote, 300) } : {}) };
}

/** The page itself started at this address, so an unfinished form here was cut off by a reload, not left by its owner. */
export const cutOff = (startedAt: string | undefined, here: string, savedAt: unknown) => {
  if (!startedAt || savedAt !== here) return false;
  try { const url = new URL(startedAt); return url.pathname + url.search === here; } catch { return false; }
};
