// Camera, trackers, and the rules that turn desk contact into tool taps, ink or navigation.
import { DeskMap, STANDARD_CORNERS } from '../core/geometry.js';
import { Motion, PAPER } from '../core/motion.js';
import { stripItem, stripToCanvas, EdgeGuard } from '../core/strip.js';
import { HandNavigation } from '../core/hands.js';

export class Desk extends EventTarget {
  running = false; tip = null; down = false; hoverItem = null; gesture = null; error = null;
  handsReady = false; fps = 0; detection = 0; frameSize = null;

  /** `host` supplies: paper, settings, select(item), pickerContact(unit, phase) -> handled */
  constructor(host) {
    super();
    this.host = host;
    this.video = document.createElement('video');
    this.video.muted = this.video.playsInline = true;
    this.run = 0;
    this.applyArea();
    setInterval(() => this.watch(), 250);
  }

  applyArea() { this.map = DeskMap.create(this.host.settings.corners) ?? DeskMap.create(STANDARD_CORNERS); }
  get orientation() {
    const { rotation, phoneTurn, mirror } = this.host.settings;
    if (!this.phone) return { rotation, mirror };
    // A phone over a desk can't tell which way is up. Always use a wide picture; the user can turn it around.
    return { rotation: (this.video.videoHeight > this.video.videoWidth ? 90 : 0) + phoneTurn, mirror };
  }
  configure() { this.pen?.postMessage({ type: 'config', view: this.orientation, sensitivity: this.host.settings.sensitivity }); }
  notify() { this.dispatchEvent(new Event('change')); }

  /** `remote`: a phone's camera stream. Without it, uses a camera on this computer. */
  async start(remote = null) {
    this.stop();
    const run = ++this.run, { device } = this.host.settings;
    try {
      const size = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
      let stream = remote;
      this.phone = !!remote;
      if (!stream) try {
        stream = await navigator.mediaDevices.getUserMedia({ video: device ? { ...size, deviceId: { exact: device } } : size });
      } catch (error) {
        if (!device || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
        stream = await navigator.mediaDevices.getUserMedia({ video: size }); // the saved camera is unplugged
      }
      if (run !== this.run) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream;
      this.track = stream.getVideoTracks()[0];
      this.track.onended = () => this.fail(remote ? 'The phone stopped filming. Tap Film my paper on the phone to continue.' : 'The camera was disconnected. Plug it back in and click Start drawing.');
      this.video.srcObject = stream;
      await this.video.play();
      if (run !== this.run) return;
    } catch (error) {
      if (run === this.run) this.fail({
        NotAllowedError: !window.phoneBridge ? 'The browser is blocking the camera. Click the camera icon in the address bar, allow access, then try again.' : 'Windows is blocking the camera. Open Settings > Privacy & security > Camera, turn on camera access for desktop apps, then try again.',
        NotFoundError: window.phoneBridge ? 'No camera found. Connect a webcam, or use your phone as a webcam, then try again.' : 'No camera on this computer. Click Use my phone as the camera instead.',
        NotReadableError: 'Another app is using the camera. Close it (Teams, Zoom, Camera…) and try again.',
      }[error.name] ?? `The camera could not start: ${error.message}`);
      return;
    }
    this.pen = new Worker(new URL('../workers/pen-worker.js', import.meta.url), { type: 'module' });
    this.pen.onmessage = ({ data }) => { this.penBusy = false; if (run === this.run) this.receive(data); };
    this.pen.onerror = () => this.fail('The pen tracker stopped working. Click Start drawing to restart it.');
    this.penBusy = this.handBusy = false;
    this.configure();
    this.startHands();
    this.running = true;
    this.error = null;
    this.lastInk = -Infinity; this.wide = this.stamp = null;
    this.frames = 0; this.work = 0; this.since = this.lastFrame = performance.now();
    this.lastPreview = this.lastHandFrame = -Infinity;
    this.resetContact();
    this.pump(run);
    this.notify();
  }

  stop() {
    this.run++;
    this.stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    this.pen?.terminate();
    this.hands?.terminate();
    this.stream = this.pen = this.hands = null;
    this.phone = false;
    this.video.srcObject = null;
    this.running = this.handsReady = false;
    this.fps = 0; this.frameSize = null;
    this.endGesture();
    this.resetContact();
    this.error = null;
    this.notify();
  }
  fail(message) { this.stop(); this.error = message; this.notify(); }

  watch() {
    if (!this.running) return;
    const gap = performance.now() - this.lastFrame;
    if (gap > 250) { this.endGesture(); if (this.tip) { this.resetContact(); this.notify(); } }
    if (gap > 6000) this.fail(this.phone ? 'No picture from the phone. Keep its page open and the screen on, then tap Film my paper again.' : 'The camera stopped sending pictures. Check the cable and start again.');
  }

  startHands() {
    const wanted = this.host.settings.gestures && this.stream;
    if (!wanted) { this.hands?.terminate(); this.hands = null; this.handsReady = false; this.endGesture(); return; }
    if (this.hands) return;
    const worker = this.hands = new Worker(new URL('../workers/hand-worker.js', import.meta.url), { type: 'module' });
    this.handBusy = false;
    worker.onmessage = ({ data }) => {
      if (this.hands !== worker) return;
      if (data.type === 'ready') this.handsReady = true;
      else if (data.type === 'failed') { console.error('Hand tracking:', data.message); this.handsFailed = true; }
      else { this.handBusy = false; this.receiveHands(data.poses, data.time); }
      if (data.type !== 'hands') this.notify();
    };
  }

  /** Seconds. The 32-bit video clock starts anywhere and wraps, so add up its steps. */
  frameTime(now, stamp) {
    if (stamp === undefined) return now / 1000;
    this.clock = this.stamp === null ? now / 1000 : this.clock + ((stamp - this.stamp) | 0) / 90000;
    this.stamp = stamp;
    return this.clock;
  }

  // Send the newest frame to each idle worker. Late frames are dropped, never queued.
  pump(run) {
    this.video.requestVideoFrameCallback(async (now, frame) => {
      if (run !== this.run) return;
      this.pump(run);
      // Over Wi-Fi, frames arrive unevenly. Their own clock (90 kHz) gives the true spacing.
      const time = this.frameTime(now, frame.rtpTimestamp);
      const wide = this.video.videoWidth > this.video.videoHeight;
      if (wide !== this.wide) { this.wide = wide; this.configure(); }
      if (!this.penBusy) {
        this.penBusy = true;
        const bitmap = await createImageBitmap(this.video).catch(() => null);
        if (run !== this.run || !bitmap) { bitmap?.close(); this.penBusy = false; return; }
        const preview = this.host.previewVisible() && now - this.lastPreview > 90;
        if (preview) this.lastPreview = now;
        this.pen.postMessage({ type: 'frame', bitmap, time, preview }, [bitmap]);
      }
      if (this.handsReady && !this.handBusy && now - this.lastHandFrame > 45) {
        this.handBusy = true;
        this.lastHandFrame = now;
        const hands = this.hands, bitmap = await createImageBitmap(this.video).catch(() => null);
        if (!bitmap || hands !== this.hands || !hands) { bitmap?.close(); this.handBusy = false; return; }
        hands.postMessage({ bitmap, time, view: this.orientation }, [bitmap]);
      }
    });
  }

  resetContact() {
    this.motion = new Motion();
    this.edge = new EdgeGuard();
    this.tip = null; this.down = false; this.hoverItem = null; this.shade = this.threshold = 0;
    if (this.pickerOwned) this.host.pickerContact(null, 'end');
    this.pickerOwned = false;
    this.host.paper?.lift('camera');
    this.host.paper?.hover(null);
  }

  endGesture() {
    this.navigation = new HandNavigation();
    this.lastGesture = this.lastPointer = this.carried = -Infinity;
    if (this.gesture) { this.gesture = null; this.host.paper.showHand(null); this.notify(); }
  }

  receiveHands(poses, time) {
    const { paper, settings } = this.host;
    if (!this.running || !settings.gestures) return;
    // A hand holding the pen must never take over a stroke.
    if (this.down || time - (this.lastInk ?? -Infinity) < 0.25 || (paper.drawing && paper.drawing !== 'camera') || this.host.pickerOpen()) { this.endGesture(); return; }
    const visible = poses.filter(p => this.map.project(p.index));
    if (visible.length) {
      this.lastPointer = time;
      if (visible.every(p => !p.touching)) {
        // Lifting the finger releases the canvas at once.
        const pointer = this.lastPointer;
        this.endGesture();
        this.lastPointer = pointer;
        return;
      }
    }
    const move = this.navigation.update(visible, time, this.map);
    const { mode, pointer } = this.navigation;
    if (!mode) {
      if (this.gesture && time - this.lastGesture > 0.2) { this.gesture = null; paper.showHand(null); this.notify(); }
      return;
    }
    this.lastGesture = time;
    if (this.gesture !== mode) { this.resetContact(); this.gesture = mode; this.notify(); }
    const screen = p => paper.fromUnit({ x: p.x / PAPER.x, y: p.y / PAPER.y });
    if (move?.pan) paper.navigate(paper.view.panned({
      x: move.pan.x * paper.size.x / PAPER.x * settings.pan, y: move.pan.y * paper.size.y / PAPER.y * settings.pan,
    }));
    if (move?.zoom) paper.navigate(paper.view.pinched(move.zoom, screen(move.at), settings.zoom));
    paper.showHand(screen(pointer));
  }

  receive({ reading, time, elapsed, image, width, height }) {
    const now = performance.now(), { paper, settings } = this.host;
    this.lastFrame = now;
    this.frames++; this.work += elapsed;
    if (now - this.since >= 1000) {
      this.fps = Math.round(this.frames * 1000 / (now - this.since));
      this.detection = this.work / this.frames;
      this.frames = this.work = 0; this.since = now;
      this.notify();
    }
    this.frameSize = { width, height };
    const before = `${!!this.tip}${this.down}${this.hoverItem}`;
    this.follow(reading, time, paper, settings);
    if (image) this.host.showPreview(image);
    if (before !== `${!!this.tip}${this.down}${this.hoverItem}`) this.notify();
  }

  follow(reading, time, paper, settings) {
    const sincePointer = time - this.lastPointer;
    if (this.gesture && time - this.lastGesture > 0.35) { this.gesture = null; paper.showHand(null); this.notify(); }
    if (settings.gestures && reading) {
      // While a finger steers, the pencil held in the same hand must not draw,
      // and a contact that began then stays ignored until it lifts.
      const steering = sincePointer < 0.2;
      const carried = reading.down && reading.continuous && !reading.initialPoints.length && time - this.carried < 0.12;
      if (reading.down && (steering || carried)) { this.carried = time; if (this.tip) this.resetContact(); return; }
      this.carried = -Infinity;
    }
    if (this.gesture) return;
    const mapped = reading && this.map.project(reading.position);
    if (!mapped || document.hidden) { if (this.tip) this.resetContact(); return; }

    const wasDown = this.down && reading.continuous, down = reading.down, touchdown = down && !this.down;
    if (!down || !wasDown) paper.lift('camera');
    if (down) this.lastInk = time;
    this.down = down;
    this.tip = reading.position;
    this.shade = reading.shade;
    this.threshold = reading.threshold;
    const initial = down && !wasDown ? reading.initialPoints : [];
    // Route the whole contact by its first measured point.
    const first = initial.length ? this.map.project(initial[0]) : null;

    if (!down || touchdown) {
      this.hoverItem = (paper.drawing && paper.drawing !== 'camera') ? null : stripItem(first ?? mapped);
      if (touchdown && this.hoverItem) this.host.select(this.hoverItem);
    }
    const quiet = () => { paper.lift('camera'); paper.hover(null); this.motion = new Motion(); };
    if (this.pickerOwned || (this.host.pickerOpen() && !this.hoverItem)) {
      const at = stripToCanvas(touchdown ? first ?? mapped : mapped);
      if (touchdown) this.pickerOwned = true;
      this.host.pickerContact(at, touchdown ? 'start' : down ? 'move' : 'hover');
      if (!down) this.pickerOwned = false;
      quiet();
      return;
    }
    const grazing = this.edge.grazes(mapped, time, down, first), canvas = stripToCanvas(mapped);
    if (this.hoverItem || grazing || !canvas) { quiet(); return; }
    for (const point of initial) {
      const p = this.map.project(point), c = p && stripToCanvas(p);
      if (c) paper.plot(paper.fromUnit(c), 'camera');
    }
    const bandPoint = down && reading.band && this.map.project(reading.band), band = bandPoint ? stripToCanvas(bandPoint) : null;
    this.motion.push(canvas, {
      time, continuous: reading.continuous && (!down || wasDown),
      lead: settings.lead / 1000, smoothing: settings.smoothing, band, shade: reading.shade,
    });
    const screen = p => p && paper.fromUnit({ x: p.x / PAPER.x, y: p.y / PAPER.y });
    paper.hover(screen(this.motion.preview));
    if (down) paper.plot(screen(this.motion.ink), 'camera', wasDown ? screen(this.motion.refined) : null);
  }
}
