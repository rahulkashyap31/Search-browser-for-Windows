'use strict';

const { ipcRenderer } = require('electron');

// --- Curtain (Element Hider) Picker ---
let veilActive = false;
let veilOverlay = null;
let veilBadge = null;
let hoveredEl = null;

function ensureVeilUi() {
  if (!veilOverlay) {
    veilOverlay = document.createElement('div');
    veilOverlay.id = 'office-veil-overlay';
    Object.assign(veilOverlay.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '2147483646',
      border: '2px solid #171717',
      background: 'rgba(23, 23, 23, 0.08)',
      borderRadius: '4px',
      boxSizing: 'border-box',
      transition: 'all 40ms ease-out',
      display: 'none'
    });
    document.documentElement.appendChild(veilOverlay);
  }
  if (!veilBadge) {
    veilBadge = document.createElement('div');
    veilBadge.id = 'office-veil-badge';
    Object.assign(veilBadge.style, {
      position: 'fixed',
      top: '12px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#171717',
      color: '#ffffff',
      font: '500 12px/1.4 "Segoe UI", system-ui, sans-serif',
      padding: '6px 12px',
      borderRadius: '999px',
      boxShadow: '0 4px 16px rgba(0,0,0,0.22)',
      pointerEvents: 'none',
      whiteSpace: 'nowrap'
    });
    veilBadge.textContent = 'Click an element to hide it · Esc to cancel';
    document.documentElement.appendChild(veilBadge);
  }
}

function cssEscapeIdent(ident) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(ident);
  }
  return String(ident).replace(/([^\w-])/g, '\\$1');
}

function isSteadyClass(cls) {
  if (!cls || cls.length > 48) return false;
  // Skip obvious CSS-in-JS / random hashes
  if (/^(css|sc|styled|jsx|emotion)-[a-z0-9]+$/i.test(cls)) return false;
  if (/[A-Z]{2,}[a-z0-9]{4,}/.test(cls) && !cls.includes('-')) return false;
  return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(cls);
}

function buildSelector(el) {
  if (!el || el.nodeType !== 1) return null;
  if (el.id && !/^\d/.test(el.id) && el.id.length < 64) {
    const byId = '#' + cssEscapeIdent(el.id);
    try {
      if (document.querySelectorAll(byId).length === 1) return byId;
    } catch {
      // Ignore invalid selector
    }
  }
  const parts = [];
  let cur = el;
  let depth = 0;
  while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 5) {
    const tag = cur.tagName.toLowerCase();
    if (cur.id && !/^\d/.test(cur.id)) {
      parts.unshift('#' + cssEscapeIdent(cur.id));
      break;
    }
    const classes = Array.from(cur.classList || []).filter(isSteadyClass).slice(0, 2);
    let seg = tag;
    if (classes.length > 0) {
      seg += classes.map((c) => '.' + cssEscapeIdent(c)).join('');
    }
    const parent = cur.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
      if (sameTag.length > 1) {
        const idx = sameTag.indexOf(cur) + 1;
        seg += `:nth-of-type(${idx})`;
      }
    }
    parts.unshift(seg);
    cur = parent;
    depth++;
  }
  return parts.join(' > ');
}

function describeElement(el) {
  if (!el) return 'Element';
  const aria = el.getAttribute('aria-label');
  if (aria && aria.trim()) return aria.trim().slice(0, 60);
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = Array.from(el.classList || []).slice(0, 2).map((c) => `.${c}`).join('');
  return `${tag}${id}${cls}`.slice(0, 60);
}

function onVeilMouseMove(e) {
  if (!veilActive) return;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  if (!target || target === veilOverlay || target === veilBadge || target === document.documentElement || target === document.body) {
    return;
  }
  hoveredEl = target;
  const rect = target.getBoundingClientRect();
  ensureVeilUi();
  Object.assign(veilOverlay.style, {
    display: 'block',
    left: `${Math.max(0, rect.left)}px`,
    top: `${Math.max(0, rect.top)}px`,
    width: `${Math.max(0, rect.width)}px`,
    height: `${Math.max(0, rect.height)}px`
  });
  veilBadge.textContent = `Hide ${describeElement(target)} · Esc to cancel`;
}

function onVeilClick(e) {
  if (!veilActive) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  const target = hoveredEl || document.elementFromPoint(e.clientX, e.clientY);
  if (!target || target === document.documentElement || target === document.body) return;
  const selector = buildSelector(target);
  if (selector) {
    const rect = target.getBoundingClientRect();
    const note = `${Math.round(rect.width)}×${Math.round(rect.height)}`;
    target.style.setProperty('display', 'none', 'important');
    ipcRenderer.send('search:veil-picked', {
      selector,
      label: describeElement(target),
      note
    });
  }
  stopVeilPicker();
}

function onVeilKeyDown(e) {
  if (!veilActive) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    stopVeilPicker();
    ipcRenderer.send('search:veil-cancelled');
  }
}

function onVeilContextMenu(e) {
  if (!veilActive) return;
  e.preventDefault();
  stopVeilPicker();
  ipcRenderer.send('search:veil-cancelled');
}

function startVeilPicker() {
  if (veilActive) return;
  veilActive = true;
  ensureVeilUi();
  document.addEventListener('mousemove', onVeilMouseMove, true);
  document.addEventListener('click', onVeilClick, true);
  document.addEventListener('keydown', onVeilKeyDown, true);
  document.addEventListener('contextmenu', onVeilContextMenu, true);
}

function stopVeilPicker() {
  if (!veilActive) return;
  veilActive = false;
  hoveredEl = null;
  document.removeEventListener('mousemove', onVeilMouseMove, true);
  document.removeEventListener('click', onVeilClick, true);
  document.removeEventListener('keydown', onVeilKeyDown, true);
  document.removeEventListener('contextmenu', onVeilContextMenu, true);
  if (veilOverlay) {
    veilOverlay.remove();
    veilOverlay = null;
  }
  if (veilBadge) {
    veilBadge.remove();
    veilBadge = null;
  }
}

// --- Reading Mode (ported from Reader.swift) ---
const READER_CSS = `
:root{color-scheme:light;--r-ground:#fff;--r-ink:#171717;--r-quiet:#a3a3a3;--r-aside:#555;--r-rule:#e8e8e8;--r-code:#f5f5f5;--r-picture:none}
@media (prefers-color-scheme:dark){:root:not([data-office-look=light]){color-scheme:dark;--r-ground:#1c1c1c;--r-ink:#e0e0e0;--r-quiet:#8a8a8a;--r-aside:#a8a8a8;--r-rule:#333;--r-code:#2a2a2a;--r-picture:brightness(.92)}}
:root[data-office-look=dark]{color-scheme:dark;--r-ground:#1c1c1c;--r-ink:#e0e0e0;--r-quiet:#8a8a8a;--r-aside:#a8a8a8;--r-rule:#333;--r-code:#2a2a2a;--r-picture:brightness(.92)}
html,body{background:var(--r-ground) !important;margin:0 !important;padding:0 !important;min-height:100vh}
#office-reader{max-width:38em;margin:0 auto;padding:72px 24px 140px;font:400 18px/1.72 Georgia,"Times New Roman",serif;color:var(--r-ink)}
#office-reader h1{font:600 30px/1.24 "Segoe UI",system-ui,sans-serif;margin:0 0 8px;letter-spacing:-0.01em}
#office-reader .office-from{font:400 12px/1 "Segoe UI",system-ui,sans-serif;color:var(--r-quiet);margin:0 0 40px;text-transform:uppercase;letter-spacing:.06em}
#office-reader p{margin:0 0 1.35em}
#office-reader img,#office-reader video,#office-reader iframe{max-width:100%;height:auto;border-radius:6px;margin:1.6em 0;display:block}
#office-reader img{filter:var(--r-picture)}
#office-reader a{color:var(--r-ink);text-underline-offset:3px}
#office-reader h2,#office-reader h3{font:600 20px/1.3 "Segoe UI",system-ui,sans-serif;margin:2em 0 .6em}
#office-reader pre,#office-reader code{font-family:Consolas,monospace;font-size:14px}
#office-reader pre{background:var(--r-code);padding:14px;border-radius:8px;overflow:auto}
#office-reader blockquote{margin:1.6em 0;padding-left:1.2em;border-left:2px solid var(--r-rule);color:var(--r-aside)}
#office-reader ul,#office-reader ol{margin:0 0 1.35em;padding-left:1.4em}
#office-reader ul{list-style:disc outside}
#office-reader ol{list-style:decimal outside}
#office-reader hr{border:0;border-top:1px solid var(--r-rule);margin:2.4em 0}
`;

let readerSnapshot = null;

function scoreCandidate(el) {
  const text = (el.innerText || '').trim();
  if (text.length < 180) return -1;
  let linkChars = 0;
  for (const a of el.querySelectorAll('a')) {
    linkChars += (a.innerText || '').length;
  }
  const paragraphs = el.querySelectorAll('p').length;
  const prose = text.length - linkChars * 1.4;
  return prose + paragraphs * 40;
}

function toggleReaderMode(look = 'system') {
  const existing = document.getElementById('office-reader');
  if (existing && readerSnapshot) {
    document.head.innerHTML = readerSnapshot.head;
    document.body.innerHTML = readerSnapshot.body;
    document.documentElement.removeAttribute('data-office-look');
    readerSnapshot = null;
    ipcRenderer.send('search:reader-state', { active: false });
    return;
  }

  const candidates = Array.from(document.querySelectorAll('article, main, [role="main"], .post-content, .article-body, .entry-content, section, div'));
  let best = document.querySelector('article') || document.querySelector('main');
  let bestScore = best ? scoreCandidate(best) : -1;
  for (const cand of candidates) {
    if (['NAV', 'HEADER', 'FOOTER', 'ASIDE'].includes(cand.tagName)) continue;
    const sc = scoreCandidate(cand);
    if (sc > bestScore) {
      bestScore = sc;
      best = cand;
    }
  }

  if (!best || bestScore < 120) {
    best = document.body;
  }

  const clone = best.cloneNode(true);
  for (const junk of clone.querySelectorAll('script, style, nav, aside, footer, form, button, [role="navigation"], [aria-hidden="true"]')) {
    junk.remove();
  }

  readerSnapshot = {
    head: document.head ? document.head.innerHTML : '',
    body: document.body ? document.body.innerHTML : ''
  };

  if (look === 'system') document.documentElement.removeAttribute('data-office-look');
  else document.documentElement.setAttribute('data-office-look', look);

  const styleSheets = document.querySelectorAll('style, link[rel~="stylesheet" i]');
  styleSheets.forEach((s) => {
    if (!s.id || !s.id.startsWith('office-')) s.remove();
  });

  const style = document.createElement('style');
  style.id = 'office-reader-sheet';
  style.textContent = READER_CSS;
  (document.head || document.documentElement).appendChild(style);

  const wrap = document.createElement('div');
  wrap.id = 'office-reader';
  const h1 = document.createElement('h1');
  h1.textContent = document.title || location.hostname;
  const from = document.createElement('p');
  from.className = 'office-from';
  from.textContent = location.hostname.replace(/^www\./, '');
  wrap.appendChild(h1);
  wrap.appendChild(from);
  wrap.appendChild(clone);

  document.body.innerHTML = '';
  document.body.appendChild(wrap);
  window.scrollTo(0, 0);
  ipcRenderer.send('search:reader-state', { active: true });
}

// --- Picture in Picture ---
async function triggerVideoPiP() {
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }
    const videos = Array.from(document.querySelectorAll('video')).filter((v) => v.readyState > 0);
    if (videos.length === 0) return;
    videos.sort((a, b) => {
      const aScore = (!a.paused ? 1e9 : 0) + a.clientWidth * a.clientHeight;
      const bScore = (!b.paused ? 1e9 : 0) + b.clientWidth * b.clientHeight;
      return bScore - aScore;
    });
    const target = videos[0];
    if (target && typeof target.requestPictureInPicture === 'function') {
      await target.requestPictureInPicture();
    }
  } catch {
    // Ignore if browser policy blocks non-gesture PiP
  }
}

ipcRenderer.on('search:start-veil', () => startVeilPicker());
ipcRenderer.on('search:stop-veil', () => stopVeilPicker());
ipcRenderer.on('search:toggle-reader', (_e, look) => toggleReaderMode(look));
ipcRenderer.on('search:pip-video', () => triggerVideoPiP());
