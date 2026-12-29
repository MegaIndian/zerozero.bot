const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('workspaces', {
  command: (action, value) => ipcRenderer.send('workspace:command', action, value),
  onState: fn => ipcRenderer.on('workspace:state', (_event, state) => fn(state)),
});
