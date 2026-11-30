'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const engine = require('../src/main/engine');
const { Store, FIRST_SPACE_ID } = require('../src/main/store');
const { Shield } = require('../src/main/shield');
const { generateIcons } = require('../scripts/make-icon');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('engine: resolves URLs, localhost, search://, Windows paths, and search queries', () => {
  assert.equal(engine.resolveInput('https://example.com'), 'https://example.com/');
  assert.equal(engine.resolveInput('example.com/docs'), 'https://example.com/docs');
  assert.equal(engine.resolveInput('localhost:3000'), 'http://localhost:3000/');
  assert.equal(engine.resolveInput('127.0.0.1:8080/api'), 'http://127.0.0.1:8080/api');
  assert.equal(engine.resolveInput('search://settings'), 'search://settings');
  assert.equal(engine.resolveInput('C:\\Users\\test\\page.html'), 'file:///C:/Users/test/page.html');

  const q = engine.resolveInput('weather in tokyo', 'duckduckgo');
  assert.equal(q, 'https://duckduckgo.com/?q=weather%20in%20tokyo');

  const custom = engine.resolveInput('rust lang', 'custom', 'kagi.com/search?q={searchTerms}');
  assert.equal(custom, 'https://kagi.com/search?q=rust%20lang');

  // Invalid custom template falls back to Google
  const badCustom = engine.resolveInput('hello', 'custom', 'not-a-template');
  assert.equal(badCustom, 'https://www.google.com/search?q=hello');
});

test('engine: normalizes hosts and formats display host cleanly', () => {
  assert.equal(engine.normalizeHost('https://www.GitHub.com/user/repo'), 'github.com');
  assert.equal(engine.normalizeHost('search://history'), null);
  assert.equal(engine.formatDisplayHost('https://www.officecommun.com/about'), 'officecommun.com');
  assert.equal(engine.formatDisplayHost('about:blank'), '');
});

test('store: persists prefs, spaces, bookmarks, history, curtain veils, and shield pauses atomically', () => {
  const dir = makeTempDir('search-win-store-');
  try {
    const store = new Store(dir);
    assert.equal(store.spaces.length, 1);
    assert.equal(store.spaces[0].id, FIRST_SPACE_ID);

    store.updatePrefs({ theme: 'dark', tabBarPosition: 'top' });
    const bm = store.addBookmark({ url: 'https://example.com', title: 'Example' });
    assert.ok(bm.id);
    // Dedupes same URL
    store.addBookmark({ url: 'https://example.com', title: 'Example Updated' });
    assert.equal(store.bookmarks.length, 1);
    assert.equal(store.bookmarks[0].title, 'Example Updated');

    store.recordVisit({ url: 'https://news.ycombinator.com', title: 'HN' });
    store.recordVisit({ url: 'https://news.ycombinator.com', title: 'Hacker News' });
    assert.equal(store.history.length, 1);
    assert.equal(store.history[0].visitCount, 2);

    store.addVeil('example.com', { selector: '#cookie-banner', label: 'Cookie Banner', note: '300x60' });
    assert.equal(store.getVeils('example.com').length, 1);

    store.setShieldPaused('example.com', true);
    assert.equal(store.shieldPaused.has('example.com'), true);

    // Reload from disk into fresh Store instance
    const reloaded = new Store(dir);
    assert.equal(reloaded.prefs.theme, 'dark');
    assert.equal(reloaded.prefs.tabBarPosition, 'top');
    assert.equal(reloaded.bookmarks[0].title, 'Example Updated');
    assert.equal(reloaded.history[0].visitCount, 2);
    assert.equal(reloaded.getVeils('example.com')[0].selector, '#cookie-banner');
    assert.equal(reloaded.shieldPaused.has('example.com'), true);

    reloaded.removeVeil('example.com', '#cookie-banner');
    assert.equal(reloaded.getVeils('example.com').length, 0);
    reloaded.removeBookmark(bm.id);
    assert.equal(reloaded.bookmarks.length, 0);
    reloaded.clearHistory();
    assert.equal(reloaded.history.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shield: blocks third-party trackers, respects first-party, pauses, and custom filters', () => {
  const dir = makeTempDir('search-win-shield-');
  try {
    const store = new Store(dir);
    const shield = new Shield(store);

    // Third-party tracker blocked
    assert.equal(shield.shouldBlock('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'https://example.com/article', 'script'), true);
    assert.equal(shield.shouldBlock('https://www.google-analytics.com/analytics.js', 'https://example.com/', 'script'), true);

    // Main frame navigation is never blocked
    assert.equal(shield.shouldBlock('https://doubleclick.net/', 'https://example.com/', 'mainFrame'), false);

    // First-party host is never blocked by unwanted list
    assert.equal(shield.shouldBlock('https://cdn.doubleclick.net/app.js', 'https://doubleclick.net/', 'script'), false);

    // YouTube ad telemetry blocked
    assert.equal(shield.shouldBlock('https://www.youtube.com/api/stats/ads?v=123', 'https://www.youtube.com/watch?v=123', 'xhr'), true);
    assert.equal(shield.shouldBlock('https://www.youtube.com/watch?v=123', 'https://www.youtube.com/', 'mainFrame'), false);

    // Pause per site
    store.setShieldPaused('example.com', true);
    assert.equal(shield.shouldBlock('https://www.google-analytics.com/analytics.js', 'https://www.example.com/page', 'script'), false);
    assert.equal(shield.cosmeticCssForHost('example.com'), '');

    // Resume and test custom filters + cosmetic CSS
    store.setShieldPaused('example.com', false);
    store.updatePrefs({ customFilters: ['||tracking.custom.org^', '/banner-pixel.gif'] });
    assert.equal(shield.shouldBlock('https://sub.tracking.custom.org/hit', 'https://example.com/', 'image'), true);
    assert.equal(shield.shouldBlock('https://cdn.example.com/banner-pixel.gif', 'https://example.com/', 'image'), true);
    assert.ok(shield.cosmeticCssForHost('reddit.com').includes('shreddit-ad-post'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('icons: existing build/icon.png and build/icon.ico are valid and pure-Node generator works', () => {
  const buildDir = path.join(__dirname, '..', 'build');
  const png = fs.readFileSync(path.join(buildDir, 'icon.png'));
  const ico = fs.readFileSync(path.join(buildDir, 'icon.ico'));

  assert.equal(png.subarray(0, 4).toString('hex'), '89504e47');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 1);

  const tmp = makeTempDir('search-win-icons-');
  try {
    const res = generateIcons(tmp);
    const genPng = fs.readFileSync(res.pngPath);
    const genIco = fs.readFileSync(res.icoPath);
    assert.equal(genPng.subarray(0, 4).toString('hex'), '89504e47');
    assert.equal(genIco.readUInt16LE(4), 5);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('all JavaScript source files parse cleanly without syntax errors', () => {
  const srcRoot = path.join(__dirname, '..', 'src');
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) files.push(full);
    }
  }
  walk(srcRoot);
  assert.ok(files.length >= 7);
  for (const file of files) {
    const code = fs.readFileSync(file, 'utf8');
    assert.doesNotThrow(() => new vm.Script(code, { filename: file }), `Syntax check failed for ${file}`);
  }
});
