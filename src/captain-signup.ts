// Pure validation and state helpers for Wind 4 Captain sign-up (Group 7: Q-CaptainCar, Q-CaptainPapers, Q-DocCamera).
import type { Vehicle } from './model';

export const REQUIRED_CAPTAIN_PAPERS = ['licence', 'registration', 'selfie'] as const;
export type CaptainPaperKey = (typeof REQUIRED_CAPTAIN_PAPERS)[number];

export type CaptainPaperCapture = {
  kind: 'file' | 'reference';
  label: string;
  byteSize?: number;
  width?: number;
  height?: number;
  capturedAt: number;
};

export type CarStepInput = {
  vehicle: Vehicle;
  make: string;
  colour: string;
  year: string;
  plate: string;
  seats: number;
  sharedRides: boolean;
};

export const CAPTAIN_VEHICLE_ORDER: readonly Vehicle[] = ['car', 'van', 'truck', 'motorcycle', 'bicycle'];

/** Passenger seat bounds by vehicle type; non-ride vehicles carry 0 passenger seats. */
export function seatBounds(vehicle: Vehicle): readonly [number, number] {
  if (vehicle === 'car') return [1, 4];
  if (vehicle === 'van') return [1, 7];
  return [0, 0];
}

export function supportsSharedRides(vehicle: Vehicle): boolean {
  return vehicle === 'car' || vehicle === 'van';
}

export function clampSeats(vehicle: Vehicle, seats: number): number {
  const [min, max] = seatBounds(vehicle);
  if (max === 0) return 0;
  if (!Number.isFinite(seats)) return min;
  return Math.min(max, Math.max(min, Math.round(seats)));
}

export function validCarYear(year: string, nowYear = new Date().getFullYear()): boolean {
  const trimmed = year.trim();
  if (!/^\d{4}$/.test(trimmed)) return false;
  const n = Number(trimmed);
  return n >= 1980 && n <= nowYear + 1;
}

/** Whether Q-CaptainCar has the required vehicle details to move to Q-CaptainPapers. */
export function carStepReady(input: CarStepInput, nowYear = new Date().getFullYear()): boolean {
  if (input.vehicle === 'bicycle') return true;
  if (input.plate.trim().length < 2) return false;
  if (input.vehicle === 'motorcycle') return true;
  if (input.make.trim().length < 2) return false;
  if (input.colour.trim().length < 2) return false;
  if (!validCarYear(input.year, nowYear)) return false;
  const [minSeats, maxSeats] = seatBounds(input.vehicle);
  if (maxSeats > 0 && (!Number.isInteger(input.seats) || input.seats < minSeats || input.seats > maxSeats)) return false;
  return true;
}

/** Required papers still missing on Q-CaptainPapers (insurance is explicitly NOT required). */
export function missingCaptainPapers(added: Partial<Record<CaptainPaperKey, CaptainPaperCapture>>): CaptainPaperKey[] {
  return REQUIRED_CAPTAIN_PAPERS.filter(key => !added[key]);
}

/** Truthful client-side image quality check for web file/camera captures in Q-DocCamera. */
export function validatePaperUpload(meta: { byteSize?: number; width?: number; height?: number }): { ok: boolean; lowRes: boolean } {
  const sizeOk = typeof meta.byteSize === 'number' && meta.byteSize > 0 && meta.byteSize <= 15 * 1024 * 1024;
  if (!sizeOk) return { ok: false, lowRes: false };
  const hasDims = typeof meta.width === 'number' && typeof meta.height === 'number' && meta.width > 0 && meta.height > 0;
  const lowRes = hasDims && (Math.min(meta.width!, meta.height!) < 300 || Math.max(meta.width!, meta.height!) < 400);
  return { ok: true, lowRes };
}
