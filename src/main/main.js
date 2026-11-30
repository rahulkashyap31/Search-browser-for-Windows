'use strict';

const fs = require('fs');
const path = require('path');
const { app, ipcMain, nativeTheme, shell } = require('electron');
const { Store } = require('./store');
const { Shield } = require('./shield');
const { WindowManager } = require('./window-manager');

// Process-level crash guards
process.on('uncaughtException', (err) => {
  console.error('[Search] uncaughtException:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Search] unhandledRejection:', reason);
});

const customDataDir = process.env.SEARCH_USER_DATA;
if (customDataDir) {
  app.setPath('userData', customDataDir);
}

const isTestRun = Boolean(customDataDir || process.env.SEARCH_TEST_MODE === '1');
if (!isTestRun) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let manager = null;
let store = null;
let shield = null;

function extractStartupUrl(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv.slice(1)) {
    if (typeof arg === 'string' && /^(https?:\/\/|file:\/\/)/i.test(arg.trim())) {
      return arg.trim();
    }
  }
  return null;
}

function registerIpc() {
  ipcMain.handle('search:get-state', () => manager.getState());

  ipcMain.handle('search:win-minimize', () => {
    if (manager.win && !manager.win.isDestroyed()) manager.win.minimize();
  });

  ipcMain.handle('search:win-maximize', () => {
    if (!manager.win || manager.win.isDestroyed()) return;
    if (manager.win.isMaximized()) manager.win.unmaximize();
    else manager.win.maximize();
  });

  ipcMain.handle('search:win-close', () => {
    if (manager.win && !manager.win.isDestroyed()) manager.win.close();
  });

  ipcMain.handle('search:set-overlay-active', (_e, active) => {
    manager.setOverlayActive(active);
  });

  ipcMain.handle('search:new-tab', (_e, opts) => {
    const tab = manager.newTab(opts || {});
    return tab.id;
  });

  ipcMain.handle('search:select-tab', (_e, tabId) => manager.selectTab(tabId));
  ipcMain.handle('search:close-tab', (_e, tabId) => manager.closeTab(tabId));
  ipcMain.handle('search:reopen-tab', () => manager.reopenTab()?.id || null);
  ipcMain.handle('search:duplicate-tab', (_e, tabId) => manager.duplicateTab(tabId)?.id || null);
  ipcMain.handle('search:pin-tab', (_e, tabId, pinned) => manager.pinTab(tabId, pinned));

  ipcMain.handle('search:navigate', (_e, tabId, input) => manager.navigate(tabId, input));
  ipcMain.handle('search:go-back', (_e, tabId) => manager.goBack(tabId));
  ipcMain.handle('search:go-forward', (_e, tabId) => manager.goForward(tabId));
  ipcMain.handle('search:reload', (_e, tabId, hard) => manager.reload(tabId, hard));
  ipcMain.handle('search:stop', (_e, tabId) => manager.stop(tabId));
  ipcMain.handle('search:zoom', (_e, tabId, delta) => manager.zoom(tabId, delta));
  ipcMain.handle('search:open-devtools', (_e, tabId) => manager.openDevTools(tabId));

  ipcMain.handle('search:split-tab', (_e, tabId) => manager.splitTab(tabId));
  ipcMain.handle('search:unsplit', () => manager.unsplit());
  ipcMain.handle('search:set-split-ratio', (_e, ratio) => manager.setSplitRatio(ratio));

  ipcMain.handle('search:select-space', (_e, spaceId) => manager.selectSpace(spaceId));
  ipcMain.handle('search:create-space', (_e, payload) => manager.createSpace(payload || {}));
  ipcMain.handle('search:update-space', (_e, spaceId, patch) => manager.updateSpace(spaceId, patch || {}));
  ipcMain.handle('search:delete-space', (_e, spaceId) => manager.deleteSpace(spaceId));

  ipcMain.handle('search:toggle-reader', (_e, tabId) => manager.toggleReader(tabId));
  ipcMain.handle('search:start-veil', (_e, tabId) => manager.startVeilPicker(tabId));
  ipcMain.handle('search:remove-veil', (_e, host, selector) => manager.removeVeil(host, selector));
  ipcMain.handle('search:clear-veils', (_e, host) => manager.clearVeils(host));
  ipcMain.handle('search:pip-video', (_e, tabId) => manager.triggerPiP(tabId));

  ipcMain.handle('search:find', (_e, tabId, text, opts) => {
    manager.setFindActive(true);
    manager.findInPage(tabId, text, opts);
  });

  ipcMain.handle('search:stop-find', (_e, tabId) => {
    manager.setFindActive(false);
    manager.stopFind(tabId);
  });

  ipcMain.handle('search:shield-pause', (_e, host, paused) => {
    store.setShieldPaused(host, paused);
    const active = manager.getActiveTab();
    if (active) manager.reload(active.id, false);
    manager.schedulePushState();
  });

  ipcMain.handle('search:toggle-bookmark', (_e, tabId) => manager.toggleBookmark(tabId));
  ipcMain.handle('search:remove-bookmark', (_e, idOrUrl) => {
    store.removeBookmark(idOrUrl);
    manager.schedulePushState();
  });
  ipcMain.handle('search:clear-history', () => {
    store.clearHistory();
    manager.schedulePushState();
  });
  ipcMain.handle('search:remove-history-item', (_e, id) => {
    store.removeHistoryItem(id);
    manager.schedulePushState();
  });

  ipcMain.handle('search:open-download', (_e, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      return shell.openPath(filePath);
    }
    return '';
  });

  ipcMain.handle('search:show-download', (_e, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('search:clear-downloads', () => {
    store.clearDownloads();
    manager.schedulePushState();
  });

  ipcMain.handle('search:update-prefs', (_e, patch) => {
    store.updatePrefs(patch || {});
    manager.applyThemeSetting();
    manager.layoutViews();
    manager.schedulePushState();
    return store.prefs;
  });

  ipcMain.handle('search:set-sidebar-width', (_e, width) => {
    const clamped = Math.max(180, Math.min(360, Number(width) || 236));
    store.updatePrefs({ sidebarWidth: clamped });
    manager.layoutViews();
  });

  ipcMain.handle('search:get-suggestions', (_e, query) => manager.getSuggestions(query));

  // Page-preload IPC events
  ipcMain.on('search:veil-picked', (event, payload) => {
    manager.handleVeilPicked(event.sender.id, payload);
  });

  ipcMain.on('search:veil-cancelled', () => {
    manager.veilPickingTabId = null;
    manager.schedulePushState();
  });

  ipcMain.on('search:reader-state', (event, data) => {
    const tabId = manager.tabByWcId.get(event.sender.id);
    const tab = tabId ? manager.findTab(tabId) : null;
    if (tab) {
      tab.readerActive = Boolean(data?.active);
      manager.schedulePushState();
    }
  });
}

app.on('second-instance', (_event, argv) => {
  if (!manager || !manager.win || manager.win.isDestroyed()) return;
  if (manager.win.isMinimized()) manager.win.restore();
  manager.win.focus();
  const url = extractStartupUrl(argv);
  if (url) {
    manager.newTab({ url, foreground: true });
  }
});

app.whenReady().then(() => {
  const userDataDir = app.getPath('userData');
  store = new Store(userDataDir);
  shield = new Shield(store);

  const icoCandidate = path.join(__dirname, '..', '..', 'build', 'icon.ico');
  const pngCandidate = path.join(__dirname, '..', '..', 'build', 'icon.png');
  const iconPath = fs.existsSync(icoCandidate)
    ? icoCandidate
    : (fs.existsSync(pngCandidate) ? pngCandidate : null);

  manager = new WindowManager({ store, shield, iconPath });
  registerIpc();
  manager.createMainWindow();

  const startupUrl = extractStartupUrl(process.argv);
  if (startupUrl) {
    manager.newTab({ url: startupUrl, foreground: true });
  }

  nativeTheme.on('updated', () => {
    manager.applyThemeSetting();
    manager.schedulePushState();
  });
});

app.on('window-all-closed', () => {
  if (manager) manager.persistSession();
  app.quit();
});
