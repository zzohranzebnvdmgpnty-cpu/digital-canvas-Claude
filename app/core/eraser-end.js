// Finds the eraser end of a pencil: a blue ferrule band between red rubber and
// yellow paint. Ported from VirtualCanvas (MIT, Christopher Tang).
const int = Math.trunc;

/** Pixels are RGBA, top-left origin. */
export class Frame {
  constructor(width, height, data) {
    this.width = width; this.height = height; this.data = data; this.stride = width * 4;
  }
  gray(x, y) {
    const i = y * this.stride + x * 4, d = this.data;
    return (d[i] + 2 * d[i + 1] + d[i + 2]) * 0.25;
  }
}

export const isYellow = (r, g, b) =>
  r >= g && g - b > 29 && r - b > 65 && 3 * (r - g) < 5 * (g - b);

class Rim {
  rows = []; count = 0;
  include(row, span) {
    if (row.count <= 0 || row.count > int(span * 2 / 3)) return;
    this.rows.push(row);
    this.count += row.count;
  }
  leadingEdge(bandX, bandY, depth) {
    // Ignore isolated specks, then average a thin strip at the edge.
    let seen = 0;
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      seen += row.count;
      if (seen * 16 <= this.count) continue;
      let sum = 0, samples = 0;
      for (let k = i; k < this.rows.length && this.rows[k].y < row.y + depth; k++) {
        sum += this.rows[k].sum; samples += this.rows[k].count;
      }
      return { x: int(sum / samples), y: row.y, bandDistance: bandY - row.y, bandX };
    }
    return null;
  }
}

export function findEraser(f, previousDistance, previous) {
  const cap = search(f, previousDistance, null);
  if (cap) return cap;
  // Motion blur can shrink and desaturate the band. Only accept weak evidence
  // close to a recently tracked eraser.
  if (!previous || previousDistance == null) return null;
  return search(f, previousDistance, previous);
}

function search(f, previousDistance, previous) {
  const locked = previous != null, { width: w, height: h, data: d, stride } = f;
  const blueMargin = locked ? 2 : 7;
  const minArea = int(w * w / (locked ? 48000 : 24000));
  const step = Math.max(1, int(w / 320));
  const cols = int(w / step) + 2, rows = int(h / step) + 2;
  const mask = new Uint8Array(cols * rows), seeds = [];
  for (let j = 1; j < rows - 1; j++) {
    const row = (j - 1) * step * stride;
    for (let i = 1; i < cols - 1; i++) {
      const p = row + (i - 1) * step * 4;
      if (d[p + 1] < 125 && d[p] < 125 && d[p + 2] - d[p] > blueMargin && d[p + 2] - d[p + 1] > 4) {
        mask[j * cols + i] = 1;
        seeds.push(j * cols + i);
      }
    }
  }
  const neighbors = [-cols, -1, 1, cols];
  for (const seed of seeds) {
    if (!mask[seed]) continue;
    const component = [seed];
    mask[seed] = 0;
    let sx = 0, sy = 0, n = 0;
    while (n < component.length) {
      const node = component[n++];
      sx += node % cols - 1;
      sy += int(node / cols) - 1;
      for (const o of neighbors) if (mask[node + o]) { mask[node + o] = 0; component.push(node + o); }
    }
    const area = n * step * step;
    if (area < minArea || area > w * w / 500) continue;
    const cap = locateEraser(f, int(sx * step / n), int(sy * step / n), previousDistance, area >= int(w * w / 6000), locked);
    if (cap) {
      if (previous && Math.hypot(cap.x / w - previous.x, cap.y / h - previous.y) > 0.10) continue;
      return cap;
    }
  }
  return null;
}

export function locateEraser(f, bandX, bandY, previousDistance, fullBand = false, locked = false) {
  const { width: w, height: h, data: d, stride } = f;
  const span = int(w / 16), step = Math.max(1, int(w / 480));
  const left = Math.max(0, bandX - span), right = Math.min(w - 1, bandX + span);
  let paint = 0, highlights = 0;
  for (let row = bandY + int(span / 4); row <= Math.min(h - 1, bandY + span * 2); row += step) {
    for (let col = left; col <= right; col += step) {
      const p = row * stride + col * 4, r = d[p], g = d[p + 1], b = d[p + 2];
      if (isYellow(r, g, b)) paint++;
      // The metal sleeve can remain exposed above a close grip.
      if (row <= bandY + int(span * 3 / 4) && Math.abs(col - bandX) < int(span / 2) && r > 230 && g > 220 && b > 180) highlights++;
    }
    if (paint >= 12) break;
  }
  // An image cropped through the sleeve cannot confirm a hidden shaft.
  const sleeve = fullBand && bandY + int(span * 3 / 4) < h && (locked || highlights >= 5);
  if (paint < 12 && !sleeve) return null;

  // Perspective changes the distance from band to tip, so measure the rubber's
  // leading edge in this frame. A sudden change usually means a desk edge.
  const reachAbove = Math.min(int(span * 5 / 4), (previousDistance ?? span) + int(span / 3));
  const first = Math.max(0, bandY - reachAbove), last = bandY - int(span / 5);
  if (last <= first) return null;
  const strong = new Rim(), pale = new Rim(), faint = new Rim();
  for (let row = first; row <= last; row++) {
    const reach = Math.min(span, int((bandY - row) / 2) + int(span / 3));
    // Warm light shifts the whole surface toward red; raise the threshold with it.
    const a = row * stride + left * 4, c = row * stride + right * 4;
    const bias = Math.max(0, Math.min(d[a] - d[a + 1], d[c] - d[c + 1]) - 6);
    const saturated = { y: row, sum: 0, count: 0 }, light = { y: row, sum: 0, count: 0 }, muted = { y: row, sum: 0, count: 0 };
    for (let col = Math.max(left, bandX - reach); col <= Math.min(right, bandX + reach); col++) {
      const p = row * stride + col * 4, r = d[p], g = d[p + 1], b = d[p + 2];
      if (!(g < 170 && r - g > 14 + bias && r - b > 12)) continue;
      muted.sum += col; muted.count++;
      if (!(r - g > 19 + bias && r - b > 14)) continue;
      light.sum += col; light.count++;
      if (g < 150 && r - g > Math.max(25 + bias, 2 * (g - b))) { saturated.sum += col; saturated.count++; }
    }
    strong.include(saturated, span);
    pale.include(light, span);
    faint.include(muted, span);
  }
  const minimum = Math.max(3, int(span * span / 150));
  const rim = strong.count >= minimum ? strong : pale.count >= minimum ? pale : faint;
  if (rim.count < minimum || rim.count >= int(span * span / 3)) return null;
  const cap = rim.leadingEdge(bandX, bandY, Math.max(2, 2 * step));
  if (!cap) return null;
  if (paint < 12) {
    // With no shaft visible, require a clear rim and steady spacing.
    if (strong.count < 3 * minimum || cap.bandDistance < int(span / 2)) return null;
    if (locked && (previousDistance == null || Math.abs(cap.bandDistance - previousDistance) > int(span / 4))) return null;
  }
  return cap;
}
