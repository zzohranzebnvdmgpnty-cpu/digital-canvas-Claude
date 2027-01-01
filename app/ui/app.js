import { Paper } from './paper.js';
import { Desk } from './desk.js';
import { PhoneLink } from './phone-link.js';
import { icon } from './icons.js';
import { DeskMap, STANDARD_CORNERS, onPage } from '../core/geometry.js';
import { ROWS, COLORS, PRESETS, STRIP_FRACTION } from '../core/strip.js';
import { hexToHsv } from '../core/color.js';

const $ = id => document.getElementById(id);
const clamp = v => Math.min(1, Math.max(0, v));
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); el.setAttribute('aria-label', el.title); });

// MARK: settings, remembered between launches
const DEFAULTS = { device: '', rotation: 0, phoneTurn: 0, mirror: false, corners: STANDARD_CORNERS, smoothing: 0.7, lead: 16, sensitivity: 1, gestures: true, pan: 1, zoom: 1 };
function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('settings')) ?? {}; } catch { /* start fresh */ }
  const settings = { ...DEFAULTS, ...saved };
  if (!DeskMap.create(settings.corners)) settings.corners = STANDARD_CORNERS;
  return settings;
}
const settings = loadSettings();
const save = () => localStorage.setItem('settings', JSON.stringify(settings));

const paper = new Paper($('paper'));
const desk = new Desk({
  paper, settings, select, pickerContact, showPreview,
  pickerOpen: () => !$('picker').hidden,
  previewVisible: () => !$('sidebar').hidden,
});

// MARK: toolbar
const TITLES = { pen: 'Pen', brush: 'Brush', fill: 'Fill', eraser: 'Eraser', undo: 'Undo (Ctrl Z)', redo: 'Redo (Ctrl Y)', picker: 'Color picker', clear: 'Clear canvas (you can undo this)' };
const TOOLS = ['pen', 'brush', 'fill', 'eraser'];
const cells = new Map();
for (const row of ROWS) {
  const box = document.createElement('div');
  box.className = 'cells';
  for (const item of row) {
    const button = document.createElement('button');
    if (item.startsWith('color:')) button.innerHTML = '<i class="dot"></i>';
    else if (item === 'picker') button.innerHTML = '<i class="dot wheel"></i>';
    else button.innerHTML = icon(item) + (TOOLS.includes(item) ? `<span>${TITLES[item]}</span>` : '');
    button.title = TITLES[item] ?? '';
    button.setAttribute('aria-label', button.title);
    button.onclick = () => select(item);
    cells.set(item, button);
    box.append(button);
  }
  $('rail').append(box);
}

function select(item) {
  if (item !== 'picker') closePicker();
  if (TOOLS.includes(item)) paper.pickTool(item);
  else if (item.startsWith('color:')) paper.pickSlot(Number(item.slice(6)));
  else if (item === 'picker') $('picker').hidden ? openPicker() : closePicker();
  else paper[item]();
}

// MARK: color picker, usable with the mouse or with the pen on the desk
function openPicker() { $('picker').hidden = false; refresh(); }
function closePicker() { $('picker').hidden = true; $('picker-cursor').hidden = true; }
for (const { name, hex } of PRESETS) {
  const button = document.createElement('button');
  button.style.background = hex;
  button.title = `${name}  ${hex}`;
  button.setAttribute('aria-label', name);
  button.dataset.hex = hex;
  button.onclick = () => paper.choose(hex);
  $('presets').append(button);
}
$('picker-close').onclick = closePicker;
$('eyedropper').onclick = () => { closePicker(); paper.sampling = true; paper.changed(); };
$('hex').onchange = () => {
  const ok = hexToHsv($('hex').value);
  if (ok) paper.choose('#' + $('hex').value.trim().replace('#', '').toUpperCase());
  $('hex').value = paper.color;
};
function dragColor(part, x, y) {
  const box = $(part).getBoundingClientRect(), u = clamp((x - box.left) / box.width), v = clamp((y - box.top) / box.height), { h, s, v: b } = paper.hsv;
  paper.chooseHsv(part === 'hue' ? { h: u, s, v: b } : { h, s: u, v: 1 - v });
}
for (const part of ['spectrum', 'hue']) {
  const el = $(part);
  el.onpointerdown = e => { el.setPointerCapture(e.pointerId); dragColor(part, e.clientX, e.clientY); };
  el.onpointermove = e => { if (el.hasPointerCapture(e.pointerId)) dragColor(part, e.clientX, e.clientY); };
  el.onkeydown = e => {
    const dx = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key] ?? 0, dy = { ArrowUp: 0.02, ArrowDown: -0.02 }[e.key] ?? 0;
    if (!dx && !dy) return;
    e.preventDefault();
    const { h, s, v } = paper.hsv;
    paper.chooseHsv(part === 'hue' ? { h: clamp(h + dx + dy), s, v } : { h, s: clamp(s + dx), v: clamp(v + dy) });
  };
}

let penPart = null;
function pickerContact(unit, phase) {
  const cursor = $('picker-cursor');
  if (phase === 'hover' || phase === 'end') penPart = null;
  cursor.hidden = !unit || $('picker').hidden;
  if (!unit || $('picker').hidden) return;
  cursor.style.left = unit.x * 100 + '%';
  cursor.style.top = unit.y * 100 + '%';
  const stage = $('stage').getBoundingClientRect(), x = stage.left + unit.x * stage.width, y = stage.top + unit.y * stage.height;
  if (phase === 'start') {
    const hit = document.elementsFromPoint(x, y).find(el => el !== cursor);
    if (!$('picker').contains(hit)) return closePicker();
    penPart = ['spectrum', 'hue'].find(id => $(id).contains(hit)) ?? null;
    if (!penPart) { hit.closest('button')?.click(); return; }
  }
  if (penPart) dragColor(penPart, x, y);
}

// MARK: mouse, touch screen, pen tablet and trackpad
const canvas = $('paper'), touches = new Map();
let panFrom = null, spaceDown = false, pinch = null;
const local = e => { const box = canvas.getBoundingClientRect(); return paper.fromPixels(e.clientX - box.left, e.clientY - box.top); };
const hypot = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

canvas.onpointerdown = e => {
  canvas.setPointerCapture(e.pointerId);
  document.activeElement?.blur?.();
  if (!$('picker').hidden) { closePicker(); return; }
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, local(e));
    if (touches.size === 2) { paper.cancel('mouse'); pinch = [...touches.values()]; return; }
    if (touches.size > 2) return;
  }
  if (e.button === 1 || e.button === 2 || spaceDown) { panFrom = local(e); return; }
  if (e.button === 0) paper.plot(local(e), 'mouse');
};
canvas.onpointermove = e => {
  const at = local(e);
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, at);
    if (pinch) {
      if (touches.size !== 2) return;
      const now = [...touches.values()], from = middle(...pinch), to = middle(...now);
      paper.navigate(paper.view.panned({ x: to.x - from.x, y: to.y - from.y }).zoomed(hypot(...now) / Math.max(1, hypot(...pinch)), to));
      pinch = now;
      return;
    }
  }
  if (panFrom) { paper.navigate(paper.view.panned({ x: at.x - panFrom.x, y: at.y - panFrom.y })); panFrom = at; return; }
  if (paper.drawing === 'mouse') for (const step of e.getCoalescedEvents?.() ?? [e]) paper.plot(local(step), 'mouse');
  if (paper.drawing !== 'camera') paper.hover(at);
};
canvas.onpointerup = canvas.onpointercancel = e => {
  touches.delete(e.pointerId);
  if (touches.size === 0) pinch = null;
  panFrom = null;
  paper.lift('mouse');
};
canvas.onpointerleave = () => { if (paper.drawing !== 'camera') paper.hover(null); };
canvas.oncontextmenu = e => e.preventDefault();
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (paper.drawing) return;
  const k = e.deltaMode === 1 ? 16 : 1;
  // Trackpad pinches arrive as Ctrl + wheel.
  if (e.ctrlKey) paper.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * k)) * 0.008), local(e));
  else {
    const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
    paper.navigate(paper.view.panned({ x: -dx * k / paper.unit, y: -dy * k / paper.unit }));
  }
}, { passive: false });

// MARK: commands
async function exportPng() {
  const url = URL.createObjectURL(await paper.png()), link = document.createElement('a');
  link.href = url;
  link.download = 'Sketch.png';
  link.click();
  paper.dirty = false;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
$('export').onclick = exportPng;
$('open').onclick = () => $('file').click();
$('file').onchange = async () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (!file || (paper.dirty && !confirm('Replace the current drawing? You can undo this.'))) return;
  try { await paper.open(file); } catch { alert('That file is not a readable PNG image.'); }
};
$('zoom-in').onclick = () => paper.zoom(1.25);
$('zoom-out').onclick = () => paper.zoom(0.8);
$('zoom-reset').onclick = () => paper.navigate(new paper.view.constructor());
$('fit').onclick = () => paper.fit();
$('grid').onclick = () => { paper.grid = !paper.grid; paper.changed(); };
$('settings').onclick = () => { $('sidebar').hidden = !$('sidebar').hidden; refresh(); };
$('width').oninput = () => { paper.strokeWidth = Number($('width').value); };

const SHORTCUTS = {
  z: e => e.shiftKey ? paper.redo() : paper.undo(), y: () => paper.redo(), s: exportPng, o: () => $('open').click(),
  0: () => $('zoom-reset').click(), 1: () => paper.fit(), '=': () => paper.zoom(1.25), '+': () => paper.zoom(1.25), '-': () => paper.zoom(0.8),
};
addEventListener('keydown', e => {
  if (e.key === 'Escape') { closePicker(); paper.sampling = false; paper.changed(); return; }
  if (e.target.matches('input:not([type=range]):not([type=checkbox]), select')) return;
  if (e.ctrlKey && SHORTCUTS[e.key.toLowerCase()]) { e.preventDefault(); SHORTCUTS[e.key.toLowerCase()](e); return; }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === ' ' && !e.target.matches('button, input')) { e.preventDefault(); spaceDown = true; canvas.classList.add('panning'); }
  const tool = { p: 'pen', b: 'brush', f: 'fill', e: 'eraser' }[e.key.toLowerCase()];
  if (tool) select(tool);
});
addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; canvas.classList.remove('panning'); } });
addEventListener('blur', () => { spaceDown = false; canvas.classList.remove('panning'); paper.lift('mouse'); });
addEventListener('beforeunload', e => { if (paper.dirty) e.preventDefault(); });

// MARK: phone
const phone = new PhoneLink(paper, select);
phone.desk = desk;
desk.addEventListener('change', () => { if (phone.filming && !desk.phone) phone.endFilm(); });
if (phone.bridge.online) $('phone-hint').textContent = 'Keep this page open. For the best connection, use the same Wi-Fi as this computer. A free public service (PeerJS) connects the two devices; your drawing is encrypted. Don’t share this code.';
function togglePhone(show) {
  const panel = $('phone-panel');
  panel.hidden = !show;
  if (!panel.hidden && !phone.link && (phone.error || !phone.starting)) { phone.starting = true; phone.start().finally(() => { phone.starting = false; }); }
  showPhone();
}
$('phone').onclick = () => togglePhone($('phone-panel').hidden);
$('use-phone').onclick = () => togglePhone(true);
$('phone-close').onclick = () => { $('phone-panel').hidden = true; showPhone(); };
$('phone-stop').onclick = () => { $('phone-panel').hidden = true; phone.stop(); };
let wasConnected = false;
function showPhone() {
  const { link, connected, error } = phone;
  if (connected && !wasConnected) $('phone-panel').hidden = true; // uncover the canvas
  wasConnected = connected;
  $('phone').setAttribute('aria-pressed', !$('phone-panel').hidden);
  $('phone').classList.toggle('linked', connected);
  $('phone-status').textContent = error ?? (phone.filming ? 'Your phone is filming your paper.' : connected ? 'Connected. Now choose on your phone: film your paper, or draw on its screen.' : link ? 'Scan this code with your phone’s camera.' : 'Starting…');
  $('phone-qr').hidden = !link || connected;
  if (link) $('phone-qr').src = link.qr;
  $('phone-url').textContent = link && !connected ? link.url : '';
}
phone.addEventListener('change', showPhone);

// MARK: camera sidebar
$('camera').onclick = async () => {
  if (desk.running) { desk.stop(); return; }
  $('camera').disabled = true;
  await desk.start();
  $('camera').disabled = false;
  listCameras(); // names are available once access is granted
};
async function listCameras() {
  const devices = (await navigator.mediaDevices?.enumerateDevices() ?? []).filter(d => d.kind === 'videoinput' && d.deviceId);
  $('device').replaceChildren(new Option('Default camera', ''), ...devices.map((d, i) => new Option(d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/, '') || `Camera ${i + 1}`, d.deviceId)));
  $('device').value = devices.some(d => d.deviceId === settings.device) ? settings.device : '';
}
navigator.mediaDevices?.addEventListener('devicechange', listCameras);
$('device').onchange = () => { settings.device = $('device').value; save(); if (desk.running) desk.start(); };
$('rotate').onclick = () => { if (desk.phone) settings.phoneTurn = (settings.phoneTurn + 180) % 360; else settings.rotation = (settings.rotation + 90) % 360; save(); desk.configure(); };
$('mirror').onclick = () => { settings.mirror = !settings.mirror; save(); desk.configure(); refresh(); };
$('reset-area').onclick = () => { settings.corners = STANDARD_CORNERS; save(); desk.applyArea(); };
$('gestures').checked = settings.gestures;
$('gestures').onchange = () => { settings.gestures = $('gestures').checked; save(); desk.startHands(); refresh(); };

const percent = v => Math.round(v * 100) + '%';
const SLIDERS = [
  ['sensitivity', 'Contact sensitivity', 0.5, 1.6, 0.05, percent, 'Raise it if strokes break or go missing. Lower it if ink appears while the pen is in the air.'],
  ['smoothing', 'Smoothing', 0, 1, 0.05, percent, 'Higher for steadier lines, lower for small details.'],
  ['lead', 'Preview lead', 0, 40, 1, v => v + ' ms', 'Moves the cursor slightly ahead to hide camera delay. Ink is not affected.'],
  ['pan', 'Pan sensitivity', 0.25, 2, 0.05, percent], ['zoom', 'Zoom sensitivity', 0.25, 2, 0.05, percent],
];
for (const [key, title, min, max, step, format, hint] of SLIDERS) {
  const label = document.createElement('label'), input = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
  const output = document.createElement('output');
  input.value = settings[key];
  output.textContent = format(settings[key]);
  input.oninput = () => { settings[key] = Number(input.value); output.textContent = format(settings[key]); save(); desk.configure(); };
  input.ondblclick = () => { input.value = DEFAULTS[key]; input.oninput(); };
  label.append(title, output, input);
  if (hint) label.append(Object.assign(document.createElement('small'), { textContent: hint }));
  $('sliders').append(label);
}

// MARK: preview with a draggable writing area
const view = $('preview-canvas'), viewCtx = view.getContext('2d');
let corner = -1;
function showPreview(image) {
  const { width: w, height: h } = image;
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  viewCtx.drawImage(image, 0, 0);
  image.close();
  const at = (x, y) => { const p = desk.map.cameraPoint({ x, y }); return [p.x * w, p.y * h]; };
  const shape = (...points) => { viewCtx.beginPath(); points.forEach((p, i) => i ? viewCtx.lineTo(...p) : viewCtx.moveTo(...p)); viewCtx.closePath(); };
  shape(at(0, 0), at(STRIP_FRACTION, 0), at(STRIP_FRACTION, 1), at(0, 1));
  viewCtx.fillStyle = '#5347DE66'; viewCtx.fill();
  if (desk.hoverItem) {
    const r = ROWS.findIndex(row => row.includes(desk.hoverItem)), c = ROWS[r].indexOf(desk.hoverItem), n = ROWS[r].length, k = STRIP_FRACTION / n;
    shape(at(c * k, r / ROWS.length), at((c + 1) * k, r / ROWS.length), at((c + 1) * k, (r + 1) / ROWS.length), at(c * k, (r + 1) / ROWS.length));
    viewCtx.fillStyle = '#FFFFFFAA'; viewCtx.fill();
  }
  shape(at(0, 0), at(1, 0), at(1, 1), at(0, 1));
  viewCtx.strokeStyle = '#FFFFFF'; viewCtx.lineWidth = 5; viewCtx.stroke();
  viewCtx.strokeStyle = '#5347DE'; viewCtx.lineWidth = 3; viewCtx.stroke();
  const dot = (x, y, r, fill) => { viewCtx.beginPath(); viewCtx.arc(x, y, r, 0, 7); viewCtx.fillStyle = fill; viewCtx.fill(); viewCtx.strokeStyle = '#fff'; viewCtx.lineWidth = 3; viewCtx.stroke(); };
  settings.corners.forEach(p => dot(p.x * w, p.y * h, 9, '#5347DE'));
  // The bar spans 0...60% darker than the surrounding desk.
  $('meter-fill').style.width = Math.min(100, desk.shade / 0.6 * 100) + '%';
  $('meter-fill').classList.toggle('down', desk.down);
  $('meter-mark').style.left = desk.threshold / 0.6 * 100 + '%';
  $('meter-mark').hidden = !desk.tip;
  if (desk.tip) dot(desk.tip.x * w, desk.tip.y * h, 8, desk.down ? '#ED542D' : '#20AA4B');
}
const previewPoint = e => { const box = view.getBoundingClientRect(); return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) }; };
view.onpointerdown = e => {
  const p = previewPoint(e), box = view.getBoundingClientRect();
  const distances = settings.corners.map(c => Math.hypot((c.x - p.x) * box.width, (c.y - p.y) * box.height));
  corner = distances.indexOf(Math.min(...distances));
  if (distances[corner] > 24) corner = -1;
  else view.setPointerCapture(e.pointerId);
};
view.onpointermove = e => {
  if (corner < 0) return;
  const p = previewPoint(e), corners = settings.corners.map((c, i) => i === corner ? p : c);
  if (onPage(p) && DeskMap.create(corners)) { settings.corners = corners; desk.applyArea(); }
};
view.onpointerup = view.onpointercancel = () => { if (corner >= 0) save(); corner = -1; };

// MARK: keep the controls in step with the state
function statusText() {
  if (paper.sampling) return 'Tap the canvas to pick a color';
  if (desk.gesture) return desk.gesture === 'pan' ? 'Moving the canvas' : 'Zooming';
  if (!desk.running) return '';
  if (desk.hoverItem) return cells.get(desk.hoverItem).title;
  return desk.down ? 'Drawing' : desk.tip ? 'Pen in the air' : 'Looking for your pen';
}
function refresh() {
  for (const [item, button] of cells) {
    const slot = item.startsWith('color:') ? Number(item.slice(6)) : -1;
    if (slot >= 0) {
      button.firstChild.style.background = paper.colors[slot];
      button.title = PRESETS.find(p => p.hex === paper.colors[slot])?.name ?? paper.colors[slot];
      button.setAttribute('aria-label', button.title);
    }
    const on = slot >= 0 ? slot === paper.slot && paper.tool !== 'eraser' : item === paper.tool || (item === 'picker' && !$('picker').hidden);
    button.classList.toggle('selected', on);
    button.setAttribute('aria-pressed', on);
    button.classList.toggle('hover', item === desk.hoverItem);
  }
  cells.get('undo').disabled = !paper.undoStack.length;
  cells.get('redo').disabled = !paper.redoStack.length;
  cells.get('clear').disabled = !paper.marks.length;
  const fill = paper.tool === 'fill';
  $('width-label').textContent = fill ? 'Tap an area to fill it' : TITLES[paper.tool];
  $('width').hidden = $('width-value').hidden = fill;
  if (!fill) { $('width').value = paper.strokeWidth; $('width-value').textContent = paper.strokeWidth; }
  const scale = paper.view.scale;
  $('zoom-reset').textContent = (scale < 0.1 ? (scale * 100).toFixed(1) : Math.round(scale * 100)) + '%';
  $('grid').setAttribute('aria-pressed', paper.grid);
  $('settings').setAttribute('aria-pressed', !$('sidebar').hidden);

  if (!$('picker').hidden) {
    const { h, s, v } = paper.hsv, [dot, mark] = [$('spectrum').firstElementChild, $('hue').firstElementChild];
    $('spectrum').style.setProperty('--h', h * 360);
    dot.style.left = s * 100 + '%'; dot.style.top = (1 - v) * 100 + '%'; dot.style.background = paper.color;
    mark.style.left = h * 100 + '%'; mark.style.background = `hsl(${h * 360} 100% 50%)`;
    $('picker-swatch').style.background = paper.color;
    if (document.activeElement !== $('hex')) $('hex').value = paper.color;
    for (const b of $('presets').children) b.classList.toggle('selected', b.dataset.hex === paper.color);
    for (const id of ['spectrum', 'hue']) $(id).setAttribute('aria-valuetext', paper.color);
  }

  $('camera').textContent = desk.running ? 'Stop camera' : 'Start drawing';
  $('camera').classList.toggle('stop', desk.running);
  $('live').textContent = desk.running ? 'Live' : 'Off';
  $('live').classList.toggle('on', desk.running);
  $('preview').hidden = $('tracking').hidden = $('meter').hidden = $('metrics').hidden = !desk.running;
  $('guide').hidden = desk.running;
  $('use-phone').hidden = desk.running || !phone.bridge.online;
  $('phone-on').hidden = !desk.phone;
  $('rotate').textContent = desk.phone ? 'Turn around' : 'Rotate 90°';
  $('error').hidden = !desk.error;
  $('error').textContent = desk.error ?? '';
  $('tracking').textContent = desk.down ? 'Touching' : desk.tip ? 'Pen up' : 'No pen found';
  $('tracking').className = 'pill' + (desk.down ? ' down' : desk.tip ? ' hover' : '');
  $('mirror').setAttribute('aria-pressed', settings.mirror);
  $('gesture-hint').textContent = desk.handsFailed ? 'Hand tracking could not start on this computer. Everything else still works.'
    : 'Slide your index finger on the desk to pan. Keep it down and spread or pinch your thumb to zoom.';
  $('fps').textContent = desk.fps ? desk.fps + ' fps' : '–';
  $('detection').textContent = desk.fps ? desk.detection.toFixed(1) + ' ms' : '–';
  $('frame-size').textContent = desk.frameSize ? `${desk.frameSize.width}×${desk.frameSize.height}` : '–';
  $('status').textContent = statusText();
}
if (phone.bridge.online) $('start-hint').innerHTML = 'Click <b>Use my phone as the camera</b>, or <b>Start drawing</b> for a webcam.';
paper.addEventListener('change', refresh);
desk.addEventListener('change', refresh);
refresh();
listCameras();
