// Pure snapshot-safe draft helper for Wind Control runtime booking intake controls.
export type IntakeDraft = {
  action: 'pause' | 'resume';
  expectedPaused: boolean;
};

export function openIntakeDraft(paused: boolean): IntakeDraft {
  return { action: paused ? 'resume' : 'pause', expectedPaused: paused };
}

export function buildIntakeSubmit(
  draft: IntakeDraft,
  livePaused: boolean,
  rawReason: string,
): { ok: true; body: { action: 'pause' | 'resume'; expectedPaused: boolean; reason: string } }
  | { ok: false; error: 'intake_changed' | 'reason_required' } {
  if (livePaused !== draft.expectedPaused) return { ok: false, error: 'intake_changed' };
  const reason = rawReason.trim();
  if (reason.length < 5) return { ok: false, error: 'reason_required' };
  return { ok: true, body: { action: draft.action, expectedPaused: draft.expectedPaused, reason } };
}
