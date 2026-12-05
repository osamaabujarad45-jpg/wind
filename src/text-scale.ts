// X-01: OS text scale stays on up to Android's largest step (2.0). Layouts use minHeight/wrap so they grow with it.
// Only fixed-size chrome (tab labels, badge counts, map labels) keeps a lower cap, set where it is used.
export const maxScale = 2;
// Past this scale numberOfLines would clip important text, so it is dropped and the text wraps (rows are minHeight/flexShrink).
export const wrapAbove = 1.35;
export const linesFor = (n: number | undefined, fontScale: number) => fontScale > wrapAbove ? undefined : n;
// Android 15+ fits each line to the glyphs' ink, but React Native sizes a text box by advance widths. A final ر or ز inks
// about 0.09 em past its advance, so a label sized to its word ("مشوار") pushed that letter onto a hidden second line at
// 200% text. A trailing no-break space has advance but no ink: it holds room for the tail at every size.
export const tailRoom = (text: string) => /[رزژڑ]$/.test(text) ? `${text} ` : text;
