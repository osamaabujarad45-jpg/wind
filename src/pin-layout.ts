// The panel under a full-screen pin (booking and pin-sheet.tsx): one height from the text scale, the window and the longest
// label it can show, never measured and never changed by what it holds, so nothing it shows moves the pin under a finger.
import { sizes, space } from './theme.ts';

const ADDRESS = 54, SLOT = sizes.touchMin, LINE = 28, LETTER = 8.8; // two address lines, the 48dp postcode row, a button's line and its mean letter width

export function pinPanel({ scale, width, height, bottom, horizontal = 0, labels }: { scale: number; width: number; height: number; bottom: number; horizontal?: number; labels: string[] }) {
  const s = Math.min(Math.max(scale, 1), 2);
  const safeWidth = Math.max(240, width - horizontal);
  const inline = height < 520 && width > height && safeWidth >= 480; // a sideways phone: the address beside the button
  const room = Math.max(120, (inline ? safeWidth * 0.42 : Math.min(safeWidth, sizes.contentMax)) - space[4] * 4);
  const lines = Math.max(1, ...labels.map(label => Math.ceil(label.length * LETTER * s / room)));
  const address = Math.round(ADDRESS * s), slot = Math.max(SLOT, Math.round(LINE * s)), confirm = Math.max(52, Math.round(LINE * s) * lines + space[4]);
  const body = inline ? Math.max(address + slot, confirm) : address + slot + space[1] + confirm;
  return { inline, address, slot, confirm, height: space[3] + body + space[3] + bottom };
}
