const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Chromium'un sayfa yakınlaştırmasını kilitle; Kalem & Defter kendi A4 kağıt zoom'unu yönetir.
webFrame.setVisualZoomLevelLimits(1, 1);

contextBridge.exposeInMainWorld('desktopApi', {
  isDesktop: true,
  request: (url, opts = {}) =>
    ipcRenderer.invoke('api:request', {
      method: opts.method || 'GET',
      url,
      body: opts.body,
    }),
  exportFile: (kind, params = {}) =>
    ipcRenderer.invoke('api:export', { kind, ...params }),
  exportPdf: (suggestedName) =>
    ipcRenderer.invoke('app:export-pdf', { suggestedName }),
  print: () => ipcRenderer.invoke('app:print'),
  pickVaultFolder: (defaultPath) =>
    ipcRenderer.invoke('dialog:pick-vault-folder', { defaultPath }),
  onFlushBeforeClose: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('app:flush-before-close', () => cb());
  },
  notifyFlushed: () => ipcRenderer.send('app:flush-done'),
});
