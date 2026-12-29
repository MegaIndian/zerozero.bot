const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('moonshine', (action, block) => ipcRenderer.invoke('moonshine', action, block));
contextBridge.exposeInMainWorld('zzbStreamListener', true);
contextBridge.exposeInMainWorld('onStreamPermission', callback => {
  ipcRenderer.on('permission', (_, settings) => callback(settings));
});
