// Lets a phone on the same Wi-Fi draw on the canvas. Runs only while the phone panel is switched on.
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const dgram = require('node:dgram');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = 47821, APP = path.join(__dirname, '..', 'app');
// The only files a phone can load.
const FILES = {
  '': ['phone/index.html', 'text/html; charset=utf-8'],
  'phone.js': ['phone/phone.js', 'text/javascript; charset=utf-8'],
  'icons.js': ['ui/icons.js', 'text/javascript; charset=utf-8'],
};

/** The address of the network in use. Connecting a UDP socket picks the route without sending anything. */
async function localAddress() {
  const routed = await new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    const finish = value => { resolve(value); try { socket.close(); } catch { /* already closed */ } };
    socket.on('error', () => finish(null));
    socket.connect(80, '192.0.2.1', () => finish(socket.address().address));
  });
  if (routed && routed !== '0.0.0.0') return routed;
  return Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address ?? null;
}

class PhoneServer {
  /** `emit(type, data)`: 'connected' (boolean) or 'message' (object from the phone). */
  constructor(emit) { this.emit = emit; }

  async start() {
    await this.stop();
    const address = await localAddress();
    if (!address) throw new Error('This computer is not connected to a network. Join the same Wi-Fi as your phone.');
    // A new secret each time: only someone who sees the QR code can connect.
    const base = `/${randomBytes(16).toString('hex')}/`;
    const server = this.server = http.createServer(async (request, response) => {
      const url = request.url.split('?')[0], file = url.startsWith(base) && FILES[url.slice(base.length)];
      if (!file || request.method !== 'GET') { response.writeHead(404).end(); return; }
      try {
        const body = await readFile(path.join(APP, file[0]));
        response.writeHead(200, {
          'content-type': file[1], 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self' ws:; base-uri 'none'",
        }).end(body);
      } catch { response.writeHead(500).end(); }
    });
    this.sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    server.on('upgrade', (request, socket, head) => {
      if (request.url !== base + 'ws') { socket.destroy(); return; }
      this.sockets.handleUpgrade(request, socket, head, phone => this.accept(phone));
    });
    const listen = port => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
    });
    await listen(PORT).catch(() => listen(0));
    const url = `http://${address}:${server.address().port}${base}`;
    return { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 440 }) };
  }

  accept(phone) {
    // One phone at a time; the newest one wins.
    const old = this.phone;
    this.phone = phone;
    old?.close(4000, 'replaced');
    phone.on('error', () => phone.terminate());
    phone.on('message', (data, binary) => {
      if (binary || this.phone !== phone) return;
      try { this.emit('message', JSON.parse(data)); } catch { /* ignore malformed input */ }
    });
    phone.on('close', () => { if (this.phone === phone) { this.phone = null; this.emit('connected', false); } });
    this.emit('connected', true);
  }

  send(data) {
    if (this.phone?.readyState !== 1) return;
    this.phone.send(typeof data === 'string' ? data : Buffer.from(data));
  }

  async stop() {
    const { server } = this;
    if (!server) return;
    this.server = null;
    this.phone?.terminate();
    for (const client of this.sockets.clients) client.terminate();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
module.exports = { PhoneServer };
