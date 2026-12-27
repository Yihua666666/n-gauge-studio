'use strict';

/**
 * N轨绘 · preload
 * 只暴露白名单内的桌面能力；页面保持纯前端，可直接在浏览器中运行。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('NGDesktop', {
  getInfo: () => ipcRenderer.invoke('app:info'),
  openUserData: () => ipcRenderer.invoke('app:open-user-data'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  loadAutosave: () => ipcRenderer.invoke('autosave:load'),
  saveAutosave: (content) => ipcRenderer.invoke('autosave:save', content),
  saveLayout: (opts) => ipcRenderer.invoke('layout:save', opts),
  openLayout: () => ipcRenderer.invoke('layout:open'),
  saveData: (opts) => ipcRenderer.invoke('file:save-data', opts),
  saveText: (opts) => ipcRenderer.invoke('file:save-text', opts),
  exportPdf: (opts) => ipcRenderer.invoke('pdf:export', opts),
});
