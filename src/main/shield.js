'use strict';

const { normalizeHost } = require('./engine');

// Ported from Sources/Search/Shield.swift: third-party ad & tracker domains
const UNWANTED_DOMAINS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'googletagservices.com', 'google-analytics.com', 'googletagmanager.com',
  'adservice.google.com', 'amazon-adsystem.com', 'adnxs.com', 'adsrvr.org',
  'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com',
  'rubiconproject.com', 'pubmatic.com', 'openx.net', 'casalemedia.com',
  'smartadserver.com', 'sharethrough.com', 'indexww.com', 'bidswitch.net',
  '33across.com', 'teads.tv', 'moatads.com', 'adroll.com',
  'scorecardresearch.com', 'quantserve.com', 'chartbeat.com',
  'hotjar.com', 'mouseflow.com', 'fullstory.com', 'clarity.ms',
  'mixpanel.com', 'amplitude.com', 'segment.com', 'segment.io',
  'branch.io', 'appsflyer.com', 'adjust.com', 'analytics.tiktok.com',
  'connect.facebook.net', 'ads-twitter.com', 'analytics.twitter.com',
  'intergient.com', 'btloader.com', 'ad-delivery.net', 'mentorsticks.com',
  'dns-finder.com', 'confiant-integrations.net', 'cloudflareinsights.com',
  'smartclip.net', 'imrworldwide.com'
];

// Generic cosmetic ad slots from Shield.swift
const GENERIC_SLOTS = [
  '.adsbygoogle', 'ins.adsbygoogle', '[id^="google_ads_"]',
  '[id^="div-gpt-ad"]', '[id^="taboola-"]', '#taboola-below-article',
  'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication"]',
  'iframe[src*="amazon-adsystem"]',
  '.ad-slot', '.ad-slot-container', '.top-banner-ad-container',
  '.ad-leaderboard', '.ad-billboard', '.ad-giga', '.ad-mpu', '.ad-mrec',
  '.ad-unit', '.adunit', '.adslot', '.dfp-ad', '.gpt-ad', '.w_ad'
];

const SITE_SLOTS = [
  { hosts: ['as.com', 'elpais.com'], selector: '.ad' },
  { hosts: ['theguardian.com'], selector: '.top-fronts-banner-ad-container' },
  { hosts: ['independent.co.uk', 'the-independent.com'], selector: '#billboard-wrapper' },
  { hosts: ['cnn.com'], selector: '.ad-slot-header__wrapper' },
  { hosts: ['albumoftheyear.org'], selector: '.headerAd, .homePageAdSquare' },
  {
    hosts: ['reddit.com'],
    selector: 'shreddit-ad-post, shreddit-comments-page-ad, shreddit-sidebar-ad, shreddit-dynamic-ad-link, comment-tree-ad, .promotedlink'
  }
];

function hostMatches(domain, host) {
  if (!domain || !host) return false;
  const cleanHost = host.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  const cleanDomain = domain.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  if (cleanHost === cleanDomain) return true;
  return cleanDomain.includes('.') && cleanHost.endsWith('.' + cleanDomain);
}

function parseCustomFilterLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('#')) return null;
  if (trimmed.startsWith('||') && trimmed.endsWith('^')) {
    return { type: 'domain', value: trimmed.slice(2, -1).toLowerCase() };
  }
  if (trimmed.startsWith('||')) {
    return { type: 'domain', value: trimmed.slice(2).replace(/\^.*$/, '').toLowerCase() };
  }
  return { type: 'substring', value: trimmed.toLowerCase() };
}

class Shield {
  constructor(store) {
    this.store = store;
    this.attachedSessions = new WeakSet();
    this.blockedByWebContents = new Map();
    this.pageHostByWebContents = new Map();
  }

  get enabled() {
    return this.store.prefs.adBlockerEnabled !== false;
  }

  isPaused(host) {
    if (!host) return false;
    for (const pausedHost of this.store.shieldPaused) {
      if (hostMatches(pausedHost, host)) return true;
    }
    return false;
  }

  setPageHost(webContentsId, rawUrl) {
    const host = normalizeHost(rawUrl);
    if (host) {
      this.pageHostByWebContents.set(webContentsId, host);
    }
    return host;
  }

  resetCount(webContentsId) {
    this.blockedByWebContents.set(webContentsId, 0);
  }

  getBlockedCount(webContentsId) {
    return this.blockedByWebContents.get(webContentsId) || 0;
  }

  clearWebContents(webContentsId) {
    this.blockedByWebContents.delete(webContentsId);
    this.pageHostByWebContents.delete(webContentsId);
  }

  shouldBlock(requestUrl, pageUrl, resourceType = '') {
    if (!this.enabled) return false;
    // Never block top-level document navigations
    if (resourceType === 'mainFrame') return false;

    let reqUrl;
    try {
      reqUrl = new URL(requestUrl);
    } catch {
      return false;
    }
    if (reqUrl.protocol !== 'http:' && reqUrl.protocol !== 'https:') return false;

    const reqHost = reqUrl.hostname.toLowerCase().replace(/^www\./, '');
    const pageHost = normalizeHost(pageUrl);
    if (pageHost && this.isPaused(pageHost)) return false;

    // First-party check: never block a domain matching the page itself
    const isThirdParty = !pageHost || (!hostMatches(pageHost, reqHost) && !hostMatches(reqHost, pageHost));
    if (isThirdParty) {
      for (const bad of UNWANTED_DOMAINS) {
        if (hostMatches(bad, reqHost)) return true;
      }
    }

    // YouTube ad tracking & log endpoints
    if (reqHost.endsWith('youtube.com') || reqHost.endsWith('googlevideo.com')) {
      const p = reqUrl.pathname;
      if (p.startsWith('/api/stats/ads') || p.startsWith('/pagead/') || p.startsWith('/ptracking')) {
        return true;
      }
    }

    // Custom user filters
    const custom = Array.isArray(this.store.prefs.customFilters) ? this.store.prefs.customFilters : [];
    const lowerFull = requestUrl.toLowerCase();
    for (const line of custom) {
      const rule = parseCustomFilterLine(line);
      if (!rule) continue;
      if (rule.type === 'domain' && hostMatches(rule.value, reqHost)) return true;
      if (rule.type === 'substring' && lowerFull.includes(rule.value)) return true;
    }

    return false;
  }

  cosmeticCssForHost(host) {
    if (!this.enabled || !host || this.isPaused(host)) return '';
    const selectors = [...GENERIC_SLOTS];
    for (const entry of SITE_SLOTS) {
      if (entry.hosts.some((h) => hostMatches(h, host))) {
        selectors.push(entry.selector);
      }
    }
    return `${selectors.join(', ')}{display:none !important;}`;
  }

  attachSession(ses) {
    if (!ses || this.attachedSessions.has(ses)) return;
    this.attachedSessions.add(ses);
    ses.webRequest.onBeforeRequest((details, callback) => {
      try {
        const wcId = details.webContentsId;
        const pageUrl =
          details.referrer ||
          (wcId != null && this.pageHostByWebContents.has(wcId)
            ? `https://${this.pageHostByWebContents.get(wcId)}/`
            : '');
        if (this.shouldBlock(details.url, pageUrl, details.resourceType)) {
          if (wcId != null) {
            this.blockedByWebContents.set(wcId, (this.blockedByWebContents.get(wcId) || 0) + 1);
          }
          callback({ cancel: true });
          return;
        }
      } catch {
        // Never crash on malformed request metadata
      }
      callback({ cancel: false });
    });
  }
}

module.exports = {
  Shield,
  UNWANTED_DOMAINS,
  GENERIC_SLOTS,
  hostMatches,
  parseCustomFilterLine
};
