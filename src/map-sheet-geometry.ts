// Wave 5 Step 3: MapSheet v2 pure detent & tablet/floating-chrome overlap geometry solver.
// Mirrors docs/design/SYSTEM.md §7.5, MAP.md §1, and COMPONENTS.md §4 (peekMax 45%, side-sheet
// landscape cutoff, centered >640dp portrait tablet sheet, and floating-chrome exclusion rect).
// Zero React Native runtime dependency so it runs identically in app, web, and Node contract tests.
import { sheet, sizes, space, type as typography } from './theme.ts';

type Rect = { left: number; top: number; right: number; bottom: number };

export const SHEET_PEEK_MAX = sheet.peekMax;
const SHEET_FULL_RATIO = sheet.full;
export const SHEET_GRIP_AREA = sheet.grip.area;
const SHEET_NON_EXPANDABLE_GRIP = 16;
const SHEET_HEADER_MIN = 144;
const SHEET_SIDE_WIDTH = sheet.side;
export const SHEET_CONTENT_MAX_WIDTH = sizes.contentMax;
const SIDE_SHEET_MAX_HEIGHT = 520;

type MapSheetGeometryInput = {
  viewportWidth: number;
  viewportHeight: number;
  roomHeight?: number;
  insetTop?: number;
  insetBottom?: number;
  topClearance?: number;
  safeBottom?: boolean;
  expandable?: boolean;
  open?: boolean;
  expandedRatio?: number;
  headerHeight: number;
  footerHeight?: number;
  hasFooter?: boolean;
  isWeb?: boolean;
  /** True when the header sits inside a maxHeight-clamped ScrollView; false keeps measured headerHeight unclamped. */
  scrollHeader?: boolean;
  /** Optional explicit side-sheet override (e.g. from window dimensions) so web visual-viewport keyboard shrink never flips side mode out of sync with sheet styles. */
  side?: boolean;
  /** Matches src/map-sheet.tsx: RTL landscape side sheets attach to the left edge (sideLeft), LTR to the right. */
  rtl?: boolean;
};

type MapSheetGeometry = {
  side: boolean;
  centeredTablet: boolean;
  sheetWidth: number;
  sheetHeight: number;
  available: number;
  grip: number;
  closedBudget: number;
  footerMax: number;
  openBudget: number;
  sideBudget: number;
  headerLimit: number;
  clampedHeaderHeight: number;
  peek: number;
  maxExpanded: number;
  expanded: number;
  travel: number;
  /** Vertical map area remaining above the closed portrait sheet (or full viewport height beside a side sheet). */
  mapStripHeight: number;
  mapStripRatio: number;
  sheetRectClosed: Rect;
};

const safeNonNeg = (n: number | undefined, fallback = 0): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback;

/** True when a landscape viewport lacks vertical space and places the sheet beside the map. */
export const isSideSheetViewport = (width: number, height: number): boolean =>
  Number.isFinite(width) && Number.isFinite(height) && width > height && height < SIDE_SHEET_MAX_HEIGHT;

/** Deterministic MapSheet v2 detent & viewport geometry solver across 320dp, 390dp, 711dp tablet, and landscape. */
export function computeMapSheetLayout(input: MapSheetGeometryInput): MapSheetGeometry {
  const viewportWidth = Math.max(1, safeNonNeg(input.viewportWidth, 390));
  const viewportHeight = Math.max(1, safeNonNeg(input.viewportHeight, 844));
  const room = safeNonNeg(input.roomHeight, 0);
  const insetTop = safeNonNeg(input.insetTop, 0);
  const insetBottom = safeNonNeg(input.insetBottom, 0);
  const topClearance = safeNonNeg(input.topClearance, 0);
  const safeBottom = input.safeBottom !== false;
  const expandable = input.expandable !== false;
  const open = input.open === true;
  const expandedRatio =
    typeof input.expandedRatio === 'number' && Number.isFinite(input.expandedRatio)
      ? Math.max(0.45, Math.min(1, input.expandedRatio))
      : SHEET_FULL_RATIO;
  const hasFooter = input.hasFooter === true;
  const rawFooterHeight = hasFooter ? safeNonNeg(input.footerHeight, 0) : 0;
  const rawHeaderHeight = safeNonNeg(input.headerHeight, 0);
  const scrollHeader = input.scrollHeader !== false;

  const side = typeof input.side === 'boolean'
    ? input.side
    : isSideSheetViewport(viewportWidth, viewportHeight);
  const centeredTablet = !side && viewportWidth > SHEET_CONTENT_MAX_WIDTH;
  const sheetWidth = side
    ? Math.min(SHEET_SIDE_WIDTH, viewportWidth)
    : Math.min(viewportWidth, SHEET_CONTENT_MAX_WIDTH);

  const sheetHeight = input.isWeb
    ? Math.min(viewportHeight, room || viewportHeight)
    : room || viewportHeight;
  const available = Math.max(0, sheetHeight - insetTop);
  const grip = expandable ? SHEET_GRIP_AREA : SHEET_NON_EXPANDABLE_GRIP;
  const padBottom = safeBottom ? insetBottom : 0;
  const closedRoom = Math.max(0, Math.floor(available * SHEET_PEEK_MAX) - grip);
  // A peek-only place sheet has no expanded detent to recover a hidden name.
  const reserve = !side && (scrollHeader || !expandable);
  // One padded action comes before the header's row: with the keyboard up a closed sheet may not have room for both.
  const action = sizes.touchMin + 24;
  const minHeader = reserve ? Math.min(Math.max(0, closedRoom - (hasFooter ? action : 0)), expandable ? sizes.touchMin : 72) : 0;
  const closedFooterMax = closedRoom - minHeader;
  // At full height a keyboard can leave less than one padded action in the usual 45% peek.
  const footerMax = open && !side
    ? Math.max(Math.min(action, Math.max(0, available - grip)), closedRoom)
    : closedFooterMax;
  const footerShare = hasFooter ? (reserve ? Math.min(rawFooterHeight, footerMax) : rawFooterHeight) : padBottom;

  const closedBudget = closedRoom - (hasFooter && reserve ? Math.min(footerShare, closedFooterMax) : footerShare);
  const openBudget = Math.floor(available * 0.32) - grip;
  const sideBudget = Math.max(
    Math.floor(available * SHEET_PEEK_MAX) - grip - footerShare,
    available - grip - footerShare - 72,
  );
  // An open sheet has room to spare: the header may take half of it before it scrolls, so its last line is not cut.
  const openRoom = Math.min(sheetHeight - Math.max(insetTop, topClearance), Math.round(sheetHeight * expandedRatio)) - grip - footerShare;
  const headerLimit = side
    ? Math.max(0, Math.min(SHEET_HEADER_MIN, sideBudget))
    : open
      ? Math.max(0, Math.min(SHEET_HEADER_MIN, openBudget), Math.floor(openRoom / 2))
      : Math.max(0, closedBudget);

  const clampedHeaderHeight = scrollHeader || !expandable ? Math.min(rawHeaderHeight, headerLimit) : rawHeaderHeight;
  const peek = grip + clampedHeaderHeight + footerShare;
  const topBound = Math.max(insetTop, topClearance);
  const maxExpanded = side ? sheetHeight : Math.max(peek, sheetHeight - topBound);
  const expanded = !expandable
    ? peek
    : Math.min(maxExpanded, side ? sheetHeight : Math.max(peek, Math.round(sheetHeight * expandedRatio)));
  const travel = Math.max(0, expanded - peek);

  const mapStripHeight = side ? available : Math.max(0, available - peek);
  const mapStripRatio = available > 0 ? mapStripHeight / available : 0;

  let sheetRectClosed: Rect;
  if (side) {
    sheetRectClosed = input.rtl
      ? { left: 0, top: 0, right: sheetWidth, bottom: sheetHeight }
      : { left: viewportWidth - sheetWidth, top: 0, right: viewportWidth, bottom: sheetHeight };
  } else {
    const left = centeredTablet ? Math.floor((viewportWidth - sheetWidth) / 2) : 0;
    sheetRectClosed = {
      left,
      top: Math.max(0, sheetHeight - peek),
      right: left + sheetWidth,
      bottom: sheetHeight,
    };
  }

  return {
    side,
    centeredTablet,
    sheetWidth,
    sheetHeight,
    available,
    grip,
    closedBudget,
    footerMax,
    openBudget,
    sideBudget,
    headerLimit,
    clampedHeaderHeight,
    peek,
    maxExpanded,
    expanded,
    travel,
    mapStripHeight,
    mapStripRatio,
    sheetRectClosed,
  };
}

/** The peek this sheet rests at when closed. Open, a scrolling header may be taller than that; the map's padding stays on this one (MAP.md §1). */
export const restingPeek = (layout: MapSheetGeometry, openScrollHeader: boolean) =>
  openScrollHeader && !layout.side
    ? Math.min(Math.floor(layout.available * SHEET_PEEK_MAX), layout.peek - Math.max(0, layout.clampedHeaderHeight - Math.max(0, layout.closedBudget)))
    : layout.peek;

/**
 * How the live order shows in the closed Home sheet: the whole card, a one-line title with its caption, one line with the
 * state alone, or nothing (the grip opens the list). The form is the largest one that fits, so a card is never cut.
 */
export function liveStripForm(room: number | null, fontScale: number, padding: number): 'card' | 'short' | 'line' | 'none' {
  if (room === null) return 'card';
  const edges = 2; // the strip's 1 px border, top and bottom
  const height = (text: number, pad: number, least: number) => Math.max(least, Math.ceil(text * fontScale) + 2 * pad + edges);
  const { title, caption } = typography;
  if (room >= height(2 * title.line + caption.line, padding, sizes.rowTall)) return 'card';
  if (room >= height(title.line + caption.line, space[1], sizes.rowTall)) return 'short';
  return room >= height(title.line, 0, sizes.touchMin) ? 'line' : 'none';
}

/** Whether the closed sheet shows the first driver offer down to its Accept, above the pinned Cancel. The offer grows with the text. */
export const offerFitsPeek = (viewportHeight: number, fontScale: number): boolean =>
  Math.floor(viewportHeight * SHEET_PEEK_MAX) - SHEET_GRIP_AREA - (sizes.touchMin + space[6]) >= Math.ceil(330 * Math.max(1, fontScale));

/** A new decision opens a sheet that was closed before it came, once. While a panel (chat, cancel, safety) is open it waits: the
 * panel hands back the closed sheet it found, and the decision must not count as shown. Null: nothing changed. */
export function openForDecision(seen: string | null, decision: string | null, sheetOpen: boolean | null, panelOpen: boolean): { open: boolean } | null {
  return panelOpen || seen === decision ? null : { open: !!decision && sheetOpen === false };
}
