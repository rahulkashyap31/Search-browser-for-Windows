'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PREFS = {
  theme: 'system',           // 'system' | 'light' | 'dark'
  tabBarPosition: 'left',    // 'left' | 'top'
  sidebarCollapsed: false,
  sidebarWidth: 236,
  splitViewEnabled: true,
  spacesEnabled: true,
  searchEngine: 'google',
  customEngineTemplate: '',
  adBlockerEnabled: true,
  customFilters: [],
  readerLook: 'system',      // 'system' | 'light' | 'dark'
  restoreSession: true,
  showBookmarksBar: false,
  cardFrame: true,
  downloadsDir: ''
};

const SPACE_COLOURS = [
  { id: 0, name: 'None', hex: null },
  { id: 1, name: 'Blue', hex: '#4285f4' },
  { id: 2, name: 'Green', hex: '#33a873' },
  { id: 3, name: 'Orange', hex: '#f59e33' },
  { id: 4, name: 'Red', hex: '#e65466' },
  { id: 5, name: 'Violet', hex: '#9e66e6' }
];

const FIRST_SPACE_ID = '00000000-0000-0000-0000-000000000001';

function defaultSpaces() {
  return [
    {
      id: FIRST_SPACE_ID,
      name: 'Personal',
      colour: 0,
      icon: 'house',
      sharesSignIns: true
    }
  ];
}

class Store {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.ensureDir();
    this.prefs = { ...DEFAULT_PREFS, ...this.readJson('prefs.json', {}) };
    this.spaces = this.readJson('spaces.json', null);
    if (!Array.isArray(this.spaces) || this.spaces.length === 0) {
      this.spaces = defaultSpaces();
      this.writeJson('spaces.json', this.spaces);
    }
    this.session = this.readJson('session.json', {
      activeSpaceId: this.spaces[0].id,
      bySpace: {},
      pins: [],
      ghosts: []
    });
    if (!this.session.bySpace || typeof this.session.bySpace !== 'object') this.session.bySpace = {};
    if (!Array.isArray(this.session.pins)) this.session.pins = [];
    if (!Array.isArray(this.session.ghosts)) this.session.ghosts = [];

    this.bookmarks = this.readJson('bookmarks.json', []);
    if (!Array.isArray(this.bookmarks)) this.bookmarks = [];

    this.history = this.readJson('history.json', []);
    if (!Array.isArray(this.history)) this.history = [];

    this.downloads = this.readJson('downloads.json', []);
    if (!Array.isArray(this.downloads)) this.downloads = [];

    this.curtain = this.readJson('curtain.json', {});
    if (!this.curtain || typeof this.curtain !== 'object' || Array.isArray(this.curtain)) {
      this.curtain = {};
    }

    this.shieldPaused = new Set(this.readJson('shield-paused.json', []));
  }

  ensureDir() {
    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
    } catch {
      // Ignore if already exists
    }
  }

  filePath(name) {
    return path.join(this.baseDir, name);
  }

  readJson(name, fallback) {
    const p = this.filePath(name);
    try {
      if (!fs.existsSync(p)) return fallback;
      const raw = fs.readFileSync(p, 'utf8');
      if (!raw.trim()) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  writeJson(name, data) {
    this.ensureDir();
    const p = this.filePath(name);
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, p);
      return true;
    } catch {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // Ignore cleanup failure
      }
      try {
        fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
        return true;
      } catch {
        return false;
      }
    }
  }

  updatePrefs(patch) {
    this.prefs = { ...this.prefs, ...patch };
    this.writeJson('prefs.json', this.prefs);
    return this.prefs;
  }

  saveSpaces(spaces) {
    this.spaces = spaces;
    this.writeJson('spaces.json', this.spaces);
  }

  saveSession(session) {
    this.session = session;
    this.writeJson('session.json', this.session);
  }

  addBookmark({ url, title, folder = '' }) {
    if (!url || url === 'about:blank') return null;
    const existing = this.bookmarks.find((b) => b.url === url);
    if (existing) {
      existing.title = title || existing.title || url;
      existing.folder = folder ?? existing.folder;
      this.writeJson('bookmarks.json', this.bookmarks);
      return existing;
    }
    const item = {
      id: crypto.randomUUID(),
      url,
      title: title || url,
      folder: folder || '',
      createdAt: new Date().toISOString()
    };
    this.bookmarks.unshift(item);
    this.writeJson('bookmarks.json', this.bookmarks);
    return item;
  }

  removeBookmark(idOrUrl) {
    const before = this.bookmarks.length;
    this.bookmarks = this.bookmarks.filter((b) => b.id !== idOrUrl && b.url !== idOrUrl);
    if (this.bookmarks.length !== before) {
      this.writeJson('bookmarks.json', this.bookmarks);
      return true;
    }
    return false;
  }

  recordVisit({ url, title }) {
    if (!url || url === 'about:blank' || url.startsWith('search://') || url.startsWith('data:')) {
      return null;
    }
    const now = new Date().toISOString();
    const recentIdx = this.history.findIndex((h) => h.url === url);
    if (recentIdx !== -1) {
      const entry = this.history[recentIdx];
      entry.title = title || entry.title || url;
      entry.visitedAt = now;
      entry.visitCount = (entry.visitCount || 1) + 1;
      this.history.splice(recentIdx, 1);
      this.history.unshift(entry);
    } else {
      this.history.unshift({
        id: crypto.randomUUID(),
        url,
        title: title || url,
        visitedAt: now,
        visitCount: 1
      });
    }
    if (this.history.length > 5000) {
      this.history.length = 5000;
    }
    this.writeJson('history.json', this.history);
    return this.history[0];
  }

  clearHistory() {
    this.history = [];
    this.writeJson('history.json', this.history);
  }

  removeHistoryItem(id) {
    this.history = this.history.filter((h) => h.id !== id);
    this.writeJson('history.json', this.history);
  }

  upsertDownload(entry) {
    const idx = this.downloads.findIndex((d) => d.id === entry.id);
    if (idx !== -1) {
      this.downloads[idx] = { ...this.downloads[idx], ...entry };
    } else {
      this.downloads.unshift(entry);
    }
    if (this.downloads.length > 500) {
      this.downloads.length = 500;
    }
    this.writeJson('downloads.json', this.downloads);
  }

  clearDownloads() {
    this.downloads = this.downloads.filter((d) => d.state === 'progressing');
    this.writeJson('downloads.json', this.downloads);
  }

  getVeils(host) {
    if (!host) return [];
    return Array.isArray(this.curtain[host]) ? this.curtain[host] : [];
  }

  addVeil(host, veil) {
    if (!host || !veil || !veil.selector) return [];
    const list = this.getVeils(host).slice();
    if (!list.some((v) => v.selector === veil.selector)) {
      list.push({
        selector: veil.selector,
        label: veil.label || veil.selector,
        note: veil.note || '',
        date: veil.date || new Date().toISOString()
      });
      this.curtain[host] = list;
      this.writeJson('curtain.json', this.curtain);
    }
    return list;
  }

  removeVeil(host, selector) {
    if (!host) return [];
    const list = this.getVeils(host).filter((v) => v.selector !== selector);
    if (list.length === 0) {
      delete this.curtain[host];
    } else {
      this.curtain[host] = list;
    }
    this.writeJson('curtain.json', this.curtain);
    return list;
  }

  clearVeils(host) {
    if (!host) return;
    delete this.curtain[host];
    this.writeJson('curtain.json', this.curtain);
  }

  setShieldPaused(host, paused) {
    if (!host) return;
    if (paused) this.shieldPaused.add(host);
    else this.shieldPaused.delete(host);
    this.writeJson('shield-paused.json', Array.from(this.shieldPaused).sort());
  }
}

module.exports = {
  Store,
  DEFAULT_PREFS,
  SPACE_COLOURS,
  FIRST_SPACE_ID
};
