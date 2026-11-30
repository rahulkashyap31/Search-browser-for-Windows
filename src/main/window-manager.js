'use strict';

const path = require('path');
const crypto = require('crypto');
const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  shell,
  nativeTheme,
  Menu
} = require('electron');
const { resolveInput, normalizeHost, formatDisplayHost } = require('./engine');

const CARD_GAP = 8;
const TOP_BAR_HEIGHT = 44;
const BOOKMARKS_BAR_HEIGHT = 30;
const FIND_BAR_HEIGHT = 40;
const TITLEBAR_HEIGHT = 36;

class WindowManager {
  constructor({ store, shield, iconPath }) {
    this.store = store;
    this.shield = shield;
    this.iconPath = iconPath;
    this.win = null;
    this.views = new Map(); // tabId -> WebContentsView
    this.tabByWcId = new Map(); // webContentsId -> tabId
    this.overlayActive = false;
    this.findActive = false;
    this.veilPickingTabId = null;
    this.pushTimer = null;
    this.hookedSessions = new WeakSet();

    // In-memory runtime tab state layered over store.session
    this.tabsBySpace = new Map(); // spaceId -> Tab[]
    this.pins = []; // Tab[] (shared across spaces like Search)
    this.activeTabBySpace = new Map(); // spaceId -> tabId
    this.splitsBySpace = new Map(); // spaceId -> { leftId, rightId, focusedId, ratio }
    this.ghosts = []; // closed tabs stack for Ctrl+Shift+T

    this.loadFromSession();
  }

  loadFromSession() {
    const sess = this.store.session;
    this.activeSpaceId = sess.activeSpaceId || this.store.spaces[0].id;
    if (!this.store.spaces.some((s) => s.id === this.activeSpaceId)) {
      this.activeSpaceId = this.store.spaces[0].id;
    }

    this.pins = Array.isArray(sess.pins)
      ? sess.pins.map((t) => this.hydrateTabMeta(t, true))
      : [];

    for (const space of this.store.spaces) {
      const saved = sess.bySpace[space.id];
      const tabs = saved && Array.isArray(saved.tabs)
        ? saved.tabs.map((t) => this.hydrateTabMeta(t, false))
        : [];
      this.tabsBySpace.set(space.id, tabs);

      if (saved && saved.activeTabId) {
        this.activeTabBySpace.set(space.id, saved.activeTabId);
      } else if (tabs.length > 0) {
        this.activeTabBySpace.set(space.id, tabs[0].id);
      } else if (this.pins.length > 0) {
        this.activeTabBySpace.set(space.id, this.pins[0].id);
      }

      if (saved && saved.split && saved.split.leftId && saved.split.rightId) {
        this.splitsBySpace.set(space.id, {
          leftId: saved.split.leftId,
          rightId: saved.split.rightId,
          focusedId: saved.split.focusedId || saved.split.leftId,
          ratio: typeof saved.split.ratio === 'number' ? saved.split.ratio : 0.5
        });
      }
    }

    if (!this.store.prefs.restoreSession) {
      for (const space of this.store.spaces) {
        this.tabsBySpace.set(space.id, []);
        this.splitsBySpace.delete(space.id);
        this.activeTabBySpace.delete(space.id);
      }
    }

    this.ghosts = Array.isArray(sess.ghosts) ? sess.ghosts.slice(0, 30) : [];

    // Ensure the active space always starts with at least one tab
    const initialTabs = this.tabsBySpace.get(this.activeSpaceId) || [];
    if (initialTabs.length === 0 && this.pins.length === 0) {
      const starter = this.createTabRecord({
        url: '',
        title: 'New Tab',
        spaceId: this.activeSpaceId,
        pinned: false,
        privateTab: false
      });
      initialTabs.push(starter);
      this.tabsBySpace.set(this.activeSpaceId, initialTabs);
      this.activeTabBySpace.set(this.activeSpaceId, starter.id);
    }
  }

  hydrateTabMeta(raw, pinned) {
    return {
      id: raw.id || crypto.randomUUID(),
      url: raw.url || '',
      title: raw.title || (raw.url ? formatDisplayHost(raw.url) : 'New Tab'),
      favicon: raw.favicon || '',
      pinned: Boolean(pinned),
      privateTab: false,
      spaceId: raw.spaceId || this.activeSpaceId,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      readerActive: false,
      crashed: false,
      crashReason: '',
      zoomFactor: 1,
      blockedCount: 0,
      awake: false
    };
  }

  createTabRecord({ url = '', title = 'New Tab', spaceId, pinned = false, privateTab = false }) {
    return {
      id: crypto.randomUUID(),
      url,
      title: title || (url ? formatDisplayHost(url) : 'New Tab'),
      favicon: '',
      pinned,
      privateTab,
      spaceId: spaceId || this.activeSpaceId,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      readerActive: false,
      crashed: false,
      crashReason: '',
      zoomFactor: 1,
      blockedCount: 0,
      awake: false
    };
  }

  persistSession() {
    const bySpace = {};
    for (const space of this.store.spaces) {
      const tabs = (this.tabsBySpace.get(space.id) || [])
        .filter((t) => !t.privateTab)
        .map((t) => ({
          id: t.id,
          url: t.url,
          title: t.title,
          favicon: t.favicon,
          spaceId: space.id
        }));
      const activeId = this.activeTabBySpace.get(space.id);
      const activeNonPrivate = tabs.some((t) => t.id === activeId) ? activeId : (tabs[0]?.id || null);
      const split = this.splitsBySpace.get(space.id) || null;
      const validSplit = split && tabs.some((t) => t.id === split.leftId) && tabs.some((t) => t.id === split.rightId)
        ? split
        : null;
      bySpace[space.id] = {
        tabs,
        activeTabId: activeNonPrivate,
        split: validSplit
      };
    }

    const pins = this.pins.map((t) => ({
      id: t.id,
      url: t.url,
      title: t.title,
      favicon: t.favicon
    }));

    this.store.saveSession({
      activeSpaceId: this.activeSpaceId,
      bySpace,
      pins,
      ghosts: this.ghosts.slice(0, 30)
    });
  }

  partitionForTab(tab) {
    if (tab.privateTab) {
      return `private-${tab.id}`;
    }
    const space = this.store.spaces.find((s) => s.id === (tab.spaceId || this.activeSpaceId));
    if (!space || space.sharesSignIns !== false) {
      return 'persist:search-default';
    }
    return `persist:search-space-${space.id}`;
  }

  sessionForTab(tab) {
    const part = this.partitionForTab(tab);
    const ses = session.fromPartition(part);
    this.shield.attachSession(ses);
    this.hookDownloads(ses);
    return ses;
  }

  hookDownloads(ses) {
    if (!ses || this.hookedSessions.has(ses)) return;
    this.hookedSessions.add(ses);
    ses.on('will-download', (_event, item) => {
      try {
        const filename = item.getFilename() || 'download';
        const dir = this.store.prefs.downloadsDir && this.store.prefs.downloadsDir.trim()
          ? this.store.prefs.downloadsDir.trim()
          : app.getPath('downloads');
        const savePath = path.join(dir, filename);
        item.setSavePath(savePath);

        const id = crypto.randomUUID();
        this.store.upsertDownload({
          id,
          filename,
          url: item.getURL(),
          savePath,
          totalBytes: item.getTotalBytes(),
          receivedBytes: 0,
          state: 'progressing',
          startedAt: new Date().toISOString()
        });
        this.schedulePushState();

        item.on('updated', (_e, state) => {
          this.store.upsertDownload({
            id,
            savePath: item.getSavePath() || savePath,
            totalBytes: item.getTotalBytes(),
            receivedBytes: item.getReceivedBytes(),
            state: state === 'interrupted' ? 'interrupted' : 'progressing'
          });
          this.schedulePushState();
        });

        item.once('done', (_e, state) => {
          this.store.upsertDownload({
            id,
            savePath: item.getSavePath() || savePath,
            totalBytes: item.getTotalBytes(),
            receivedBytes: item.getReceivedBytes(),
            state: state === 'completed' ? 'completed' : state
          });
          this.schedulePushState();
        });
      } catch {
        // Never crash on download metadata edge cases
      }
    });
  }

  createMainWindow() {
    this.applyThemeSetting();

    this.win = new BrowserWindow({
      width: 1240,
      height: 820,
      minWidth: 680,
      minHeight: 460,
      frame: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1c' : '#ffffff',
      icon: this.iconPath || undefined,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '..', 'renderer', 'preload-ui.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    this.win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

    this.win.once('ready-to-show', () => {
      if (this.win && !this.win.isDestroyed()) {
        this.win.show();
        this.ensureActiveTabLoaded();
        this.layoutViews();
        this.pushState();
      }
    });

    this.win.on('resize', () => this.layoutViews());
    this.win.on('maximize', () => {
      this.layoutViews();
      this.schedulePushState();
    });
    this.win.on('unmaximize', () => {
      this.layoutViews();
      this.schedulePushState();
    });

    this.win.on('closed', () => {
      this.destroyAllViews();
      this.win = null;
    });

    // Global window-level shortcuts when focus is in chrome UI
    this.win.webContents.on('before-input-event', (event, input) => {
      this.handleShortcutEvent(event, input);
    });

    return this.win;
  }

  applyThemeSetting() {
    const theme = this.store.prefs.theme || 'system';
    nativeTheme.themeSource = theme === 'light' || theme === 'dark' ? theme : 'system';
    if (this.win && !this.win.isDestroyed()) {
      this.win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1c1c1c' : '#ffffff');
    }
  }

  findTab(tabId) {
    if (!tabId) return null;
    const pin = this.pins.find((t) => t.id === tabId);
    if (pin) return pin;
    for (const tabs of this.tabsBySpace.values()) {
      const found = tabs.find((t) => t.id === tabId);
      if (found) return found;
    }
    return null;
  }

  getActiveTabId(spaceId = this.activeSpaceId) {
    return this.activeTabBySpace.get(spaceId) || null;
  }

  getActiveTab(spaceId = this.activeSpaceId) {
    const id = this.getActiveTabId(spaceId);
    return id ? this.findTab(id) : null;
  }

  ensureViewForTab(tab) {
    if (!tab || !tab.url || tab.url.startsWith('search://')) return null;
    if (this.views.has(tab.id)) return this.views.get(tab.id);

    const ses = this.sessionForTab(tab);
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'preload-page.js'),
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        plugins: false,
        spellcheck: true
      }
    });

    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1c1c1c' : '#ffffff');
    const wc = view.webContents;
    this.views.set(tab.id, view);
    this.tabByWcId.set(wc.id, tab.id);
    tab.awake = true;
    tab.crashed = false;
    tab.crashReason = '';

    // Attach keyboard shortcuts so Ctrl+L, Ctrl+T, etc. always work even when page has focus!
    wc.on('before-input-event', (event, input) => {
      this.handleShortcutEvent(event, input);
    });

    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      if (!url || !/^https?:|^file:|^about:/i.test(url)) {
        return { action: 'deny' };
      }
      // Small explicit popup windows (e.g. OAuth login) get a managed popup window sharing session
      if (disposition === 'new-window' && features && /width=\d+|height=\d+/i.test(features)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 660,
            autoHideMenuBar: true,
            icon: this.iconPath || undefined,
            webPreferences: {
              session: ses,
              contextIsolation: true,
              nodeIntegration: false
            }
          }
        };
      }
      const inBackground = disposition === 'background-tab';
      this.newTab({ url, foreground: !inBackground, spaceId: tab.spaceId });
      return { action: 'deny' };
    });

    wc.on('did-start-loading', () => {
      tab.loading = true;
      tab.crashed = false;
      tab.readerActive = false;
      this.shield.resetCount(wc.id);
      tab.blockedCount = 0;
      this.schedulePushState();
    });

    wc.on('did-stop-loading', () => {
      tab.loading = false;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      tab.blockedCount = this.shield.getBlockedCount(wc.id);
      this.schedulePushState();
    });

    wc.on('did-navigate', (_e, navUrl) => {
      tab.url = navUrl;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this.shield.setPageHost(wc.id, navUrl);
      this.injectSiteStyles(tab, view);
      if (!tab.privateTab) {
        this.store.recordVisit({ url: navUrl, title: tab.title });
      }
      this.persistSession();
      this.schedulePushState();
    });

    wc.on('did-navigate-in-page', (_e, navUrl, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = navUrl;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this.shield.setPageHost(wc.id, navUrl);
      if (!tab.privateTab) {
        this.store.recordVisit({ url: navUrl, title: tab.title });
      }
      this.persistSession();
      this.schedulePushState();
    });

    wc.on('dom-ready', () => {
      this.injectSiteStyles(tab, view);
      tab.blockedCount = this.shield.getBlockedCount(wc.id);
      this.schedulePushState();
    });

    wc.on('page-title-updated', (_e, title) => {
      if (title) {
        tab.title = title;
        if (!tab.privateTab && tab.url) {
          this.store.recordVisit({ url: tab.url, title });
        }
        this.persistSession();
        this.schedulePushState();
      }
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (Array.isArray(favicons) && favicons.length > 0) {
        tab.favicon = favicons[0];
        this.persistSession();
        this.schedulePushState();
      }
    });

    wc.on('found-in-page', (_e, result) => {
      if (this.win && !this.win.isDestroyed()) {
        this.win.webContents.send('search:ui-command', {
          type: 'find-result',
          activeMatchOrdinal: result.activeMatchOrdinal,
          matches: result.matches
        });
      }
    });

    wc.on('context-menu', (_e, params) => {
      this.showPageContextMenu(tab, wc, params);
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // -3 is ERR_ABORTED
      tab.loading = false;
      tab.crashed = true;
      tab.crashReason = `${errorDescription} (${errorCode})${validatedURL ? ` — ${validatedURL}` : ''}`;
      this.layoutViews();
      this.schedulePushState();
    });

    wc.on('render-process-gone', (_e, details) => {
      tab.loading = false;
      tab.crashed = true;
      tab.crashReason = `Page process stopped (${details?.reason || 'unknown'})`;
      this.layoutViews();
      this.schedulePushState();
    });

    if (this.win && !this.win.isDestroyed()) {
      this.win.contentView.addChildView(view);
      view.setVisible(false);
    }

    this.shield.setPageHost(wc.id, tab.url);
    wc.loadURL(tab.url).catch((err) => {
      tab.crashed = true;
      tab.crashReason = err?.message || 'Failed to load URL';
      this.layoutViews();
      this.schedulePushState();
    });

    return view;
  }

  injectSiteStyles(tab, view) {
    if (!view || view.webContents.isDestroyed()) return;
    const host = normalizeHost(tab.url);
    if (!host) return;
    const shieldCss = this.shield.cosmeticCssForHost(host);
    if (shieldCss) {
      view.webContents.insertCSS(shieldCss).catch(() => {});
    }
    const veils = this.store.getVeils(host);
    if (veils.length > 0) {
      const veilCss = veils.map((v) => `${v.selector}{display:none !important;}`).join('\n');
      view.webContents.insertCSS(veilCss).catch(() => {});
    }
  }

  showPageContextMenu(tab, wc, params) {
    if (!this.win || this.win.isDestroyed()) return;
    const template = [];
    if (params.linkURL) {
      template.push(
        { label: 'Open Link in New Tab', click: () => this.newTab({ url: params.linkURL, foreground: true }) },
        { label: 'Open Link in Background Tab', click: () => this.newTab({ url: params.linkURL, foreground: false }) },
        { label: 'Open Link in Private Tab', click: () => this.newTab({ url: params.linkURL, foreground: true, privateTab: true }) },
        { type: 'separator' }
      );
    }
    template.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Reading Mode', click: () => this.toggleReader(tab.id) },
      { label: 'Hide Element…', click: () => this.startVeilPicker(tab.id) },
      { label: 'Floating Video (PiP)', click: () => this.triggerPiP(tab.id) },
      { type: 'separator' },
      { label: 'Inspect Element', click: () => wc.inspectElement(params.x, params.y) }
    );
    Menu.buildFromTemplate(template).popup({ window: this.win });
  }

  ensureActiveTabLoaded() {
    const active = this.getActiveTab();
    if (active && active.url && !active.url.startsWith('search://') && !active.crashed) {
      this.ensureViewForTab(active);
    }
    const split = this.splitsBySpace.get(this.activeSpaceId);
    if (this.store.prefs.splitViewEnabled && split) {
      const left = this.findTab(split.leftId);
      const right = this.findTab(split.rightId);
      if (left && left.url && !left.url.startsWith('search://') && !left.crashed) this.ensureViewForTab(left);
      if (right && right.url && !right.url.startsWith('search://') && !right.crashed) this.ensureViewForTab(right);
    }
  }

  layoutViews() {
    if (!this.win || this.win.isDestroyed()) return;
    const [winW, winH] = this.win.getContentSize();
    const prefs = this.store.prefs;
    const active = this.getActiveTab();
    const split = prefs.splitViewEnabled ? this.splitsBySpace.get(this.activeSpaceId) : null;

    // Hide all existing views first, then display only active (or split pair) when overlay is closed
    for (const view of this.views.values()) {
      view.setVisible(false);
    }

    if (this.overlayActive) return;

    const topChrome = TITLEBAR_HEIGHT +
      (prefs.tabBarPosition === 'top' ? TOP_BAR_HEIGHT : 0) +
      (prefs.showBookmarksBar ? BOOKMARKS_BAR_HEIGHT : 0) +
      (this.findActive ? FIND_BAR_HEIGHT : 0);

    const leftChrome = prefs.tabBarPosition === 'left' && !prefs.sidebarCollapsed
      ? Math.max(180, Math.min(360, Number(prefs.sidebarWidth) || 236))
      : 0;

    const gap = prefs.cardFrame ? CARD_GAP : 0;
    const areaX = leftChrome + (leftChrome > 0 ? 0 : gap);
    const areaY = topChrome;
    const areaW = Math.max(0, winW - areaX - gap);
    const areaH = Math.max(0, winH - areaY - gap);

    if (split && (active?.id === split.leftId || active?.id === split.rightId)) {
      const leftTab = this.findTab(split.leftId);
      const rightTab = this.findTab(split.rightId);
      const ratio = Math.max(0.25, Math.min(0.75, split.ratio || 0.5));
      const dividerW = 8;
      const leftW = Math.max(120, Math.floor((areaW - dividerW) * ratio));
      const rightW = Math.max(120, areaW - dividerW - leftW);

      if (leftTab && leftTab.url && !leftTab.url.startsWith('search://') && !leftTab.crashed) {
        const lv = this.ensureViewForTab(leftTab);
        if (lv) {
          lv.setBounds({ x: areaX, y: areaY, width: leftW, height: areaH });
          lv.setVisible(true);
        }
      }
      if (rightTab && rightTab.url && !rightTab.url.startsWith('search://') && !rightTab.crashed) {
        const rv = this.ensureViewForTab(rightTab);
        if (rv) {
          rv.setBounds({ x: areaX + leftW + dividerW, y: areaY, width: rightW, height: areaH });
          rv.setVisible(true);
        }
      }
      return;
    }

    if (active && active.url && !active.url.startsWith('search://') && !active.crashed) {
      const v = this.ensureViewForTab(active);
      if (v) {
        v.setBounds({ x: areaX, y: areaY, width: areaW, height: areaH });
        v.setVisible(true);
      }
    }
  }

  destroyViewForTab(tabId) {
    const view = this.views.get(tabId);
    if (!view) return;
    this.views.delete(tabId);
    try {
      if (this.win && !this.win.isDestroyed()) {
        this.win.contentView.removeChildView(view);
      }
    } catch {
      // Ignore if already detached
    }
    try {
      if (!view.webContents.isDestroyed()) {
        this.tabByWcId.delete(view.webContents.id);
        this.shield.clearWebContents(view.webContents.id);
        view.webContents.close();
      }
    } catch {
      // Ignore close race
    }
  }

  destroyAllViews() {
    for (const tabId of Array.from(this.views.keys())) {
      this.destroyViewForTab(tabId);
    }
  }

  // --- Commands & Actions ---
  newTab({ url = '', foreground = true, spaceId = this.activeSpaceId, privateTab = false } = {}) {
    const resolved = url ? resolveInput(url, this.store.prefs.searchEngine, this.store.prefs.customEngineTemplate) : '';
    const tab = this.createTabRecord({
      url: resolved || '',
      title: resolved ? formatDisplayHost(resolved) : (privateTab ? 'Private Tab' : 'New Tab'),
      spaceId,
      pinned: false,
      privateTab
    });
    const list = this.tabsBySpace.get(spaceId) || [];
    list.push(tab);
    this.tabsBySpace.set(spaceId, list);

    if (foreground) {
      this.activeSpaceId = spaceId;
      this.activeTabBySpace.set(spaceId, tab.id);
      if (tab.url && !tab.url.startsWith('search://')) {
        this.ensureViewForTab(tab);
      }
    }
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
    return tab;
  }

  selectTab(tabId) {
    const tab = this.findTab(tabId);
    if (!tab) return false;
    if (!tab.pinned && tab.spaceId && tab.spaceId !== this.activeSpaceId) {
      this.activeSpaceId = tab.spaceId;
    }
    this.activeTabBySpace.set(this.activeSpaceId, tab.id);
    const split = this.splitsBySpace.get(this.activeSpaceId);
    if (split && (split.leftId === tab.id || split.rightId === tab.id)) {
      split.focusedId = tab.id;
    }
    this.ensureActiveTabLoaded();
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
    return true;
  }

  closeTab(tabId) {
    const targetId = tabId || this.getActiveTabId();
    if (!targetId) return;

    // Closing a pin puts it to sleep / unloads its view instead of deleting the pin
    const pin = this.pins.find((p) => p.id === targetId);
    if (pin) {
      this.destroyViewForTab(pin.id);
      pin.awake = false;
      pin.loading = false;
      const list = this.tabsBySpace.get(this.activeSpaceId) || [];
      if (list.length > 0) {
        this.activeTabBySpace.set(this.activeSpaceId, list[0].id);
      }
      this.layoutViews();
      this.schedulePushState();
      return;
    }

    for (const [spaceId, list] of this.tabsBySpace.entries()) {
      const idx = list.findIndex((t) => t.id === targetId);
      if (idx === -1) continue;

      const [removed] = list.splice(idx, 1);
      if (!removed.privateTab && removed.url) {
        this.ghosts.unshift({
          url: removed.url,
          title: removed.title,
          favicon: removed.favicon,
          spaceId
        });
        if (this.ghosts.length > 30) this.ghosts.length = 30;
      }

      this.destroyViewForTab(removed.id);

      const split = this.splitsBySpace.get(spaceId);
      if (split && (split.leftId === removed.id || split.rightId === removed.id)) {
        const survivorId = split.leftId === removed.id ? split.rightId : split.leftId;
        this.splitsBySpace.delete(spaceId);
        if (this.activeTabBySpace.get(spaceId) === removed.id && survivorId) {
          this.activeTabBySpace.set(spaceId, survivorId);
        }
      } else if (this.activeTabBySpace.get(spaceId) === removed.id) {
        const next = list[idx] || list[idx - 1] || this.pins[0];
        if (next) {
          this.activeTabBySpace.set(spaceId, next.id);
        } else {
          const fresh = this.createTabRecord({ url: '', title: 'New Tab', spaceId });
          list.push(fresh);
          this.activeTabBySpace.set(spaceId, fresh.id);
        }
      }
      break;
    }

    this.ensureActiveTabLoaded();
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
  }

  reopenTab() {
    const ghost = this.ghosts.shift();
    if (!ghost) return null;
    return this.newTab({
      url: ghost.url,
      foreground: true,
      spaceId: this.tabsBySpace.has(ghost.spaceId) ? ghost.spaceId : this.activeSpaceId
    });
  }

  duplicateTab(tabId) {
    const tab = this.findTab(tabId || this.getActiveTabId());
    if (!tab) return null;
    return this.newTab({
      url: tab.url,
      foreground: true,
      spaceId: this.activeSpaceId,
      privateTab: tab.privateTab
    });
  }

  pinTab(tabId, pinned) {
    const targetId = tabId || this.getActiveTabId();
    if (!targetId) return;
    if (pinned) {
      for (const [spaceId, list] of this.tabsBySpace.entries()) {
        const idx = list.findIndex((t) => t.id === targetId);
        if (idx === -1) continue;
        const [tab] = list.splice(idx, 1);
        tab.pinned = true;
        tab.privateTab = false;
        this.pins.push(tab);
        if (list.length === 0) {
          const fresh = this.createTabRecord({ url: '', title: 'New Tab', spaceId });
          list.push(fresh);
          if (this.activeTabBySpace.get(spaceId) === tab.id) {
            this.activeTabBySpace.set(spaceId, fresh.id);
          }
        }
        break;
      }
    } else {
      const idx = this.pins.findIndex((p) => p.id === targetId);
      if (idx === -1) return;
      const [tab] = this.pins.splice(idx, 1);
      tab.pinned = false;
      tab.spaceId = this.activeSpaceId;
      const list = this.tabsBySpace.get(this.activeSpaceId) || [];
      list.unshift(tab);
      this.tabsBySpace.set(this.activeSpaceId, list);
      this.activeTabBySpace.set(this.activeSpaceId, tab.id);
    }
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
  }

  navigate(tabId, rawInput) {
    const tab = this.findTab(tabId || this.getActiveTabId());
    if (!tab) return null;
    const resolved = resolveInput(rawInput, this.store.prefs.searchEngine, this.store.prefs.customEngineTemplate);
    if (!resolved) return null;

    if (resolved.startsWith('search://')) {
      this.sendUiCommand({ type: 'open-internal', route: resolved });
      return resolved;
    }

    tab.url = resolved;
    tab.crashed = false;
    tab.crashReason = '';
    tab.readerActive = false;

    const existing = this.views.get(tab.id);
    if (existing && !existing.webContents.isDestroyed()) {
      this.shield.setPageHost(existing.webContents.id, resolved);
      existing.webContents.loadURL(resolved).catch((err) => {
        tab.crashed = true;
        tab.crashReason = err?.message || 'Navigation failed';
        this.layoutViews();
        this.schedulePushState();
      });
    } else {
      this.ensureViewForTab(tab);
    }

    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
    return resolved;
  }

  goBack(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed() && view.webContents.navigationHistory.canGoBack()) {
      view.webContents.navigationHistory.goBack();
    }
  }

  goForward(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed() && view.webContents.navigationHistory.canGoForward()) {
      view.webContents.navigationHistory.goForward();
    }
  }

  reload(tabId, hard = false) {
    const id = tabId || this.getActiveTabId();
    const tab = this.findTab(id);
    if (!tab) return;
    if (tab.crashed) {
      this.destroyViewForTab(id);
      tab.crashed = false;
      tab.crashReason = '';
      this.ensureViewForTab(tab);
      this.layoutViews();
      this.schedulePushState();
      return;
    }
    const view = this.views.get(id);
    if (view && !view.webContents.isDestroyed()) {
      if (hard) view.webContents.reloadIgnoringCache();
      else view.webContents.reload();
    }
  }

  stop(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.stop();
    }
  }

  zoom(tabId, delta) {
    const id = tabId || this.getActiveTabId();
    const tab = this.findTab(id);
    const view = this.views.get(id);
    if (!tab || !view || view.webContents.isDestroyed()) return;
    const next = delta === 0 ? 1 : Math.max(0.5, Math.min(2.5, (tab.zoomFactor || 1) + delta));
    tab.zoomFactor = Math.round(next * 100) / 100;
    view.webContents.setZoomFactor(tab.zoomFactor);
    this.schedulePushState();
  }

  openDevTools(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.openDevTools({ mode: 'detach' });
    }
  }

  // --- Split View ---
  splitTab(tabId) {
    if (!this.store.prefs.splitViewEnabled) {
      this.store.updatePrefs({ splitViewEnabled: true });
    }
    const leftId = this.getActiveTabId();
    const tabs = this.tabsBySpace.get(this.activeSpaceId) || [];
    let rightId = tabId && tabId !== leftId ? tabId : null;

    if (!rightId) {
      const other = tabs.find((t) => t.id !== leftId);
      if (other) {
        rightId = other.id;
      } else {
        const fresh = this.newTab({ url: '', foreground: false, spaceId: this.activeSpaceId });
        rightId = fresh.id;
      }
    }
    if (!leftId || !rightId || leftId === rightId) return;

    this.splitsBySpace.set(this.activeSpaceId, {
      leftId,
      rightId,
      focusedId: leftId,
      ratio: 0.5
    });
    this.ensureActiveTabLoaded();
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
  }

  unsplit() {
    this.splitsBySpace.delete(this.activeSpaceId);
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
  }

  setSplitRatio(ratio) {
    const split = this.splitsBySpace.get(this.activeSpaceId);
    if (!split) return;
    split.ratio = Math.max(0.25, Math.min(0.75, Number(ratio) || 0.5));
    this.layoutViews();
    this.persistSession();
    this.schedulePushState();
  }

  // --- Spaces ---
  selectSpace(spaceId) {
    if (!this.store.spaces.some((s) => s.id === spaceId)) return;
    this.activeSpaceId = spaceId;
    if (!this.activeTabBySpace.get(spaceId)) {
      const list = this.tabsBySpace.get(spaceId) || [];
      if (list.length === 0) {
        const fresh = this.createTabRecord({ url: '', title: 'New Tab', spaceId });
        list.push(fresh);
        this.tabsBySpace.set(spaceId, list);
      }
      this.activeTabBySpace.set(spaceId, list[0].id);
    }
    this.ensureActiveTabLoaded();
    this.persistSession();
    this.layoutViews();
    this.schedulePushState();
  }

  createSpace({ name, colour = 1, icon = 'briefcase', sharesSignIns = false }) {
    const cleanName = String(name || '').trim() || 'Space';
    const space = {
      id: crypto.randomUUID(),
      name: cleanName,
      colour: Number(colour) || 0,
      icon: icon || 'briefcase',
      sharesSignIns: Boolean(sharesSignIns)
    };
    const next = [...this.store.spaces, space];
    this.store.saveSpaces(next);
    const fresh = this.createTabRecord({ url: '', title: 'New Tab', spaceId: space.id });
    this.tabsBySpace.set(space.id, [fresh]);
    this.activeTabBySpace.set(space.id, fresh.id);
    this.selectSpace(space.id);
    return space;
  }

  updateSpace(spaceId, patch) {
    const spaces = this.store.spaces.map((s) => (s.id === spaceId ? { ...s, ...patch } : s));
    this.store.saveSpaces(spaces);
    this.schedulePushState();
  }

  deleteSpace(spaceId) {
    if (this.store.spaces.length <= 1) return false;
    const tabs = this.tabsBySpace.get(spaceId) || [];
    tabs.forEach((t) => this.destroyViewForTab(t.id));
    this.tabsBySpace.delete(spaceId);
    this.activeTabBySpace.delete(spaceId);
    this.splitsBySpace.delete(spaceId);
    const next = this.store.spaces.filter((s) => s.id !== spaceId);
    this.store.saveSpaces(next);
    if (this.activeSpaceId === spaceId) {
      this.selectSpace(next[0].id);
    } else {
      this.persistSession();
      this.schedulePushState();
    }
    return true;
  }

  // --- Reader, Curtain, PiP, Find ---
  toggleReader(tabId) {
    const id = tabId || this.getActiveTabId();
    const view = this.views.get(id);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send('search:toggle-reader', this.store.prefs.readerLook || 'system');
    }
  }

  startVeilPicker(tabId) {
    const id = tabId || this.getActiveTabId();
    const view = this.views.get(id);
    if (view && !view.webContents.isDestroyed()) {
      this.veilPickingTabId = id;
      view.webContents.send('search:start-veil');
      this.schedulePushState();
    }
  }

  handleVeilPicked(senderWcId, payload) {
    const tabId = this.tabByWcId.get(senderWcId);
    const tab = tabId ? this.findTab(tabId) : this.getActiveTab();
    this.veilPickingTabId = null;
    if (tab && payload?.selector) {
      const host = normalizeHost(tab.url);
      if (host) {
        this.store.addVeil(host, payload);
      }
    }
    this.schedulePushState();
  }

  removeVeil(host, selector) {
    this.store.removeVeil(host, selector);
    const active = this.getActiveTab();
    if (active && normalizeHost(active.url) === host) {
      this.reload(active.id, false);
    }
    this.schedulePushState();
  }

  clearVeils(host) {
    this.store.clearVeils(host);
    const active = this.getActiveTab();
    if (active && normalizeHost(active.url) === host) {
      this.reload(active.id, false);
    }
    this.schedulePushState();
  }

  triggerPiP(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send('search:pip-video');
    }
  }

  findInPage(tabId, text, opts = {}) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (!view || view.webContents.isDestroyed() || !text) return;
    view.webContents.findInPage(text, {
      forward: opts.forward !== false,
      findNext: Boolean(opts.findNext),
      matchCase: Boolean(opts.matchCase)
    });
  }

  stopFind(tabId) {
    const view = this.views.get(tabId || this.getActiveTabId());
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.stopFindInPage('clearSelection');
    }
  }

  setOverlayActive(active) {
    this.overlayActive = Boolean(active);
    this.layoutViews();
  }

  setFindActive(active) {
    this.findActive = Boolean(active);
    this.layoutViews();
  }

  handleShortcutEvent(event, input) {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const shift = input.shift;
    const alt = input.alt;
    const key = (input.key || '').toLowerCase();

    if (!ctrl && !alt && !shift && key === 'escape') {
      if (this.veilPickingTabId) {
        const v = this.views.get(this.veilPickingTabId);
        if (v && !v.webContents.isDestroyed()) v.webContents.send('search:stop-veil');
        this.veilPickingTabId = null;
        this.schedulePushState();
      }
      this.sendUiCommand({ type: 'escape' });
      return;
    }

    if (ctrl && !alt && !shift && key === 'l') {
      event.preventDefault();
      this.sendUiCommand({ type: 'focus-address' });
    } else if (ctrl && !alt && !shift && key === 'k') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-switcher' });
    } else if (ctrl && !alt && !shift && key === 't') {
      event.preventDefault();
      this.newTab({ foreground: true });
      this.sendUiCommand({ type: 'focus-address' });
    } else if (ctrl && !alt && shift && key === 'n') {
      event.preventDefault();
      this.newTab({ foreground: true, privateTab: true });
      this.sendUiCommand({ type: 'focus-address' });
    } else if (ctrl && !alt && !shift && key === 'w') {
      event.preventDefault();
      this.closeTab();
    } else if (ctrl && !alt && shift && key === 't') {
      event.preventDefault();
      this.reopenTab();
    } else if (ctrl && !alt && !shift && key === 'd') {
      event.preventDefault();
      this.duplicateTab();
    } else if (ctrl && !alt && !shift && key === 'r') {
      event.preventDefault();
      this.reload(null, false);
    } else if (ctrl && !alt && shift && key === 'r') {
      event.preventDefault();
      this.toggleReader();
    } else if (ctrl && !alt && shift && key === 'h') {
      event.preventDefault();
      this.startVeilPicker();
    } else if (ctrl && !alt && shift && key === 'u') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-panel', panel: 'curtain' });
    } else if (ctrl && !alt && shift && key === 'p') {
      event.preventDefault();
      this.triggerPiP();
    } else if (ctrl && !alt && !shift && key === 'f') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-find' });
    } else if (ctrl && !alt && !shift && key === 's') {
      event.preventDefault();
      this.store.updatePrefs({ sidebarCollapsed: !this.store.prefs.sidebarCollapsed });
      this.layoutViews();
      this.schedulePushState();
    } else if (ctrl && !alt && shift && key === 's') {
      event.preventDefault();
      const next = this.store.prefs.tabBarPosition === 'left' ? 'top' : 'left';
      this.store.updatePrefs({ tabBarPosition: next, sidebarCollapsed: false });
      this.layoutViews();
      this.schedulePushState();
    } else if (ctrl && !alt && shift && key === 'b') {
      event.preventDefault();
      this.toggleBookmark();
    } else if (ctrl && !alt && !shift && (key === 'h' || key === 'y')) {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-panel', panel: 'history' });
    } else if (ctrl && !alt && shift && key === 'o') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-panel', panel: 'bookmarks' });
    } else if (ctrl && !alt && key === 'tab') {
      event.preventDefault();
      const all = [...this.pins, ...(this.tabsBySpace.get(this.activeSpaceId) || [])];
      if (all.length > 1) {
        const curIdx = all.findIndex((t) => t.id === this.getActiveTabId());
        const nextIdx = shift
          ? (curIdx <= 0 ? all.length - 1 : curIdx - 1)
          : (curIdx + 1) % all.length;
        this.selectTab(all[nextIdx].id);
      }
    } else if (ctrl && alt && !shift && /^[1-9]$/.test(key)) {
      event.preventDefault();
      const idx = Number(key) - 1;
      const space = this.store.spaces[idx];
      if (space) this.selectSpace(space.id);
    } else if (ctrl && !alt && !shift && key === 'j') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-panel', panel: 'downloads' });
    } else if (ctrl && !alt && !shift && key === ',') {
      event.preventDefault();
      this.sendUiCommand({ type: 'open-panel', panel: 'settings' });
    } else if (ctrl && !alt && !shift && key === '[') {
      event.preventDefault();
      this.goBack();
    } else if (ctrl && !alt && !shift && key === ']') {
      event.preventDefault();
      this.goForward();
    } else if (ctrl && !alt && !shift && (key === '=' || key === '+')) {
      event.preventDefault();
      this.zoom(null, 0.1);
    } else if (ctrl && !alt && !shift && key === '-') {
      event.preventDefault();
      this.zoom(null, -0.1);
    } else if (ctrl && !alt && !shift && key === '0') {
      event.preventDefault();
      this.zoom(null, 0);
    } else if (ctrl && alt && !shift && key === 'n') {
      event.preventDefault();
      this.splitTab();
    } else if (ctrl && !alt && !shift && /^[1-9]$/.test(key)) {
      event.preventDefault();
      const idx = Number(key) - 1;
      const all = [...this.pins, ...(this.tabsBySpace.get(this.activeSpaceId) || [])];
      const target = idx === 8 ? all[all.length - 1] : all[idx];
      if (target) this.selectTab(target.id);
    } else if (input.key === 'F12') {
      event.preventDefault();
      this.openDevTools();
    } else if (input.key === 'F5') {
      event.preventDefault();
      this.reload(null, shift);
    }
  }

  toggleBookmark(tabId) {
    const tab = this.findTab(tabId || this.getActiveTabId());
    if (!tab || !tab.url || tab.url.startsWith('search://')) return false;
    const exists = this.store.bookmarks.some((b) => b.url === tab.url);
    if (exists) {
      this.store.removeBookmark(tab.url);
    } else {
      this.store.addBookmark({ url: tab.url, title: tab.title });
    }
    this.schedulePushState();
    return !exists;
  }

  getSuggestions(query) {
    const q = String(query || '').trim().toLowerCase();
    const seen = new Set();
    const out = [];

    for (const b of this.store.bookmarks) {
      if (!q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)) {
        if (!seen.has(b.url)) {
          seen.add(b.url);
          out.push({ kind: 'bookmark', url: b.url, title: b.title });
        }
      }
      if (out.length >= 8) return out;
    }

    for (const h of this.store.history) {
      if (!q || (h.title || '').toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) {
        if (!seen.has(h.url)) {
          seen.add(h.url);
          out.push({ kind: 'history', url: h.url, title: h.title || h.url });
        }
      }
      if (out.length >= 8) break;
    }
    return out;
  }

  getState() {
    const activeTab = this.getActiveTab();
    const activeHost = activeTab ? normalizeHost(activeTab.url) : null;
    const isMaximized = this.win && !this.win.isDestroyed() ? this.win.isMaximized() : false;
    return {
      isMaximized,
      darkMode: nativeTheme.shouldUseDarkColors,
      prefs: this.store.prefs,
      spaces: this.store.spaces,
      activeSpaceId: this.activeSpaceId,
      pins: this.pins,
      tabs: this.tabsBySpace.get(this.activeSpaceId) || [],
      activeTabId: this.getActiveTabId(),
      split: this.splitsBySpace.get(this.activeSpaceId) || null,
      canReopen: this.ghosts.length > 0,
      bookmarks: this.store.bookmarks,
      history: this.store.history.slice(0, 300),
      downloads: this.store.downloads,
      activeHost,
      activeVeils: activeHost ? this.store.getVeils(activeHost) : [],
      shieldPausedForActive: activeHost ? this.shield.isPaused(activeHost) : false,
      isActiveBookmarked: Boolean(activeTab && activeTab.url && this.store.bookmarks.some((b) => b.url === activeTab.url)),
      veilPicking: Boolean(this.veilPickingTabId)
    };
  }

  sendUiCommand(cmd) {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('search:ui-command', cmd);
    }
  }

  schedulePushState() {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.pushState();
    }, 16);
  }

  pushState() {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('search:state', this.getState());
    }
  }
}

module.exports = {
  WindowManager
};
