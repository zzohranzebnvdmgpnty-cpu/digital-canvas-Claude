import test from 'node:test';
import assert from 'node:assert/strict';
import { DeskMap, STANDARD_CORNERS, dist } from '../app/core/geometry.js';
import { Motion, PAPER, toPaper } from '../app/core/motion.js';
import { Viewport } from '../app/core/viewport.js';
import { stripItem, EdgeGuard, STRIP_FRACTION } from '../app/core/strip.js';
import { floodFill } from '../app/core/flood.js';
import { hexToHsv, hsvToHex } from '../app/core/color.js';
import { HandNavigation, recognizePose, touchesDesk } from '../app/core/hands.js';

const P = (x, y) => ({ x, y });
const unit = p => P(p.x / PAPER.x, p.y / PAPER.y);
const rms = errors => Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length);
const noise = [0, 2, -2, 1, -1, 2, 2, -1, -2, 1, 0, -2, 1];

test('perspective maps corners to the unit square and back', () => {
  const corners = [P(0.25, 0.1), P(0.75, 0.1), P(1, 0.9), P(0, 0.9)], map = DeskMap.create(corners);
  [P(0, 0), P(1, 0), P(1, 1), P(0, 1)].forEach((p, i) => {
    assert.ok(dist(map.project(corners[i]), p) < 1e-6);
    assert.ok(dist(map.cameraPoint(p), corners[i]) < 1e-6);
  });
  assert.ok(dist(map.project(P(0.5, 0.1 + 0.8 / 3)), P(0.5, 0.5)) < 1e-6);
  assert.equal(map.project(P(0, 0)), null);
  assert.equal(DeskMap.create([...corners].reverse()), null);
  assert.equal(DeskMap.create([corners[0], corners[1], corners[3], corners[2]]), null);
});

function trace(points) {
  const motion = new Motion(), result = [];
  points.forEach((p, i) => {
    motion.push(unit(p), { time: i / 30, continuous: i > 0, lead: 0.016 });
    if (motion.refined) result[i - 1] = motion.refined;
    result.push(motion.ink);
  });
  return result;
}

test('smoothing removes jitter but keeps curves, corners and stops', () => {
  const line = Array.from({ length: 80 }, (_, i) => P(50 + 10 * i, 200 + noise[i % 13]));
  const ink = trace(line);
  assert.ok(rms(ink.map(p => p.y - 200)) < 0.8);
  assert.ok(Math.max(...ink.map((p, i) => Math.abs(p.x - line[i].x))) < 2);
  const arc = Array.from({ length: 80 }, (_, i) => {
    const a = 0.082 * i, r = 135 + noise[i % 13];
    return P(500 + r * Math.cos(a), 300 + r * Math.sin(a));
  });
  assert.ok(rms(trace(arc).map(p => dist(p, P(500, 300)) - 135)) < 0.85);
  const corner = [
    ...Array.from({ length: 11 }, (_, i) => P(100 + 24 * i, 200)),
    ...Array.from({ length: 10 }, (_, i) => P(340, 224 + 24 * i)), ...Array(5).fill(P(340, 440)),
  ];
  const c = trace(corner);
  assert.ok(dist(c[10], corner[10]) < 2);
  assert.ok(dist(c[20], corner[20]) < 2);
  assert.ok(dist(c.at(-1), corner.at(-1)) < 0.5);
});

test('zero smoothing returns measured points; breaks never revise a new stroke', () => {
  const m = new Motion();
  for (let i = 0; i <= 5; i++) {
    const p = P(0.25 + i * 0.01, i % 2 ? 0.41 : 0.4);
    m.push(p, { time: i / 30, continuous: true, smoothing: 0 });
    assert.deepEqual(m.ink, toPaper(p));
    assert.deepEqual(m.preview, m.ink);
    assert.equal(m.refined, null);
  }
  m.push(P(0.5, 0.2), { time: 0.5, continuous: true, lead: 0.025 });
  assert.deepEqual(m.ink, toPaper(P(0.5, 0.2)));
  assert.equal(m.refined, null);
});

test('cursor prediction stops on a reversal', () => {
  const m = new Motion();
  [100, 140, 180, 220, 215].forEach((x, i) => m.push(unit(P(x, 200)), { time: i / 30, continuous: true, lead: 0.025 }));
  assert.ok(m.preview.x <= m.ink.x);
});

test('the pencil band steadies the eraser edge', () => {
  const m = new Motion();
  for (let i = 0; i <= 12; i++) {
    const x = i * 10 + 100;
    m.push(unit(P(x, i === 7 ? 210 : 200)), { time: i / 30, continuous: true, band: unit(P(x + 18, 280)), shade: 0.59 });
    assert.ok(Math.abs(m.ink.y - 200) < 3 && Math.abs(m.ink.x - x) < 3);
  }
  for (const strong of [false, true]) {
    const n = new Motion();
    n.push(unit(P(600, 300)), { time: 0, continuous: false, band: unit(P(610, 380)), shade: strong ? 0.6 : 0.35 });
    n.push(unit(P(601, 278)), { time: 0.033, continuous: true, band: unit(P(611, 360)), shade: 0.59 });
    strong ? assert.equal(n.refined, null) : assert.ok(dist(n.refined, P(601, 278)) < 1e-9);
  }
});

test('zoom keeps its anchor and opposite pinches cancel', () => {
  const at = P(300, 200), view = new Viewport(1.5, P(20, -40));
  assert.ok(dist(view.zoomed(3, at).world(at), view.world(at)) < 1e-9);
  assert.ok(Math.abs(view.pinched(4, at).pinched(1 / 4, at).scale - 1.5) < 1e-9);
  assert.equal(new Viewport(31).zoomed(10).scale, 32);
  const fit = Viewport.fitting({ x0: -1000, y0: 0, x1: 3000, y1: 625 });
  assert.ok(fit.screen(P(-1000, 0)).x >= 0 && fit.screen(P(3000, 0)).x <= 1000);
});

test('tool strip hit targets and edge guard', () => {
  assert.equal(stripItem(P(0.01, 0.01)), 'pen');
  assert.equal(stripItem(P(0.08, 0.40)), 'redo');
  assert.equal(stripItem(P(0.02, 0.99)), 'picker');
  assert.equal(stripItem(P(STRIP_FRACTION, 0.5)), null);
  const guard = new EdgeGuard();
  guard.grazes(P(0.08, 0.3), 0, false);
  assert.equal(guard.grazes(P(0.093, 0.4), 0.03, true, null), true);
  const tap = new EdgeGuard();
  assert.equal(tap.grazes(P(0.093, 0.4), 1, true, null), false);
});

test('flood fill stays inside an outline and reports leaks', () => {
  const draw = gap => {
    const d = new Uint8ClampedArray(20 * 20 * 4).fill(255);
    for (let i = 5; i <= 14; i++) for (const [x, y] of [[i, 5], [i, 14], [5, i], [14, i]]) {
      if (gap && x === 14 && y === 10) continue;
      d.set([0, 0, 0], (y * 20 + x) * 4);
    }
    return floodFill(d, 20, 20, 10, 10);
  };
  const closed = draw(false);
  assert.equal(closed.touchesEdge, false);
  assert.deepEqual([closed.x0, closed.y0, closed.x1, closed.y1], [5, 5, 14, 14]);
  assert.equal(closed.mask[3 * 20 + 3], 0);
  assert.equal(draw(true).touchesEdge, true);
});

test('colours round-trip', () => {
  for (const hex of ['#22252B', '#FFFFFF', '#000000', '#FF832B', '#4525A8', '#20AA4B']) assert.equal(hsvToHex(hexToHsv(hex)), hex);
  assert.equal(hexToHsv('#808080', 0.4).h, 0.4);
  assert.equal(hexToHsv('nope'), null);
});

const map = DeskMap.create(STANDARD_CORNERS);
const at = (x, y) => map.cameraPoint(P(STRIP_FRACTION + x / 1000 * (1 - STRIP_FRACTION), y / 625));

test('one touching finger pans after a second look, a raised one never does', () => {
  const nav = new HandNavigation();
  assert.equal(nav.update([{ index: at(500, 300), touching: true }], 0, map), null);
  assert.ok(nav.update([{ index: at(530, 300), touching: true }], 0.06, map).pan.x > 10);
  assert.equal(nav.mode, 'pan');
  assert.equal(nav.update([{ index: at(560, 300), touching: false }], 0.12, map), null);
  assert.equal(nav.mode, null);
});

test('spreading the thumb zooms in around a fixed point', () => {
  const nav = new HandNavigation(), pose = w => [{ index: at(500, 300), thumb: at(500 - w, 360), touching: true }];
  nav.update(pose(60), 0, map);
  nav.update(pose(60), 0.06, map);
  const a = nav.update(pose(120), 0.12, map), b = nav.update(pose(160), 0.18, map);
  assert.ok(a.zoom > 1 && b.zoom > 1);
  assert.deepEqual(a.at, b.at);
});

test('pose recognition separates pointing, pinching and a flat hand', () => {
  const size = P(1280, 720), joints = Array.from({ length: 21 }, () => P(640, 560));
  joints[5] = P(600, 450); joints[6] = P(600, 380); joints[8] = P(600, 250);
  joints[9] = P(640, 450); joints[17] = P(720, 470); joints[2] = P(590, 520);
  for (const i of [12, 16, 20]) joints[i] = P(660, 480);
  joints[4] = P(630, 500);
  assert.equal(recognizePose(joints, size).thumb, null);
  joints[4] = P(480, 400);
  assert.ok(recognizePose(joints, size).thumb);
  joints[12] = P(640, 240);
  assert.equal(recognizePose(joints, size), null);
});

test('finger contact needs a local shadow', () => {
  const picture = shadow => {
    const d = new Uint8ClampedArray(320 * 180 * 4).fill(210);
    const rect = (x0, x1, y0, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(c, (y * 320 + x) * 4); };
    if (shadow) rect(168, 182, 84, 110, [130, 130, 130]);
    rect(152, 168, 80, 180, [200, 140, 120]);
    return touchesDesk(d, 320, 180, P(160 / 320, 86 / 180));
  };
  assert.equal(picture(true), true);
  assert.equal(picture(false), false);
});
