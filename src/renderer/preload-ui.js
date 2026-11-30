'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('searchAPI', {
  getState: () => ipcRenderer.invoke('search:get-state'),
  onState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('search:state', handler);
    return () => ipcRenderer.removeListener('search:state', handler);
  },
  onCommand: (cb) => {
    const handler = (_e, cmd) => cb(cmd);
    ipcRenderer.on('search:ui-command', handler);
    return () => ipcRenderer.removeListener('search:ui-command', handler);
  },

  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('search:win-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('search:win-maximize'),
  closeWindow: () => ipcRenderer.invoke('search:win-close'),
  setOverlayActive: (active) => ipcRenderer.invoke('search:set-overlay-active', active),

  // Tabs & Navigation
  newTab: (opts) => ipcRenderer.invoke('search:new-tab', opts),
  selectTab: (tabId) => ipcRenderer.invoke('search:select-tab', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('search:close-tab', tabId),
  reopenTab: () => ipcRenderer.invoke('search:reopen-tab'),
  duplicateTab: (tabId) => ipcRenderer.invoke('search:duplicate-tab', tabId),
  pinTab: (tabId, pinned) => ipcRenderer.invoke('search:pin-tab', tabId, pinned),
  navigate: (tabId, input) => ipcRenderer.invoke('search:navigate', tabId, input),
  goBack: (tabId) => ipcRenderer.invoke('search:go-back', tabId),
  goForward: (tabId) => ipcRenderer.invoke('search:go-forward', tabId),
  reload: (tabId, hard) => ipcRenderer.invoke('search:reload', tabId, hard),
  stop: (tabId) => ipcRenderer.invoke('search:stop', tabId),
  zoom: (tabId, delta) => ipcRenderer.invoke('search:zoom', tabId, delta),
  openDevTools: (tabId) => ipcRenderer.invoke('search:open-devtools', tabId),

  // Split View
  splitTab: (tabId) => ipcRenderer.invoke('search:split-tab', tabId),
  unsplit: () => ipcRenderer.invoke('search:unsplit'),
  setSplitRatio: (ratio) => ipcRenderer.invoke('search:set-split-ratio', ratio),

  // Spaces
  selectSpace: (spaceId) => ipcRenderer.invoke('search:select-space', spaceId),
  createSpace: (payload) => ipcRenderer.invoke('search:create-space', payload),
  updateSpace: (spaceId, patch) => ipcRenderer.invoke('search:update-space', spaceId, patch),
  deleteSpace: (spaceId) => ipcRenderer.invoke('search:delete-space', spaceId),

  // Features
  toggleReader: (tabId) => ipcRenderer.invoke('search:toggle-reader', tabId),
  startVeilPicker: (tabId) => ipcRenderer.invoke('search:start-veil', tabId),
  removeVeil: (host, selector) => ipcRenderer.invoke('search:remove-veil', host, selector),
  clearVeils: (host) => ipcRenderer.invoke('search:clear-veils', host),
  triggerPiP: (tabId) => ipcRenderer.invoke('search:pip-video', tabId),
  findInPage: (tabId, text, opts) => ipcRenderer.invoke('search:find', tabId, text, opts),
  stopFind: (tabId) => ipcRenderer.invoke('search:stop-find', tabId),

  // Shield (Ad Blocker)
  setShieldPaused: (host, paused) => ipcRenderer.invoke('search:shield-pause', host, paused),

  // Bookmarks, History, Downloads
  toggleBookmark: (tabId) => ipcRenderer.invoke('search:toggle-bookmark', tabId),
  removeBookmark: (idOrUrl) => ipcRenderer.invoke('search:remove-bookmark', idOrUrl),
  clearHistory: () => ipcRenderer.invoke('search:clear-history'),
  removeHistoryItem: (id) => ipcRenderer.invoke('search:remove-history-item', id),
  openDownloadFile: (filePath) => ipcRenderer.invoke('search:open-download', filePath),
  showDownloadInFolder: (filePath) => ipcRenderer.invoke('search:show-download', filePath),
  clearDownloads: () => ipcRenderer.invoke('search:clear-downloads'),

  // Prefs
  updatePrefs: (patch) => ipcRenderer.invoke('search:update-prefs', patch),
  setSidebarWidth: (width) => ipcRenderer.invoke('search:set-sidebar-width', width),
  getSuggestions: (query) => ipcRenderer.invoke('search:get-suggestions', query)
});
