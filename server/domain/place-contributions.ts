import { holdsPhoneNumber } from './phone-identity.ts';
import { publicWebsite } from './public-url.ts';
import { city, isCity, servedCity, type CityId, type Point, type Role, type User } from '../../src/model.ts';
import { PLACE_LIMITS, hasMarkup, placePhoneDigits, validPlaceHours, validPlacePhone, visibleText, writtenInArabic } from '../../src/place-rules.ts';
import type { SQLInputValue } from 'node:sqlite';

type Row = Record<string, any>;
type Register = (method: string, path: string, handler: (ctx: { user: User; body: Row; params: string[]; query: URLSearchParams }) => Promise<unknown>) => unknown;
type WriteResult = { changes: number | bigint; lastInsertRowid: number | bigint };
type Transaction = <T>(work: () => Promise<T>) => Promise<T>;
type Guards = {
  all: (sql: string, ...params: SQLInputValue[]) => Promise<Row[]>;
  one: (sql: string, ...params: SQLInputValue[]) => Promise<Row | undefined>;
  run: (sql: string, ...params: SQLInputValue[]) => Promise<WriteResult>;
  fail: (status: number, code: string) => never;
  need: (user: User, ...roles: Role[]) => void;
  limit: (key: string, maximum: number, windowMs: number) => Promise<unknown>;
  limitKey: (userId: number) => string;
  /** The server's one contact rule (WIND_CONTACT_VERIFICATION_REQUIRED): the same gate as booking. */
  contactAllowed: (userId: number) => Promise<boolean>;
  /** Runs an effect once the request's transaction has committed (persistence.defer). */
  defer?: (effect: () => void) => void;
  /** Owns the SQLite write envelope when the request has no transaction already. */
  transaction?: Transaction;
};

export type PlaceSuggestionStatus = 'pending' | 'approved' | 'hidden';
export type ApprovedPlaceSuggestion = {
  id: number;
  nameAr: string;
  nameEn: string;
  detail: string;
  city: CityId;
  latitude: number;
  longitude: number;
  phone: string;
  website: string;
  hours: string;
  kind: 'poi';
};

const CONSENT_VERSION = 'public-place-v1';
const MAX_SUGGESTIONS_PER_HOUR = 5;
const MAX_NAME = PLACE_LIMITS.name;
const MAX_NOTE = 180;
const MAX_PHONE = PLACE_LIMITS.phone;
const MAX_WEBSITE = PLACE_LIMITS.website;
const MAX_HOURS = PLACE_LIMITS.hours;

const finite = (value: unknown, max: number) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
// Public text is stored as people see it: invisible format characters (bidi overrides, zero-width marks) cannot reverse the
// words around a published name or slip a duplicate past its key, and line breaks become spaces.
const clean = (value: unknown, max: number, required = false) => {
  const text = visibleText(value);
  if ((required && text.length === 0) || text.length > max) return null;
  return text;
};
// Spelling variants of one name share a duplicate key: hamza forms, alef maqsura, ta marbuta, diacritics and tatweel fold away.
// Joiners (ZWNJ/ZWJ), Persian yeh and kaf, and Arabic-Indic digits fold too, so how a keyboard types them cannot split the key.
const INDIC_DIGITS = ['٠١٢٣٤٥٦٧٨٩', '۰۱۲۳۴۵۶۷۸۹'];
const normalized = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640\u200C\u200D]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىی]/g, 'ي')
  .replace(/ک/g, 'ك').replace(/ة/g, 'ه').replace(/[ؤئ]/g, 'ء')
  .replace(/[٠-٩۰-۹]/g, digit => String(Math.max(...INDIC_DIGITS.map(set => set.indexOf(digit))))).replace(/\s+/g, ' ');
const pointFrom = (body: Row): Point | null => {
  const candidate = body.point && typeof body.point === 'object' ? body.point : body;
  const latitude = Number(candidate.latitude ?? candidate.lat);
  const longitude = Number(candidate.longitude ?? candidate.lng ?? candidate.lon);
  return finite(latitude, 90) && finite(longitude, 180) ? { latitude, longitude } : null;
};
const publicRow = (row: Row, includeAuthor = false) => ({
  id: Number(row.id), nameAr: String(row.name_ar), nameEn: String(row.name_en ?? ''), city: row.city as CityId,
  note: String(row.note ?? ''), latitude: Number(row.lat), longitude: Number(row.lng), phone: String(row.phone ?? ''),
  // Staff see the stored text to moderate it; everyone else (an author, a duplicate answer) gets it only in today's parsed form.
  website: includeAuthor ? String(row.website ?? '') : publicWebsite(String(row.website ?? '')), hours: String(row.hours ?? ''), status: row.status as PlaceSuggestionStatus,
  reviewReason: String(row.review_reason ?? ''), reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
  createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  ...(includeAuthor ? { authorId: row.author_id == null ? null : Number(row.author_id), authorPhone: row.author_phone ?? null } : {}),
});

function validateBody(body: Row, fail: Guards['fail']) {
  if (!body || Array.isArray(body) || typeof body !== 'object') return fail(400, 'invalid_input');
  for (const key of ['nameAr', 'name_ar', 'nameEn', 'name_en', 'note', 'phone', 'website', 'hours', 'openingHours'])
    if (body[key] !== undefined && body[key] !== null && typeof body[key] !== 'string') fail(400, 'invalid_input');
  const nameAr = clean(body.nameAr ?? body.name_ar, MAX_NAME, true);
  const nameEn = clean(body.nameEn ?? body.name_en, MAX_NAME);
  const note = clean(body.note, MAX_NOTE);
  const phone = clean(body.phone, MAX_PHONE);
  const website = clean(body.website, MAX_WEBSITE);
  const hours = clean(body.hours ?? body.openingHours, MAX_HOURS);
  // An optional field that is too long is refused, not silently dropped.
  for (const [key, max] of [['phone', MAX_PHONE], ['website', MAX_WEBSITE], ['hours', MAX_HOURS], ['openingHours', MAX_HOURS]] as const)
    if (typeof body[key] === 'string' && body[key].trim().length > max) fail(400, 'invalid_input');
  if (nameAr && !writtenInArabic(nameAr)) fail(400, 'invalid_input'); // the Arabic name is written in Arabic
  const englishSupplied = body.nameEn !== undefined && body.nameEn !== null && body.nameEn !== '';
  const noteSupplied = body.note !== undefined && body.note !== null && String(body.note).trim() !== '';
  if (!nameAr || englishSupplied && !nameEn || noteSupplied && !note)
    fail(400, 'invalid_input');
  if ([nameAr, nameEn, note, phone, website, hours].some(value => value && hasMarkup(value))
    // A phone number hidden in a name or note would publish a private contact; hours and links legitimately hold digit runs.
    || [nameAr, nameEn, note].some(value => value && holdsPhoneNumber(value))) fail(400, 'invalid_input');
  if (hours && !validPlaceHours(hours)) fail(400, 'invalid_input'); // Arabic punctuation included (src/place-rules.ts)
  if (phone && !validPlacePhone(phone)) fail(400, 'invalid_input');
  // The parsed address is stored, so every reader opens the host the moderator saw; https:// or parsing may push it over 240.
  const normalizedWebsite = website ? publicWebsite(website) : '';
  if (website && !normalizedWebsite) fail(400, 'invalid_input');
  const point = pointFrom(body);
  if (!point) fail(400, 'invalid_location');
  if (body.city !== undefined && (!isCity(body.city))) fail(400, 'invalid_input');
  const cityId = typeof body.city === 'string' ? body.city as CityId : servedCity(point);
  if (!cityId || servedCity(point) !== cityId) fail(400, 'invalid_location');
  if (body.consent !== true && body.publicConsent !== true) fail(400, 'consent_required');
  const dedupeKey = `${cityId}|${normalized(nameAr)}|${point.latitude.toFixed(4)}|${point.longitude.toFixed(4)}`;
  return { nameAr, nameEn: nameEn ?? '', note: note ?? '', phone: phone ? placePhoneDigits(phone) : '', website: normalizedWebsite, hours: hours ?? '', point, city: cityId, dedupeKey };
}

const duplicate = async (guards: Guards, value: ReturnType<typeof validateBody>) => guards.one(
  `SELECT * FROM place_suggestions WHERE status IN ('pending', 'approved') AND dedupe_key = ? ORDER BY id DESC LIMIT 1`, value.dedupeKey);

export function contributionDetail(row: ApprovedPlaceSuggestion, language: 'ar' | 'en') {
  const title = language === 'en' ? row.nameEn || row.nameAr : row.nameAr || row.nameEn;
  return { name: title, detail: `${city(row.city)[language]} · ${language === 'ar' ? 'اقتراح مستخدم' : 'User suggestion'}`, latitude: row.latitude, longitude: row.longitude,
    phone: row.phone || undefined, website: row.website || undefined, hours: row.hours || undefined, kind: row.kind };
}

// Search runs per keystroke: the approved overlay is read at most once a minute per process. A decision clears it and bumps the
// generation, so a read that started before the decision cannot put the old list back.
let approvedCache: { at: number; rows: ApprovedPlaceSuggestion[] } | null = null;
let approvedGeneration = 0;
/** Approved rows are deliberately independent from the private saved_places table.
 * The place index can call this helper to merge an approved runtime overlay. */
export async function approvedPlaceSuggestions(guards: Pick<Guards, 'all'>, cityId?: CityId): Promise<ApprovedPlaceSuggestion[]> {
  if (!cityId && approvedCache && Date.now() - approvedCache.at < 60_000) return approvedCache.rows;
  const generation = approvedGeneration;
  const rows = await guards.all(`SELECT id, name_ar, name_en, city, note, lat, lng, phone, website, hours
    FROM place_suggestions WHERE status = 'approved' ${cityId ? 'AND city = ?' : ''} ORDER BY id`, ...(cityId ? [cityId] : []));
  // A legacy row is public only when its declared city and reusable coordinates agree; a bad import cannot mislabel a booking.
  const mapped = rows.filter(row => isCity(row.city) && finite(Number(row.lat), 90) && finite(Number(row.lng), 180)
    && servedCity({ latitude: Number(row.lat), longitude: Number(row.lng) }) === row.city).map(row => ({
    id: Number(row.id), nameAr: String(row.name_ar), nameEn: String(row.name_en ?? ''), detail: String(row.note ?? ''), city: row.city as CityId,
    // A row approved before public-url.ts stored its typed address; it is served only if it meets today's rule, in its parsed form.
    latitude: Number(row.lat), longitude: Number(row.lng), phone: String(row.phone ?? ''), website: publicWebsite(String(row.website ?? '')), hours: String(row.hours ?? ''), kind: 'poi' as const,
  }));
  if (!cityId && generation === approvedGeneration) approvedCache = { at: Date.now(), rows: mapped };
  return mapped;
}

export function registerPlaceContributionRoutes(route: Register, guards: Guards): void {
  const transaction = <T,>(work: () => Promise<T>) => guards.transaction ? guards.transaction(work) : work();
  const authorList = async ({ user }: { user: User }) => {
    guards.need(user, 'customer');
    return { suggestions: (await guards.all('SELECT * FROM place_suggestions WHERE author_id = ? ORDER BY id DESC LIMIT 100', user.id)).map(row => publicRow(row)) };
  };
  route('GET', '/api/me/place-suggestions', authorList);
  route('GET', '/api/me/places/suggestions', authorList);

  const submit = async ({ user, body }: { user: User; body: Row }) => {
    guards.need(user, 'customer');
    if (user.status !== 'active') guards.fail(403, user.status === 'blocked' ? 'blocked' : 'pending_approval');
    // The server's contact rule (contactAllowed, also applied to every session): off in a pilot without SMS verification.
    if (!await guards.contactAllowed(user.id)) guards.fail(403, 'verification_required');
    const value = validateBody(body, guards.fail); // a refused form does not use up the hourly allowance
    return transaction(async () => {
      // Duplicate answers also consume the allowance: repeated existence checks cannot become unlimited database reads.
      await guards.limit(guards.limitKey(user.id), MAX_SUGGESTIONS_PER_HOUR, 60 * 60_000);
      const existing = await duplicate(guards, value);
      // Someone else's pending row stays private: the caller learns only that the place is already proposed.
      if (existing) return existing.author_id === user.id || existing.status === 'approved' ? { suggestion: publicRow(existing), duplicate: true } : { duplicate: true };
      const now = Date.now();
      const inserted = await guards.run(`INSERT INTO place_suggestions
          (author_id, name_ar, name_en, city, note, lat, lng, phone, website, hours, dedupe_key, consent_at, consent_version, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING`, user.id, value.nameAr, value.nameEn, value.city, value.note,
          value.point.latitude, value.point.longitude, value.phone, value.website, value.hours, value.dedupeKey, now, CONSENT_VERSION, now, now);
      if (!Number(inserted.changes)) {
        const raced = await duplicate(guards, value);
        if (raced) return raced.author_id === user.id || raced.status === 'approved' ? { suggestion: publicRow(raced), duplicate: true } : { duplicate: true };
        guards.fail(409, 'suggestion_changed');
      }
      const id = Number(inserted.lastInsertRowid);
      await guards.run(`INSERT INTO place_suggestion_audit (suggestion_id, actor_id, action, reason, created_at) VALUES (?, ?, 'submitted', '', ?)`, id, user.id, now);
      const created = await guards.one('SELECT * FROM place_suggestions WHERE id = ?', id) ?? guards.fail(500, 'server_error');
      return { suggestion: publicRow(created), duplicate: false };
    });
  };
  route('POST', '/api/me/place-suggestions', submit);
  route('POST', '/api/me/places/suggestions', submit);

  route('GET', '/api/admin/place-suggestions', async ({ user, query }) => {
    guards.need(user, 'admin');
    const requested = query.get('status');
    const status = requested && ['pending', 'approved', 'hidden'].includes(requested) ? requested : 'pending';
    const rows = await guards.all(`SELECT p.*, u.phone author_phone FROM place_suggestions p LEFT JOIN users u ON u.id = p.author_id
      WHERE p.status = ? ORDER BY ${status === 'pending' ? 'p.created_at, p.id' : 'p.updated_at DESC, p.id DESC'} LIMIT 200`, status); // oldest waiting first; newest published first
    return { suggestions: rows.map(row => publicRow(row, true)) };
  });

  const decide = async ({ user, params, body, action }: { user: User; params: string[]; body: Row; action: 'approve' | 'hide' }) => {
    guards.need(user, 'admin');
    const id = Number(params[0]);
    if (!Number.isSafeInteger(id) || id < 1) guards.fail(400, 'invalid_input');
    const reason = clean(body.reason, 240) ?? '';
    if (action === 'hide' && reason.length < 3) guards.fail(400, 'invalid_input');
    if (hasMarkup(reason) || holdsPhoneNumber(reason)) guards.fail(400, 'invalid_input');
    return transaction(async () => {
      const current = await guards.one('SELECT * FROM place_suggestions WHERE id = ?', id);
      if (!current) guards.fail(404, 'not_found');
      if (action === 'approve' && current.status === 'approved') return { suggestion: publicRow(current) };
      if (action === 'hide' && current.status === 'hidden') return { suggestion: publicRow(current) };
      // Approve takes a pending row only; hide also takes down a published one. The status read above guards a concurrent decision.
      if (action === 'approve' && current.status !== 'pending') guards.fail(409, 'suggestion_changed');
      const now = Date.now();
      const result = await guards.run(`UPDATE place_suggestions SET status = ?, reviewed_by = ?, review_reason = ?, reviewed_at = ?, approved_at = ?, updated_at = ?
        WHERE id = ? AND status = ?`, action === 'approve' ? 'approved' : 'hidden', user.id, reason, now, action === 'approve' ? now : current.approved_at ?? null, now, id, current.status);
      if (!Number(result.changes)) guards.fail(409, 'suggestion_changed');
      // Now, so a read that starts during this decision is not cached; and after commit, so a read that saw the database
      // before the commit (another pooled PostgreSQL connection) cannot keep the old list for a minute either.
      const invalidate = () => { approvedCache = null; approvedGeneration += 1; };
      invalidate();
      guards.defer?.(invalidate);
      await guards.run(`INSERT INTO place_suggestion_audit (suggestion_id, actor_id, action, reason, created_at) VALUES (?, ?, ?, ?, ?)`, id, user.id, action, reason, now);
      const updated = await guards.one('SELECT * FROM place_suggestions WHERE id = ?', id) ?? guards.fail(500, 'server_error');
      return { suggestion: publicRow(updated) };
    });
  };
  route('POST', '/api/admin/place-suggestions/:id/approve', ctx => decide({ ...ctx, action: 'approve' }));
  route('POST', '/api/admin/place-suggestions/:id/hide', ctx => decide({ ...ctx, action: 'hide' }));
  route('POST', '/api/admin/place-suggestions/:id/decision', async ctx => {
    guards.need(ctx.user, 'admin');
    if (ctx.body.action === 'approve') return decide({ ...ctx, action: 'approve' });
    if (ctx.body.action === 'hide') return decide({ ...ctx, action: 'hide' });
    return guards.fail(400, 'invalid_input');
  });
}
