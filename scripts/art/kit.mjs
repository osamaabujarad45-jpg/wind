// The drawing kit of Wind's flat objects: solid shapes, two tones each, one light from the top left.
// `vol` is the whole style: the shape in its shade colour, with the same shape in its lit colour slid up and to the left inside it,
// so what is left on the lower right is one hard-edged dark side.

export const C = {
  cobalt: '#2F3542', cobaltD: '#1B1F27', blue: '#4B5364', yellow: '#FFC72C', yellowD: '#E3A200', ink: '#111318', slate: '#373D4A', slateD: '#23272F',
  white: '#FFFFFF', pale: '#EEF0F4', paleD: '#C5CBD6', paleM: '#DDE1E9',
  tomato: '#DE4B35', tomatoD: '#B0301F', plum: '#94286A', plumD: '#6E1B4E', leaf: '#4F9A4B', leafD: '#33743A', olive: '#7E8F35', oliveD: '#5D6D22', herb: '#5F7330', herbD: '#47581F',
  crust: '#DB9A45', crustD: '#B87326', bread: '#F2CF96', breadD: '#DDAC66', toast: '#C98338', cream: '#FFF0D2', creamD: '#EBD3A2',
  brown: '#8A5230', brownD: '#643618', choc: '#5E3822', chocD: '#43250F', kraft: '#DFA763', kraftL: '#F2CB91', kraftD: '#B97F40',
  orange: '#F0892B', orangeD: '#CC6714', butter: '#FFD873', pink: '#F0A6A0', pinkD: '#D97F7B', meat: '#C94841', meatD: '#9F2E2E', steel: '#C5CBD6', steelD: '#8A92A1',
};

let ids = 0;
export const resetIds = () => { ids = 0; };
const r2 = n => Math.round(n * 100) / 100;

// ---------- outlines ----------
/** A rectangle with one radius, or one per corner from the top left, clockwise. */
export const rect = (x, y, w, h, r = 0) => {
  const [a, b, c, d] = Array.isArray(r) ? r : [r, r, r, r];
  return `M${r2(x + a)} ${r2(y)}H${r2(x + w - b)}${b ? `a${b} ${b} 0 0 1 ${b} ${b}` : ''}V${r2(y + h - c)}${c ? `a${c} ${c} 0 0 1 ${-c} ${c}` : ''}H${r2(x + d)}${d ? `a${d} ${d} 0 0 1 ${-d} ${-d}` : ''}V${r2(y + a)}${a ? `a${a} ${a} 0 0 1 ${a} ${-a}` : ''}Z`;
};
export const oval = (cx, cy, rx, ry = rx) => `M${r2(cx - rx)} ${r2(cy)}a${r2(rx)} ${r2(ry)} 0 1 0 ${r2(2 * rx)} 0a${r2(rx)} ${r2(ry)} 0 1 0 ${r2(-2 * rx)} 0Z`;
/** A polygon with rounded corners. Points: [x, y, radius?]. */
export const poly = (points, radius = 0) => {
  const n = points.length;
  let d = '';
  points.forEach(([x, y, r = radius], i) => {
    const [px, py] = points[(i + n - 1) % n], [qx, qy] = points[(i + 1) % n];
    const a = Math.hypot(px - x, py - y), b = Math.hypot(qx - x, qy - y), t = Math.min(r, a / 2, b / 2);
    const s = [x + (px - x) * t / a, y + (py - y) * t / a], e = [x + (qx - x) * t / b, y + (qy - y) * t / b];
    d += `${i ? 'L' : 'M'}${r2(s[0])} ${r2(s[1])}${t ? `Q${r2(x)} ${r2(y)} ${r2(e[0])} ${r2(e[1])}` : ''}`;
  });
  return d + 'Z';
};

// ---------- marks ----------
export const fill = (d, color) => `<path fill="${color}" fill-rule="evenodd" d="${d}"/>`;
export const line = (d, color, width, cap = 'round') => `<path fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="${cap}" stroke-linejoin="round" d="${d}"/>`;
/** What is inside `d` only. */
export const clip = (d, inner) => { const id = `c${++ids}`; return `<clipPath id="${id}"><path clip-rule="evenodd" d="${d}"/></clipPath><g clip-path="url(#${id})">${inner}</g>`; };
export const move = (x, y, inner, rotate = 0, scale = 1) => `<g transform="translate(${r2(x)} ${r2(y)})${rotate ? ` rotate(${rotate})` : ''}${scale !== 1 ? ` scale(${scale})` : ''}">${inner}</g>`;
export const turn = (deg, cx, cy, inner) => `<g transform="rotate(${deg} ${cx} ${cy})">${inner}</g>`;
/** A shape with its dark side. `over` is drawn on both tones, inside the shape. */
export const vol = (d, lit, dark, dx = 16, dy = 8, over = '') => clip(d, fill(d, dark) + `<g transform="translate(${-dx} ${-dy})">${fill(d, lit)}</g>` + over);
/** A shape cut in two tones by a second outline (the dark part). */
export const duo = (d, lit, dark, part, over = '') => fill(d, lit) + clip(d, fill(part, dark) + over);
/** The same numbers every time, so a crumb never moves between two runs. */
export const seeded = seed => () => { seed = (seed * 16807) % 2147483647; return (seed & 0xfffffff) / 0x10000000; };
