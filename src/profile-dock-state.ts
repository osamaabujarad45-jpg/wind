// The hold, slide, release gesture behind the profile dock (design system: COMPONENTS, "Profile dock").
// One finger does all of it without leaving the glass: hold the account tab, slide over a profile, let go to switch.
// No React Native in here, so tests/profile-dock.test.mjs runs the real thing.

export interface DockRow { key: string; top: number; bottom: number; disabled?: boolean }
export interface DockState {
  /** `held`: the finger that opened it is still down. `open`: it was let go, and the rows are ordinary buttons. */
  phase: 'closed' | 'held' | 'open';
  /** The row under the finger. */
  over: string | null;
  /** The top of the tab bar in window coordinates: the rows stand on it. */
  anchor: number;
}

/** A finger covers this much: less than it is a hold that trembled, not a slide. */
const TREMBLE = 14;
/** How far past the outer rows a finger still counts as on them. */
const SLACK = 22;

export function createDock() {
  let state: DockState = { phase: 'closed', over: null, anchor: 0 };
  let rows: DockRow[] = [], from = 0, at = 0, slid = false;
  const listeners = new Set<() => void>();
  const set = (next: Partial<DockState>) => {
    state = { ...state, ...next };
    listeners.forEach(tell => tell());
  };
  const rowAt = (y: number) => {
    if (!rows.length || y < rows[0].top - SLACK || y > rows[rows.length - 1].bottom + SLACK / 2) return null;
    // Between two rows the nearer one answers, so a slide never blinks off on the gap.
    return rows.reduce((best, row) => gap(row, y) < gap(best, y) ? row : best);
  };
  const follow = () => {
    const over = slid ? rowAt(at)?.key ?? null : null;
    if (over !== state.over) set({ over });
  };
  return {
    get: () => state,
    subscribe: (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; },
    /** The hold is long enough: the rows slide open under the finger. */
    hold(anchor: number, y: number) { from = at = y; slid = false; rows = []; set({ phase: 'held', over: null, anchor }); },
    /** Opened without a finger to follow (a keyboard, a mouse click): the rows are buttons from the start. */
    open(anchor: number) { slid = false; rows = []; set({ phase: 'open', over: null, anchor }); },
    /** The rows report where they stand, top to bottom. A finger already up there takes hold of its row at once. */
    place(next: DockRow[]) { rows = [...next].sort((a, b) => a.top - b.top); if (state.phase === 'held') follow(); },
    move(y: number) {
      if (state.phase !== 'held') return;
      at = y;
      if (Math.abs(y - from) > TREMBLE) slid = true;
      follow();
    },
    /** The finger lifts. The row to switch to, or null: a hold let go in place leaves the rows open to tap, a slide to nowhere closes them. */
    release(): string | null {
      if (state.phase !== 'held') return null;
      const row = rows.find(item => item.key === state.over);
      if (row && !row.disabled) { set({ phase: 'open' }); return row.key; }
      if (slid && !row) set({ phase: 'closed', over: null });
      else set({ phase: 'open', over: null });
      return null;
    },
    /** A second finger, a call, the page going away: nothing is chosen. */
    cancel() { if (state.phase === 'held') set({ phase: 'closed', over: null }); },
    close() { if (state.phase !== 'closed') set({ phase: 'closed', over: null }); },
  };
}
const gap = (row: DockRow, y: number) => y < row.top ? row.top - y : y > row.bottom ? y - row.bottom : 0;

/** The one dock, shared by every tab bar and the layer over the whole app. */
export const profileDock = createDock();
/** Whoever draws the dock switches to the released row. */
export const dockRelease: { current: ((key: string) => void) | null } = { current: null };
export function releaseDock() {
  const key = profileDock.release();
  if (key) dockRelease.current?.(key);
}
