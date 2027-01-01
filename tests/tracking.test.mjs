// Synthetic frames adapted from VirtualCanvas's own tests (MIT, Christopher Tang).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Frame } from '../app/core/eraser-end.js';
import { findTip } from '../app/core/tip.js';
import { LivePen } from '../app/core/live-pen.js';

const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, message ?? `${a} is not within ${tolerance} of ${b}`);

class Picture {
  constructor(width, height) { this.width = width; this.height = height; this.data = new Uint8ClampedArray(width * height * 4).fill(212); }
  rect(x0, x1, y0, y1, r, g = r, b = r) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * this.width + x) * 4;
      this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b;
    }
  }
  get frame() { return new Frame(this.width, this.height, this.data); }
}

function plain(pen, time, { x = 140, gap = 0, red = false } = {}) {
  const p = new Picture(320, 240);
  for (let row = 0; row < 60; row++) {
    const half = Math.min(7, 2 + Math.trunc(row / 3));
    p.rect(x - half, x + half + 1, 90 + row, 91 + row, red ? 194 : 30, 30, 30);
  }
  p.rect(x - 3, x + 4, 83 - gap, 90 - gap, 110);
  return pen.track(p.frame, time);
}

function pencil(pen, time, { eraser = false, shadow = true, hidden = false, tilted = false, blurredBand = false } = {}) {
  const p = new Picture(960, 720);
  p.rect(610, 658, 380, 520, 185, 48, 44);
  if (!hidden) {
    if (shadow) eraser ? p.rect(390, 410, 169, 180, 150) : p.rect(400, 422, 176, 184, 174);
    for (let dy = 0; dy < 235; dy++) {
      const row = 180 + dy, c = 400 + (tilted ? Math.trunc(dy / 2) : 0);
      if (dy >= 60) p.rect(c - 15, c + 15, row, row + 1, 210, 139, 55);
      else if (eraser) {
        if (dy < 16) p.rect(386, 414, row, row + 1, 152, 91, 88);
        if (!blurredBand && dy >= 30 && dy < 45) p.rect(386, 414, row, row + 1, 39, 45, 78);
      } else { const half = 2 + Math.trunc(dy / 5); p.rect(c - half, c + half, row, row + 1, 166, 116, 100); }
    }
  }
  return pen.track(p.frame, time);
}

function cap(pen, time, { x = 400, band = 55, gap = 0, shadowTone = 125, pale = false, edge = false, warm = false,
  mutedBand = false, rimBlur = false, hiddenPaint = false, reflection = false } = {}) {
  const p = new Picture(960, 720);
  const rect = (x0, x1, y0, y1, ...c) => p.rect(x + x0, x + x1, 180 + y0, 180 + y1, ...c);
  if (warm) rect(-90, 91, -90, 110, 212, 196, 181);
  if (edge) rect(-95, 96, -40, -15, 167, 136, 115);
  rect(gap, gap + 32, -5, 5, shadowTone);
  if (rimBlur) rect(-11, 11, -7, 0, 118, 94, 92);
  rect(-10, 11, 0, 13, pale ? 157 : 139, pale ? 135 : 80, 88);
  mutedBand ? rect(-5, 6, band, band + 4, 68, 64, 73) : rect(-13, 14, band, band + 15, 36, 42, 77);
  if (reflection) rect(-10, -3, band + 18, band + 28, 250, 245, 228);
  if (!hiddenPaint) rect(-14, 15, band + 23, band + 40, 211, 144, 55);
  return pen.track(p.frame, time);
}

test('a warm finger is not a red pen', () => {
  const detect = (red, green) => {
    const p = new Picture(320, 240);
    for (let d = 0; d < 75; d++) { const half = Math.min(12, 2 + d); p.rect(140 - half, 141 + half, 90 + d, 91 + d, red, green, green); }
    p.rect(137, 144, 83, 90, 110);
    return findTip(p.frame);
  };
  assert.equal(detect(179, 104), null);
  assert.equal(detect(143, 51), null);
  assert.ok(detect(194, 30));
});

test('finds the tip, restores the first point, and lifts on a visible gap', () => {
  for (const red of [true, false]) {
    const pen = new LivePen();
    const first = plain(pen, 1, { red });
    assert.equal(first.down, false);
    const touch = plain(pen, 1.033, { x: 143, red });
    assert.deepEqual(touch.initialPoints, [first.position]);
    assert.equal(touch.down, true);
    near(touch.position.x, 143.5 / 320, 0.004);
    assert.equal(plain(pen, 1.066, { x: 145, gap: 1, red }).down, false);
    const later = plain(pen, 1.3, { red });
    assert.equal(later.continuous, false);
    assert.equal(later.down, false);
  }
  assert.equal(plain(new LivePen(), 0.02, { gap: 3 }).down, false);
});

test('hover leaves no ink and contact starts on the first frame', () => {
  const pen = new LivePen();
  for (let i = 0; i < 6; i++) assert.equal(plain(pen, i / 30, { gap: 4 }).down, false);
  const start = plain(pen, 0.2);
  assert.equal(start.down, true);
  assert.equal(start.initialPoints.length, 0);
  assert.equal(plain(pen, 0.233, { gap: 1 }).down, false);
});

test('a long still stroke holds, a jump breaks it', () => {
  const pen = new LivePen();
  plain(pen, 1);
  for (let n = 1; n <= 30; n++) assert.equal(plain(pen, 1 + n / 30).down, true);
  const jump = plain(pen, 2.033, { x: 250 });
  assert.equal(jump.continuous, false);
  assert.equal(jump.down, false);
});

test('one dark frame during a fast hover leaves no ink', () => {
  const pen = new LivePen();
  for (let n = 0; n <= 3; n++) {
    const r = plain(pen, n / 30, { x: 100 + 10 * n, gap: n === 1 ? 0 : 3 });
    assert.equal(r.down, false);
    assert.equal(r.initialPoints.length, 0);
  }
});

test('strokes survive a slow 10 fps camera', () => {
  const pen = new LivePen();
  plain(pen, 0);
  for (let n = 1; n < 8; n++) assert.equal(plain(pen, n / 10, { x: 140 + 4 * n }).down, true);
});

test('pencil point uses a faint side shadow', () => {
  const pen = new LivePen();
  const first = pencil(pen, 1, { tilted: true });
  assert.equal(first.down, false);
  const point = pencil(pen, 1.033, { tilted: true });
  near(point.position.x * 960, 400, 2);
  near(point.position.y * 720, 180, 2);
  assert.equal(point.down, true);
  assert.deepEqual(point.initialPoints, [first.position]);
  assert.equal(pencil(pen, 1.066, { tilted: true, shadow: false }).down, false);
  assert.equal(pencil(new LivePen(), 1.02, { shadow: false }).down, false);
});

test('flipping the pencil does not draw a line to the hand', () => {
  const pen = new LivePen();
  assert.equal(pencil(pen, 0.99).down, false);
  assert.equal(pencil(pen, 1.02).down, true);
  const flat = pencil(pen, 1.05, { eraser: true });
  assert.equal(flat.continuous, false);
  assert.equal(flat.down, false);
  near(flat.position.x * 960, 400, 2);
  near(flat.position.y * 720, 180, 2);
  assert.equal(pencil(pen, 1.13, { hidden: true }), null);
  const back = pencil(pen, 1.16, { eraser: true });
  assert.equal(back.down, false);
  assert.equal(back.continuous, false);
  for (let i = 1; i <= 7; i++) assert.equal(pencil(pen, 1.16 + i / 30, { hidden: true }), null);
  assert.ok(pencil(pen, 1.43, { hidden: true }).position.x * 960 > 600);
});

test('a brief loss of the blue band keeps the stroke, a lift ends it', () => {
  const pen = new LivePen();
  for (let n = 0; n <= 7; n++) {
    const r = pencil(pen, n / 30, { eraser: true, shadow: n < 7, blurredBand: n >= 2 && n <= 6 });
    assert.equal(r.down, n >= 1 && n <= 6);
    assert.equal(r.continuous, n > 0);
  }
});

test('eraser end: reflective sleeve while hovering', () => {
  const pen = new LivePen();
  for (let i = 0; i <= 2; i++) {
    const hover = cap(pen, i / 30, { gap: 42, hiddenPaint: true, reflection: true });
    near(hover.position.y * 720, 180, 2);
    assert.equal(hover.down, false);
  }
});

test('eraser end: keeps tracking when the grip covers the paint', () => {
  const pen = new LivePen();
  assert.equal(cap(pen, 0, { hiddenPaint: true }), null);
  cap(pen, 0.1); cap(pen, 0.13);
  for (let i = 1; i <= 15; i++) {
    const tip = cap(pen, 0.13 + i / 30, { x: 400 + 5 * i, hiddenPaint: true });
    near(tip.position.x * 960, 400 + 5 * i, 2);
    assert.equal(tip.down, true);
  }
  assert.equal(cap(pen, 0.66, { x: 475, gap: 42, hiddenPaint: true }).down, false);
  assert.equal(cap(pen, 0.69, { x: 710, hiddenPaint: true }), null);
});

test('eraser end: brief lift under a diffuse shadow separates a dot', () => {
  const pen = new LivePen();
  for (let i = 0; i <= 5; i++) cap(pen, i / 30, { shadowTone: 90 });
  assert.equal(cap(pen, 0.20, { x: 406, shadowTone: 153 }).down, false);
  const dot = cap(pen, 7 / 30, { x: 410, shadowTone: 92 });
  assert.equal(dot.down, true);
  assert.equal(dot.initialPoints.length, 0);
  cap(pen, 8 / 30, { gap: 45 });
  assert.equal(cap(pen, 9 / 30, { shadowTone: 148 }).down, false);
});

test('eraser end: soft light, new desk region and light taps', () => {
  let pen = new LivePen();
  for (let i = 0; i <= 9; i++) {
    const tip = cap(pen, i / 30, { x: 300 + 23 * i, shadowTone: i === 6 ? 161 : 132 });
    if (i > 0) assert.equal(tip.down, true);
  }
  pen = new LivePen();
  for (let i = 0; i <= 5; i++) cap(pen, i / 30, { shadowTone: 80 });
  for (let i = 6; i <= 16; i++) cap(pen, i / 30, { x: 400 + 16 * (i - 5), gap: 45 });
  assert.equal(cap(pen, 17 / 30, { x: 592, shadowTone: 146 }).down, true);
  pen = new LivePen();
  for (let i = 0; i <= 5; i++) cap(pen, i / 30, { shadowTone: 86 });
  for (let i = 6; i <= 8; i++) assert.equal(cap(pen, i / 30, { x: 419, gap: 45 }).down, false);
  assert.equal(cap(pen, 9 / 30, { x: 421, shadowTone: 140 }).down, true);
});

test('eraser end: a blurred rim alone cannot start ink but can hold it for a frame', () => {
  let pen = new LivePen();
  for (let i = 0; i <= 3; i++) assert.equal(cap(pen, i / 30, { x: 400 + 15 * i, gap: 45, rimBlur: true }).down, false);
  assert.equal(cap(pen, 4 / 30, { x: 445 }).down, true);
  pen = new LivePen();
  cap(pen, 0);
  assert.equal(cap(pen, 0.033).down, true);
  assert.equal(cap(pen, 0.066, { x: 420, gap: 45, rimBlur: true }).down, true);
  assert.equal(cap(pen, 0.099, { x: 440, gap: 45 }).down, false);
});

test('eraser end: pale rubber, warm desk, muted band, laptop edge', () => {
  let pen = new LivePen();
  for (let i = 0; i < 3; i++) {
    const r = cap(pen, i / 30, { band: 35 + 15 * i, pale: i === 2 });
    near(r.position.x * 960, 400, 2); near(r.position.y * 720, 180, 2);
    assert.equal(r.down, i > 0);
  }
  pen = new LivePen();
  const first = cap(pen, 1, { warm: true }), moving = cap(pen, 1.03, { x: 408, warm: true, mutedBand: true });
  assert.deepEqual(moving.initialPoints, [first.position]);
  assert.equal(moving.down, true);
  assert.equal(cap(pen, 1.06, { x: 416, gap: 24, warm: true }).down, false);
  pen = new LivePen();
  assert.equal(cap(pen, 1, { mutedBand: true }), null);
  assert.ok(cap(pen, 1.03));
  assert.equal(cap(pen, 1.06, { x: 640, mutedBand: true }), null);
  pen = new LivePen();
  for (let i = 0; i < 4; i++) {
    const r = cap(pen, i / 30, { band: 32, pale: true, edge: true });
    near(r.position.y * 720, 180, 2);
    assert.equal(r.down, i > 0);
  }
});

test('contact sensitivity changes how faint a shadow can be', () => {
  const draws = sensitivity => {
    const pen = new LivePen();
    pen.sensitivity = sensitivity;
    const faint = time => {
      const p = new Picture(320, 240);
      for (let row = 0; row < 60; row++) { const half = Math.min(7, 2 + Math.trunc(row / 3)); p.rect(140 - half, 141 + half, 90 + row, 91 + row, 30); }
      p.rect(137, 144, 83, 90, 155); // about 27% darker than the desk
      return pen.track(p.frame, time);
    };
    faint(0);
    return faint(0.033).down;
  };
  assert.equal(draws(1), false);
  assert.equal(draws(1.4), true);
});
