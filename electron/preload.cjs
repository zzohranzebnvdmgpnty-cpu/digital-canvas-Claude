const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('phoneBridge', {
  start: () => ipcRenderer.invoke('phone:start'),
  stop: () => ipcRenderer.invoke('phone:stop'),
  send: data => ipcRenderer.send('phone:send', data),
  listen: handler => { ipcRenderer.on('phone:event', (_event, type, data) => handler(type, data)); },
});
