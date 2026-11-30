'use strict';

const ENGINES = {
  google: { id: 'google', title: 'Google', template: 'https://www.google.com/search?q=%s' },
  duckduckgo: { id: 'duckduckgo', title: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  bing: { id: 'bing', title: 'Bing', template: 'https://www.bing.com/search?q=%s' },
  ecosia: { id: 'ecosia', title: 'Ecosia', template: 'https://www.ecosia.org/search?q=%s' },
  startpage: { id: 'startpage', title: 'Startpage', template: 'https://www.startpage.com/sp/search?query=%s' },
  kagi: { id: 'kagi', title: 'Kagi', template: 'https://kagi.com/search?q=%s' },
  brave: { id: 'brave', title: 'Brave Search', template: 'https://search.brave.com/search?q=%s' },
  qwant: { id: 'qwant', title: 'Qwant', template: 'https://www.qwant.com/?q=%s' },
  custom: { id: 'custom', title: 'Custom', template: '' }
};

function normalizeCustomTemplate(raw) {
  let text = String(raw || '').trim().replace(/\{searchTerms\}/g, '%s');
  if (text && !text.includes('://')) {
    text = 'https://' + text;
  }
  return text;
}

function acceptsCustomTemplate(template) {
  const trimmed = String(template || '').trim();
  if (!trimmed.includes('%s')) return false;
  try {
    const a = new URL(trimmed.replace(/%s/g, 'a'));
    const b = new URL(trimmed.replace(/%s/g, 'b'));
    return (a.protocol === 'http:' || a.protocol === 'https:') && Boolean(a.hostname) && a.hostname === b.hostname;
  } catch {
    return false;
  }
}

function getTemplate(engineId, customTemplate = '') {
  if (engineId === 'custom') {
    const written = normalizeCustomTemplate(customTemplate);
    return acceptsCustomTemplate(written) ? written : ENGINES.google.template;
  }
  return (ENGINES[engineId] || ENGINES.google).template;
}

function buildSearchUrl(query, engineId = 'google', customTemplate = '') {
  const words = String(query || '').trim();
  if (!words) return null;
  const tpl = getTemplate(engineId, customTemplate);
  return tpl.replace(/%s/g, encodeURIComponent(words));
}

const KNOWN_TLDS = new Set([
  'com', 'org', 'net', 'io', 'dev', 'app', 'ai', 'co', 'edu', 'gov', 'mil',
  'me', 'info', 'biz', 'xyz', 'uk', 'de', 'fr', 'jp', 'ca', 'au', 'in', 'nl',
  'se', 'no', 'fi', 'dk', 'es', 'it', 'br', 'ru', 'ch', 'at', 'be', 'pl',
  'tv', 'gg', 'sh', 'cc', 'ly', 'to', 'so', 'fm', 'is', 'us', 'eu', 'cloud',
  'design', 'studio', 'page', 'site', 'online', 'tech', 'blog', 'news', 'local'
]);

function looksLikeHost(candidate) {
  if (!candidate || /\s/.test(candidate)) return false;
  const hostPort = candidate.split('/')[0].split('?')[0].split('#')[0];
  const withoutPort = hostPort.replace(/:\d{1,5}$/, '');
  if (!withoutPort) return false;
  if (withoutPort === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(withoutPort)) {
    return withoutPort.split('.').every((oct) => Number(oct) >= 0 && Number(oct) <= 255);
  }
  if (/^\[[0-9a-fA-F:]+\]$/.test(withoutPort)) return true;
  if (!withoutPort.includes('.')) return false;
  if (withoutPort.startsWith('.') || withoutPort.endsWith('.') || withoutPort.includes('..')) return false;
  const labels = withoutPort.split('.');
  if (labels.some((l) => !/^[a-zA-Z0-9-]+$/.test(l))) return false;
  const tld = labels[labels.length - 1].toLowerCase();
  if (tld.length < 2) return false;
  // Explicit port or path after a valid domain counts even for uncommon TLDs
  if (hostPort !== withoutPort || candidate.includes('/')) return true;
  return KNOWN_TLDS.has(tld) || labels.length >= 2;
}

/**
 * Resolves user omnibox input into a safe navigable URL or search query URL.
 */
function resolveInput(rawInput, engineId = 'google', customTemplate = '') {
  const input = String(rawInput || '').trim();
  if (!input) return null;

  // Internal search:// pages
  if (/^search:\/\/[a-z0-9-]+/i.test(input)) {
    return input.toLowerCase();
  }

  // Explicit safe schemes
  if (/^(https?|file|about):/i.test(input)) {
    try {
      const parsed = new URL(input);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:' || parsed.protocol === 'about:') {
        return parsed.toString();
      }
    } catch {
      // Fall through to search
    }
  }

  // Windows file path e.g. C:\Users\...
  if (/^[a-zA-Z]:[\\/]/.test(input)) {
    const normalized = input.replace(/\\/g, '/');
    return 'file:///' + encodeURI(normalized);
  }

  // Host/URL without scheme
  if (!/\s/.test(input) && !input.includes('://') && looksLikeHost(input)) {
    const scheme = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(input)
      ? 'http://'
      : 'https://';
    try {
      return new URL(scheme + input).toString();
    } catch {
      // Fall through to search
    }
  }

  return buildSearchUrl(input, engineId, customTemplate);
}

function formatDisplayHost(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank') return '';
  if (rawUrl.startsWith('search://')) return rawUrl;
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'file:') return decodeURIComponent(u.pathname.split('/').pop() || 'Local File');
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function normalizeHost(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  } catch {
    return null;
  }
}

module.exports = {
  ENGINES,
  normalizeCustomTemplate,
  acceptsCustomTemplate,
  getTemplate,
  buildSearchUrl,
  resolveInput,
  formatDisplayHost,
  normalizeHost,
  looksLikeHost
};
