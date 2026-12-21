// Wave 5 Step 3: MapSheet v2 pure detent & tablet/floating-chrome overlap geometry solver.
// Mirrors docs/design/SYSTEM.md §7.5, MAP.md §1, and COMPONENTS.md §4 (peekMax 45%, side-sheet
// landscape cutoff, centered >640dp portrait tablet sheet, and floating-chrome exclusion rect).
// Zero React Native runtime dependency so it runs identically in app, web, and Node contract tests.
import { sheet, sizes } from './theme.ts';

export type Rect = { left: number; top: number; right: number; bottom: number };

export const SHEET_PEEK_MAX = sheet.peekMax;
export const SHEET_FULL_RATIO = sheet.full;
export const SHEET_GRIP_AREA = sheet.grip.area;
export const SHEET_NON_EXPANDABLE_GRIP = 16;
export const SHEET_HEADER_MIN = 144;
export const SHEET_SIDE_WIDTH = sheet.side;
export const SHEET_CONTENT_MAX_WIDTH = sizes.contentMax;
export const SIDE_SHEET_MAX_HEIGHT = 520;

export type MapSheetGeometryInput = {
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

export type MapSheetGeometry = {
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
  const footerMax = Math.max(0, Math.floor(available * SHEET_PEEK_MAX) - grip);
  const footerShare = hasFooter ? (scrollHeader && !side ? Math.min(rawFooterHeight, footerMax) : rawFooterHeight) : padBottom;

  const closedBudget = Math.floor(available * SHEET_PEEK_MAX) - grip - footerShare;
  const openBudget = Math.floor(available * 0.32) - grip;
  const sideBudget = Math.max(
    Math.floor(available * SHEET_PEEK_MAX) - grip - footerShare,
    available - grip - footerShare - 72,
  );
  const headerLimit = side
    ? Math.max(0, Math.min(SHEET_HEADER_MIN, sideBudget))
    : open
      ? Math.max(0, Math.min(SHEET_HEADER_MIN, openBudget))
      : Math.max(0, closedBudget);

  const clampedHeaderHeight = scrollHeader ? Math.min(rawHeaderHeight, headerLimit) : rawHeaderHeight;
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

/**
 * Compute the safe map-chrome viewport rect that stays strictly clear of top chrome, system insets,
 * and the closed MapSheet (portrait, centered 711dp tablet, or RTL/LTR landscape side sheet).
 * Prevents V7 overlaps between floating chips/captions and the sheet header.
 */
export function computeFloatingChromeSafeRect(input: {
  viewportWidth: number;
  viewportHeight: number;
  layout: MapSheetGeometry;
  rtl: boolean;
  topChromeHeight?: number;
  margin?: number;
}): Rect {
  const { viewportWidth, viewportHeight, layout, rtl } = input;
  const topChromeHeight = safeNonNeg(input.topChromeHeight, 0);
  const margin = safeNonNeg(input.margin, 8);

  if (layout.side) {
    const left = rtl ? layout.sheetWidth + margin : margin;
    const right = rtl ? viewportWidth - margin : viewportWidth - layout.sheetWidth - margin;
    return {
      left: Math.min(left, right),
      top: topChromeHeight + margin,
      right: Math.max(left, right),
      bottom: Math.max(topChromeHeight + margin, viewportHeight - margin),
    };
  }

  const bottom = Math.max(topChromeHeight + margin, layout.sheetRectClosed.top - margin);
  return {
    left: margin,
    top: topChromeHeight + margin,
    right: Math.max(margin, viewportWidth - margin),
    bottom,
  };
}

const isValidRect = (r: Rect): boolean =>
  Number.isFinite(r.left) &&
  Number.isFinite(r.top) &&
  Number.isFinite(r.right) &&
  Number.isFinite(r.bottom) &&
  r.left <= r.right &&
  r.top <= r.bottom;

/** True when two valid axis-aligned rectangles overlap (optionally inflated by a minimum touch-separation gap). */
export function rectsOverlap(a: Rect, b: Rect, gapPx = 0): boolean {
  if (!isValidRect(a) || !isValidRect(b)) return false;
  const gap = safeNonNeg(gapPx, 0);
  return (
    a.left < b.right + gap &&
    a.right + gap > b.left &&
    a.top < b.bottom + gap &&
    a.bottom + gap > b.top
  );
}
