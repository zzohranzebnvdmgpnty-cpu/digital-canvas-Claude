// The desk outline holds a tool strip (left) and the canvas, in a 1:10 ratio.
// The on-screen toolbar uses the same rows.
import { onPage, sub } from './geometry.js';
import { toPaper } from './motion.js';

export const STRIP_FRACTION = 100 / 1100;

export const COLORS = [
  ['Black', '#22252B'], ['Blue', '#296CF0'], ['Green', '#20AA4B'], ['Orange', '#FF832B'], ['White', '#FFFFFF'],
  ['Red', '#ED3441'], ['Yellow', '#FFDC43'], ['Indigo', '#4525A8'], ['Violet', '#AA49E6'], ['Teal', '#008472'],
].map(([name, hex]) => ({ name, hex }));
export const CUSTOM_SLOT = COLORS.length - 1;
export const PRESETS = [
  ...[0, 5, 3, 6, 2, 1, 7, 8, 4, CUSTOM_SLOT].map(i => COLORS[i]),
  ...[['Rose', '#ED557B'], ['Gray', '#83899B'], ['Sky', '#86CFFF'], ['Mint', '#65D9B7'], ['Peach', '#FFB883'], ['Lavender', '#C4AEFA']]
    .map(([name, hex]) => ({ name, hex })),
];

export const ROWS = [
  ['pen'], ['brush'], ['fill'], ['eraser'], ['undo', 'redo'],
  ['color:4', 'color:0'], ['color:5', 'color:1'], ['color:3', 'color:7'], ['color:6', 'color:8'], ['color:2', 'color:9'],
  ['picker', 'clear'],
];

/** The toolbar item under a point of the desk outline, or null on the canvas side. */
export function stripItem(p) {
  if (!onPage(p) || p.x >= STRIP_FRACTION) return null;
  const row = ROWS[Math.min(Math.floor(p.y * ROWS.length), ROWS.length - 1)];
  return row[Math.min(Math.floor(p.x / STRIP_FRACTION * row.length), row.length - 1)];
}

export const stripToCanvas = p =>
  p.x >= STRIP_FRACTION ? { x: (p.x - STRIP_FRACTION) / (1 - STRIP_FRACTION), y: p.y } : null;

/** Ignores a fast sweep down the toolbar that skims the edge of the canvas. */
export class EdgeGuard {
  lastHover = -Infinity; approach = null; grazing = false;

  grazes(p, time, down, first) {
    const approach = this.approach;
    this.approach = down ? null : p;
    if (!down && p.x < STRIP_FRACTION) this.lastHover = time;
    const canvas = stripToCanvas(p);
    if (!down || !canvas || canvas.x * 1000 >= 10) return this.grazing = false;
    const start = first ?? approach;
    if (start && time - this.lastHover < 0.16) {
      const delta = toPaper(sub(p, start));
      this.grazing = Math.abs(delta.y) > Math.max(10, 3 * Math.abs(delta.x));
    }
    return this.grazing;
  }
}
