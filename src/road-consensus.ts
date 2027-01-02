export const REPORT_WINDOW_MS = 2 * 3600_000;
export const FRESH_MS = 45 * 60_000;
export const HALF_LIFE_MS = 30 * 60_000;
export const COOLDOWN_MS = 10 * 60_000;
export const ROLE_WEIGHT_BP = { admin: 20_000, driver: 14_000, customer: 10_000 } as const;

export type RoadReport = {
  id: number; reporterId: number; status: 'open' | 'slow' | 'closed'; note?: string | null;
  createdAt: number; level?: '' | 'light' | 'heavy'; direction?: 'both' | 'inbound' | 'outbound';
  weightBp?: number; reporterRole?: keyof typeof ROLE_WEIGHT_BP;
};
export type RoadConfirmation = { reportId: number; userId: number; still: boolean; createdAt: number };
export type RoadSummary = {
  status: RoadReport['status'] | null; note: string; reportedAt: number | null; agreeing: number;
  reportId: number | null; level: '' | 'light' | 'heavy'; direction: 'both' | 'inbound' | 'outbound';
  confidence: 'fresh' | 'stale' | 'none'; uncertain: boolean; youReported: boolean; youConfirmed: boolean;
  reportAgainAt: number | null;
};

const rank: Record<RoadReport['status'], number> = { open: 1, slow: 2, closed: 3 };
const decay = (now: number, at: number) => 0.5 ** (Math.max(0, now - at) / HALF_LIFE_MS);

/** A one-way report says nothing about the other way: when the two ways differ, the more restrictive one is shown with its direction. */
export function summarizeRoadReports(
  reports: readonly RoadReport[], confirmations: readonly RoadConfirmation[], now: number, viewerId?: number,
): RoadSummary {
  const active = reports.filter(r => r.createdAt >= now - REPORT_WINDOW_MS);
  if (!active.some(r => r.direction === 'inbound' || r.direction === 'outbound')) {
    return summarizeReports(active, confirmations, now, viewerId);
  }
  const side = (way: 'inbound' | 'outbound') =>
    summarizeReports(active.filter(r => (r.direction ?? 'both') === 'both' || r.direction === way), confirmations, now, viewerId);
  const inbound = side('inbound');
  const outbound = side('outbound');
  const winner = moreRestrictive(inbound, outbound);
  // A two-way report may now apply to only one side. The viewer's cooldown still spans both.
  const direction = inbound.status === outbound.status ? winner.direction : winner === inbound ? 'inbound' : 'outbound';
  const reportAgainAt = Math.max(inbound.reportAgainAt ?? 0, outbound.reportAgainAt ?? 0) || null;
  return { ...winner, direction, reportAgainAt };
}

function moreRestrictive(inbound: RoadSummary, outbound: RoadSummary) {
  if (!inbound.status) return outbound;
  if (!outbound.status) return inbound;
  if (inbound.status !== outbound.status) return rank[inbound.status] > rank[outbound.status] ? inbound : outbound;
  return (inbound.reportedAt ?? 0) >= (outbound.reportedAt ?? 0) ? inbound : outbound;
}

function summarizeReports(
  active: readonly RoadReport[], confirmations: readonly RoadConfirmation[], now: number, viewerId?: number,
): RoadSummary {
  if (!active.length) return { status: null, note: '', reportedAt: null, agreeing: 0, reportId: null, level: '', direction: 'both', confidence: 'none', uncertain: false, youReported: false, youConfirmed: false, reportAgainAt: null };

  const latestReports: RoadReport[] = [];
  const seenReporters = new Set<number>();
  for (const report of active.slice().sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)) {
    if (seenReporters.has(report.reporterId)) continue;
    seenReporters.add(report.reporterId);
    latestReports.push(report);
  }
  const reportById = new Map(latestReports.map(r => [r.id, r]));
  const matching = confirmations.filter(c => reportById.has(c.reportId));
  const support: Record<RoadReport['status'], number> = { open: 0, slow: 0, closed: 0 };
  const counter: Record<RoadReport['status'], number> = { open: 0, slow: 0, closed: 0 };
  const levelWeight = { light: 0, heavy: 0 };
  for (const report of latestReports) {
    const weight = (report.weightBp ?? ROLE_WEIGHT_BP[report.reporterRole ?? 'customer']) * decay(now, report.createdAt);
    support[report.status] += weight;
    if (report.status === 'slow' && (report.level === 'light' || report.level === 'heavy')) levelWeight[report.level] += weight;
  }
  for (const confirmation of matching) {
    if (seenReporters.has(confirmation.userId)) continue;
    const report = reportById.get(confirmation.reportId)!;
    const weight = (confirmation.still ? 5000 : 6000) * decay(now, confirmation.createdAt);
    if (confirmation.still) {
      support[report.status] += weight;
      if (report.status === 'slow' && (report.level === 'light' || report.level === 'heavy')) levelWeight[report.level] += weight;
    } else counter[report.status] += weight;
  }
  const latestAtByStatus: Record<RoadReport['status'], number> = { open: -Infinity, slow: -Infinity, closed: -Infinity };
  for (const report of latestReports) latestAtByStatus[report.status] = Math.max(latestAtByStatus[report.status], report.createdAt);
  const topWeight = Math.max(...Object.values(support));
  const contenders = (['open', 'slow', 'closed'] as const).filter(status => support[status] >= 0.8 * topWeight);
  const baseWinner = contenders.slice().sort((a, b) => rank[b] - rank[a])[0] ?? 'open';
  const newestReport = latestReports[0]!;
  const trustedRole = newestReport.reporterRole === 'admin' || newestReport.reporterRole === 'driver';
  const otherStatuses = (['open', 'slow', 'closed'] as const).filter(status => status !== newestReport.status && support[status] > 0);
  const strictlyNewer = otherStatuses.length > 0 && otherStatuses.every(status => newestReport.createdAt > latestAtByStatus[status]);
  let winningStatus: RoadReport['status'];
  let overridden = false;
  if (strictlyNewer && trustedRole) {
    winningStatus = newestReport.status;
    overridden = winningStatus !== baseWinner;
  } else if (rank[newestReport.status] > rank[baseWinner] && (trustedRole || support[newestReport.status] >= 0.5 * topWeight)) {
    winningStatus = newestReport.status;
    overridden = true;
  } else {
    winningStatus = baseWinner;
  }
  const winningReports = latestReports.filter(r => r.status === winningStatus);
  const latestWinningReport = winningReports.slice().sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)[0]!;
  const supportConfirmations = matching.filter(c => c.still && !seenReporters.has(c.userId) && winningReports.some(r => r.id === c.reportId));
  const winningIds = new Set(winningReports.map(r => r.id));
  let latestSupportAt = latestWinningReport.createdAt;
  for (const confirmation of matching) {
    if (confirmation.still && !seenReporters.has(confirmation.userId) && winningIds.has(confirmation.reportId)) latestSupportAt = Math.max(latestSupportAt, confirmation.createdAt);
  }
  const otherMaxSupport = Math.max(0, ...(['open', 'slow', 'closed'] as const)
    .filter(status => status !== winningStatus).map(status => support[status]));
  const conflicting = contenders.length > 1
    || (overridden && newestReport.reporterRole !== 'admin' && otherMaxSupport >= 0.5 * support[winningStatus]);
  const reporterIds = new Set(winningReports.map(r => r.reporterId));
  for (const confirmation of supportConfirmations) reporterIds.add(confirmation.userId);
  const latestNote = winningReports.slice().sort((a, b) => b.createdAt - a.createdAt || b.id - a.id).find(r => r.note?.trim())?.note?.trim() ?? '';
  const recentViewerReport = viewerId == null ? null : latestReports.filter(r => r.reporterId === viewerId && now - r.createdAt < COOLDOWN_MS)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  return {
    status: winningStatus,
    note: latestNote,
    reportedAt: latestWinningReport.createdAt,
    agreeing: reporterIds.size,
    reportId: latestWinningReport.id,
    level: winningStatus === 'slow' ? levelWeight.heavy >= levelWeight.light && levelWeight.heavy > 0 ? 'heavy' : levelWeight.light > 0 ? 'light' : '' : '',
    direction: latestWinningReport.direction || 'both',
    confidence: now - latestSupportAt <= FRESH_MS ? 'fresh' : 'stale',
    uncertain: conflicting || counter[winningStatus] >= 0.4 * support[winningStatus],
    youReported: viewerId != null && latestWinningReport.reporterId === viewerId,
    youConfirmed: viewerId != null && matching.some(c => c.reportId === latestWinningReport.id && c.userId === viewerId),
    reportAgainAt: recentViewerReport ? recentViewerReport.createdAt + COOLDOWN_MS : null,
  };
}
