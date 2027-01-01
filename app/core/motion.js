// Stroke smoothing. Points are in page units (1000 x 625).
// Ported from VirtualCanvas (MIT, Christopher Tang).
import { add, sub, mul, len, onPage } from './geometry.js';
import { MAX_GAP } from './live-pen.js';

export const PAPER = { x: 1000, y: 625 };
export const toPaper = p => ({ x: p.x * PAPER.x, y: p.y * PAPER.y });
const inside = p => onPage({ x: p.x / PAPER.x, y: p.y / PAPER.y });

export class Motion {
  lastTime = 0; lastRaw = { x: 0, y: 0 }; lastStep = { x: 0, y: 0 }; lastDistance = 0;
  velocity = { x: 0, y: 0 }; eraser = new EraserMotion();
  /** Filtered point to draw. */ ink = null;
  /** Previous sample, corrected now that both neighbours are known. */ refined = null;
  /** Predicted cursor position. */ preview = null;

  push(point, { time, continuous, lead = 0, smoothing = 0.7, band = null, shade = 0 }) {
    const dt = time - this.lastTime, strength = Math.min(1, Math.max(0, smoothing));
    const tracking = continuous && this.ink != null && dt > 0 && dt < MAX_GAP;
    if (!tracking || !band || strength === 0) this.eraser = new EraserMotion();
    let raw = toPaper(point);
    if (band && strength > 0) raw = this.eraser.update(raw, toPaper(band), shade, dt, strength, !tracking);
    const step = sub(raw, this.lastRaw), distance = len(step), lastRaw = this.lastRaw, previous = this.ink;
    this.lastTime = time;
    this.lastRaw = raw;
    this.refined = this.eraser.reviseStart ? raw : null;
    if (!tracking || this.eraser.reviseStart) {
      this.lastDistance = 0;
      this.velocity = { x: 0, y: 0 };
      this.ink = this.preview = raw;
      return;
    }
    let filtered = raw;
    if (strength > 0) {
      // Trust the tip more when it leaves the predicted direction or stops.
      const error = sub(add(previous, mul(this.velocity, dt)), raw), size = len(error);
      const deviation = size / (18 * strength);
      const weight = Math.exp(-20 * dt / strength - deviation * deviation);
      const estimate = add(raw, mul(error, Math.min(weight, distance / Math.max(0.001, size))));
      if (inside(estimate)) filtered = estimate;
      if (this.lastDistance > 0) {
        // Remove sideways jitter without shifting stops or rounding off corners.
        const offset = mul(sub(mul(step, this.lastDistance), mul(this.lastStep, distance)), 1 / (this.lastDistance + distance));
        const bend = len(offset) / (15 * strength);
        let blend = Math.min(0.65, strength) * Math.exp(-bend * bend);
        if (band && Math.min(distance, this.lastDistance) > 4) {
          const cosine = (step.x * this.lastStep.x + step.y * this.lastStep.y) / (distance * this.lastDistance);
          blend *= Math.min(1, Math.max(0.2, cosine + 0.35));
        }
        this.refined = add(lastRaw, mul(offset, blend));
      }
    }
    this.lastStep = step;
    this.lastDistance = distance;
    const gain = 1 - Math.exp(-dt * 20 / Math.max(0.01, strength));
    this.velocity = add(this.velocity, mul(sub(mul(step, 1 / dt), this.velocity), gain));
    // Drop stale momentum immediately on a stop or reversal.
    if (this.velocity.x * step.x + this.velocity.y * step.y <= 0) this.velocity = { x: 0, y: 0 };
    const ahead = mul(this.velocity, Math.min(lead, dt) * Math.min(1, distance / 6));
    const tip = add(filtered, mul(ahead, Math.min(1, 22 / Math.max(0.01, len(ahead)))));
    this.ink = filtered;
    this.preview = inside(tip) ? tip : filtered;
  }
}

/** Uses the blue band as a second landmark to steady the soft eraser edge. */
class EraserMotion {
  offset = null; previousBand = null; previousTip = null; firstShade = null;
  smoothed = null; speed = 0; reviseStart = false;

  update(tip, band, shade, dt, strength, start) {
    const measured = sub(tip, band);
    const travel = this.previousTip ? sub(tip, this.previousTip) : tip;
    const bandTravel = this.previousBand ? sub(band, this.previousBand) : band;
    this.previousBand = band;
    this.previousTip = tip;
    this.reviseStart = false;
    if (!this.offset) {
      this.offset = measured;
      this.firstShade = start ? shade : null;
      return this.smoothed = tip;
    }
    // The shadow can touch before the rubber does. Revise only the first point.
    if (this.firstShade != null) {
      const first = this.firstShade;
      this.firstShade = null;
      if (first < shade * 0.76 && shade - first > 0.1 && travel.y < -6 && bandTravel.y < -4 && Math.abs(travel.x) < -travel.y) {
        this.reviseStart = true;
        this.offset = measured;
        return this.smoothed = tip;
      }
    }
    const error = sub(this.offset, measured);
    const tilt = len(bandTravel) > 2 * len(travel) + 2;
    const weight = tilt || len(error) > 16 ? 0 : Math.exp(-dt * 5 / strength);
    this.offset = add(measured, mul(error, weight));
    let estimate = add(tip, mul(error, weight));
    if (!inside(estimate)) estimate = tip;
    // Adaptive cutoff: dampen slow wobble, follow fast writing.
    const change = sub(estimate, this.smoothed), rate = len(change) / dt;
    this.speed += (rate - this.speed) * (1 - Math.exp(-dt * 15));
    const cutoff = 1.8 + 0.10 * this.speed, slow = Math.max(0, 1 - rate / 250);
    const gain = 1 / (1 + slow * strength / (2 * Math.PI * cutoff * dt));
    return this.smoothed = add(this.smoothed, mul(change, gain));
  }
}
