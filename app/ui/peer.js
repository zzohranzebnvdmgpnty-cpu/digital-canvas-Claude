// Website only. PeerJS's public service introduces the two devices; drawing then
// travels over an encrypted WebRTC connection between them.
const OPTIONS = {};
let library = null;

/** Loads PeerJS on first use, so nothing is contacted until phone drawing is switched on. */
export async function openPeer(id) {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../vendor/peerjs.min.js', import.meta.url).href;
    script.onload = resolve;
    script.onerror = () => { library = null; reject(new Error('The phone connection code could not be loaded.')); };
    document.head.append(script);
  });
  await library;
  return id ? new window.Peer(id, OPTIONS) : new window.Peer(OPTIONS);
}

/** The phone's side, shaped like a WebSocket so the phone page can use either. */
export class PeerSocket {
  readyState = 0;
  constructor(id) {
    this.timer = setTimeout(() => this.close(), 20000);
    openPeer().then(peer => {
      this.peer = peer;
      if (this.readyState === 3) { peer.destroy(); return; }
      peer.on('open', () => {
        const link = this.link = peer.connect(id, { reliable: true });
        link.on('open', () => { clearTimeout(this.timer); this.readyState = 1; this.onopen?.(); });
        link.on('data', data => data === 'replaced' ? this.close(4000) : this.onmessage?.({ data }));
        link.on('close', () => this.close());
        link.on('error', () => this.close());
      });
      // Losing the introduction service does not matter once the devices are connected.
      peer.on('error', () => { if (this.readyState !== 1) this.close(); });
    }, () => this.close());
    addEventListener('pagehide', () => this.close(), { once: true });
  }
  /** Streams the phone's camera to the laptop. Returns a function that ends it. */
  film(stream) {
    const call = this.peer.call(this.link.peer, stream), pc = call.peerConnection;
    // Keep the picture sharp: a blurry pen tip is worse than a few skipped frames.
    const sharpen = () => {
      if (pc.connectionState !== 'connected') return;
      for (const sender of pc.getSenders()) {
        const settings = sender.getParameters();
        settings.degradationPreference = 'maintain-resolution';
        for (const encoding of settings.encodings ?? []) encoding.maxBitrate = 8e6;
        sender.setParameters(settings).catch(() => {});
      }
    };
    pc.addEventListener('connectionstatechange', sharpen);
    sharpen();
    return () => call.close();
  }
  send(data) { this.link?.send(data); }
  close(code = 1006) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer);
    this.peer?.destroy();
    this.onclose?.({ code });
  }
}
