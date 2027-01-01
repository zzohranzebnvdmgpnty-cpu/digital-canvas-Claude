// Small 2D vector helpers and the camera <-> desk perspective map.
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const len = a => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const onPage = p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;

/** Default writing area: corners clockwise from the top left, in fractions of the frame. */
export const STANDARD_CORNERS = [
  { x: 0.076, y: 0.15 }, { x: 0.96, y: 0.15 }, { x: 0.96, y: 0.85 }, { x: 0.076, y: 0.85 },
];

/** Maps a convex quadrilateral in the camera image to the unit square and back. */
export class DeskMap {
  static create(corners) {
    if (corners?.length !== 4 || !corners.every(onPage)) return null;
    const cross = (u, v) => u.x * v.y - u.y * v.x;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
      if (!(cross(sub(b, a), sub(c, b)) > 0.01)) return null;
    }
    return new DeskMap(corners);
  }

  constructor([p, q, r, s]) {
    const cross = (u, v) => u.x * v.y - u.y * v.x;
    const u = sub(q, r), v = sub(s, r), w = add(sub(p, q), sub(r, s));
    const g = cross(w, v) / cross(u, v), h = cross(u, w) / cross(u, v);
    const a = q.x * (1 + g) - p.x, d = q.y * (1 + g) - p.y;
    const b = s.x * (1 + h) - p.x, e = s.y * (1 + h) - p.y;
    const c = p.x, f = p.y;
    this.forward = [a, b, c, d, e, f, g, h, 1];
    this.inverse = [
      e - f * h, c * h - b, b * f - c * e,
      f * g - d, a - c * g, c * d - a * f,
      d * h - e * g, b * g - a * h, a * e - b * d,
    ];
  }

  project(point) { return DeskMap.transform(point, this.inverse); }
  cameraPoint(point) { return DeskMap.transform(point, this.forward); }

  static transform({ x, y }, m) {
    const z = m[6] * x + m[7] * y + m[8];
    if (Math.abs(z) < 1e-10) return null;
    const u = (m[0] * x + m[1] * y + m[2]) / z, v = (m[3] * x + m[4] * y + m[5]) / z;
    if (!(u >= -1e-8 && v >= -1e-8 && u <= 1 + 1e-8 && v <= 1 + 1e-8)) return null;
    return { x: clamp(u, 0, 1), y: clamp(v, 0, 1) };
  }
}
