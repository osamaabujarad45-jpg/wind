// A captain's application from sending it to its decision: what the applicant wrote about the car, the admin's refusal with its
// reason, and a new application after one. Approval stays in main.ts beside the other account writes.
import { createHash, randomBytes } from 'node:crypto';
import type { Persistence, Row } from '../db/persistence.ts';
import type { CaptainCar, Vehicle } from '../../src/model.ts';

type Fail = (status: number, message: string) => never;
type Actor = { id: number; role: string; status: string };
type Context = { user: Actor; params: string[]; body: Row };
type Register = (method: string, path: string, handler: (ctx: Context) => Promise<unknown>) => unknown;
const SUBMITTED = 'CAPTAIN_APPLICATION_SUBMITTED', DECLINED = 'CAPTAIN_APPLICATION_DECLINED';

/** Paper numbers the applicant typed while sign-up asks for papers. No picture is taken or kept: staff look at the paper itself. */
export type PaperNumbers = Partial<Record<'licence' | 'registration', string>>;
export type ApplicationDetails = { car?: CaptainCar; papers?: PaperNumbers };
const PAPERS = ['licence', 'registration'] as const;

type Text = (value: unknown, max: number, required?: boolean) => string;
/** The optional part of an application, checked. A picture upload is refused: nothing here could keep it or show it to staff. */
export function applicationDetails(body: Row, text: Text, fail: Fail): ApplicationDetails {
  const out: ApplicationDetails = {};
  const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : fail(400, 'invalid_input');
  if (body.carDetails !== undefined) {
    const d = record(body.carDetails);
    if ((d.make !== undefined && typeof d.make !== 'string') || (d.colour !== undefined && typeof d.colour !== 'string')) fail(400, 'invalid_input');
    const whole = (value: unknown, min: number, max: number) => value === undefined ? undefined
      : Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? value as number : fail(400, 'invalid_input');
    const make = text(d.make ?? '', 40, false), colour = text(d.colour ?? '', 30, false);
    const year = whole(d.year, 1980, new Date().getFullYear() + 1), seats = whole(d.seats, 0, 7);
    if (d.sharedRides !== undefined && typeof d.sharedRides !== 'boolean') fail(400, 'invalid_input');
    out.car = { ...(make && { make }), ...(colour && { colour }), ...(year !== undefined && { year }), ...(seats !== undefined && { seats }),
      ...(d.sharedRides !== undefined && { sharedRides: d.sharedRides as boolean }) };
  }
  if (body.documents !== undefined) {
    out.papers = {};
    for (const [key, raw] of Object.entries(record(body.documents))) {
      const paper = record(raw);
      if (key === 'selfie' && paper.kind === 'reference') continue; // builds before 22 December also asked for a number beside "your photo": it names nothing
      if (!(PAPERS as readonly string[]).includes(key) || paper.kind !== 'reference' || typeof paper.label !== 'string') fail(400, 'invalid_input');
      out.papers[key as keyof PaperNumbers] = text(paper.label, 80);
    }
  }
  return out;
}

/** Save an application, or correct one still waiting. Sending the same one again (a lost reply) changes nothing. True when it is new. */
export async function saveApplication(db: Persistence, userId: number, vehicle: Vehicle, plate: string | null, details: ApplicationDetails = {}) {
  const detail = JSON.stringify({ vehicle, plate, ...details });
  const record = () => db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, ?, ?, ?)', userId, SUBMITTED, detail, Date.now());
  const inserted = await db.run(`INSERT INTO captain_profiles(user_id, state, vehicle, plate, legacy_role, legacy_status, application_id)
    VALUES (?, 'under_review', ?, ?, 'customer', 'active', ?) ON CONFLICT (user_id) DO NOTHING`, userId, vehicle, plate, randomBytes(16).toString('hex'));
  if (inserted.changes) { await record(); return true; }
  const last = await db.one('SELECT detail FROM security_events WHERE action = ? AND actor_id = ? ORDER BY id DESC LIMIT 1', SUBMITTED, userId);
  // The new revision makes an approval of the older details miss, so staff see the correction first.
  if (last?.detail !== detail && (await db.run("UPDATE captain_profiles SET vehicle = ?, plate = ?, revision = revision + 1 WHERE user_id = ? AND state = 'under_review'",
    vehicle, plate, userId)).changes) await record();
  return false;
}

/** True while the person's latest application was refused and they have not applied again. */
export async function applicationDeclined(db: Persistence, userId: number) {
  if (await db.one('SELECT 1 FROM captain_profiles WHERE user_id = ?', userId)) return false;
  const last = await db.one(`SELECT action FROM security_events WHERE (action = ? AND detail LIKE ?) OR (action = ? AND actor_id = ?) ORDER BY id DESC LIMIT 1`,
    DECLINED, `{"targetId":${userId},%`, SUBMITTED, userId);
  return last?.action === DECLINED;
}

/** Staff fix a plate or vehicle type on an application that still waits. False when it was decided or changed meanwhile. */
export async function correctApplication(db: Persistence, userId: number, staffId: number, vehicle: Vehicle, plate: string | null, revision: number) {
  if (!(await db.run("UPDATE captain_profiles SET vehicle = ?, plate = ?, revision = revision + 1 WHERE user_id = ? AND state = 'under_review' AND revision = ?",
    vehicle, plate, userId, revision)).changes) return false;
  const { car, papers } = (await applicationsOf(db, [userId])).get(userId) ?? {};
  await db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, ?, ?, ?)', userId, SUBMITTED,
    JSON.stringify({ vehicle, plate, ...(car && { car }), ...(papers && { papers }), editedBy: staffId }), Date.now());
  return true;
}

/** The latest application of each person. `plate` says which car the details describe. */
export async function applicationsOf(db: Persistence, userIds: readonly number[]) {
  const found = new Map<number, ApplicationDetails & { plate?: string | null }>();
  if (!userIds.length) return found;
  const rows = await db.all(`SELECT actor_id, detail FROM security_events WHERE action = ? AND actor_id IN (${userIds.map(() => '?').join(',')}) ORDER BY id`,
    SUBMITTED, ...userIds);
  for (const row of rows) {
    try {
      const { carDetails, car = carDetails, papers, plate } = JSON.parse(String(row.detail)) as ApplicationDetails & { carDetails?: CaptainCar; plate?: string | null };
      found.set(Number(row.actor_id), { ...(car && { car }), ...(papers && { papers }), ...(plate !== undefined && { plate }) });
    } catch { /* a scrubbed or older row says nothing about the car */ }
  }
  return found;
}
/** "Grey Hyundai Accent": what a rider looks for at the kerb. Only while it still describes the captain's current car. */
export async function carWords(db: Persistence, driverId: number, plate: unknown) {
  const saved = (await applicationsOf(db, [driverId])).get(driverId);
  if (!saved?.car || saved.plate === undefined || (saved.plate ?? null) !== (plate ?? null)) return undefined;
  return [saved.car.make, saved.car.colour].filter(Boolean).join(' · ') || undefined;
}
/** The log outlives a deleted account, so it keeps that someone applied and drops the plate, the car and the paper numbers. */
export const forgetApplications = (db: Persistence, userId: number) =>
  db.run("UPDATE security_events SET detail = '{}' WHERE action = ? AND actor_id = ?", SUBMITTED, userId);

type Deps = {
  db: Persistence;
  fail: Fail;
  text: Text;
  needReviewer: (user: Actor, lock?: boolean) => Promise<void>;
  tx: <T>(work: () => Promise<T>) => Promise<T>;
  /** Tells the applicant why, in the support conversation where they can answer. */
  writeToPerson: (userId: number, staffId: number, message: string) => Promise<void>;
};
export function registerCaptainReviewRoutes(route: Register, { db, fail, text, needReviewer, tx, writeToPerson }: Deps) {
  // The reason itself is in the support conversation; this only says that there is an answer to read.
  route('GET', '/api/captain/application', async ({ user }) => ({ declined: await applicationDeclined(db, user.id) }));
  route('POST', '/api/admin/users/:id/decline', async ({ user, params, body }) => {
    await needReviewer(user);
    const id = Number(params[0]);
    const reason = text(body.reason, 500);
    if (reason.length < 5) fail(400, 'reason_required');
    const { expectedApplicationId: applicationId, expectedRevision: revision } = body;
    if (typeof applicationId !== 'string' || !applicationId || !Number.isSafeInteger(revision) || revision < 0
        || (body.expectedState !== undefined && body.expectedState !== 'under_review')) fail(409, 'user_changed');
    // The audit outlives the account. Keep the words in support and bind the digest to this application.
    const reasonHash = createHash('sha256').update(JSON.stringify([applicationId, reason])).digest('hex');
    const detail = JSON.stringify({ targetId: id, applicationId, revision, reasonHash });
    return tx(async () => {
      await needReviewer(user, true);
      const target = await db.one(`SELECT id FROM users WHERE id = ? AND role = 'customer' AND status = 'active'${db.backend === 'postgres' ? ' FOR UPDATE' : ''}`, id);
      if (!target) fail(409, 'user_changed');
      const removed = await db.run(`DELETE FROM captain_profiles WHERE user_id = ? AND state = 'under_review'
        AND application_id = ? AND revision = ?`, id, applicationId, revision);
      if (!removed.changes) {
        // A correction, approval or new application wins over a stale decision. Only replay the applicant's latest refusal.
        if (await db.one('SELECT 1 FROM captain_profiles WHERE user_id = ?', id)) fail(409, 'user_changed');
        const last = await db.one(`SELECT actor_id, action, detail FROM security_events
          WHERE (action = ? AND detail LIKE ?) OR (action = ? AND actor_id = ?) ORDER BY id DESC LIMIT 1`,
          DECLINED, `{"targetId":${id},%`, SUBMITTED, id);
        // Earlier versions recorded only these two fields. Match that exact format, never a partial new record.
        const legacy = JSON.stringify({ targetId: id, applicationId });
        if (last?.action === DECLINED && Number(last.actor_id) === user.id && (last.detail === detail || last.detail === legacy)) return { ok: true };
        fail(409, 'user_changed');
      }
      await db.run('INSERT INTO security_events (actor_id, order_id, action, detail, created_at) VALUES (?, NULL, ?, ?, ?)', user.id, DECLINED, detail, Date.now());
      await writeToPerson(id, user.id, reason);
      return { ok: true };
    });
  });
}
