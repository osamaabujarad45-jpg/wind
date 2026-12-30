import type { User } from '../../src/model.ts';
import type { Persistence, Row } from '../db/persistence.ts';
import { REPORT_WINDOW_MS } from '../../src/road-consensus.ts';

type Register = (method: string, path: string, handler: (ctx: { user: User; params: string[]; body: Row }) => Promise<unknown>) => unknown;
type Fail = (status: number, code: string) => never;

export function registerRoadConfirmRoutes(route: Register, deps: {
  db: Persistence;
  needActive: (user: User) => void;
  fail: Fail;
  roads: (viewerId?: number) => Promise<unknown>;
  limit?: (userId: number) => Promise<unknown>;
  onChange?: () => void;
}) {
  route('POST', '/api/roads/:id/confirm', async ({ user, params, body }) => {
    deps.needActive(user);
    const checkpointId = Number(params[0]);
    const reportId = body.reportId;
    if (!Number.isSafeInteger(checkpointId) || checkpointId <= 0
      || !Number.isSafeInteger(reportId) || reportId <= 0 || typeof body.still !== 'boolean') deps.fail(400, 'invalid_input');
    if (deps.limit) await deps.limit(user.id);
    const report = await deps.db.one(`SELECT r.id, r.reporter_id FROM checkpoint_reports r
      JOIN checkpoints c ON c.id = r.checkpoint_id JOIN users u ON u.id = r.reporter_id
      WHERE c.id = ? AND c.active = 1 AND u.status <> 'blocked' AND r.id = ? AND r.created_at >= ?`, checkpointId, reportId, Date.now() - REPORT_WINDOW_MS);
    if (!report) deps.fail(404, 'not_found');
    if (Number(report.reporter_id) === user.id) deps.fail(409, 'own_report');
    try {
      await deps.db.run('INSERT INTO checkpoint_confirmations (report_id, user_id, still, created_at) VALUES (?, ?, ?, ?)', reportId, user.id, body.still ? 1 : 0, Date.now());
    } catch (error) {
      const detail = String((error as { message?: unknown }).message ?? '');
      if ((error as { code?: string }).code === '23505' || /UNIQUE constraint failed|duplicate key/i.test(detail)) deps.fail(409, 'already_confirmed');
      throw error;
    }
    deps.onChange?.();
    return deps.roads(user.id);
  });
}
