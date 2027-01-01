// Website only: the laptop's side of phone drawing. Same interface as the Windows app's preload bridge.
import { openPeer } from './peer.js';
import qrcode from '../vendor/qrcode.mjs';

export class WebBridge {
  online = true;
  handler = () => {};
  listen(handler) { this.handler = handler; }

  async start() {
    this.stop();
    const run = this.run = {};
    // A new secret each time. It sits after the # so the web host never receives it.
    const id = 'dc-' + [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    const peer = await openPeer(id);
    if (run !== this.run) { peer.destroy(); return null; }
    this.peer = peer;
    peer.on('connection', link => link.on('open', () => this.accept(link)));
    // Only the phone that is already connected may send its camera.
    peer.on('call', call => {
      if (call.peer !== this.link?.peer) { call.close(); return; }
      call.on('stream', stream => {
        if (this.call === call) return; // PeerJS announces each track
        this.call = call;
        for (const receiver of call.peerConnection.getReceivers()) if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
        this.handler('film', stream);
      });
      call.answer();
    });
    // Stay reachable for reconnects, for example after the laptop sleeps.
    peer.on('disconnected', () => setTimeout(() => { if (this.peer === peer && !peer.destroyed) peer.reconnect(); }, 2000));
    await new Promise((resolve, reject) => {
      const fail = () => reject(new Error('Can’t reach the phone connection service. Check your internet, or allow this site in your ad or tracker blocker, then try again.'));
      const timer = setTimeout(fail, 15000);
      peer.on('open', () => { clearTimeout(timer); resolve(); });
      peer.on('error', error => { console.warn('Phone link:', error.type); fail(); });
    }).catch(error => { if (run === this.run) this.stop(); throw error; });
    if (run !== this.run) return null;
    const url = new URL('phone.html', location.href);
    url.search = '';
    url.hash = id;
    const code = qrcode(0, 'M');
    code.addData(url.href);
    code.make();
    return { url: url.href, qr: code.createDataURL(8, 16) };
  }

  accept(link) {
    const old = this.link;
    this.link = link;
    if (old?.open) { old.send('replaced'); setTimeout(() => old.close(), 500); }
    link.on('data', data => {
      if (this.link !== link || typeof data !== 'string' || data.length > 65536) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      this.handler('message', message);
    });
    link.on('close', () => { if (this.link === link) { this.link = null; this.handler('connected', false); } });
    this.handler('connected', true);
  }

  endFilm() { this.call?.close(); this.call = null; }

  /** True while the last picture is still on its way, so pictures never pile up on a slow network. */
  get busy() { return (this.link?.dataChannel?.bufferedAmount ?? 0) + (this.link?.bufferSize ?? 0) > 0; }
  send(data) { if (this.link?.open) this.link.send(data); }
  stop() {
    this.endFilm();
    this.run = this.link = null;
    const { peer } = this;
    this.peer = null;
    peer?.destroy();
  }
}
