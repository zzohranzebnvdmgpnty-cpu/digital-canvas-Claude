// Turns hand landmarks into pan and zoom. The pose and contact tests are adapted
// from VirtualCanvas (MIT, Christopher Tang); landmarks come from MediaPipe.
import { add, sub, mul, len, dist, onPage } from './geometry.js';
import { PAPER, toPaper } from './motion.js';
import { stripToCanvas } from './strip.js';

const THUMB = 4, THUMB_KNUCKLE = 2, INDEX_BASE = 5, INDEX_PIP = 6, INDEX_TIP = 8, LITTLE_BASE = 17;

/** `joints`: 21 MediaPipe landmarks in pixels. Returns null unless the index finger is pointing. */
export function recognizePose(joints, size) {
  const index = joints[INDEX_TIP], base = joints[INDEX_BASE], pip = joints[INDEX_PIP];
  const axis = sub(index, base), length = len(axis), reach = dist(index, pip) + dist(pip, base);
  if (length <= 0.055 * Math.min(size.x, size.y) || length <= 0.86 * reach) return null;
  // The index must reach well past the other fingertips. This excludes a flat
  // hand and most writing grips.
  const along = v => (v.x * axis.x + v.y * axis.y) / (length * length);
  if ([12, 16, 20].some(i => along(sub(joints[i], base)) >= 0.65)) return null;
  const unit = p => ({ x: p.x / size.x, y: p.y / size.y });
  // A thumb tucked across the palm pans. A thumb reaching out zooms.
  const thumb = joints[THUMB], v = sub(thumb, base), side = sub(joints[LITTLE_BASE], base);
  const cross = u => axis.x * u.y - axis.y * u.x;
  const lateral = cross(v) / (length * length), outside = lateral * cross(side) < 0;
  const open = dist(thumb, joints[THUMB_KNUCKLE]) > 0.25 * length && ((outside && Math.abs(lateral) > 0.31) || along(v) > 0.36);
  return { index: unit(index), thumb: open ? unit(thumb) : null, touching: true };
}

/** `data`: RGBA pixels of the frame scaled to 320 pixels wide. A resting finger casts a narrow shadow beside its edge. */
export function touchesDesk(data, width, height, tip) {
  if (!onPage(tip)) return false;
  const x = Math.round(tip.x * width), y = Math.round(tip.y * height);
  const brightness = (dx, dy) => {
    const cx = x + dx, cy = y + dy;
    if (cx < 2 || cx + 2 >= width || cy < 2 || cy + 2 >= height) return null;
    let total = 0, count = 0;
    for (let row = cy - 2; row <= cy + 2; row++) for (let col = cx - 2; col <= cx + 2; col++) {
      const p = (row * width + col) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
      const skin = r > 60 && r - g > 22 && r - b > 20 && (r - g) * 3 > 5 * (g - b);
      if (!skin) { total += g; count++; }
    }
    return count >= 15 ? total / count : null;
  };
  for (const side of [-1, 1]) {
    const edge = brightness(side * 15, 2) ?? brightness(side * 14, -2);
    const above = brightness(side * 15, -14), opposite = brightness(-side * 17, -2);
    if (edge == null || above == null || opposite == null) continue;
    const contrast = Math.min(above, opposite) - edge;
    if (contrast > Math.max(10, above * 0.14)) return true;
    const lower = brightness(side * 14, 6);
    if (contrast > Math.max(10, above * 0.10) && lower != null && edge - lower > above * 0.09) return true;
  }
  return false;
}

/** Longest gap between hand detections inside one gesture. */
const HAND_GAP = 0.25;

export class HandNavigation {
  mode = null; pointer = null; previous = null; anchor = null; span = 0;

  reset() { this.mode = this.pointer = this.previous = this.anchor = null; }

  /** Returns null, { pan: {x, y} } or { zoom: factor, at: point }, all in page units (1000 x 625). */
  update(poses, time, map) {
    const project = p => { const q = map.project(p), c = q && stripToCanvas(q); return c && toPaper(c); };
    const samples = [];
    for (const pose of poses) {
      const index = pose.touching && project(pose.index);
      if (!index) continue;
      let thumb = null;
      if (pose.thumb) {
        // The thumb may leave the outline as long as the middle of the pinch stays inside.
        const center = project(mul(add(pose.thumb, pose.index), 0.5));
        if (!center) continue;
        thumb = project(pose.thumb) ?? sub(mul(center, 2), index);
      }
      samples.push({ index, thumb, time, mode: thumb ? 'zoom' : 'pan', span: thumb ? Math.max(40, dist(index, thumb)) : 0 });
    }
    const last = this.previous, target = last?.index ?? mul(PAPER, 0.5);
    samples.sort((a, b) => dist(a.index, target) - dist(b.index, target));
    const sample = samples[0];
    if (!sample) { this.reset(); return null; }
    this.previous = sample;
    // Confirm each gesture twice so a single odd detection never moves the canvas.
    if (!last || time <= last.time || time - last.time > HAND_GAP || last.mode !== sample.mode || dist(sample.index, last.index) > 165) {
      // A pinch often hides the thumb for one detection. Keep the gesture through it.
      if (!(last && last.mode !== sample.mode && time - last.time <= HAND_GAP && this.mode === last.mode)) this.mode = null;
      return null;
    }
    if (this.mode !== sample.mode) {
      this.mode = sample.mode;
      this.anchor = sample.mode === 'zoom' ? mul(add(last.index, last.thumb), 0.5) : last.index;
      this.span = last.span;
    }
    this.pointer = this.anchor;
    if (sample.mode === 'pan') {
      const delta = sub(sample.index, this.anchor), size = len(delta);
      if (size <= 3) return null;
      const pan = mul(delta, Math.min(0.92, 0.36 + size / 65));
      this.pointer = this.anchor = add(this.anchor, pan);
      return { pan };
    }
    if (Math.abs(sample.span - this.span) <= Math.max(3, this.span * 0.03)) return null;
    const next = this.span + 0.65 * (sample.span - this.span), zoom = next / this.span;
    this.span = next;
    return { zoom, at: this.anchor };
  }
}
