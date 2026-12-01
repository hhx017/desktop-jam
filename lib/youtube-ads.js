// Automatisches Überspringen von YouTube-Werbung im eingebetteten Player.
//
// Die Hilfe macht genau eine Sache: Sie betätigt den von YouTube selbst
// angebotenen Knopf „Werbung überspringen", sobald er sichtbar ist.
// Kein Eingriff in den Videostream, kein Spulen, kein Stummschalten,
// keine externen Filterlisten, keine Tastatureingaben und kein Fokuswechsel.
'use strict';

const YOUTUBE_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
]);

// YouTube hält die Player-Steuerung in Shadow Roots. Die Selektoren werden
// deshalb in jedem erreichbaren Root gesucht, nicht nur im Haupt-Dokument.
// Die Reihenfolge folgt den aktuell gebräuchlichen Bezeichnungen.
const SKIP_SELECTORS = [
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  'button.ytp-ad-skip-button',
  '.ytp-ad-skip-button-container button',
  'button.ytp-ad-skip-button-text',
  '.ytp-ad-skip-tracker-button',
  'button[aria-label*="Skip ad" i]',
  'button[aria-label*="Skip ads" i]',
  'button[aria-label*="Werbung überspringen" i]',
  'button[aria-label*="Anzeige überspringen" i]',
];

// Nur diese Merkmale dürfen einen Klick auslösen. Allgemeine
// „Überspringen"-Knöpfe der normalen Oberfläche bleiben unberührt.
const AD_MARKERS = [
  '.ad-showing',
  '.ytp-ad-player-overlay',
  '.ytp-ad-preview-container',
  '.ytp-ad-overlay-container',
  '.ytp-ad-skip-button',
  '.ytp-skip-ad-button',
  'button[aria-label*="Skip ad" i]',
  'button[aria-label*="Werbung überspringen" i]',
];

/** Nur echte YouTube-Seiten dürfen verändert werden. */
function isYouTubeUrl(raw) {
  try {
    const url = new URL(String(raw));
    return url.protocol === 'https:' && YOUTUBE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** Findet alle erreichbaren Shadow Roots – YouTube verschachtelt sie mehrfach. */
const ROOTS_SOURCE = `
  function roots() {
    const seen = new Set([document]);
    const queue = [document];
    while (queue.length) {
      const root = queue.shift();
      let nodes;
      try { nodes = root.querySelectorAll('*'); } catch (_) { continue; }
      for (const el of nodes) {
        if (el.shadowRoot && !seen.has(el.shadowRoot)) {
          seen.add(el.shadowRoot);
          queue.push(el.shadowRoot);
        }
      }
    }
    return [...seen];
  }
`;

/** Skript: erkennt Werbung und klickt ausschließlich den Skip-Knopf. */
function adScript() {
  const skip = JSON.stringify(SKIP_SELECTORS);
  const markers = JSON.stringify(AD_MARKERS);

  return `(function () {
  const skipSelectors = ${skip};
  const adMarkers = ${markers};
  const STATE_ID = '__desktopJamSkipState';
  const stats = { skipped: 0, active: false };
  ${ROOTS_SOURCE}

  let state = window[STATE_ID];
  if (!state || typeof state !== 'object') {
    state = { clicked: new WeakMap() };
    window[STATE_ID] = state;
  }
  if (!state.clicked || typeof state.clicked.has !== 'function') {
    state.clicked = new WeakMap();
  }

  function visible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function' || el.disabled) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    } catch (_) { return false; }
  }

  function matches(list, selectors) {
    const found = new Set();
    for (const root of list) {
      for (const selector of selectors) {
        let nodes;
        try { nodes = root.querySelectorAll(selector); } catch (_) { continue; }
        for (const el of nodes) found.add(el);
      }
    }
    return [...found];
  }

  const list = roots();
  let adShowing = false;
  for (const el of matches(list, adMarkers)) {
    if (el.classList && el.classList.contains('ad-showing')) adShowing = true;
    else if (visible(el)) adShowing = true;
  }
  stats.active = adShowing;

  // Nur bei erkannter Werbung klicken und denselben Knopf nicht mehrfach.
  if (adShowing) {
    const now = Date.now();
    for (const el of matches(list, skipSelectors)) {
      if (!visible(el)) continue;
      const last = state.clicked.get(el) || 0;
      if (now - last < 1500) continue;
      try {
        el.click();
        state.clicked.set(el, now);
        stats.skipped++;
      } catch (_) { /* Knopf gerade neu aufgebaut */ }
    }
  }

  return JSON.stringify(stats);
})()`;
}

/**
 * Beobachtet einen Player-Tab. Die Rückrufe werden nur im Hauptprozess
 * ausgeführt; die Seite selbst bekommt keinen Zugriff auf Electron-APIs.
 */
function create(webContents, options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => {};
  const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => false;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  const stats = { skips: 0 };
  let disposed = false;
  let running = false;

  function isReady() {
    return !disposed && webContents && !webContents.isDestroyed() && isYouTubeUrl(webContents.getURL());
  }

  async function tick() {
    if (disposed || running || !isEnabled() || !isReady()) return;
    running = true;
    try {
      const raw = await webContents.executeJavaScript(adScript());
      const result = JSON.parse(typeof raw === 'string' ? raw : '{}');
      const skipped = Number(result.skipped) || 0;
      if (!skipped) return;
      stats.skips += skipped;
      log(`Werbung übersprungen: ${stats.skips}`);
      onChange({ ...stats });
    } catch {
      // Seitenwechsel laufen – der nächste Takt trifft die fertige Seite.
    } finally {
      running = false;
    }
  }

  const onDomReady = () => {
    // YouTube baut seine Player-Oberfläche erst nach dom-ready auf.
    for (const delay of [0, 150, 400, 900]) {
      setTimeout(() => { tick().catch(() => {}); }, delay).unref?.();
    }
  };
  webContents.on('dom-ready', onDomReady);

  const timer = setInterval(() => { tick().catch(() => {}); }, 350);
  const onDestroyed = () => dispose();
  webContents.on('destroyed', onDestroyed);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    try { webContents.removeListener('dom-ready', onDomReady); } catch { /* egal */ }
    try { webContents.removeListener('destroyed', onDestroyed); } catch { /* egal */ }
  }

  return { stats, tick, dispose };
}

module.exports = { isYouTubeUrl, adScript, SKIP_SELECTORS, AD_MARKERS, create };
