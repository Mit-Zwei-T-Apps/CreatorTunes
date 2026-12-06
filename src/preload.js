const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  state: () => ipcRenderer.invoke('state'),
  rescan: () => ipcRenderer.invoke('rescan'),
  updateTrack: (id, patch) => ipcRenderer.invoke('update-track', id, patch),
  removeTrack: (id) => ipcRenderer.invoke('remove-track', id),
  playlist: (action, payload) => ipcRenderer.invoke('playlist', action, payload),
  wishlist: (action, payload) => ipcRenderer.invoke('wishlist', action, payload),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  refreshCatalog: () => ipcRenderer.invoke('refresh-catalog'),
  suggestSong: (s) => ipcRenderer.invoke('suggest-song', s),
  openAudioLibrary: () => ipcRenderer.invoke('open-audio-library'),
  openExternal: (u) => ipcRenderer.invoke('open-external', u),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  onLibraryChanged: (cb) => ipcRenderer.on('library-changed', (_e, n) => cb(n))
});
