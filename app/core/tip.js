// Finds the tip of a pen or pencil in a camera frame and measures how dark the
// desk is right next to it. Ported from VirtualCanvas (MIT, Christopher Tang).
import { findEraser, isYellow, locateEraser } from './eraser-end.js';

const int = Math.trunc;
export const KIND = { red: 1, blue: 2, green: 3, black: 4, yellow: 5, eraser: 6 };
export const isPencil = tip => tip.kind === KIND.yellow || tip.kind === KIND.eraser;

function label(f, x, y) {
  const p = y * f.stride + x * 4, d = f.data, r = d[p], g = d[p + 1], b = d[p + 2];
  if (isYellow(r, g, b)) return KIND.yellow;
  if (r - g > 66 && r - b > 51 && 2 * g < r + 35) return KIND.red;
  if (b - r > 42 && b - g > 24) return KIND.blue;
  if (g - r > 32 && g - b > 19) return KIND.green;
  const hi = Math.max(r, g, b);
  if (hi < 89 && hi - Math.min(r, g, b) < 40) return KIND.black;
  return 0;
}

/** Fit a line to the visible barrel of a wood pencil. */
function pencilAxis(component, cols, origin, step, w) {
  const start = int(component[0] / cols);
  const length = Math.min(int(int(w / 12) / step), component.length);
  const counts = new Int32Array(length), sums = new Float64Array(length);
  for (const i of component) {
    const row = int(i / cols) - start;
    if (row >= length) continue;
    counts[row]++;
    sums[row] += (i % cols - 1) * step + origin;
  }
  const widths = [...counts].filter(c => c >= 2).map(c => c * step).sort((a, b) => a - b);
  if (widths.length < 6) return null;
  const width = widths[int(widths.length / 2)];
  if (width < Math.max(3, int(w / 155)) || width > int(w / 18) || widths.length * step < width) return null;
  let sx = 0, sy = 0, syy = 0, syx = 0, n = 0;
  const even = i => Math.abs(counts[i] * step - width) * 3 <= width;
  for (let i = 0; i < length; i++) if (counts[i] && even(i)) {
    const u = sums[i] / counts[i], v = i * step;
    sx += u; sy += v; syy += v * v; syx += v * u; n++;
  }
  if (n < 5 || n * step < width * 0.85) return null;
  const slope = (n * syx - sy * sx) / (n * syy - sy * sy), x = (sx - slope * sy) / n;
  if (!(Math.abs(slope) <= 1.35)) return null;
  let deviation = 0;
  for (let i = 0; i < length; i++) if (counts[i] && even(i)) deviation += Math.abs(sums[i] / counts[i] - x - slope * i * step);
  if (deviation / n >= width * 0.15) return null;
  return { x, y: origin + (start - 1) * step, slope, width };
}

// The free part of a shaft has exposed desk on both sides. Warm regions inside the hand do not.
function hasExposedSides(a, f) {
  for (const sign of [-1, 1]) {
    let clear = 0;
    for (let k = 0; k < 6; k++) {
      const dy = int(k * a.width / 4), row = a.y + dy, col = int(a.x + a.slope * dy) + sign * a.width;
      if (col < 0 || col >= f.width || row >= f.height) continue;
      const p = row * f.stride + col * 4;
      if (f.data[p + 1] > 95 && Math.abs(f.data[p] - f.data[p + 1]) < 30) clear++;
    }
    if (clear < 2) return false;
  }
  return true;
}

function pencilEndpoint(a, f, previousDistance) {
  const { width } = a, d = f.data, half = Math.max(3, int(width * 3 / 5));
  let bandX = 0, bandY = 0, dark = 0;
  for (let row = Math.max(0, a.y - 2 * width); row <= a.y; row++) {
    const mid = int(a.x + a.slope * (row - a.y));
    if (mid < half || mid + half >= f.width) return null;
    for (let col = mid - half; col <= mid + half; col++) {
      const p = row * f.stride + col * 4;
      if (d[p + 1] < 130 && d[p] < 130 && d[p + 2] > d[p] + 3) { bandX += col; bandY += row; dark++; }
    }
  }
  if (dark > int(width * width / 18)) {
    const cap = locateEraser(f, int(bandX / dark), int(bandY / dark), previousDistance);
    return cap && { x: cap.x, y: cap.y, flat: true, distance: cap.bandDistance };
  }
  // Find the narrow wood/graphite end: several consecutive rows of pigment, so
  // a cast shadow or an isolated speck cannot extend it.
  const required = Math.max(2, int(width / 15));
  const reach = previousDistance != null ? previousDistance + int(width * 3 / 2) : int(f.width / 10);
  let sum = 0, count = 0, run = 0;
  const bottom = Math.min(f.height - 1, a.y + int(width / 2));
  for (let row = Math.max(0, a.y - Math.min(4 * width, reach)); row <= bottom; row++) {
    const mid = int(a.x + a.slope * (row - a.y));
    if (mid < half || mid + half >= f.width) return null;
    let rowSum = 0, hits = 0;
    for (let col = mid - half; col <= mid + half; col++) {
      const p = row * f.stride + col * 4, r = d[p], g = d[p + 1], b = d[p + 2];
      if (r - g > 15 && r - b > 19 && g < 179) { rowSum += col; hits++; }
    }
    if (hits < required) { run = count = sum = 0; continue; }
    sum += rowSum; count += hits; run++;
    if (run >= required) return { x: int(sum / count), y: row - run + 1, flat: previousDistance != null, distance: null };
  }
  return null;
}

export function findTip(f, previous = null, bandDistance = null) {
  const w = f.width, h = f.height;
  if (w < 160 || h < 120) return null;
  const cap = findEraser(f, bandDistance, previous?.position);
  if (cap) {
    const tip = measure(f, cap.x, cap.y, KIND.eraser, cap.bandDistance);
    if (tip) {
      tip.band = { x: cap.bandX / w, y: (cap.y + cap.bandDistance) / h };
      return tip;
    }
  }
  const step = Math.max(1, int(w / 480)), pad = Math.max(8, int(w / 20));
  const cx = (previous?.position.x ?? 0.5) * w, cy = (previous?.position.y ?? 0.5) * h;
  // Scan the whole desk every frame: a cropped search can mistake a finger for
  // the tip during a fast move to the next line.
  const left = pad, right = w - pad, top = pad, bottom = h - pad;
  if (right <= left || bottom <= top) return null;
  const cols = int((right - left) / step) + 2, rows = int((bottom - top) / step) + 2;
  const grid = new Uint8Array(cols * rows); // blank one-cell border
  for (let j = 1; j < rows - 1; j++)
    for (let i = 1; i < cols - 1; i++) grid[j * cols + i] = label(f, left + (i - 1) * step, top + (j - 1) * step);

  let best = 0, winner = null;
  for (let seed = 0; seed < grid.length; seed++) {
    const kind = grid[seed];
    if (!kind) continue;
    grid[seed] = 0;
    const component = [seed];
    let end = seed;
    for (let c = 0; c < component.length; c++) {
      const node = component[c];
      if (node > end) end = node;
      if (grid[node - 1] === kind) { grid[node - 1] = 0; component.push(node - 1); }
      if (grid[node + 1] === kind) { grid[node + 1] = 0; component.push(node + 1); }
      if (grid[node - cols] === kind) { grid[node - cols] = 0; component.push(node - cols); }
      if (grid[node + cols] === kind) { grid[node + cols] = 0; component.push(node + cols); }
    }
    const seedRow = int(seed / cols);
    const height = (int(end / cols) - seedRow + 1) * step, area = component.length * step * step;
    if (height < int(w / 40) || area < int(w * w / 18000) || int(area / height) >= int(w / 10)) continue;
    const x = left + (seed % cols - 1) * step, y = top + (seedRow - 1) * step;
    if (x <= left || x >= right - step || y <= top) continue;
    if (kind === KIND.yellow) {
      const axis = pencilAxis(component, cols, pad, step, w);
      if (!axis || !hasExposedSides(axis, f)) continue;
      const point = pencilEndpoint(axis, f, bandDistance);
      const tip = point && measure(f, point.x, point.y, point.flat ? KIND.eraser : KIND.yellow, point.distance);
      if (!tip) continue;
      const score = 7 + Math.min(2, height / axis.width * 0.5) - point.y / h;
      if (score > best) { winner = tip; best = score; }
      continue;
    }
    const proximity = previous ? Math.max(0, 1 - Math.hypot(x - cx, y - cy) / (w / 6)) : 0;
    const size = Math.min(2, area * 3000 / (w * w)) + Math.min(1, height * 11 / w);
    const score = size + 0.5 * proximity - y / h + (kind === previous?.kind ? 0.55 : 0) + (kind === KIND.black ? 0 : 2);
    if (score <= best) continue;
    const tip = refine(f, x, y, kind, step);
    if (tip) { winner = tip; best = score; }
  }
  return winner;
}

// Measure the apex at the camera's native resolution.
function refine(f, x, y, kind, step) {
  const span = Math.max(5, int(f.width / 72));
  let top = null, total = 0, count = 0;
  for (let row = y - 2 * step; row <= y + 2 * step; row++) {
    let sum = 0, n = 0;
    for (let col = x - span; col <= x + span; col++) if (label(f, col, row) === kind) { sum += col; n++; }
    if (n < Math.max(2, step)) continue;
    top ??= row;
    total += sum; count += n;
    if (row >= top + step) break;
  }
  return count ? measure(f, total / count, top, kind) : null;
}

// Look across the full width of a fingertip, including darker skin in shadow,
// while still accepting the stronger pigment of a red barrel.
function resemblesFinger(f, x, y) {
  const step = Math.max(1, int(f.width / 320));
  if (x < 14 * step || x + 14 * step >= f.width || y + 20 * step >= f.height) return false;
  let broadRows = 0, pigment = 0;
  for (let depth = 8; depth <= 20; depth += 3) {
    let count = 0;
    for (let dx = -14; dx <= 14; dx++) {
      const p = (y + depth * step) * f.stride + (x + dx * step) * 4;
      const r = f.data[p], g = f.data[p + 1], b = f.data[p + 2];
      if (r - g > 115 && r - b > 105) pigment++;
      if (r - g > 22 && r - b > 20 && 3 * (r - g) > 5 * (g - b) && 2 * r < 7 * g) count++;
    }
    if (count >= 15) broadRows++;
  }
  return broadRows >= 4 && pigment < 15;
}

function measure(f, x, ty, kind, bandDistance = null) {
  const tx = int(x), w = f.width, radius = Math.max(6, int(w / 32));
  if (tx <= radius || tx + radius >= w || ty <= radius || ty + radius >= f.height) return null;
  if (kind === KIND.red && resemblesFinger(f, tx, ty)) return null;
  const unit = Math.max(1, int(w / 480));
  // Compare the surface just beyond the apex with exposed desk on either side.
  // A bright strip between tip and shadow means the pen is in the air.
  const field = [];
  for (const sign of [-1, 1]) {
    let exposed = 0;
    for (let j = -2; j <= 2; j++) {
      const p = (ty + int(j * radius / 4)) * f.stride + (tx + sign * radius) * 4;
      if (f.data[p + 1] > 80 && Math.abs(f.data[p] - f.data[p + 1]) < 34) exposed++;
    }
    if (exposed < 2) return null;
    for (let i = 2; i <= 5; i++)
      for (let j = 0; j <= 2; j++) field.push(f.gray(tx + int(sign * radius * i / 5), ty - int(radius * j / 3)));
  }
  field.sort((a, b) => a - b);
  const desk = field[int(field.length * 4 / 5)];
  if (desk <= 85) return null;
  let shade = 0;
  for (let direction = -1; direction <= 1; direction++) {
    let brightest = 0;
    for (let k = 1; k <= 3 * unit; k++) {
      let sum = 0;
      for (let d = -unit; d <= unit; d++) sum += f.gray(tx + direction * k + d, ty - k);
      brightest = Math.max(brightest, sum / (unit * 2 + 1));
    }
    shade = Math.max(shade, 1 - brightest / desk);
  }
  // Trace sideways shadows too. Look farther past a broad eraser so its own
  // dark rim cannot stand in for a cast shadow.
  if (kind === KIND.yellow || kind === KIND.eraser) {
    for (const sign of [-1, 1]) for (let rise = 0; rise <= 1; rise++) {
      let brightest = 0;
      for (let k = unit; k <= Math.min(radius, (kind === KIND.eraser ? 8 : 5) * unit); k++) {
        const col = tx + sign * k, row = ty - int(rise * k / 2);
        let sum = 0;
        for (let d = -unit; d <= unit; d++) sum += f.gray(col, row + d);
        brightest = Math.max(brightest, sum / (unit * 2 + 1));
      }
      shade = Math.max(shade, 1 - brightest / desk);
    }
  }
  const tip = {
    position: { x: (x + 0.5) / w, y: (ty + 0.5) / f.height },
    shade, kind, bandDistance, band: null, sideShade: 0,
    surfaceShadow: kind !== KIND.eraser || hasEraserShadow(f, tx, ty, unit, desk),
  };
  // Sample the desk beyond the rim: the broad shadow recedes on a lift even
  // when a narrow dark streak through the cap survives.
  if (kind === KIND.eraser && 11 * unit <= radius) {
    for (const sign of [-1, 1]) {
      let total = 0;
      for (let i = 7; i <= 11; i++) for (let j = -1; j <= 1; j++) total += f.gray(tx + sign * i * unit, ty + j * unit);
      tip.sideShade = Math.max(tip.sideShade, 1 - total / (15 * desk));
    }
  }
  return tip;
}

const AROUND = [[11, 0], [10, 5], [8, 8], [5, 10], [0, 11]];
function hasEraserShadow(f, x, y, unit, desk) {
  if (12 * unit > int(f.width / 32)) return true;
  const near = (y - 2 * unit) * f.stride + x * 4;
  if (Math.abs(f.data[near] - f.data[near + 1]) < 10 && f.gray(x, y - 2 * unit) < desk * 0.82) return true;
  for (const sign of [-1, 1]) for (const [dx, dy] of AROUND) {
    let total = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) total += f.gray(x + (sign * dx + i) * unit, y + (j - dy) * unit);
    if (total < 9 * desk * 0.84) return true;
  }
  return false;
}
