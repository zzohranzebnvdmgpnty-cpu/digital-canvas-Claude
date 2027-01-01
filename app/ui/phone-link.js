// Laptop side of phone drawing: applies the phone's input and sends back a picture of the canvas.
import { WebBridge } from './web-bridge.js';
import { ROWS } from '../core/strip.js';

const ITEMS = new Set(ROWS.flat().filter(item => item !== 'picker' && item !== 'clear'));
const number = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;

export class PhoneLink extends EventTarget {
  link = null; connected = false; error = null; lifts = 0; timer = 0; busy = false; again = false;

  constructor(paper, select) {
    super();
    this.paper = paper;
    this.select = select;
    this.bridge = window.phoneBridge ?? new WebBridge();
    this.bridge.listen((type, data) => ({ connected: () => this.connection(data), film: () => this.startFilm(data), message: () => this.receive(data) })[type]());
    for (const event of ['change', 'settled', 'resize']) paper.addEventListener(event, () => this.update());
  }
  notify() { this.dispatchEvent(new Event('change')); }

  async start() {
    this.error = null;
    this.notify();
    try { this.link = await this.bridge.start(); }
    catch (error) { this.error = error.message.replace(/^.*?Error: /, ''); }
    this.notify();
  }
  async stop() {
    this.link = null;
    this.connection(false);
    await this.bridge.stop();
  }
  connection(on) {
    this.connected = on;
    if (this.filming) this.desk.stop();
    this.lifts = 0;
    this.paper.lift('phone');
    this.notify();
    this.update();
  }

  // MARK: the phone as the desk camera
  /** `desk` is set by the app. */
  async startFilm(stream) {
    this.filming = false;
    await this.desk.start(stream);
    this.filming = this.desk.running;
    this.notify();
  }
  /** Called when the desk camera stops for any reason. */
  endFilm() {
    if (!this.filming) return;
    this.filming = false;
    this.bridge.endFilm();
    this.bridge.send(JSON.stringify({ film: false }));
    this.notify();
  }

  // Messages come from the network, so check every value.
  receive(m) {
    const { paper } = this;
    if (!m || !this.link) return;
    if (m.type === 'draw' && Array.isArray(m.points)) {
      for (const p of m.points) if (number(p?.[0], 0, 1) && number(p?.[1], 0, 1)) paper.plot(paper.fromUnit({ x: p[0], y: p[1] }), 'phone');
    } else if (m.type === 'lift' || m.type === 'cancel') {
      this.lifts++;
      paper[m.type]('phone');
      this.update();
    } else if (m.type === 'film-stop') { if (this.filming) this.desk.stop(); }
    else if (m.type === 'select' && ITEMS.has(m.item)) this.select(m.item);
    else if (m.type === 'move' && number(m.dx, -2, 2) && number(m.dy, -2, 2) && number(m.zoom, 0.05, 20) && number(m.x, -1, 2) && number(m.y, -1, 2) && !paper.drawing) {
      paper.navigate(paper.view.panned({ x: m.dx * paper.size.x, y: m.dy * paper.size.y }).zoomed(m.zoom, paper.fromUnit(m)));
    }
  }

  update() {
    if (!this.connected || this.timer) return;
    this.timer = setTimeout(() => { this.timer = 0; this.push(); }, 60);
  }
  async push() {
    if (this.busy) { this.again = true; return; }
    const { paper } = this;
    if (!this.connected || paper.drawing === 'phone' || this.filming) return; // the phone shows its own stroke until it lifts
    if (this.bridge.busy) { this.update(); return; }
    this.busy = true;
    try {
      const state = JSON.stringify({
        aspect: paper.size.x / paper.size.y, tool: paper.tool, color: paper.color, colors: paper.colors, slot: paper.slot,
        width: paper.strokeWidth / paper.size.x, undo: paper.undoStack.length > 0, redo: paper.redoStack.length > 0, lifts: this.lifts,
      });
      const picture = await (await paper.snapshot(1600)).arrayBuffer();
      if (this.connected) { this.bridge.send(state); this.bridge.send(picture); }
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; this.update(); }
    }
  }
}
