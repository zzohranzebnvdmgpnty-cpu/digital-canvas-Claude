// The infinite canvas: marks, history, tools and painting.
import { Viewport, CENTER } from '../core/viewport.js';
import { PAPER } from '../core/motion.js';
import { floodFill } from '../core/flood.js';
import { hexToHsv, hsvToHex } from '../core/color.js';
import { COLORS, CUSTOM_SLOT } from '../core/strip.js';
import { Stroke, Picture, BRUSH, boundsOf, overlaps, union } from './marks.js';

const HISTORY = 100, FILL_PIXELS = 6e6;

export class Paper extends EventTarget {
  tool = 'pen';
  widths = { pen: 3, brush: 18, eraser: 18 };
  colors = COLORS.map(c => c.hex);
  slot = 0;
  hue = 0;
  sampling = false;
  grid = true;
  view = new Viewport();
  marks = [];
  undoStack = [];
  redoStack = [];
  dirty = false;
  cursor = null;
  hand = null;
  source = null;
  stroke = null;
  scene = document.createElement('canvas');
  sceneKey = '';

  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  // MARK: layout. Page units are 1000 x 625, extended to fill the window.
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = this.scene.width = Math.round(w * this.dpr);
    this.canvas.height = this.scene.height = Math.round(h * this.dpr);
    this.unit = Math.min(w / PAPER.x, h / PAPER.y);
    this.size = { x: w / this.unit, y: h / this.unit };
    this.origin = { x: (PAPER.x - this.size.x) / 2, y: (PAPER.y - this.size.y) / 2 };
    this.invalidate();
    this.dispatchEvent(new Event('resize'));
  }
  /** CSS pixels inside the canvas element -> page units. */
  fromPixels(x, y) { return { x: this.origin.x + x / this.unit, y: this.origin.y + y / this.unit }; }
  /** 0...1 across the canvas -> page units. */
  fromUnit(p) { return { x: this.origin.x + p.x * this.size.x, y: this.origin.y + p.y * this.size.y }; }
  get visible() {
    const a = this.view.world(this.origin), b = this.view.world({ x: this.origin.x + this.size.x, y: this.origin.y + this.size.y });
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }

  // MARK: state
  get color() { return this.colors[this.slot]; }
  get strokeWidth() { return this.widths[this.tool] ?? 0; }
  set strokeWidth(v) { if (this.tool in this.widths) { this.widths[this.tool] = v; this.changed(); } }
  // Keep the exact mixer position: black and gray lose hue and saturation as hex.
  get hsv() { return this.mixed && hsvToHex(this.mixed) === this.color ? this.mixed : hexToHsv(this.color, this.hue); }
  get drawing() { return this.source; }

  choose(hex) {
    const found = this.colors.slice(0, CUSTOM_SLOT).indexOf(hex);
    if (found < 0) this.colors[CUSTOM_SLOT] = hex;
    this.hue = hexToHsv(hex, this.hue).h;
    this.pickSlot(found < 0 ? CUSTOM_SLOT : found);
  }
  chooseHsv(hsv) { this.hue = hsv.h; this.mixed = hsv; this.choose(hsvToHex(hsv)); }
  pickSlot(slot) {
    this.slot = slot;
    this.sampling = false;
    if (this.tool === 'eraser') this.tool = 'pen';
    this.changed();
  }
  pickTool(tool) { this.tool = tool; this.sampling = false; this.changed(); }

  changed() { this.dispatchEvent(new Event('change')); this.refresh(); }
  invalidate() { this.sceneKey = ''; this.refresh(); }
  refresh() {
    if (this.pendingFrame) return;
    this.pendingFrame = requestAnimationFrame(() => { this.pendingFrame = 0; this.draw(); });
  }

  // MARK: history
  remember() {
    this.undoStack.push(this.marks);
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }
  commit(mark) {
    this.remember();
    this.marks = [...this.marks, mark];
    this.dirty = true;
  }
  travel(from, to) {
    const next = from.pop();
    if (!next) return;
    this.source = this.stroke = null;
    to.push(this.marks);
    this.marks = next;
    this.dirty = next.length > 0;
    this.invalidate();
    this.changed();
  }
  undo() { this.travel(this.undoStack, this.redoStack); }
  redo() { this.travel(this.redoStack, this.undoStack); }
  clear() {
    if (!this.marks.length) return;
    this.source = this.stroke = null;
    this.remember();
    this.marks = [];
    this.dirty = false;
    this.invalidate();
    this.changed();
  }

  // MARK: navigation
  navigate(view) {
    this.source = this.stroke = null;
    this.view = view;
    this.cursor = null;
    this.invalidate();
    this.changed();
  }
  zoom(factor, at = CENTER) { this.navigate(this.view.zoomed(factor, at)); }
  fit() { this.navigate(Viewport.fitting(boundsOf(this.marks))); }

  // MARK: input. `point` and `refined` are in page units.
  plot(point, source, refined = null) {
    // A hand on the mouse or phone outranks the camera; those two never interrupt each other.
    if (this.source && this.source !== source && this.source !== 'camera') return;
    const world = this.view.world(point);
    if (this.source === source) {
      if (!this.stroke) return;
      this.stroke.extend(world, refined && this.view.world(refined));
      this.refresh();
      return;
    }
    this.source = source;
    this.stroke = null;
    if (this.sampling) { this.sample(world); return; }
    const ink = this.tool === 'eraser' ? '#FFFFFF' : this.color, scale = this.view.scale;
    if (this.tool === 'fill') {
      const fill = this.bucket(world, ink);
      if (!fill) return;
      this.commit(fill);
      this.settle(fill);
    } else {
      this.stroke = new Stroke(world, {
        color: ink, size: this.strokeWidth / scale, brush: this.tool === 'brush',
        bridge: source === 'camera' && this.tool === 'pen' ? 22 / scale : 0,
      });
      this.commit(this.stroke);
    }
    this.changed();
  }
  lift(source) {
    if (this.source !== source) return;
    this.source = null;
    if (this.stroke) { const done = this.stroke; this.stroke = null; this.settle(done); }
    this.dispatchEvent(new Event('settled'));
  }
  /** Adds the newest mark to the cached scene instead of repainting the page. */
  settle(mark) {
    if (this.sceneKey === String(this.marks.length - 1)) {
      const ctx = this.scene.getContext('2d');
      this.render(ctx, this.visible, this.unit * this.dpr * this.view.scale, [mark]);
      ctx.restore();
      this.sceneKey = String(this.marks.length);
    }
    this.refresh();
  }
  /** Drops the stroke in progress, for example when a second finger lands. */
  cancel(source) {
    if (this.source !== source) return;
    if (this.stroke) { this.undo(); this.redoStack = []; this.changed(); }
    this.source = this.stroke = null;
  }
  hover(point) { this.cursor = point; this.refresh(); }
  showHand(point) { this.hand = point; this.refresh(); }

  // MARK: painting
  render(ctx, region, scale, marks = this.marks) {
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-region.x0, -region.y0);
    for (const mark of marks) if (overlaps(mark.bounds, region)) mark.paint(ctx);
    return ctx; // caller restores
  }

  raster(region, scale, tap = null) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.ceil((region.x1 - region.x0) * scale)), Math.max(1, Math.ceil((region.y1 - region.y0) * scale)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    this.render(ctx, region, scale);
    if (tap) for (const mark of this.marks) if (mark instanceof Stroke) mark.paintBridge(ctx, tap);
    ctx.restore();
    return { canvas, ctx };
  }

  sample(world) {
    const half = 0.5 / (this.unit * this.view.scale); // one pixel around the tip
    const { ctx } = this.raster({ x0: world.x - half, y0: world.y - half, x1: world.x + half, y1: world.y + half }, 0.5 / half);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    this.choose('#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase());
  }

  bucket(world, color) {
    const attempt = region => {
      const w = region.x1 - region.x0, h = region.y1 - region.y0;
      const scale = Math.min(this.view.scale * this.unit * Math.max(2, this.dpr), Math.sqrt(FILL_PIXELS / (w * h)), 8000 / Math.max(w, h));
      const { canvas, ctx } = this.raster(region, scale, world), { width, height } = canvas;
      const { data } = ctx.getImageData(0, 0, width, height);
      const x = Math.min(width - 1, Math.floor((world.x - region.x0) * scale)), y = Math.min(height - 1, Math.floor((world.y - region.y0) * scale));
      const area = floodFill(data, width, height, x, y);
      if (!area) return null;
      const i = (y * width + x) * 4, [r, g, b] = [1, 3, 5].map(k => parseInt(color.slice(k, k + 2), 16));
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b) return null;
      return { ...area, region, scale, width, rgb: [r, g, b] };
    };
    const seen = attempt(this.visible);
    if (!seen) return null;
    let area = seen;
    if (seen.touchesEdge) {
      // The shape may continue off screen. Open background stays limited to the view.
      const pad = 4 / this.view.scale, all = union(this.visible, boundsOf(this.marks) ?? this.visible);
      const whole = attempt({ x0: all.x0 - pad, y0: all.y0 - pad, x1: all.x1 + pad, y1: all.y1 + pad });
      if (whole && !whole.touchesEdge) area = whole;
    }
    const w = area.x1 - area.x0 + 1, h = area.y1 - area.y0 + 1, pixels = new ImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
      if (area.mask[(area.y0 + y) * area.width + area.x0 + x]) pixels.data.set([...area.rgb, 255], (y * w + x) * 4);
    const image = new OffscreenCanvas(w, h);
    image.getContext('2d').putImageData(pixels, 0, 0);
    return new Picture(image, area.region.x0 + area.x0 / area.scale, area.region.y0 + area.y0 / area.scale, w / area.scale, h / area.scale);
  }

  draw() {
    const { ctx, canvas, scene, view } = this, k = this.unit * this.dpr, region = this.visible;
    // Finished ink is cached, so a live stroke costs the same on a full page.
    const settled = this.stroke ? this.marks.slice(0, -1) : this.marks;
    const key = String(settled.length);
    if (this.sceneKey !== key) {
      const s = scene.getContext('2d');
      s.fillStyle = '#FFFFFF';
      s.fillRect(0, 0, scene.width, scene.height);
      this.render(s, region, k * view.scale, settled);
      s.restore();
      this.sceneKey = key;
    }
    ctx.drawImage(scene, 0, 0);
    if (this.stroke) {
      this.render(ctx, region, k * view.scale, [this.stroke]);
      if (this.source === 'camera' && this.cursor && !this.stroke.brush) {
        const a = this.stroke.points.at(-1), b = view.world(this.cursor);
        ctx.strokeStyle = this.stroke.color; ctx.lineWidth = this.stroke.size; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.save();
    ctx.scale(k, k);
    ctx.translate(-this.origin.x, -this.origin.y);
    if (this.grid) this.drawGrid(ctx);
    if (this.hand) {
      ctx.beginPath(); ctx.arc(this.hand.x, this.hand.y, 11, 0, 7);
      ctx.fillStyle = '#5347DE26'; ctx.fill();
      ctx.strokeStyle = '#5347DE'; ctx.lineWidth = 2; ctx.stroke();
    } else if (this.cursor) this.drawCursor(ctx);
    ctx.restore();
  }

  drawGrid(ctx) {
    // Subdivide as the view zooms in.
    const step = 25 * this.view.scale / 2 ** Math.round(Math.log2(this.view.scale)), o = this.view.screen({ x: 12, y: 12 });
    const first = (from, at) => from + (((at - from) % step) + step) % step;
    ctx.fillStyle = '#6666663B';
    for (let y = first(this.origin.y, o.y); y < this.origin.y + this.size.y; y += step)
      for (let x = first(this.origin.x, o.x); x < this.origin.x + this.size.x; x += step) ctx.fillRect(x, y, 1.4, 1.4);
  }

  drawCursor(ctx) {
    const w = this.strokeWidth, r = this.tool === 'eraser' ? w / 2 : Math.max(5, w / 2 + 3);
    ctx.save();
    ctx.translate(this.cursor.x, this.cursor.y);
    if (this.tool === 'brush') ctx.rotate(BRUSH.angle);
    ctx.beginPath();
    ctx.ellipse(0, 0, r, this.tool === 'brush' ? w * BRUSH.aspect / 2 + 3 : r, 0, 0, 7);
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = '#ED542D'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
  }

  // MARK: files
  /** 2000 x 1250 PNG of the first page, or of all ink if it goes beyond the page. */
  async png() {
    const b = boundsOf(this.marks), onPage = !b || (b.x0 >= 0 && b.y0 >= 0 && b.x1 <= PAPER.x && b.y1 <= PAPER.y);
    const view = onPage ? new Viewport() : Viewport.fitting(b, 1);
    const a = view.world({ x: 0, y: 0 }), z = view.world(PAPER);
    const canvas = new OffscreenCanvas(2000, 1250), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 2000, 1250);
    this.render(ctx, { x0: a.x, y0: a.y, x1: z.x, y1: z.y }, 2 * view.scale);
    ctx.restore();
    return canvas.convertToBlob({ type: 'image/png' });
  }

  /** The finished ink in the current view, as a PNG at most `width` pixels wide. */
  snapshot(width) {
    this.draw();
    const k = Math.min(1, width / this.scene.width);
    const canvas = new OffscreenCanvas(Math.round(this.scene.width * k), Math.round(this.scene.height * k));
    canvas.getContext('2d').drawImage(this.scene, 0, 0, canvas.width, canvas.height);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  async open(file) {
    const image = await createImageBitmap(file);
    const k = Math.min(PAPER.x / image.width, PAPER.y / image.height), w = image.width * k, h = image.height * k;
    this.source = this.stroke = null;
    if (this.marks.length) this.remember();
    this.marks = [new Picture(image, (PAPER.x - w) / 2, (PAPER.y - h) / 2, w, h)];
    this.dirty = false;
    this.navigate(new Viewport());
  }
}
