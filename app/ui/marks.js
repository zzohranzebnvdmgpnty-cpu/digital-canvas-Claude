// Everything on the canvas is a mark with world-space bounds and a paint method.
const BRUSH_ANGLE = -Math.PI / 4, BRUSH_ASPECT = 0.32;
export const BRUSH = { angle: BRUSH_ANGLE, aspect: BRUSH_ASPECT };

const empty = () => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
export const union = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const overlaps = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
export const boundsOf = marks => marks.length ? marks.map(m => m.bounds).reduce(union) : null;

export class Stroke {
  /** `bridge`: largest gap (world units) that Fill may close between the ends of this stroke. */
  constructor(point, { color, size, brush = false, bridge = 0 }) {
    Object.assign(this, { color, size, brush, bridge });
    this.points = [point];
    this.path = null;
    this.built = 0;
    this.bounds = empty();
    this.grow(point);
  }

  grow(p) {
    const r = this.size;
    this.bounds = union(this.bounds, { x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r });
  }

  /** `refined` is a better estimate of the previous point, known only now. */
  extend(point, refined = null) {
    if (refined) {
      this.points[this.points.length - 1] = refined;
      if (this.points.length === 1) this.bounds = empty();
      this.grow(refined);
    }
    this.points.push(point);
    this.grow(point);
  }

  // The brush is a broad, angled nib: smooth the line in nib space, then let the
  // transform squash it when painting.
  toNib(p) {
    if (!this.brush) return p;
    const c = Math.cos(BRUSH_ANGLE), s = Math.sin(BRUSH_ANGLE);
    return { x: p.x * c + p.y * s, y: (p.y * c - p.x * s) / BRUSH_ASPECT };
  }

  // Quadratic curves through the midpoints. Settled curves are cached; only the
  // last two points can still change.
  trace(ctx) {
    const pts = this.points, n = pts.length, mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    if (!this.path) { this.path = new Path2D(); this.built = 0; }
    if (n > 2 && this.built === 0) {
      const p = this.toNib(pts[0]), m = this.toNib(mid(pts[0], pts[1]));
      this.path.moveTo(p.x, p.y);
      this.path.lineTo(m.x, m.y);
      this.built = 1;
    }
    for (; this.built > 0 && this.built < n - 2; this.built++) {
      const c = this.toNib(pts[this.built]), m = this.toNib(mid(pts[this.built], pts[this.built + 1]));
      this.path.quadraticCurveTo(c.x, c.y, m.x, m.y);
    }
    const path = new Path2D(this.path), end = this.toNib(pts[n - 1]);
    if (n <= 2) {
      const p = this.toNib(pts[0]);
      path.moveTo(p.x, p.y);
      // A zero-length segment with round caps draws a dot.
      path.lineTo(end.x, end.y);
    } else {
      const c = this.toNib(pts[n - 2]), m = this.toNib(mid(pts[n - 2], pts[n - 1]));
      path.quadraticCurveTo(c.x, c.y, m.x, m.y);
      path.lineTo(end.x, end.y);
    }
    ctx.stroke(path);
  }

  paint(ctx) {
    ctx.save();
    if (this.brush) { ctx.rotate(BRUSH_ANGLE); ctx.scale(1, BRUSH_ASPECT); }
    ctx.strokeStyle = this.color;
    ctx.lineWidth = this.size;
    ctx.lineCap = ctx.lineJoin = 'round';
    this.trace(ctx);
    ctx.restore();
  }

  /** For Fill only: closes a nearly finished loop drawn with the camera around `tap`. */
  paintBridge(ctx, tap) {
    const a = this.points[0], b = this.points.at(-1), gap = Math.hypot(a.x - b.x, a.y - b.y), box = this.bounds;
    const span = Math.min(box.x1 - box.x0, box.y1 - box.y0) - 2 * this.size;
    if (!this.bridge || gap <= this.size || gap > Math.min(this.bridge, 0.4 * span) || !this.encloses(tap)) return;
    ctx.save();
    ctx.strokeStyle = this.color; ctx.lineWidth = this.size; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.restore();
  }

  encloses(p) {
    let inside = false;
    const pts = this.points;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
}

/** A filled area or an opened PNG. */
export class Picture {
  constructor(image, x, y, width, height) {
    Object.assign(this, { image, x, y, width, height });
    this.bounds = { x0: x, y0: y, x1: x + width, y1: y + height };
  }
  paint(ctx) { ctx.drawImage(this.image, this.x, this.y, this.width, this.height); }
}
