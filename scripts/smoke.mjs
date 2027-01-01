// Starts the built app with a fake camera and checks that drawing and tracking come up.
// Usage: node scripts/smoke.mjs <path to executable> [extra args...]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 9333, [exe, ...extra] = process.argv.slice(2);
const profile = mkdtempSync(path.join(tmpdir(), 'canvas-'));
const child = spawn(exe, [...extra, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream'], { stdio: 'inherit' });
const wait = ms => new Promise(r => setTimeout(r, ms));

async function until(what, check, seconds = 40) {
  for (let i = 0; i < seconds * 4; i++) {
    const value = await check().catch(() => null);
    if (value) return value;
    await wait(250);
  }
  throw new Error(`Timed out: ${what}`);
}

try {
  const page = await until('window opens', async () =>
    (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page' && t.url.startsWith('app://')));
  const socket = new WebSocket(page.webSocketDebuggerUrl), replies = new Map();
  await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; });
  let id = 0;
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); replies.get(m.id)?.(m); };
  const send = (method, params = {}) => new Promise(r => { replies.set(++id, r); socket.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await until('toolbar', () => run(`document.querySelectorAll('#rail button').length === 18`));
  await run(`document.getElementById('camera').click()`);
  const fps = await until('camera frames', () => run(`parseInt(document.getElementById('fps').textContent) || document.getElementById('error').textContent`));
  if (typeof fps !== 'number') throw new Error(fps);
  // Load the hand model the same way the app does.
  const hands = await run(`new Promise(r => { const w = new Worker('workers/hand-worker.js', { type: 'module' }); w.onmessage = e => r(e.data.message ?? e.data.type); w.onerror = e => r('worker error ' + e.message); })`);
  if (hands !== 'ready') throw new Error('Hand tracking: ' + hands);
  for (const [type, x, y] of [['mousePressed', 250, 250], ['mouseMoved', 400, 380], ['mouseMoved', 550, 250], ['mouseReleased', 550, 250]])
    await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await until('mouse ink', () => run(`!document.querySelector('#rail [title^=Undo]').disabled`), 5);
  // Draw from a pretend phone over the network address in the QR code.
  await run(`document.getElementById('phone').click()`);
  const url = await until('phone link', () => run(`document.getElementById('phone-url').textContent`));
  if (!(await (await fetch(url)).text()).includes('phone.js')) throw new Error('Phone page did not load');
  if ((await fetch(new URL('/', url))).status !== 404) throw new Error('Phone page must need its secret');
  const phone = new WebSocket(new URL('ws', url).href.replace('http', 'ws')), received = [];
  phone.binaryType = 'arraybuffer';
  phone.onmessage = ({ data }) => received.push(data);
  await until('phone connects', async () => received.some(d => typeof d !== 'string'), 15);
  const say = m => phone.send(JSON.stringify(m));
  say({ type: 'select', item: 'color:5' });
  say({ type: 'draw', points: [[0.3, 0.6], [0.4, 0.8]] });
  say({ type: 'draw', points: [[0.5, 0.6]] });
  say({ type: 'lift' });
  await until('phone ink', async () => received.some(d => typeof d === 'string' && JSON.parse(d).lifts === 1 && JSON.parse(d).slot === 5), 15);
  phone.close();
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('smoke.png', Buffer.from(shot.result.data, 'base64'));
  console.log(`OK: window, ${fps} fps camera, hand tracking, ink and phone drawing all work.`);
  socket.close();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally { child.kill(); await wait(500); process.exit(); }
