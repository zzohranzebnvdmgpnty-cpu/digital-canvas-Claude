// Decides, frame by frame, whether the pen is touching the paper.
// Ported from VirtualCanvas (MIT, Christopher Tang).
import { findTip, isPencil, KIND } from './tip.js';
import { dist } from './geometry.js';

/** Longest gap between frames that still counts as one stroke (webcams slow down in dim light and a phone's video can skip frames). */
export const MAX_GAP = 0.2;

export class LivePen {
  /** 1 = default. Higher accepts fainter shadows as contact; lower is stricter. */
  sensitivity = 1;

  constructor() { this.reset(); this.lastTime = -Infinity; this.size = ''; }

  reset() {
    this.previous = null;
    this.lastBand = null;
    this.lastPencil = -Infinity;
    this.down = false;
    this.contactShade = 0;
    this.pending = null;
    this.shadow = new EraserShadow();
  }

  track(frame, time) {
    if (!Number.isFinite(time)) return null;
    const dt = time - this.lastTime, size = `${frame.width}x${frame.height}`;
    if (dt <= 0 || dt > MAX_GAP || size !== this.size) this.reset();
    this.size = size;
    this.lastTime = time;
    if (this.lastBand && time - this.lastBand.time > 0.30) this.lastBand = null;
    const previous = this.previous;
    const tip = findTip(frame, previous, this.lastBand?.distance ?? null);
    // Avoid switching to a hand or the desk edge while a pencil is being flipped.
    if (!tip || !(isPencil(tip) || time - this.lastPencil > 0.25)) {
      this.previous = this.lastBand = this.pending = null;
      this.down = false;
      return null;
    }
    const eraser = tip.kind === KIND.eraser;
    if (tip.bandDistance != null) this.lastBand = { time, distance: tip.bandDistance };
    if (!eraser) this.lastBand = null;
    if (isPencil(tip)) this.lastPencil = time;
    const delta = previous ? dist(tip.position, previous.position) : 1;
    const continuous = previous?.kind === tip.kind && delta < Math.min(0.10, 0.022 + (this.down ? 2.5 : 1) * dt);
    this.previous = tip;

    // Touching down needs a stronger shadow than continuing a stroke. A visible
    // gap between tip and shadow lifts immediately.
    const s = this.sensitivity;
    const [start, floor, keep] = eraser ? [0.26, 0.14, 0.48] : isPencil(tip) ? [0.135, 0.065, 0.40] : [0.31, 0.12, 0.72];
    const hold = Math.max(floor / s, this.contactShade * keep / Math.max(1, s));
    const holding = this.down && continuous;
    let attached = holding ? tip.shade >= hold : tip.surfaceShadow && tip.shade >= start / s;
    if (!tip.band) this.shadow = new EraserShadow();
    else if (attached) attached = this.shadow.accepts(tip, previous, time, holding, delta, this.contactShade);

    // One dark frame during a fast sweep is often motion blur. Confirm it on the
    // next frame and then restore its first point.
    const initialPoints = [];
    const fastEntry = delta > Math.max(0.01, 0.65 * dt);
    this.down = continuous && attached && (holding || !fastEntry || this.pending != null);
    if (this.down) {
      if (!holding && this.pending) initialPoints.push(this.pending);
      this.contactShade = holding ? this.contactShade * 0.9 + tip.shade * 0.1 : tip.shade;
      if (tip.band) this.shadow.observe(tip, time);
    }
    this.pending = attached && !this.down ? tip.position : null;
    return { position: tip.position, continuous, down: this.down, initialPoints, shade: tip.shade, threshold: holding ? hold : start / s, band: tip.band };
  }
}

/** Short-term shadow reference for a banded eraser, relearned in a new part of the desk. */
class EraserShadow {
  lastTouch = -Infinity; lastPoint = { x: 0, y: 0 }; rim = 0; side = 0;

  accepts(tip, previous, time, holding, delta, contactShade) {
    const since = time - this.lastTouch, distance = dist(tip.position, this.lastPoint);
    if (since > 2 || (since > 0.25 && distance > 0.16 && delta > 0.01)) {
      Object.assign(this, new EraserShadow());
      return true;
    }
    // In soft light, rim and desk are too similar to tell blur from a lift.
    if (this.rim < 0.45 || this.side < 0.38) return true;
    // A light dot can follow a nearby stroke: contrast rises again after a clear lift.
    if (!holding && since > 0.075 && since < 0.25 && delta < 0.007 && distance < 0.045 &&
        tip.shade >= 0.30 && previous && tip.shade > previous.shade + 0.05) return true;
    if (tip.shade < Math.min(0.42, this.rim * (holding ? 0.72 : 0.82))) return false;
    if (holding && !tip.surfaceShadow && tip.shade >= this.rim * 0.9) return true;
    const fading = holding && tip.sideShade < (previous?.sideShade ?? 0) * 0.8 && tip.shade < contactShade * 0.90;
    return tip.sideShade >= Math.min(0.41, this.side * (fading ? 0.82 : 0.72));
  }

  observe(tip, time) {
    const gain = this.rim === 0 ? 1 : 0.15;
    this.rim += gain * (tip.shade - this.rim);
    this.side += gain * (tip.sideShade - this.side);
    this.lastPoint = tip.position;
    this.lastTouch = time;
  }
}
