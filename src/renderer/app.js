'use strict';

const SPACE_COLOUR_HEX = {
  0: null,
  1: '#4285f4',
  2: '#33a873',
  3: '#f59e33',
  4: '#e65466',
  5: '#9e66e6'
};

let state = null;
let activeModal = null; // null | 'address' | 'switcher' | 'bookmarks' | 'history' | 'downloads' | 'settings' | 'curtain' | 'space'
let omniSelectedIdx = 0;
let omniItems = [];

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function activeTab() {
  if (!state) return null;
  const all = [...(state.pins || []), ...(state.tabs || [])];
  return all.find((t) => t.id === state.activeTabId) || null;
}

function hexToRgba(hex, alpha) {
  if (!hex) return 'transparent';
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function render() {
  if (!state) return;
  const prefs = state.prefs || {};
  const tab = activeTab();
  const dark = Boolean(state.darkMode);

  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');

  const appEl = $('app');
  const topMode = prefs.tabBarPosition === 'top';
  const sidebarHidden = topMode || prefs.sidebarCollapsed;
  appEl.classList.toggle('no-sidebar', sidebarHidden);
  appEl.classList.toggle('no-card', !prefs.cardFrame);

  // Space colour wash (7% light, 11% dark like Spaces.swift)
  const currentSpace = (state.spaces || []).find((s) => s.id === state.activeSpaceId);
  const colourHex = currentSpace ? SPACE_COLOUR_HEX[currentSpace.colour] : null;
  $('space-wash').style.background = colourHex
    ? hexToRgba(colourHex, dark ? 0.11 : 0.07)
    : 'transparent';

  // Sidebar width & visibility
  const sidebar = $('sidebar');
  sidebar.classList.toggle('hidden', sidebarHidden);
  sidebar.style.width = `${Math.max(180, Math.min(360, prefs.sidebarWidth || 236))}px`;

  // Topbar tabs
  const topbarTabs = $('topbar-tabs');
  topbarTabs.classList.toggle('hidden', !topMode);
  if (topMode) {
    renderTopbarTabs();
  }

  // Bookmarks bar
  const bmBar = $('bookmarks-bar');
  bmBar.classList.toggle('hidden', !prefs.showBookmarksBar);
  if (prefs.showBookmarksBar) {
    bmBar.innerHTML = (state.bookmarks || []).slice(0, 20).map((b) =>
      `<button class="bm-chip" data-url="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">${escapeHtml(b.title || b.url)}</button>`
    ).join('');
    bmBar.querySelectorAll('.bm-chip').forEach((btn) => {
      btn.addEventListener('click', () => window.searchAPI.navigate(null, btn.dataset.url));
    });
  }

  // Titlebar controls & address pill
  $('btn-back').disabled = !tab || !tab.canGoBack;
  $('btn-forward').disabled = !tab || !tab.canGoForward;
  $('btn-reader').classList.toggle('active', Boolean(tab && tab.readerActive));
  $('btn-veil').classList.toggle('active', Boolean(state.veilPicking));
  $('btn-bookmark').classList.toggle('active', Boolean(state.isActiveBookmarked));
  $('btn-split').classList.toggle('active', Boolean(state.split && prefs.splitViewEnabled));

  const secDot = $('address-security-dot');
  secDot.className = 'security-dot';
  if (tab && tab.url) {
    if (tab.url.startsWith('https://')) secDot.classList.add('safe');
    else if (tab.url.startsWith('http://')) secDot.classList.add('unsafe');
  }

  if (tab && tab.url) {
    try {
      const u = new URL(tab.url);
      $('address-pill-text').textContent = u.hostname.replace(/^www\./, '') || tab.url;
    } catch {
      $('address-pill-text').textContent = tab.url;
    }
  } else {
    $('address-pill-text').textContent = tab?.privateTab ? 'Private Tab' : 'Search or enter website';
  }

  const shieldBadge = $('shield-pill-count');
  const blocked = tab?.blockedCount || 0;
  if (blocked > 0 && prefs.adBlockerEnabled && !state.shieldPausedForActive) {
    shieldBadge.textContent = `${blocked} blocked`;
    shieldBadge.classList.remove('hidden');
  } else {
    shieldBadge.classList.add('hidden');
  }

  renderPins();
  renderSidebarTabs();
  renderSpaces();

  // Stage state: Blank / Crash / Split divider
  const isBlank = !tab || !tab.url;
  const isCrashed = Boolean(tab && tab.crashed);
  $('blank-view').classList.toggle('hidden', !isBlank || isCrashed);
  $('crash-view').classList.toggle('hidden', !isCrashed);
  if (isBlank && !isCrashed) {
    $('blank-private-note').classList.toggle('hidden', !tab?.privateTab);
    renderBlankSuggestions();
  }
  if (isCrashed) {
    $('crash-reason').textContent = tab.crashReason || 'The web page exited unexpectedly.';
  }

  const divider = $('split-divider');
  const splitActive = Boolean(
    prefs.splitViewEnabled &&
    state.split &&
    (state.activeTabId === state.split.leftId || state.activeTabId === state.split.rightId)
  );
  divider.classList.toggle('hidden', !splitActive);
  if (splitActive) {
    divider.style.left = `${(state.split.ratio || 0.5) * 100}%`;
  }
}

function makeTabIconHtml(tab) {
  if (tab.loading) {
    return '…';
  }
  if (tab.favicon) {
    return `<img src="${escapeHtml(tab.favicon)}" alt="">`;
  }
  const ch = (tab.title || tab.url || 'N').replace(/^https?:\/\//, '').trim().charAt(0).toUpperCase() || 'N';
  return escapeHtml(ch);
}

function renderPins() {
  const container = $('pins-grid');
  const pins = state.pins || [];
  container.innerHTML = pins.map((pin) => `
    <div class="pin-tile ${pin.id === state.activeTabId ? 'active' : ''}" data-tab-id="${pin.id}" title="${escapeHtml(pin.title || pin.url)}">
      ${pin.favicon ? `<img src="${escapeHtml(pin.favicon)}" width="16" height="16" alt="">` : escapeHtml((pin.title || 'P').charAt(0).toUpperCase())}
    </div>
  `).join('');

  container.querySelectorAll('.pin-tile').forEach((el) => {
    el.addEventListener('click', () => window.searchAPI.selectTab(el.dataset.tabId));
    el.addEventListener('contextmenu', (e) => showTabContextMenu(e, el.dataset.tabId, true));
  });
}

function renderSidebarTabs() {
  const list = $('tabs-list');
  const tabs = state.tabs || [];
  const split = state.split;
  list.innerHTML = tabs.map((tab) => {
    const isActive = tab.id === state.activeTabId;
    const isPeer = split && (split.leftId === tab.id || split.rightId === tab.id);
    return `
      <div class="tab-row ${isActive ? 'active' : ''} ${isPeer ? 'split-peer' : ''}" data-tab-id="${tab.id}" title="${escapeHtml(tab.title || tab.url || 'New Tab')}">
        <span class="tab-icon">${makeTabIconHtml(tab)}</span>
        <span class="tab-title">${tab.privateTab ? '🔒 ' : ''}${escapeHtml(tab.title || 'New Tab')}</span>
        <button class="tab-close" data-close-id="${tab.id}" title="Close tab">✕</button>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.tab-row').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tab-close')) return;
      window.searchAPI.selectTab(el.dataset.tabId);
    });
    el.addEventListener('contextmenu', (e) => showTabContextMenu(e, el.dataset.tabId, false));
  });

  list.querySelectorAll('.tab-close').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.searchAPI.closeTab(btn.dataset.closeId);
    });
  });
}

function renderTopbarTabs() {
  const bar = $('topbar-tabs');
  const all = [...(state.pins || []), ...(state.tabs || [])];
  bar.innerHTML = all.map((tab) => `
    <div class="topbar-tab ${tab.id === state.activeTabId ? 'active' : ''}" data-tab-id="${tab.id}">
      <span class="tab-icon">${makeTabIconHtml(tab)}</span>
      <span class="tab-title">${escapeHtml(tab.title || 'New Tab')}</span>
      ${tab.pinned ? '' : `<button class="tab-close" data-close-id="${tab.id}">✕</button>`}
    </div>
  `).join('') + `<button id="topbar-new-tab" class="icon-btn" title="New Tab (Ctrl+T)">+</button>`;

  bar.querySelectorAll('.topbar-tab').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tab-close')) return;
      window.searchAPI.selectTab(el.dataset.tabId);
    });
    el.addEventListener('contextmenu', (e) => showTabContextMenu(e, el.dataset.tabId, false));
  });

  bar.querySelectorAll('.tab-close').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.searchAPI.closeTab(btn.dataset.closeId);
    });
  });

  const addBtn = $('topbar-new-tab');
  if (addBtn) addBtn.addEventListener('click', () => {
    window.searchAPI.newTab({ foreground: true }).then(() => openModal('address'));
  });
}

function renderSpaces() {
  const strip = $('spaces-strip');
  if (!state.prefs.spacesEnabled) {
    strip.innerHTML = '';
    return;
  }
  const spaces = state.spaces || [];
  strip.innerHTML = spaces.map((sp) => {
    const hex = SPACE_COLOUR_HEX[sp.colour];
    const dot = hex ? `<span class="space-dot" style="background:${hex}"></span>` : '';
    return `<button class="space-btn ${sp.id === state.activeSpaceId ? 'active' : ''}" data-space-id="${sp.id}" title="${escapeHtml(sp.name)}">${dot}<span>${escapeHtml(sp.name)}</span></button>`;
  }).join('') + `<button id="btn-add-space" class="space-btn" title="New Space">+</button>`;

  strip.querySelectorAll('[data-space-id]').forEach((btn) => {
    btn.addEventListener('click', () => window.searchAPI.selectSpace(btn.dataset.spaceId));
  });
  const addBtn = $('btn-add-space');
  if (addBtn) addBtn.addEventListener('click', () => openModal('space'));
}

async function renderBlankSuggestions() {
  const q = $('blank-input').value.trim();
  const items = await window.searchAPI.getSuggestions(q);
  const box = $('blank-suggestions');
  box.innerHTML = items.slice(0, 5).map((item) => `
    <div class="omni-item" data-url="${escapeHtml(item.url)}">
      <div class="omni-item-main">
        <div class="omni-item-title">${escapeHtml(item.title)}</div>
        <div class="omni-item-sub">${escapeHtml(item.url)}</div>
      </div>
      <span class="omni-item-tag">${item.kind === 'bookmark' ? 'Bookmark' : 'History'}</span>
    </div>
  `).join('');
  box.querySelectorAll('.omni-item').forEach((el) => {
    el.addEventListener('click', () => window.searchAPI.navigate(null, el.dataset.url));
  });
}

// --- Modals ---
async function openModal(kind) {
  activeModal = kind;
  $('overlay').classList.remove('hidden');
  $('modal-address').classList.add('hidden');
  $('modal-switcher').classList.add('hidden');
  $('modal-panel').classList.add('hidden');
  await window.searchAPI.setOverlayActive(true);

  if (kind === 'address') {
    const tab = activeTab();
    $('modal-address').classList.remove('hidden');
    const input = $('omni-input');
    input.value = tab?.url || '';
    input.focus();
    input.select();
    await refreshAddressList();
  } else if (kind === 'switcher') {
    $('modal-switcher').classList.remove('hidden');
    const input = $('switcher-input');
    input.value = '';
    input.focus();
    refreshSwitcherList();
  } else {
    $('modal-panel').classList.remove('hidden');
    renderPanel(kind);
  }
}

async function closeModal() {
  if (!activeModal) return;
  activeModal = null;
  $('overlay').classList.add('hidden');
  await window.searchAPI.setOverlayActive(false);
}

async function refreshAddressList() {
  const q = $('omni-input').value.trim();
  const suggestions = await window.searchAPI.getSuggestions(q);
  omniItems = [];
  if (q) {
    omniItems.push({ kind: 'go', title: q, url: q, tag: 'Go / Search' });
  }
  for (const s of suggestions) {
    omniItems.push({ kind: s.kind, title: s.title, url: s.url, tag: s.kind === 'bookmark' ? 'Bookmark' : 'History' });
  }
  omniSelectedIdx = 0;
  renderOmniList($('omni-list'), omniItems, (item) => {
    window.searchAPI.navigate(null, item.url);
    closeModal();
  });
}

function refreshSwitcherList() {
  const q = $('switcher-input').value.trim().toLowerCase();
  const all = [...(state?.pins || []), ...(state?.tabs || [])];
  omniItems = all
    .filter((t) => !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q))
    .map((t) => ({
      id: t.id,
      title: t.title || 'New Tab',
      url: t.url || 'Blank tab',
      tag: t.pinned ? 'Pinned' : (t.id === state.activeTabId ? 'Active' : 'Tab')
    }));
  omniSelectedIdx = 0;
  renderOmniList($('switcher-list'), omniItems, (item) => {
    window.searchAPI.selectTab(item.id);
    closeModal();
  });
}

function renderOmniList(container, items, onPick) {
  container.innerHTML = items.map((item, idx) => `
    <div class="omni-item ${idx === omniSelectedIdx ? 'selected' : ''}" data-idx="${idx}">
      <div class="omni-item-main">
        <div class="omni-item-title">${escapeHtml(item.title)}</div>
        <div class="omni-item-sub">${escapeHtml(item.url)}</div>
      </div>
      <span class="omni-item-tag">${escapeHtml(item.tag)}</span>
    </div>
  `).join('');
  container.querySelectorAll('.omni-item').forEach((el) => {
    el.addEventListener('click', () => {
      const chosen = items[Number(el.dataset.idx)];
      if (chosen) onPick(chosen);
    });
  });
}

function renderPanel(kind) {
  const titleEl = $('panel-title');
  const body = $('panel-body');

  if (kind === 'bookmarks') {
    titleEl.textContent = 'Bookmarks';
    const draw = (q = '') => {
      const items = (state.bookmarks || []).filter((b) =>
        !q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)
      );
      body.innerHTML = `
        <input id="bm-filter" class="panel-search" type="text" placeholder="Search bookmarks…" value="${escapeHtml(q)}">
        <div>${items.length === 0 ? '<p class="omni-item-sub">No bookmarks yet.</p>' : items.map((b) => `
          <div class="list-row">
            <div class="list-row-info" data-open-url="${escapeHtml(b.url)}">
              <div class="list-row-title">${escapeHtml(b.title)}</div>
              <div class="list-row-sub">${escapeHtml(b.url)}</div>
            </div>
            <button class="ghost-btn" data-del-bm="${escapeHtml(b.id)}">Remove</button>
          </div>
        `).join('')}</div>
      `;
      body.querySelector('#bm-filter')?.addEventListener('input', (e) => draw(e.target.value.toLowerCase()));
      body.querySelectorAll('[data-open-url]').forEach((el) => el.addEventListener('click', () => {
        window.searchAPI.newTab({ url: el.dataset.openUrl, foreground: true });
        closeModal();
      }));
      body.querySelectorAll('[data-del-bm]').forEach((btn) => btn.addEventListener('click', async () => {
        await window.searchAPI.removeBookmark(btn.dataset.delBm);
      }));
    };
    draw();
  } else if (kind === 'history') {
    titleEl.textContent = 'History';
    const draw = (q = '') => {
      const items = (state.history || []).filter((h) =>
        !q || (h.title || '').toLowerCase().includes(q) || h.url.toLowerCase().includes(q)
      );
      body.innerHTML = `
        <div class="setting-row">
          <input id="hist-filter" class="panel-search" type="text" placeholder="Search history…" value="${escapeHtml(q)}">
          <button id="hist-clear" class="ghost-btn">Clear</button>
        </div>
        <div>${items.length === 0 ? '<p class="omni-item-sub">No history yet.</p>' : items.slice(0, 120).map((h) => `
          <div class="list-row">
            <div class="list-row-info" data-open-url="${escapeHtml(h.url)}">
              <div class="list-row-title">${escapeHtml(h.title || h.url)}</div>
              <div class="list-row-sub">${escapeHtml(h.url)}</div>
            </div>
            <button class="ghost-btn" data-del-hist="${escapeHtml(h.id)}">✕</button>
          </div>
        `).join('')}</div>
      `;
      body.querySelector('#hist-filter')?.addEventListener('input', (e) => draw(e.target.value.toLowerCase()));
      body.querySelector('#hist-clear')?.addEventListener('click', () => window.searchAPI.clearHistory());
      body.querySelectorAll('[data-open-url]').forEach((el) => el.addEventListener('click', () => {
        window.searchAPI.newTab({ url: el.dataset.openUrl, foreground: true });
        closeModal();
      }));
      body.querySelectorAll('[data-del-hist]').forEach((btn) => btn.addEventListener('click', () => {
        window.searchAPI.removeHistoryItem(btn.dataset.delHist);
      }));
    };
    draw();
  } else if (kind === 'downloads') {
    titleEl.textContent = 'Downloads';
    const items = state.downloads || [];
    body.innerHTML = `
      <div class="setting-row">
        <span class="omni-item-sub">${items.length} download(s)</span>
        <button id="dl-clear" class="ghost-btn">Clear Completed</button>
      </div>
      <div>${items.length === 0 ? '<p class="omni-item-sub">No downloads yet.</p>' : items.map((d) => `
        <div class="list-row">
          <div class="list-row-info">
            <div class="list-row-title">${escapeHtml(d.filename)}</div>
            <div class="list-row-sub">${escapeHtml(d.state)} · ${Math.round((d.receivedBytes || 0) / 1024)} KB</div>
          </div>
          ${d.state === 'completed' ? `<button class="ghost-btn" data-open-dl="${escapeHtml(d.savePath)}">Open</button><button class="ghost-btn" data-show-dl="${escapeHtml(d.savePath)}">Folder</button>` : ''}
        </div>
      `).join('')}</div>
    `;
    body.querySelector('#dl-clear')?.addEventListener('click', () => window.searchAPI.clearDownloads());
    body.querySelectorAll('[data-open-dl]').forEach((btn) => btn.addEventListener('click', () => window.searchAPI.openDownloadFile(btn.dataset.openDl)));
    body.querySelectorAll('[data-show-dl]').forEach((btn) => btn.addEventListener('click', () => window.searchAPI.showDownloadInFolder(btn.dataset.showDl)));
  } else if (kind === 'curtain') {
    titleEl.textContent = state.activeHost ? `Shield & Hidden — ${state.activeHost}` : 'Shield & Hidden Elements';
    const host = state.activeHost;
    const veils = state.activeVeils || [];
    body.innerHTML = `
      <div class="setting-section">
        <h3>Ad & Tracker Shield</h3>
        <div class="setting-row">
          <span>${host ? (state.shieldPausedForActive ? `Paused on ${escapeHtml(host)}` : `Active on ${escapeHtml(host)}`) : 'Open a website to manage per-site Shield'}</span>
          ${host ? `<button id="btn-toggle-site-shield" class="ghost-btn">${state.shieldPausedForActive ? 'Resume Shield' : 'Pause on Site'}</button>` : ''}
        </div>
      </div>
      <div class="setting-section">
        <h3>Hidden Elements (${veils.length})</h3>
        <div class="setting-row">
          <span class="omni-item-sub">Click any banner or overlay on the page to hide it permanently.</span>
          <div style="display:flex;gap:6px;">
            ${host ? `<button id="btn-pick-veil" class="primary-btn">Hide Element…</button>` : ''}
            ${veils.length > 0 ? `<button id="btn-clear-veils" class="ghost-btn">Show All</button>` : ''}
          </div>
        </div>
        ${veils.map((v) => `
          <div class="list-row">
            <div class="list-row-info">
              <div class="list-row-title">${escapeHtml(v.label)}</div>
              <div class="list-row-sub">${escapeHtml(v.selector)} ${v.note ? `· ${escapeHtml(v.note)}` : ''}</div>
            </div>
            <button class="ghost-btn" data-unveil="${escapeHtml(v.selector)}">Unhide</button>
          </div>
        `).join('')}
      </div>
    `;
    body.querySelector('#btn-toggle-site-shield')?.addEventListener('click', () => {
      window.searchAPI.setShieldPaused(host, !state.shieldPausedForActive);
    });
    body.querySelector('#btn-pick-veil')?.addEventListener('click', async () => {
      await closeModal();
      window.searchAPI.startVeilPicker();
    });
    body.querySelector('#btn-clear-veils')?.addEventListener('click', () => window.searchAPI.clearVeils(host));
    body.querySelectorAll('[data-unveil]').forEach((btn) => btn.addEventListener('click', () => {
      window.searchAPI.removeVeil(host, btn.dataset.unveil);
    }));
  } else if (kind === 'space') {
    titleEl.textContent = 'New Space';
    body.innerHTML = `
      <div class="setting-row">
        <label>Name</label>
        <input id="sp-name" type="text" placeholder="Work, Research…" style="flex:1">
      </div>
      <div class="setting-row">
        <label>Tint</label>
        <select id="sp-colour">
          <option value="0">None</option>
          <option value="1">Blue</option>
          <option value="2">Green</option>
          <option value="3">Orange</option>
          <option value="4">Red</option>
          <option value="5">Violet</option>
        </select>
      </div>
      <div class="setting-row">
        <label>Sign-ins & Cookies</label>
        <select id="sp-shares">
          <option value="false">Separate session (isolated sign-ins)</option>
          <option value="true">Shared with Personal</option>
        </select>
      </div>
      <div class="setting-row" style="justify-content:flex-end;">
        <button id="sp-create" class="primary-btn">Create Space</button>
      </div>
    `;
    body.querySelector('#sp-create').addEventListener('click', async () => {
      const name = body.querySelector('#sp-name').value.trim() || 'Space';
      const colour = Number(body.querySelector('#sp-colour').value);
      const sharesSignIns = body.querySelector('#sp-shares').value === 'true';
      await window.searchAPI.createSpace({ name, colour, sharesSignIns });
      closeModal();
    });
  } else if (kind === 'settings') {
    titleEl.textContent = 'Settings';
    const p = state.prefs;
    body.innerHTML = `
      <div class="setting-section">
        <h3>Appearance</h3>
        <div class="setting-row"><span>Theme</span>
          <select id="set-theme">
            <option value="system" ${p.theme === 'system' ? 'selected' : ''}>System</option>
            <option value="light" ${p.theme === 'light' ? 'selected' : ''}>Light</option>
            <option value="dark" ${p.theme === 'dark' ? 'selected' : ''}>Dark</option>
          </select>
        </div>
        <div class="setting-row"><span>Tab bar position</span>
          <select id="set-tabpos">
            <option value="left" ${p.tabBarPosition === 'left' ? 'selected' : ''}>Left Sidebar</option>
            <option value="top" ${p.tabBarPosition === 'top' ? 'selected' : ''}>Top Strip</option>
          </select>
        </div>
        <div class="setting-row"><span>Reading Mode appearance</span>
          <select id="set-reader-look">
            <option value="system" ${p.readerLook === 'system' ? 'selected' : ''}>Follow Window</option>
            <option value="light" ${p.readerLook === 'light' ? 'selected' : ''}>Light</option>
            <option value="dark" ${p.readerLook === 'dark' ? 'selected' : ''}>Dark</option>
          </select>
        </div>
        <div class="setting-row"><span>Card frame around page</span>
          <input id="set-card" type="checkbox" ${p.cardFrame ? 'checked' : ''}>
        </div>
        <div class="setting-row"><span>Show Bookmarks bar</span>
          <input id="set-bmbar" type="checkbox" ${p.showBookmarksBar ? 'checked' : ''}>
        </div>
      </div>

      <div class="setting-section">
        <h3>Browsing & Tabs</h3>
        <div class="setting-row"><span>Search engine</span>
          <select id="set-engine">
            <option value="google" ${p.searchEngine === 'google' ? 'selected' : ''}>Google</option>
            <option value="duckduckgo" ${p.searchEngine === 'duckduckgo' ? 'selected' : ''}>DuckDuckGo</option>
            <option value="bing" ${p.searchEngine === 'bing' ? 'selected' : ''}>Bing</option>
            <option value="ecosia" ${p.searchEngine === 'ecosia' ? 'selected' : ''}>Ecosia</option>
            <option value="startpage" ${p.searchEngine === 'startpage' ? 'selected' : ''}>Startpage</option>
            <option value="kagi" ${p.searchEngine === 'kagi' ? 'selected' : ''}>Kagi</option>
            <option value="brave" ${p.searchEngine === 'brave' ? 'selected' : ''}>Brave Search</option>
            <option value="qwant" ${p.searchEngine === 'qwant' ? 'selected' : ''}>Qwant</option>
            <option value="custom" ${p.searchEngine === 'custom' ? 'selected' : ''}>Custom</option>
          </select>
        </div>
        <div class="setting-row"><span>Custom search URL (%s)</span>
          <input id="set-custom-engine" type="text" placeholder="https://example.com/?q=%s" value="${escapeHtml(p.customEngineTemplate || '')}">
        </div>
        <div class="setting-row"><span>Restore tabs on launch</span>
          <input id="set-restore" type="checkbox" ${p.restoreSession ? 'checked' : ''}>
        </div>
        <div class="setting-row"><span>Split View</span>
          <input id="set-split" type="checkbox" ${p.splitViewEnabled ? 'checked' : ''}>
        </div>
        <div class="setting-row"><span>Spaces</span>
          <input id="set-spaces" type="checkbox" ${p.spacesEnabled ? 'checked' : ''}>
        </div>
      </div>

      <div class="setting-section">
        <h3>Privacy & Shield</h3>
        <div class="setting-row"><span>Built-in Ad & Tracker Blocker</span>
          <input id="set-shield" type="checkbox" ${p.adBlockerEnabled ? 'checked' : ''}>
        </div>
        <div>
          <div class="omni-item-sub" style="margin-bottom:4px;">Custom filter domains (one per line, e.g. ||ads.example.com^)</div>
          <textarea id="set-filters" class="setting-textarea">${escapeHtml((p.customFilters || []).join('\n'))}</textarea>
        </div>
      </div>

      <div class="setting-section">
        <h3>Keyboard Shortcuts</h3>
        <div class="omni-item-sub">
          Ctrl+L Address · Ctrl+K Switch Tab · Ctrl+T New Tab · Ctrl+Shift+N Private Tab · Ctrl+W Close · Ctrl+Shift+T Reopen ·
          Ctrl+S Toggle Sidebar · Ctrl+Shift+S Top/Left Tabs · Ctrl+Shift+R Reading Mode · Ctrl+Shift+H Hide Element ·
          Ctrl+Shift+P Floating Video · Ctrl+Alt+N Split View · Ctrl+F Find · Ctrl+H History · Ctrl+J Downloads
        </div>
      </div>
    `;

    const savePatch = (patch) => window.searchAPI.updatePrefs(patch);
    body.querySelector('#set-theme').addEventListener('change', (e) => savePatch({ theme: e.target.value }));
    body.querySelector('#set-tabpos').addEventListener('change', (e) => savePatch({ tabBarPosition: e.target.value }));
    body.querySelector('#set-reader-look').addEventListener('change', (e) => savePatch({ readerLook: e.target.value }));
    body.querySelector('#set-card').addEventListener('change', (e) => savePatch({ cardFrame: e.target.checked }));
    body.querySelector('#set-bmbar').addEventListener('change', (e) => savePatch({ showBookmarksBar: e.target.checked }));
    body.querySelector('#set-engine').addEventListener('change', (e) => savePatch({ searchEngine: e.target.value }));
    body.querySelector('#set-custom-engine').addEventListener('change', (e) => savePatch({ customEngineTemplate: e.target.value }));
    body.querySelector('#set-restore').addEventListener('change', (e) => savePatch({ restoreSession: e.target.checked }));
    body.querySelector('#set-split').addEventListener('change', (e) => savePatch({ splitViewEnabled: e.target.checked }));
    body.querySelector('#set-spaces').addEventListener('change', (e) => savePatch({ spacesEnabled: e.target.checked }));
    body.querySelector('#set-shield').addEventListener('change', (e) => savePatch({ adBlockerEnabled: e.target.checked }));
    body.querySelector('#set-filters').addEventListener('change', (e) => {
      const lines = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      savePatch({ customFilters: lines });
    });
  }
}

// --- Tab Context Menu ---
function showTabContextMenu(event, tabId, isPinned) {
  event.preventDefault();
  const menu = $('tab-menu');
  const splitActive = Boolean(state?.split && state.prefs?.splitViewEnabled);
  menu.innerHTML = `
    <button data-act="pin">${isPinned ? 'Unpin Tab' : 'Pin Tab'}</button>
    <button data-act="dup">Duplicate Tab</button>
    <button data-act="split">${splitActive ? 'Separate Split View' : 'Split Current Page'}</button>
    <button data-act="reload">Reload Tab</button>
    <button data-act="close">${isPinned ? 'Put Pin to Sleep' : 'Close Tab'}</button>
  `;
  menu.style.left = `${Math.min(window.innerWidth - 190, event.clientX)}px`;
  menu.style.top = `${Math.min(window.innerHeight - 190, event.clientY)}px`;
  menu.classList.remove('hidden');

  menu.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      menu.classList.add('hidden');
      if (act === 'pin') window.searchAPI.pinTab(tabId, !isPinned);
      else if (act === 'dup') window.searchAPI.duplicateTab(tabId);
      else if (act === 'split') {
        if (splitActive) window.searchAPI.unsplit();
        else window.searchAPI.splitTab(tabId);
      } else if (act === 'reload') window.searchAPI.reload(tabId, false);
      else if (act === 'close') window.searchAPI.closeTab(tabId);
    });
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#tab-menu')) {
    $('tab-menu').classList.add('hidden');
  }
});

// --- Wire Static Controls ---
$('win-min').addEventListener('click', () => window.searchAPI.minimizeWindow());
$('win-max').addEventListener('click', () => window.searchAPI.maximizeWindow());
$('win-close').addEventListener('click', () => window.searchAPI.closeWindow());

$('btn-toggle-sidebar').addEventListener('click', () => {
  if (!state) return;
  window.searchAPI.updatePrefs({ sidebarCollapsed: !state.prefs.sidebarCollapsed });
});

$('btn-back').addEventListener('click', () => window.searchAPI.goBack());
$('btn-forward').addEventListener('click', () => window.searchAPI.goForward());
$('btn-reload').addEventListener('click', () => window.searchAPI.reload());

$('address-pill').addEventListener('click', () => openModal('address'));
$('btn-reader').addEventListener('click', () => window.searchAPI.toggleReader());
$('btn-veil').addEventListener('click', () => window.searchAPI.startVeilPicker());
$('btn-pip').addEventListener('click', () => window.searchAPI.triggerPiP());
$('btn-split').addEventListener('click', () => {
  if (state?.split) window.searchAPI.unsplit();
  else window.searchAPI.splitTab();
});
$('btn-bookmark').addEventListener('click', () => window.searchAPI.toggleBookmark());
$('btn-shield').addEventListener('click', () => openModal('curtain'));

$('btn-new-tab').addEventListener('click', async () => {
  await window.searchAPI.newTab({ foreground: true });
  openModal('address');
});

$('btn-open-bookmarks').addEventListener('click', () => openModal('bookmarks'));
$('btn-open-history').addEventListener('click', () => openModal('history'));
$('btn-open-downloads').addEventListener('click', () => openModal('downloads'));
$('btn-open-settings').addEventListener('click', () => openModal('settings'));

$('btn-crash-reload').addEventListener('click', () => window.searchAPI.reload(null, false));

$('blank-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = $('blank-input').value.trim();
  if (val) {
    window.searchAPI.navigate(null, val);
    $('blank-input').value = '';
  }
});
$('blank-input').addEventListener('input', () => renderBlankSuggestions());

$('omni-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const picked = omniItems[omniSelectedIdx];
  const val = picked ? picked.url : $('omni-input').value.trim();
  if (val) {
    window.searchAPI.navigate(null, val);
    closeModal();
  }
});
$('omni-input').addEventListener('input', () => refreshAddressList());
$('omni-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    omniSelectedIdx = Math.min(omniItems.length - 1, omniSelectedIdx + 1);
    renderOmniList($('omni-list'), omniItems, (item) => {
      window.searchAPI.navigate(null, item.url);
      closeModal();
    });
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    omniSelectedIdx = Math.max(0, omniSelectedIdx - 1);
    renderOmniList($('omni-list'), omniItems, (item) => {
      window.searchAPI.navigate(null, item.url);
      closeModal();
    });
  }
});

$('switcher-input').addEventListener('input', () => refreshSwitcherList());
$('switcher-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const item = omniItems[omniSelectedIdx];
    if (item) {
      window.searchAPI.selectTab(item.id);
      closeModal();
    }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    omniSelectedIdx = Math.min(omniItems.length - 1, omniSelectedIdx + 1);
    refreshSwitcherList();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    omniSelectedIdx = Math.max(0, omniSelectedIdx - 1);
    refreshSwitcherList();
  }
});

$('panel-close').addEventListener('click', () => closeModal());
$('overlay').addEventListener('click', (e) => {
  if (e.target === $('overlay')) closeModal();
});

// Find Bar
$('find-input').addEventListener('input', (e) => {
  const txt = e.target.value;
  if (txt) window.searchAPI.findInPage(null, txt, { findNext: false });
  else {
    $('find-count').textContent = '';
    window.searchAPI.stopFind();
  }
});
$('find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const txt = $('find-input').value;
    if (txt) window.searchAPI.findInPage(null, txt, { findNext: true, forward: !e.shiftKey });
  } else if (e.key === 'Escape') {
    $('find-bar').classList.add('hidden');
    window.searchAPI.stopFind();
  }
});
$('find-next').addEventListener('click', () => {
  const txt = $('find-input').value;
  if (txt) window.searchAPI.findInPage(null, txt, { findNext: true, forward: true });
});
$('find-prev').addEventListener('click', () => {
  const txt = $('find-input').value;
  if (txt) window.searchAPI.findInPage(null, txt, { findNext: true, forward: false });
});
$('find-close').addEventListener('click', () => {
  $('find-bar').classList.add('hidden');
  window.searchAPI.stopFind();
});

// Sidebar resizer
let resizingSidebar = false;
$('sidebar-resizer').addEventListener('mousedown', (e) => {
  e.preventDefault();
  resizingSidebar = true;
});
window.addEventListener('mousemove', (e) => {
  if (resizingSidebar) {
    window.searchAPI.setSidebarWidth(e.clientX);
  } else if (draggingSplit) {
    const card = $('page-card').getBoundingClientRect();
    if (card.width > 0) {
      const ratio = (e.clientX - card.left) / card.width;
      window.searchAPI.setSplitRatio(ratio);
    }
  }
});
window.addEventListener('mouseup', () => {
  resizingSidebar = false;
  draggingSplit = false;
});

// Split divider drag
let draggingSplit = false;
$('split-divider').addEventListener('mousedown', (e) => {
  e.preventDefault();
  draggingSplit = true;
});
$('split-divider').addEventListener('dblclick', () => {
  window.searchAPI.setSplitRatio(0.5);
});

// Main-process state & UI commands
window.searchAPI.onState((next) => {
  state = next;
  render();
  if (activeModal && ['bookmarks', 'history', 'downloads', 'curtain'].includes(activeModal)) {
    renderPanel(activeModal);
  }
});

window.searchAPI.onCommand((cmd) => {
  if (!cmd) return;
  if (cmd.type === 'focus-address') {
    const tab = activeTab();
    if (tab && !tab.url && !activeModal) {
      $('blank-input').focus();
    } else {
      openModal('address');
    }
  } else if (cmd.type === 'open-switcher') {
    openModal('switcher');
  } else if (cmd.type === 'open-panel') {
    openModal(cmd.panel);
  } else if (cmd.type === 'open-internal') {
    const route = String(cmd.route || '').replace('search://', '');
    if (['bookmarks', 'history', 'downloads', 'settings', 'curtain'].includes(route)) {
      openModal(route);
    }
  } else if (cmd.type === 'open-find') {
    $('find-bar').classList.remove('hidden');
    $('find-input').focus();
    $('find-input').select();
    window.searchAPI.findInPage(null, $('find-input').value || '', { findNext: false });
  } else if (cmd.type === 'find-result') {
    $('find-count').textContent = cmd.matches > 0 ? `${cmd.activeMatchOrdinal}/${cmd.matches}` : '0/0';
  } else if (cmd.type === 'escape') {
    if (activeModal) closeModal();
    if (!$('find-bar').classList.contains('hidden')) {
      $('find-bar').classList.add('hidden');
      window.searchAPI.stopFind();
    }
    $('tab-menu').classList.add('hidden');
  }
});

window.searchAPI.getState().then((initial) => {
  state = initial;
  render();
});
