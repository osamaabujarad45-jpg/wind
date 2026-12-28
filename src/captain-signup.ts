// Pure validation and state helpers for Wind 4 Captain sign-up (Group 7: Q-CaptainCar, Q-CaptainPapers).
import { latinDigits, type Vehicle } from './model.ts';

/** Owner decision, 22 Dec 2026: captains join without papers for now. Sign-up goes Car -> Review; set this to true to
 *  put the papers step back when papers become a rule (docs/operations/captain-papers.md). The step asks for the number on each
 *  paper; staff see the paper itself in person. Wind takes and keeps no picture of it. */
export const CAPTAIN_PAPERS_AT_SIGNUP: boolean = false;

export const REQUIRED_CAPTAIN_PAPERS = ['licence', 'registration'] as const;
export type CaptainPaperKey = (typeof REQUIRED_CAPTAIN_PAPERS)[number];
/** The number printed on each paper. */
export type CaptainPaperNumbers = Partial<Record<CaptainPaperKey, string>>;

export type CarStepInput = {
  vehicle: Vehicle;
  make: string;
  colour: string;
  year: string;
  plate: string;
  seats: number;
  sharedRides: boolean;
};

// Q-CaptainCar (7 Dec 2026 handoff): Car, Van, Small truck.
export const CAPTAIN_VEHICLE_ORDER: readonly Vehicle[] = ['car', 'van', 'truck'];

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
  const trimmed = latinDigits(year).trim();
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

/** The sign-up steps in order. Papers are listed only while sign-up asks for them. */
export function captainSignupSteps(papers = CAPTAIN_PAPERS_AT_SIGNUP): ('you' | 'car' | 'papers' | 'review')[] {
  return papers ? ['you', 'car', 'papers', 'review'] : ['you', 'car', 'review'];
}

/** Required papers still missing on Q-CaptainPapers (insurance is explicitly NOT required). */
export function missingCaptainPapers(added: CaptainPaperNumbers): CaptainPaperKey[] {
  return REQUIRED_CAPTAIN_PAPERS.filter(key => !added[key]);
}
