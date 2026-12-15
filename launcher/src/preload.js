'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('omnicraft', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  packInfo: () => ipcRenderer.invoke('pack:info'),
  play: () => ipcRenderer.invoke('play'),
  playPrism: () => ipcRenderer.invoke('play:prism'),
  openFolder: () => ipcRenderer.invoke('folder:open'),
  openExternal: (u) => ipcRenderer.invoke('open:external', u),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, ...a) => fn(...a)),
});
