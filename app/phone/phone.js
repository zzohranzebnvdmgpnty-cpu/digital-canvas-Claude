// The page a phone opens. It shows the laptop's canvas, draws strokes locally at
// once, and sends them over Wi-Fi.
import { icon } from './icons.js';

const $ = id => document.getElementById(id);
const canvas = $('canvas'), ctx = canvas.getContext('2d'), area = $('area');
// The website puts the connection's secret after the #; the Windows app serves this page itself.
const PeerSocket = location.hash.length > 1 ? (await import('./ui/peer.js')).PeerSocket : null;
let socket = null, state = null, image = null, retry = 0;
let echoes = [];      // strokes drawn here that the laptop's picture does not show yet
let current = null, queue = [], lifts = 0, pinch = null;
const touches = new Map();

const send = message => { if (socket?.readyState === 1) socket.send(JSON.stringify(message)); };
const TOOLS = [['pen', 'Pen'], ['brush', 'Brush'], ['fill', 'Fill'], ['eraser', 'Eraser'], ['undo', 'Undo'], ['redo', 'Redo']];
const button = (item, title, html, box) => {
  const el = document.createElement('button');
  el.innerHTML = html;
  el.setAttribute('aria-label', title);
  el.onclick = () => send({ type: 'select', item });
  box.append(el);
  return el;
};
const tools = TOOLS.map(([item, title]) => [item, button(item, title, icon(item), $('tools'))]);
const colors = Array.from({ length: 10 }, (_, i) => button(`color:${i}`, `Color ${i + 1}`, '<i></i>', $('colors')));

// MARK: website only. The phone can also be the camera over the paper.
let stream = null, hangUp = null, wake = null;
function choose(show) { $('choose').hidden = !show; }
function endFilm(tell = true) {
  if (!stream) return;
  hangUp?.();
  stream.getTracks().forEach(t => t.stop());
  wake?.release().catch(() => {});
  stream = hangUp = wake = $('video').srcObject = null;
  $('film').hidden = true;
  if (tell) send({ type: 'film-stop' });
  choose(true);
}
const stayAwake = async () => { wake = await navigator.wakeLock?.request('screen').catch(() => null) ?? null; };
$('start-draw').onclick = () => choose(false);
$('stop-film').onclick = () => endFilm();
$('start-film').onclick = async () => {
  $('film-error').textContent = '';
  $('start-film').disabled = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    if (socket.readyState !== 1) { endFilm(false); return; }
    stream.getVideoTracks()[0].onended = () => endFilm();
    $('video').srcObject = stream;
    $('video').play().catch(() => {});
    $('film').hidden = false;
    choose(false);
    hangUp = socket.film(stream);
    stayAwake();
  } catch (error) {
    endFilm(false);
    $('film-error').textContent = error.name === 'NotAllowedError'
      ? 'The phone is blocking the camera. Allow camera access for this site in your browser settings, then reload this page.'
      : 'The camera could not start. Close other apps that use it and try again.';
  } finally { $('start-film').disabled = false; }
};
if (PeerSocket) {
  const back = button('', 'Film or draw', icon('camera'), $('tools'));
  back.onclick = () => choose(true);
}

function connect() {
  const ws = socket = PeerSocket ? new PeerSocket(location.hash.slice(1)) : new WebSocket(new URL('ws', location.href).href.replace(/^http/, 'ws'));
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { retry = 0; lifts = 0; echoes = []; current = null; queue = []; $('note').textContent = ''; if (PeerSocket) choose(true); };
  ws.onmessage = async ({ data }) => {
    if (typeof data === 'string') {
      const message = JSON.parse(data);
      if (message.film === false) endFilm(false);
      else { state = message; layout(); }
      return;
    }
    const shown = state.lifts, next = await createImageBitmap(new Blob([data], { type: 'image/png' }));
    if (ws !== socket) return;
    image?.close();
    image = next;
    echoes = echoes.filter(e => !e.done || e.done > shown);
    paint();
  };
  ws.onclose = ({ code }) => {
    if (ws !== socket) return;
    current = null; touches.clear(); pinch = null;
    endFilm(false); choose(false);
    if (code === 4000) { $('note').textContent = 'Another phone took over. Reload to draw here again.'; return; }
    $('note').textContent = retry++ < 4 ? 'Connecting…' : 'Can’t reach the laptop. Keep Digital Canvas open there and use the same Wi-Fi, then scan the code again.';
    setTimeout(connect, Math.min(4000, 500 * retry));
  };
}

function layout() {
  if (!state) return;
  const w = Math.min(area.clientWidth, area.clientHeight * state.aspect), h = w / state.aspect, k = devicePixelRatio || 1;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const pw = Math.round(w * k), ph = Math.round(h * k);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  for (const [item, el] of tools) el.classList.toggle('on', item === state.tool);
  tools[4][1].disabled = !state.undo;
  tools[5][1].disabled = !state.redo;
  colors.forEach((el, i) => { el.firstChild.style.background = state.colors[i]; el.classList.toggle('on', i === state.slot); });
  paint();
}
new ResizeObserver(layout).observe(area);

function paint() {
  const { width: w, height: h } = canvas;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  if (image) ctx.drawImage(image, 0, 0, w, h);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const { points, color, width } of echoes) {
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, width * w);
    ctx.beginPath(); ctx.moveTo(points[0][0] * w, points[0][1] * h);
    for (const [x, y] of points) ctx.lineTo(x * w, y * h);
    ctx.stroke();
  }
}

// Send at most one batch per screen refresh.
function flush() {
  if (queue.length) { send({ type: 'draw', points: queue }); queue = []; }
}
let scheduled = false;
function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; flush(); paint(); });
}
const at = e => {
  const box = canvas.getBoundingClientRect(), round = v => Math.round(v * 1e5) / 1e5;
  return [round((e.clientX - box.left) / box.width), round((e.clientY - box.top) / box.height)];
};
const inside = ([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
function finish(type) {
  if (!current) return;
  flush();
  send({ type });
  current.done = ++lifts;
  if (type === 'cancel') echoes = echoes.filter(e => e !== current);
  current = null;
}

area.addEventListener('pointerdown', e => {
  if (!state || socket?.readyState !== 1) return;
  const p = at(e);
  touches.set(e.pointerId, p);
  try { area.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  if (touches.size === 2) { finish('cancel'); pinch = [...touches.values()]; return; }
  if (touches.size > 2 || pinch || !inside(p)) return;
  current = { points: [p], color: state.tool === 'eraser' ? '#fff' : state.color, width: state.tool === 'fill' ? 0.004 : state.width, id: e.pointerId };
  echoes.push(current);
  queue.push(p);
  schedule();
});
area.addEventListener('pointermove', e => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, at(e));
  if (pinch) {
    if (touches.size !== 2) return;
    const now = [...touches.values()], mid = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const span = ([a, b]) => Math.hypot(a[0] - b[0], (a[1] - b[1]) / state.aspect), from = mid(pinch), to = mid(now);
    send({ type: 'move', dx: to[0] - from[0], dy: to[1] - from[1], zoom: span(now) / Math.max(0.01, span(pinch)), x: to[0], y: to[1] });
    pinch = now;
    return;
  }
  if (current?.id !== e.pointerId) return;
  const steps = e.getCoalescedEvents?.() ?? [];
  for (const step of steps.length ? steps : [e]) {
    const p = at(step);
    if (!inside(p)) { finish('lift'); return; }
    current.points.push(p);
    queue.push(p);
  }
  schedule();
});
const release = e => {
  touches.delete(e.pointerId);
  if (!touches.size) pinch = null;
  if (current?.id === e.pointerId) finish('lift');
};
area.addEventListener('pointerup', release);
area.addEventListener('pointercancel', release);
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('visibilitychange', () => { if (document.hidden) finish('lift'); else if (stream) stayAwake(); });
connect();
