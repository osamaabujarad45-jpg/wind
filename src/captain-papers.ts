// The papers Wind checks for a captain, as the admin sees them. Pure: the server alone decides who may work
// (server/domain/eligibility.ts driverDocumentRefusal).
import type { User, Vehicle } from './model';

export const PAPER_KINDS = ['driver_license', 'vehicle_registration', 'vehicle_inspection'] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];
type Check = { kind: string; outcome: string; valid_from: number; expires_at: number; vehicle_revision: number | null };
type Subject = { state: string; valid_until: number };
export type CaptainPapers = {
  driverId: number; latest: Check[]; refusal: string | null; // the newest check of each paper
  vehicle: (Subject & { class: Vehicle; plate: string; revision: number }) | null; eligibility: Subject | null;
};
export type PaperState = { kind: PaperKind; state: 'valid' | 'soon' | 'expired' | 'stopped' | 'missing'; expiresAt: number | null };

const DAY = 86_400_000;
export const PAPER_SOON_MS = 30 * DAY;

/** The newest record of each paper decides. A paper recorded for an earlier car, plate or vehicle type no longer counts. */
export function paperStates({ latest, vehicle, eligibility }: CaptainPapers, accountVehicle: Vehicle | null, now: number): PaperState[] {
  return PAPER_KINDS.map(kind => {
    const check = latest.find(row => row.kind === kind);
    const subject = kind === 'driver_license' ? eligibility : vehicle;
    if (subject?.state === 'suspended') return { kind, state: 'stopped', expiresAt: null };
    if (!check || kind !== 'driver_license' && (check.vehicle_revision !== vehicle?.revision || vehicle.class !== accountVehicle)) return { kind, state: 'missing', expiresAt: null };
    if (check.outcome !== 'approved') return { kind, state: 'stopped', expiresAt: null };
    if (Number(check.valid_from) > now) return { kind, state: 'missing', expiresAt: null }; // not in force yet, so the server does not count it
    const expiresAt = Math.min(Number(check.expires_at), Number(subject?.valid_until ?? Infinity));
    return { kind, state: subject?.state === 'expired' || expiresAt <= now ? 'expired' : expiresAt - now <= PAPER_SOON_MS ? 'soon' : 'valid', expiresAt };
  });
}

/** The server's refusal when no row explains it (not enrolled, for one), so the card never looks fine for a refused captain. */
export const unexplainedRefusal = (papers: PaperState[], refusal: string | null) =>
  papers.every(p => p.state === 'valid' || p.state === 'soon') ? refusal : null;

/** A paper is good through the whole of the day printed on it. */
export const paperEnd = (day: number) => day + DAY - 1;
/** The printed day, as it is typed: YYYY-MM-DD. */
export const paperDay = (expiresAt: number) => new Date(expiresAt).toISOString().slice(0, 10);
/** One line, as the server stores it: a pasted line break or tab becomes a space. */
export const paperReason = (text: string) => text.replace(/[\x00-\x1f]+/g, ' ').trim();
/** The reference format the server accepts. */
export const paperRefOk = (ref: string) => /^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,159}$/.test(ref.trim());

/** What an applicant wrote, for the admin who decides: the car, then the paper numbers while sign-up asks for them. */
export const applicationFacts = (user: User) => {
  const { make, colour, year, seats } = user.captainCar ?? {};
  const { licence, registration } = user.captainApproval?.papers ?? {};
  return { car: [make, colour, year].filter(Boolean).join(' · '), seats: seats || null, licence, registration };
};
