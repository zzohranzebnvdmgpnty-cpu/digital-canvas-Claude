import { add, sub, mul, clamp } from './geometry.js';
import { PAPER } from './motion.js';

export const MAX_SCALE = 32, MIN_SCALE = 1 / 32;
export const CENTER = { x: PAPER.x / 2, y: PAPER.y / 2 };

/** Immutable pan/zoom between world units and page units. */
export class Viewport {
  constructor(scale = 1, offset = { x: 0, y: 0 }) { this.scale = scale; this.offset = offset; }
  world(p) { return mul(sub(p, this.offset), 1 / this.scale); }
  screen(p) { return add(mul(p, this.scale), this.offset); }
  panned(delta) { return new Viewport(this.scale, add(this.offset, delta)); }

  zoomed(factor, at = CENTER) {
    if (!(factor > 0 && Number.isFinite(factor))) return this;
    // "Fit" can take a very large drawing below the normal range.
    const next = clamp(this.scale * factor, Math.min(MIN_SCALE, this.scale), MAX_SCALE);
    return new Viewport(next, sub(at, mul(this.world(at), next)));
  }

  /** Proportional near 100%, gentler beyond 200% and below 50%. Opposite pinches cancel exactly. */
  pinched(factor, at, sensitivity = 1) {
    if (!(factor > 0 && Number.isFinite(factor)) || factor === 1) return this;
    const boundary = Math.LN2, magnitude = Math.max(this.scale, 1 / this.scale);
    const distance = magnitude <= 2 ? Math.log(magnitude) : boundary + magnitude / 2 - 1;
    const target = (this.scale < 1 ? -distance : distance) + Math.log(factor) * sensitivity, size = Math.abs(target);
    const zoom = size <= boundary ? Math.exp(size) : 2 * (1 + size - boundary);
    return this.zoomed((target < 0 ? 1 / zoom : zoom) / this.scale, at);
  }

  /** `b`: { x0, y0, x1, y1 } in world units. */
  static fitting(b, maximum = 4) {
    if (!b || !(b.x1 > b.x0 && b.y1 > b.y0)) return new Viewport();
    const scale = Math.min(maximum, 0.92 * Math.min(PAPER.x / (b.x1 - b.x0), PAPER.y / (b.y1 - b.y0)));
    return new Viewport(scale, sub(CENTER, mul({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, scale)));
  }
}
