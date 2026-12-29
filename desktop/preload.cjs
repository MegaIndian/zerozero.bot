// Lets the chat screen's Update button reach the desktop app directly. Needed
// when the window shows a bot that was already running (e.g. `npm start`),
// because that server can't see the app's updater. See public/update.js.
const { contextBridge, ipcRenderer } = require('electron');

if (process.argv.includes('--zzb-workspaces')) {
  window.addEventListener('DOMContentLoaded', async () => {
    if (!await ipcRenderer.invoke('workspace:available')) return;
    const button = document.createElement('button');
    button.id = 'open-workspaces';
    button.className = 'primary';
    button.textContent = 'Get Ready to Stream';
    button.title = 'Open Stream Workspaces';
    button.addEventListener('click', event => {
      if (event.isTrusted) ipcRenderer.send('workspace:open');
    });
    document.querySelector('#sidebar .pf-switch')?.after(button);
  });
}

contextBridge.exposeInMainWorld('zzbDesktopUpdate', {
  status: () => ipcRenderer.invoke('zzb-update', 'status'),
  check: () => ipcRenderer.invoke('zzb-update', 'check'),
  install: () => ipcRenderer.invoke('zzb-update', 'install'),
  channel: (channel) => ipcRenderer.invoke('zzb-update', 'channel', channel),
});

// The little the chat screen may ask of the desktop app about pop-outs (public/popout.js).
// Sandboxed: only these calls reach the app, nothing else from Node or Electron.
contextBridge.exposeInMainWorld('zzbDesktop', {
  metrics: () => ipcRenderer.invoke('desk:metrics'),
  sampleGpu: () => ipcRenderer.invoke('desk:gpu'),
  setVoiceActive: (active) => ipcRenderer.send('voice:active', Boolean(active)),
  // Close a pop-out window (the main window's Bring back).
  closePopout: (panel) => ipcRenderer.send('popout:close', String(panel)),
  // This pop-out window's "Always on top".
  getAlwaysOnTop: () => ipcRenderer.invoke('popout:get-on-top'),
  setAlwaysOnTop: (on) => ipcRenderer.send('popout:set-on-top', Boolean(on)),
  // Game overlay (Chat pop-out): see-through and click-through, over a game.
  getOverlay: () => ipcRenderer.invoke('popout:get-overlay'),
  setOverlay: (on) => ipcRenderer.send('popout:set-overlay', Boolean(on)),
  setOverlayOpacity: (pct) => ipcRenderer.send('popout:set-opacity', Number(pct)),
  // Where the overlay's own control is; the app lets the mouse reach it while it's over it,
  // and says so (onOverlayHover), so the page can open it.
  setControlRect: (r) => ipcRenderer.send('popout:control-rect', { x: +r.x, y: +r.y, width: +r.width, height: +r.height }),
  onOverlayHover: (fn) => ipcRenderer.on('popout:hover', (_event, over) => fn(Boolean(over))),
  // The global key that turns Game overlay on and off (Channels).
  getOverlayHotkey: () => ipcRenderer.invoke('overlay:get-hotkey'),
  setOverlayHotkey: (combo) => ipcRenderer.invoke('overlay:set-hotkey', String(combo)),
});
