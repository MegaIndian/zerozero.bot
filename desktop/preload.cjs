// Lets the chat screen's Update button reach the desktop app directly. Needed
// when the window shows a bot that was already running (e.g. `npm start`),
// because that server can't see the app's updater. See public/update.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zzbDesktopUpdate', {
  status: () => ipcRenderer.invoke('zzb-update', 'status'),
  check: () => ipcRenderer.invoke('zzb-update', 'check'),
  install: () => ipcRenderer.invoke('zzb-update', 'install'),
  channel: (channel) => ipcRenderer.invoke('zzb-update', 'channel', channel),
});
