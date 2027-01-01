const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session } = require('electron');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { PhoneServer } = require('./phone-server.cjs');

// Serve the app from its own origin: secure enough for the camera, closed to everything else.
const ORIGIN = 'app://canvas';
const ROOT = path.join(__dirname, '..', 'app');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
};
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

async function serve(request) {
  const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(request.url).pathname)));
  if (!file.startsWith(ROOT + path.sep)) return new Response(null, { status: 403 });
  try {
    return new Response(await readFile(file), { headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' } });
  } catch { return new Response(null, { status: 404 }); }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1320, height: 860, minWidth: 860, minHeight: 620, backgroundColor: '#F1F1F4', title: 'Digital Canvas',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  // The page objects to closing only while there is unexported ink.
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question', title: 'Digital Canvas', message: 'Close without exporting?',
      detail: 'This drawing has not been exported as a PNG and will be lost.',
      buttons: ['Close anyway', 'Keep drawing'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (choice === 0) event.preventDefault();
  });
  window.loadURL(`${ORIGIN}/index.html`);
  return window;
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle('app', serve);
    // Camera only. Never the microphone, location or anything else.
    session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) =>
      done(permission === 'media' && !details.mediaTypes?.includes('audio') && contents.getURL().startsWith(ORIGIN + '/')));
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
      permission === 'media' && details.mediaType !== 'audio' && origin.startsWith(ORIGIN));
    const window = createWindow();
    const phone = new PhoneServer((type, data) => { if (!window.isDestroyed()) window.webContents.send('phone:event', type, data); });
    ipcMain.handle('phone:start', () => phone.start());
    ipcMain.handle('phone:stop', () => phone.stop());
    ipcMain.on('phone:send', (_event, data) => phone.send(data));
  });
  app.on('window-all-closed', () => app.quit());
}
