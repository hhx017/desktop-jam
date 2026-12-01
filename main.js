// Desktop Jam – Hauptprozess (Electron)
//
// Aufgaben:
//   1. Fenster, Tray-Symbol und Einladungslinks (desktopjam://join/CODE).
//   2. Dem Fenster erlauben, Ton abzufangen: gesamter System-Sound oder
//      einzelne Programme.
//   3. Liste der laufenden Programme liefern.
//   4. Diagnose-Log schreiben.

const { app, BrowserWindow, Menu, Tray, desktopCapturer, ipcMain, nativeImage, nativeTheme, session, shell, webContents } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('./lib/core');
const player = require('./lib/player');
const adblock = require('./lib/adblock');

const PROTOCOL = 'desktopjam';
const caps = core.captureCapabilities(process.platform, os.release());

// Der eingebettete Player muss auch im Hintergrund Ton abspielen dürfen.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// Spotify streamt verschlüsselt; Electron 46 lädt die CDM aus einem Ordner
// direkt neben der Exe. Im Entwicklungsmodus liegt er im Projektordner.
const widevineDir = path.join(app.isPackaged ? path.dirname(process.execPath) : __dirname, 'WidevineCdm');
if (fs.existsSync(widevineDir)) app.commandLine.appendSwitch('widevine-cdm-path', widevineDir);

// Unter Linux braucht Chromium einen Schalter, um System-Sound aufnehmen zu
// dürfen. Unter Windows ist nichts nötig.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'PulseaudioLoopbackForScreenShare');
}

// ---------------------------------------------------------------------------
// Diagnose-Log
// ---------------------------------------------------------------------------
// Beim Start aus dem Projektordner (npm start): debug-log.txt im Projekt.
// In der fertigen App: desktop-jam.log im Datenordner der App.
let logFile = null;

function initLog() {
  try {
    const dir = app.isPackaged ? app.getPath('userData') : __dirname;
    logFile = path.join(dir, app.isPackaged ? 'desktop-jam.log' : 'debug-log.txt');
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) fs.writeFileSync(logFile, '');
  } catch {
    logFile = null;
  }
}

// Jam-Codes, Passwörter und TURN-Zugangsdaten gehören nicht ins Diagnose-Log.
const SECRET_PATTERNS = [
  /(desktopjam-v\d+-)([A-Z0-9]{6})/gi,
  /(password|passwort|turnPass|turnUser|token|secret)(\s*[:=]\s*"?)([^"\s,}]+)/gi,
];

function redact(value) {
  let text = String(value);
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (_match, a, b, c) => c === undefined
      ? `${a}••••••`
      : `${a}${b}••••`);
  }
  return text;
}

function log(...parts) {
  if (!logFile) return;
  const cleaned = parts.map((p) => redact(p).replace(/[\r\n]+/g, ' '));
  const line = `[${new Date().toISOString()}] ${cleaned.join(' ')}\n`;
  fs.appendFile(logFile, line, () => {});
}

player.setLogger(log);

// ---------------------------------------------------------------------------
// Fenster und Tray
// ---------------------------------------------------------------------------
const windows = new Set();
let tray = null;
let quitting = false;
let mainSettings = {
  backgroundMode: true,
  protocolLinks: true,
  youtubeAdBlock: true,
  youtubeRequestBlocker: false, // experimentelle Testvariante, standardmäßig aus
};
const activeSessions = new Set(); // webContents.id der Fenster, in denen ein Jam läuft
let balloonShown = false;
let pendingJoinCode = core.findJoinLink(process.argv);
let protocolApplied = false;

// Farben wie in Windows 11, passend zum hellen oder dunklen Systemthema
function themeColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  return { background: dark ? '#202020' : '#f3f3f3', symbols: dark ? '#ffffff' : '#1b1b1b' };
}

// Unter Windows zeichnet die Oberfläche ihre Titelleiste selbst; Windows legt
// nur die Knöpfe Minimieren/Maximieren/Schließen darüber.
function titleBarOptions() {
  if (process.platform !== 'win32') return {};
  const colors = themeColors();
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: colors.background, symbolColor: colors.symbols, height: 40 },
  };
}

function applyTheme() {
  const colors = themeColors();
  for (const win of windows) {
    try {
      win.setBackgroundColor(colors.background);
      if (process.platform === 'win32') {
        win.setTitleBarOverlay({ color: colors.background, symbolColor: colors.symbols, height: 40 });
      }
    } catch (err) {
      log('Thema konnte nicht angewendet werden:', err.message);
    }
  }
}

/** Nur echte https-Links ohne eingebettete Zugangsdaten dürfen nach draußen. */
function safeExternalUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 520,
    height: 800,
    minWidth: 400,
    minHeight: 560,
    backgroundColor: themeColors().background,
    title: 'Desktop Jam',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    ...titleBarOptions(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Ton läuft weiter, auch wenn das Fenster minimiert oder verdeckt ist
      backgroundThrottling: false,
    },
  });
  windows.add(win);
  player.setAnchorWindow(win);

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Die App zeigt nur ihre eigene Oberfläche: keine fremden Seiten, keine Popups.
  // Externe Links nur mit gültiger https-URL und ohne Benutzerdaten im URL.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const safe = safeExternalUrl(url);
    if (safe) shell.openExternal(safe);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  // Wurde die App über einen Einladungslink gestartet, den Code weiterreichen
  win.webContents.on('did-finish-load', () => {
    if (pendingJoinCode) {
      win.webContents.send('join-link', pendingJoinCode);
      pendingJoinCode = null;
    }
  });

  // Läuft in diesem Fenster ein Jam, wird es beim Schließen nur versteckt:
  // Der Jam läuft im Hintergrund weiter, das Tray-Symbol holt das Fenster zurück.
  const contentsId = win.webContents.id;
  win.on('close', (event) => {
    if (mainSettings.backgroundMode && activeSessions.has(contentsId) && !quitting) {
      event.preventDefault();
      win.hide();
      ensureTray();
      announceBackground();
    }
  });
  win.on('closed', () => {
    windows.delete(win);
    activeSessions.delete(contentsId);
  });

  return win;
}

function showMainWindow() {
  let win = [...windows][0];
  if (!win) win = createWindow();
  // Alle versteckten Fenster zurückholen
  for (const other of windows) if (!other.isVisible()) other.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  removeTrayIfUnused();
  return win;
}

/** Lädt ein Symbol direkt aus der packaged asar – mit altem Icon als Rückfall. */
function buildImage(name, size) {
  try {
    const image = nativeImage.createFromBuffer(fs.readFileSync(path.join(__dirname, 'build', name)));
    if (image.isEmpty()) throw new Error('Bild ist leer');
    return size ? image.resize({ width: size, height: size }) : image;
  } catch (err) {
    log(`Symbol ${name} konnte nicht geladen werden:`, err.message);
    const fallback = nativeImage.createFromBuffer(fs.readFileSync(path.join(__dirname, 'build', 'icon.png')));
    return size ? fallback.resize({ width: size, height: size }) : fallback;
  }
}

function ensureTray() {
  if (tray) return;
  try {
    // Das Tray gibt es nur bei aktivem Jam: daher das deutlichere Aktiv-Symbol.
    tray = new Tray(buildImage('tray-active.png', 16));
    tray.setToolTip('Desktop Jam');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Desktop Jam öffnen', click: () => showMainWindow() },
      { type: 'separator' },
      { label: 'Beenden', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', () => showMainWindow());
  } catch (err) {
    log('Tray konnte nicht angelegt werden:', err.message);
  }
}

function removeTray() {
  if (!tray) return;
  tray.destroy();
  tray = null;
}

/** Das Tray-Symbol gibt es nur, solange ein Fenster versteckt ist. */
function removeTrayIfUnused() {
  for (const win of windows) if (!win.isVisible()) return;
  removeTray();
}

/** Einmal pro Start erklären, wo die App geblieben ist. */
function announceBackground() {
  if (balloonShown || !tray || process.platform !== 'win32') return;
  balloonShown = true;
  try {
    tray.displayBalloon({
      icon: buildImage('notify-active.png'),
      iconType: 'info',
      title: 'Desktop Jam läuft weiter',
      content: 'Der Jam läuft im Hintergrund. Über dieses Symbol öffnest du das Fenster wieder.',
    });
  } catch (err) {
    log('Hinweis zum Hintergrundbetrieb fehlgeschlagen:', err.message);
  }
}

// ---------------------------------------------------------------------------
// Einladungslinks: desktopjam://join/CODE
// ---------------------------------------------------------------------------
function applyProtocolSetting(enable) {
  // Nur die fertige App trägt sich ein, nicht der Start aus dem Projektordner
  if (!app.isPackaged) return;
  try {
    // Die Einzel-EXE entpackt sich in einen Temp-Ordner; eingetragen wird die
    // echte Datei, die der Nutzer gestartet hat – aber nie ein beliebiger Pfad
    // aus der Startumgebung.
    const fromEnv = process.env.PORTABLE_EXECUTABLE_FILE;
    const validEnv = fromEnv && path.isAbsolute(fromEnv)
      && path.basename(fromEnv).toLowerCase() === 'desktopjam.exe'
      && fs.existsSync(fromEnv);
    const exe = validEnv ? fromEnv : process.execPath;
    if (enable) app.setAsDefaultProtocolClient(PROTOCOL, exe, []);
    else app.removeAsDefaultProtocolClient(PROTOCOL, exe, []);
  } catch (err) {
    log('Einladungslinks konnten nicht eingerichtet werden:', err.message);
  }
}

function deliverJoinCode(code) {
  const win = showMainWindow();
  if (win.webContents.isLoading()) pendingJoinCode = code;
  else win.webContents.send('join-link', code);
}

// ---------------------------------------------------------------------------
// Ton abfangen
// ---------------------------------------------------------------------------
// Die Oberfläche meldet vor jedem getDisplayMedia(), was sie haben möchte
// (System-Sound oder ein bestimmtes Programm). Die Anfrage selbst landet dann
// im Handler unten.
const pendingCapture = new Map(); // webContents.id -> Anfrage
let knownPids = new Set();        // PIDs aus der zuletzt gelieferten Programmliste

function installCaptureHandler() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    let senderId = null;
    try {
      const sender = request.frame ? webContents.fromFrame(request.frame) : null;
      senderId = sender ? sender.id : null;
    } catch {
      senderId = null;
    }

    // Nur die eigene Jam-Oberfläche darf aufnehmen. Der eingebettete Player
    // lädt fremde Seiten; ohne diese Prüfung könnte eine Seite dort heimlich
    // Systemton und sogar ein Bildschirmvideo anfordern.
    const ownWindow = [...windows].some((win) => !win.isDestroyed() && win.webContents.id === senderId);
    const spec = ownWindow ? pendingCapture.get(senderId) : null;
    if (senderId != null) pendingCapture.delete(senderId);
    if (!spec) {
      log('Aufnahme abgelehnt: keine passende Anfrage der Jam-Oberfläche');
      callback(null);
      return;
    }

    // Bei YouTube/Spotify kommt der Ton ausschließlich aus dem Player-Tab.
    const playerSource = spec.kind === 'youtube' || spec.kind === 'spotify';
    const frame = playerSource ? player.audioFrame() : null;
    const audio = playerSource ? frame : core.audioDeviceFor(spec, caps, knownPids);
    if (!audio) {
      log('Aufnahme abgelehnt, ungültige Anfrage:', JSON.stringify(spec));
      callback(null);
      return;
    }

    // Ein Bildschirm muss technisch mit angegeben werden; das Bild wird in der
    // Oberfläche sofort wieder gestoppt und nie übertragen.
    desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        if (sources.length === 0) {
          log('Aufnahme abgelehnt: kein Bildschirm gefunden');
          callback(null);
          return;
        }
        log('Aufnahme:', JSON.stringify(spec), '->', playerSource ? 'Player-Tab' : audio);
        callback({
          video: sources[0],
          audio,
          // Der Player soll weiterhin hörbar bleiben, während wir mitschneiden.
          ...(playerSource ? { enableLocalEcho: true } : {}),
        });
      })
      .catch((err) => {
        log('Aufnahme fehlgeschlagen:', err.message);
        callback(null);
      });
  });
}

// ---------------------------------------------------------------------------
// Programmliste (Windows): alle Programme mit sichtbarem Fenster
// ---------------------------------------------------------------------------
const iconCache = new Map(); // Pfad -> data:-URL

function listApps() {
  if (process.platform !== 'win32') return Promise.resolve([]);

  const script =
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' +
    '@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ' +
    'Select-Object Id,ProcessName,MainWindowTitle,Path) | ConvertTo-Json -Compress';

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      async (err, stdout) => {
        if (err) {
          log('Programmliste fehlgeschlagen:', err.message);
          resolve([]);
          return;
        }
        const apps = core.parseProcessList(stdout, new Set([process.pid]));
        knownPids = new Set(apps.map((a) => a.pid));

        for (const entry of apps) {
          const file = entry.path;
          delete entry.path; // die Oberfläche braucht den Pfad nicht
          entry.icon = '';
          if (!file) continue;
          if (!iconCache.has(file)) {
            try {
              const image = await app.getFileIcon(file, { size: 'normal' });
              iconCache.set(file, image.toDataURL());
            } catch {
              iconCache.set(file, '');
            }
          }
          entry.icon = iconCache.get(file);
        }
        log('Programmliste:', apps.length, 'Einträge');
        resolve(apps);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Verbindung zur Oberfläche (IPC)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Nativer Loopback-Helfer (nur Windows)
// ---------------------------------------------------------------------------
// Der Helfer (loopback-helper.exe) greift den Systemton direkt über WASAPI ab.
// Er liegt in der App als Zusatzdatei und wird bei Bedarf gestartet. Fehlt er,
// nutzt die App wie bisher die Browser-Aufnahme.
let loopbackProc = null;
let loopbackInfo = null;

function loopbackPath() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'loopback-helper.exe')]
    : [path.join(__dirname, 'native', 'loopback-helper', 'publish', 'loopback-helper.exe')];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function startLoopback(sender) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, reason: 'nur Windows' });
  if (loopbackProc && loopbackInfo) return Promise.resolve({ ok: true, ...loopbackInfo });

  const exe = loopbackPath();
  if (!exe) return Promise.resolve({ ok: false, reason: 'Helfer fehlt' });

  const proc = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  loopbackProc = proc;

  return new Promise((resolve) => {
    let settled = false;
    let headerBuffer = Buffer.alloc(0);
    let frameBytes = 0;
    let leftover = Buffer.alloc(0);

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!result.ok) stopLoopback();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'keine Antwort vom Helfer' }), 5000);

    // Audio in ganzen Frames weiterreichen, damit die Samples nicht auseinanderfallen
    const forward = (chunk) => {
      const data = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const usable = data.length - (data.length % frameBytes);
      leftover = Buffer.from(data.subarray(usable));
      if (usable > 0 && !sender.isDestroyed()) sender.send('loopback:chunk', Buffer.from(data.subarray(0, usable)));
    };

    proc.stdout.on('data', (chunk) => {
      if (loopbackInfo) return forward(chunk);
      headerBuffer = Buffer.concat([headerBuffer, chunk]);
      const newline = headerBuffer.indexOf(0x0a);
      if (newline === -1) return;
      let header;
      try {
        header = JSON.parse(headerBuffer.subarray(0, newline).toString('utf8'));
      } catch {
        return finish({ ok: false, reason: 'ungültiger Kopf vom Helfer' });
      }
      loopbackInfo = {
        sampleRate: header.sampleRate,
        channels: header.channels,
        device: header.device,
        // Gemessen vom Helfer: Aufnahmepuffer und Taktperiode des Geräts (ms)
        captureMs: Number(header.captureBufferMs || 0) + Number(header.devicePeriodMs || 0),
      };
      frameBytes = header.channels * (header.bitsPerSample / 8);
      log(`Loopback gestartet: ${header.sampleRate} Hz, ${header.channels} Kanäle, Gerät "${header.device}"`);
      finish({ ok: true, ...loopbackInfo });
      const rest = headerBuffer.subarray(newline + 1);
      if (rest.length) forward(rest);
    });

    proc.stderr.on('data', (chunk) => log('[Loopback]', String(chunk).trim().slice(0, 500)));

    proc.on('error', (err) => {
      log('Loopback-Fehler:', err.message);
      loopbackProc = null;
      loopbackInfo = null;
      finish({ ok: false, reason: err.message });
    });

    proc.on('exit', (code) => {
      log(`Loopback beendet (Code ${code})`);
      if (loopbackProc === proc) {
        loopbackProc = null;
        loopbackInfo = null;
      }
      if (!sender.isDestroyed()) sender.send('loopback:ended', code);
      finish({ ok: false, reason: `Helfer beendet (Code ${code})` });
    });
  });
}

function stopLoopback() {
  const proc = loopbackProc;
  loopbackProc = null;
  loopbackInfo = null;
  if (!proc) return;
  try { proc.stdin.end(); } catch { /* schon weg */ }
  setTimeout(() => { if (proc.exitCode === null) proc.kill(); }, 1500);
}

app.on('before-quit', () => stopLoopback());

// ---------------------------------------------------------------------------
// Medien: YouTube und Spotify in der Player-Leiste der Jam-Oberfläche
// ---------------------------------------------------------------------------
const media = require('./renderer/media.js');

async function mediaStatus() {
  const state = player.status();
  const youtube = state.open && state.provider === 'youtube';
  const spotify = state.open && state.provider === 'spotify';
  // Im Leerlauf zeigt Spotify nur seinen Namen; beim Abspielen steht Titel und Künstler im Fenstertitel.
  const spotifyPlaying = spotify && Boolean(state.title) && !/^Spotify( Free| Premium)?$/i.test(state.title);
  return {
    browser: state.open,
    browserRunning: state.open,
    youtube,
    youtubePid: null,
    youtubeTitle: youtube ? state.title : '',
    spotify,
    spotifyPlaying,
    spotifyTitle: spotify ? state.title : '',
  };
}

// Titel holen: über die offiziellen oEmbed-Adressen von YouTube und Spotify (ohne Schlüssel).
// Nur für geprüfte Links, mit Zeitlimit und kleinem Zwischenspeicher.
const titleCache = new Map();

async function fetchMediaTitle(url) {
  if (typeof url !== 'string') return null;
  const youtube = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(url);
  const spotify = /^https:\/\/open\.spotify\.com\/(track|album|playlist|episode)\/[A-Za-z0-9]{10,40}$/.test(url);
  if (!youtube && !spotify) return null;
  if (titleCache.has(url)) return titleCache.get(url);

  const endpoint = youtube
    ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`
    : `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const data = await response.json();
    const title = typeof data.title === 'string' ? data.title.trim().slice(0, 200) : null;
    titleCache.set(url, title || null);
    return title || null;
  } catch {
    return null;
  }
}

// Spiellänge von YouTube-Videos. Damit kann die Warteschlange weiterlaufen,
// ohne auf den Fenstertitel angewiesen zu sein – auch wenn der Benutzer
// gerade einen anderen Tab aktiv hat.
const durationCache = new Map();

async function fetchMediaDuration(url) {
  if (typeof url !== 'string') return null;
  if (!/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(url)) return null;
  if (durationCache.has(url)) return durationCache.get(url);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!response.ok) return null;
    const html = await response.text();
    const match = /"lengthSeconds":"(\d+)"/.exec(html) || /"lengthSeconds":(\d+)/.exec(html);
    const seconds = match ? Number(match[1]) : null;
    const value = Number.isFinite(seconds) && seconds > 0 && seconds < 24 * 60 * 60 ? seconds : null;
    durationCache.set(url, value);
    return value;
  } catch {
    return null;
  }
}

function openMedia(target) {
  // Nur echte YouTube- und Spotify-Ziele; alles andere wird abgelehnt.
  // Die Wiedergabe läuft in der Jam-Oberfläche – der Browser bleibt unangetastet.
  if (!media.isSafeOpenTarget(target)) return { ok: false, reason: 'unerlaubtes Ziel' };
  return player.open(target);
}

/**
 * Stoppt die Wiedergabe im eingebetteten Player. Es wird kein fremdes Fenster
 * geschlossen und keine einzige Tastatureingabe an andere Programme gesendet.
 */
function stopMedia() {
  return player.stop();
}

function installIpc() {
  ipcMain.handle('app-info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    caps,
  }));

  ipcMain.handle('apps:list', () => listApps());

  ipcMain.handle('capture:prepare', (event, spec) => {
    const playerSource = spec && (spec.kind === 'youtube' || spec.kind === 'spotify');
    const audio = playerSource ? 'player' : core.audioDeviceFor(spec, caps, knownPids);
    if (!audio) return { ok: false };
    pendingCapture.set(event.sender.id, spec.kind === 'app' ? { kind: 'app', pid: spec.pid } : { kind: spec.kind });
    return { ok: true };
  });

  ipcMain.handle('settings:update', (_event, settings) => {
    const ads = settings && typeof settings.youtubeAdBlock === 'boolean' ? settings.youtubeAdBlock : true;
    const blocker = settings && typeof settings.youtubeRequestBlocker === 'boolean'
      ? settings.youtubeRequestBlocker : false;
    const next = {
      backgroundMode: Boolean(settings && settings.backgroundMode),
      protocolLinks: Boolean(settings && settings.protocolLinks),
      youtubeAdBlock: ads,
      youtubeRequestBlocker: blocker,
    };
    if (ads !== mainSettings.youtubeAdBlock) player.setAdBlockEnabled(ads);
    if (blocker !== mainSettings.youtubeRequestBlocker) {
      const status = adblock.setEnabled(blocker);
      log('YouTube-Request-Blocker:', status.enabled ? 'an' : 'aus',
        `(Regeln: ${status.rules || 0}${status.error ? `, Fehler: ${status.error}` : ''})`);
    }
    if (next.protocolLinks !== mainSettings.protocolLinks || !protocolApplied) {
      applyProtocolSetting(next.protocolLinks);
      protocolApplied = true;
    }
    mainSettings = next;
    if (!next.backgroundMode) {
      // Versteckte Fenster wieder zeigen, sonst wären sie ohne Tray unerreichbar
      for (const win of windows) if (!win.isVisible()) win.show();
      removeTray();
    }
    return true;
  });

  // Die Oberfläche meldet, ob in ihrem Fenster ein Jam läuft
  ipcMain.on('session:state', (event, active) => {
    const id = event.sender.id;
    if (active) {
      activeSessions.add(id);
      return;
    }
    activeSessions.delete(id);
    // Jam vorbei, während das Fenster versteckt war: wieder zeigen, damit die
    // App nicht unsichtbar weiterläuft und eine Meldung nicht untergeht
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isVisible()) win.show();
    removeTrayIfUnused();
  });

  ipcMain.handle('media:status', () => mediaStatus().catch(() => null));
  ipcMain.handle('media:open', (_event, target) => openMedia(target));
  ipcMain.handle('media:stop', () => stopMedia());
  ipcMain.handle('media:dock', (_event, provider) => player.dock(provider));
  ipcMain.handle('media:undock', () => player.undock());
  ipcMain.on('media:view-bounds', (_event, bounds) => player.viewBounds(bounds));
  ipcMain.on('media:set-size', (_event, width) => player.setPreferredWidth(width));
  ipcMain.handle('media:is-docked', () => player.isDocked());
  ipcMain.handle('media:ads', () => player.adStatus());
  ipcMain.handle('adblock:status', () => adblock.status());
  ipcMain.handle('adblock:set', (_event, enabled) => {
    const status = adblock.setEnabled(Boolean(enabled));
    mainSettings.youtubeRequestBlocker = Boolean(enabled) && status.enabled;
    log('YouTube-Request-Blocker:', status.enabled ? 'an' : 'aus',
      `(Regeln: ${status.rules || 0}${status.error ? `, Fehler: ${status.error}` : ''})`);
    return status;
  });
  ipcMain.handle('media:focus', () => player.focus());
  ipcMain.handle('media:title', (_event, url) => fetchMediaTitle(url));
  ipcMain.handle('media:duration', (_event, url) => fetchMediaDuration(url));

  // Nativer Loopback-Helfer: Start, Stopp, Status (Standard: aus)
  ipcMain.handle('loopback:start', (event) => startLoopback(event.sender));
  ipcMain.handle('loopback:stop', () => { stopLoopback(); return true; });

  ipcMain.on('log:write', (_event, message) => log('[Oberfläche]', String(message).slice(0, 2000)));

  ipcMain.handle('log:read', () => {
    try {
      const text = fs.readFileSync(logFile, 'utf8');
      return text.slice(-20000);
    } catch {
      return '';
    }
  });

  ipcMain.handle('log:open-folder', () => {
    if (logFile) shell.showItemInFolder(logFile);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
// Nur eine laufende App. Ein zweiter Start öffnet ein weiteres Fenster in
// derselben App – oder tritt dem Jam bei, wenn ein Einladungslink dabei war.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const code = core.findJoinLink(argv);
    if (code) deliverJoinCode(code);
    else createWindow();
  });

  app.on('before-quit', () => { quitting = true; });
  nativeTheme.on('updated', applyTheme);

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('de.eliasthamm.desktopjam');
    Menu.setApplicationMenu(null);
    initLog();
    log(`Start: Version ${app.getVersion()}, ${process.platform} ${os.release()}, Electron ${process.versions.electron},`,
      `Fähigkeiten ${JSON.stringify(caps)}`);

    installCaptureHandler();
    installIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());
}
