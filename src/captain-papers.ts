// The papers Wind checks for a captain, as the admin sees them. Pure: the server alone decides who may work
// (server/domain/eligibility.ts driverDocumentRefusal).
import type { Vehicle } from './model';

export const PAPER_KINDS = ['driver_license', 'vehicle_registration', 'vehicle_inspection'] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];
type Check = { kind: string; outcome: string; expires_at: number; vehicle_revision: number | null };
type Subject = { state: string; evidence_ref: string };
export type CaptainPapers = {
  driverId: number; checks: Check[]; refusal: string | null; // checks come newest first
  vehicle: (Subject & { class: Vehicle; plate: string; revision: number }) | null; eligibility: Subject | null;
};
export type PaperState = { kind: PaperKind; state: 'valid' | 'soon' | 'expired' | 'stopped' | 'missing'; expiresAt: number | null };

const DAY = 86_400_000;
export const PAPER_SOON_MS = 30 * DAY;

/** The newest record of each paper decides. A vehicle paper recorded for an earlier car or plate no longer counts. */
export function paperStates({ checks, vehicle, eligibility }: CaptainPapers, now: number): PaperState[] {
  return PAPER_KINDS.map(kind => {
    const check = checks.find(row => row.kind === kind);
    const subject = kind === 'driver_license' ? eligibility : vehicle;
    if (!check || kind !== 'driver_license' && check.vehicle_revision !== vehicle?.revision) return { kind, state: 'missing', expiresAt: null };
    if (check.outcome !== 'approved' || subject && subject.state !== 'approved') return { kind, state: 'stopped', expiresAt: null };
    const expiresAt = Number(check.expires_at);
    return { kind, state: expiresAt <= now ? 'expired' : expiresAt - now <= PAPER_SOON_MS ? 'soon' : 'valid', expiresAt };
  });
}

/** A paper is good through the whole of the day printed on it. */
export const paperEnd = (day: number) => day + DAY - 1;
/** The printed day, as it is typed: YYYY-MM-DD. */
export const paperDay = (expiresAt: number) => new Date(expiresAt).toISOString().slice(0, 10);
/** The reference format the server accepts. */
export const paperRefOk = (ref: string) => /^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,159}$/.test(ref.trim());
