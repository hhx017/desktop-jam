// Eingebetteter Medienplayer für YouTube und Spotify.
//
// Der Player ist eine WebContentsView innerhalb des Jam-Fensters – kein
// zusätzliches Fenster. Er sitzt in einer Leiste rechts in der Oberfläche,
// nimmt deren Platz ein und wird nie aktiviert. Dadurch wird ein laufendes
// Spiel nicht unterbrochen, und es werden keine Tasten an andere Programme
// gesendet.
'use strict';

const { WebContentsView, screen } = require('electron');
const { playerUrl, providerOf, allowedPlayerUrl } = require('./player-url');
const youtubeAds = require('./youtube-ads');

const RAIL_WIDTH = 420;

// Schlanke Scrollbalken für die fremden Player-Seiten. Electron darf CSS auch
// in YouTube/Spotify injizieren; die Seiten selbst bleiben unangetastet.
const PLAYER_SCROLLBAR_CSS = `
  *, *::before, *::after { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.26) transparent; }
  ::-webkit-scrollbar { width: 8px !important; height: 8px !important; }
  ::-webkit-scrollbar-track { background: transparent !important; }
  ::-webkit-scrollbar-thumb {
    background: rgba(255,255,255,.24) !important;
    background-clip: padding-box !important;
    border: 2px solid transparent !important;
    border-radius: 8px !important;
  }
  ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,.42) !important; background-clip: padding-box !important; }
  ::-webkit-scrollbar-corner { background: transparent !important; }
  @media (prefers-color-scheme: light) {
    *, *::before, *::after { scrollbar-color: rgba(0,0,0,.25) transparent; }
    ::-webkit-scrollbar-thumb { background: rgba(0,0,0,.22) !important; background-clip: padding-box !important; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(0,0,0,.4) !important; background-clip: padding-box !important; }
  }
`;

let parentWin = null; // Jam-Fenster
let view = null;      // WebContentsView des Players
let attached = false;
let originalWidth = null;
let lastRailWidth = null;
let preferredRailWidth = RAIL_WIDTH; // gemerkte Breite aus der Oberfläche
let media = null;     // { provider, url, target }
let activeProvider = null; // Provider, für den die View gerade geladen wurde
let adBlockEnabled = true; // experimentelle YouTube-Werbehilfe
let adController = null;
let adStats = { skips: 0 };
let log = () => {};

function setLogger(fn) {
  if (typeof fn === 'function') log = fn;
}

/** Gemerkte Leistenbreite, damit das Fenster beim ersten Öffnen passend breit wird. */
function setPreferredWidth(width) {
  const n = Math.round(Number(width));
  if (Number.isFinite(n)) preferredRailWidth = Math.min(900, Math.max(320, n));
}

function setAnchorWindow(anchorWindow) {
  parentWin = anchorWindow;
  if (!parentWin || parentWin.isDestroyed()) return;
  parentWin.on('closed', () => {
    parentWin = null;
    view = null;
    attached = false;
    originalWidth = null;
    lastRailWidth = null;
    media = null;
    activeProvider = null;
    if (adController) {
      adController.dispose();
      adController = null;
    }
  });
}

function ensureView() {
  if (view) return view;
  const playerView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Ton darf auch ohne Klick starten; wichtig beim automatischen Weiterlauf.
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  });
  // Keine Popups und keine Navigation zu fremden Zielen aus der Player-Seite.
  playerView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  playerView.webContents.on('will-navigate', (event, url) => {
    if (!allowedPlayerUrl(url)) {
      event.preventDefault();
      log('Player-Navigation blockiert:', url);
    }
  });
  playerView.webContents.on('dom-ready', () => {
    playerView.webContents.insertCSS(PLAYER_SCROLLBAR_CSS).catch((err) => {
      log('Scrollbar konnte nicht angepasst werden:', err.message);
    });
  });
  // Nur lokal im Player-Tab: den vorhandenen „Werbung überspringen"-Knopf
  // betätigen. Keine externen Dienste und kein Eingriff in den Videostream.
  adController = youtubeAds.create(playerView.webContents, {
    log: (...parts) => log('YouTube-Werbung:', ...parts),
    isEnabled: () => adBlockEnabled,
    onChange: (stats) => {
      adStats = stats;
      if (parentWin && !parentWin.isDestroyed()) {
        parentWin.webContents.send('player:ads', stats);
      }
    },
  });
  view = playerView;
  return view;
}

function notifyRenderer(provider) {
  if (!parentWin || parentWin.isDestroyed()) return;
  if (provider) parentWin.webContents.send('player:dock', provider);
  else parentWin.webContents.send('player:undock');
}

function load(v, url) {
  v.webContents.loadURL(url).catch((err) => {
    // YouTube leitet Watch-Links weiter; der abgebrochene erste Aufruf ist normal.
    if (!/ERR_ABORTED/.test(err.message)) log('Player konnte Lied nicht laden:', err.message);
  });
}

/**
 * Bindet den Player in die rechte Leiste des Jam-Fensters ein. Die Oberfläche
 * bekommt Bescheid und meldet anschließend die genauen Maße zurück.
 */
function dock(provider) {
  const home = provider === 'youtube' ? 'https://www.youtube.com/'
    : provider === 'spotify' ? 'https://open.spotify.com/' : null;
  if (!home || !parentWin || parentWin.isDestroyed()) return false;

  const playerView = ensureView();
  const wasAttached = attached;

  // Providerwechsel: die vorhandene Leiste mit der neuen Startseite füllen.
  // Kein neues Fenster, kein zweites Einblenden, keine Änderung der Breite.
  if (activeProvider !== provider) {
    media = null;
    load(playerView, home);
  }
  activeProvider = provider;

  if (!attached) {
    parentWin.contentView.addChildView(playerView);
    attached = true;
  }

  // Nur beim ersten Einblenden Platz schaffen – ein Wechsel lässt alles stehen.
  if (!wasAttached && !parentWin.isMaximized()) {
    const bounds = parentWin.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const targetWidth = Math.min(bounds.width + preferredRailWidth, area.width);
    if (targetWidth > bounds.width) {
      if (originalWidth === null) originalWidth = bounds.width;
      parentWin.setBounds({ ...bounds, width: targetWidth });
    }
  }

  notifyRenderer(provider);
  log(wasAttached
    ? `Player-Leiste auf ${provider} gewechselt`
    : `Player in der Jam-Oberfläche geöffnet: ${provider}`);
  return true;
}

/** Maße der Leiste aus der Oberfläche auf die View übertragen. */
function viewBounds(bounds) {
  if (!attached || !view || !bounds) return false;
  const width = Math.max(1, Math.round(Number(bounds.width) || 0));
  const height = Math.max(1, Math.round(Number(bounds.height) || 0));

  // Wurde die Leiste vom Nutzer breiter oder schmaler gezogen, passt sich die
  // Fensterbreite an – die Jam-Oberfläche selbst behält ihre Breite.
  if (parentWin && !parentWin.isDestroyed() && !parentWin.isMaximized() &&
      lastRailWidth !== null && width !== lastRailWidth) {
    const winBounds = parentWin.getBounds();
    const area = screen.getDisplayMatching(winBounds).workArea;
    const wanted = Math.min(area.width, Math.max(400, winBounds.width + (width - lastRailWidth)));
    const x = Math.max(area.x, Math.min(winBounds.x, area.x + area.width - wanted));
    parentWin.setBounds({ ...winBounds, x, width: wanted });
  }
  lastRailWidth = width;

  view.setBounds({
    x: Math.round(Number(bounds.x) || 0),
    y: Math.round(Number(bounds.y) || 0),
    width,
    height,
  });
  return true;
}

/** Player aus der Oberfläche lösen und die Fensterbreite zurückgeben. */
function undock() {
  if (attached && view && parentWin && !parentWin.isDestroyed()) {
    parentWin.contentView.removeChildView(view);
  }
  attached = false;
  // Erst die Oberfläche informieren, dann die Fensterbreite zurückgeben – so
  // meldet ein ausgelöstes resize() keine Maße mehr für eine ausgeblendete Leiste.
  notifyRenderer(null);
  if (originalWidth !== null && parentWin && !parentWin.isDestroyed() && !parentWin.isMaximized()) {
    parentWin.setBounds({ ...parentWin.getBounds(), width: originalWidth });
  }
  originalWidth = null;
  lastRailWidth = null;
  return true;
}

/** Lädt ein Lied in den eingebetteten Player. */
function open(target) {
  const url = playerUrl(target);
  if (!url) return { ok: false, reason: 'unerlaubtes Ziel' };
  const provider = providerOf(target);
  const playerView = ensureView();
  media = { provider, url, target };
  activeProvider = provider;
  if (!attached) dock(provider);
  load(playerView, url);
  log(`Player öffnet ${provider}: ${url}`);
  return { ok: true };
}

/** Stoppt die Wiedergabe, ohne die Leiste oder andere Fenster zu berühren. */
function stop() {
  media = null;
  activeProvider = null;
  if (view) {
    view.webContents.loadURL('about:blank').catch(() => {});
  }
  return { ok: true };
}

/** Zustand des Players – unabhängig vom aktivierten Fenster. */
function status() {
  const active = Boolean(media && view);
  return {
    open: active,
    provider: media ? media.provider : null,
    url: active ? view.webContents.getURL() : '',
    title: active ? view.webContents.getTitle() : '',
  };
}

/**
 * Frame des Player-Tabs für die Audio-Aufnahme. Damit nimmt Electron genau den
 * Ton dieses Tabs auf – keinen System-Sound und kein anderes Programm.
 */
function audioFrame() {
  if (!view) return null;
  try {
    return view.webContents.mainFrame || null;
  } catch {
    return null;
  }
}

/** Für die einmalige Spotify-Anmeldung: Fokus bewusst in den Player legen. */
function focus() {
  if (!attached) return false;
  if (parentWin && !parentWin.isDestroyed()) {
    if (!parentWin.isVisible()) parentWin.show();
    parentWin.focus();
  }
  if (view) view.webContents.focus();
  return true;
}

/** Ob die Leiste gerade im Jam-Fenster sitzt. */
function isDocked() {
  return attached && Boolean(parentWin && !parentWin.isDestroyed());
}

/** Experimentelle Werbehilfe ein-/ausschalten (Einstellung live wirksam). */
function setAdBlockEnabled(enabled) {
  const next = Boolean(enabled);
  if (next !== adBlockEnabled) {
    adBlockEnabled = next;
    log(next ? 'YouTube-Werbehilfe aktiviert' : 'YouTube-Werbehilfe deaktiviert');
  }
  return adBlockEnabled;
}

/** Zähler für die Anzeige in der Oberfläche. */
function adStatus() {
  return { enabled: adBlockEnabled, ...adStats };
}

function close() {
  if (attached && view && parentWin && !parentWin.isDestroyed()) {
    parentWin.contentView.removeChildView(view);
  }
  if (adController) {
    adController.dispose();
    adController = null;
  }
  if (view) view.webContents.close();
  view = null;
  attached = false;
  media = null;
  activeProvider = null;
  originalWidth = null;
  lastRailWidth = null;
}

module.exports = {
  setLogger, setAnchorWindow, setPreferredWidth, dock, undock, viewBounds, isDocked,
  open, stop, status, audioFrame, focus, close, setAdBlockEnabled, adStatus,
};
