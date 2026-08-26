const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  getTemplates: () => ipcRenderer.invoke('get-templates'),
  pacsPick: () => ipcRenderer.invoke('pacs-pick'),
  pacsFetch: () => ipcRenderer.invoke('pacs-fetch'),
  pacsPush: (describe, diagnose) => ipcRenderer.invoke('pacs-push', describe, diagnose),
})
