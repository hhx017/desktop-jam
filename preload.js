// Brücke zwischen Oberfläche und Hauptprozess. Bewusst klein gehalten:
// Die Oberfläche bekommt keinen Zugriff auf Node.js oder das Dateisystem,
// sondern nur diese festen Funktionen.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopJam', {
  // { version, platform, caps: { excludeSelf, perApp, perAppReliable, windowsBuild } }
  getInfo: () => ipcRenderer.invoke('app-info'),

  // Laufende Programme mit Fenster: [{ pid, name, title, icon }]
  listApps: () => ipcRenderer.invoke('apps:list'),

  // Vor jedem getDisplayMedia(): was soll aufgenommen werden?
  //   { kind: 'system' } | { kind: 'system-plain' } | { kind: 'app', pid }
  prepareCapture: (spec) => ipcRenderer.invoke('capture:prepare', spec),

  // Läuft in diesem Fenster gerade ein Jam? Dann darf es im Hintergrund weiterlaufen.
  setSessionActive: (active) => ipcRenderer.send('session:state', Boolean(active)),

  // Einstellungen, die der Hauptprozess kennen muss (Hintergrund, Einladungslinks)
  updateSettings: (settings) => ipcRenderer.invoke('settings:update', settings),

  // Diagnose
  log: (message) => ipcRenderer.send('log:write', String(message)),
  readLog: () => ipcRenderer.invoke('log:read'),
  openLogFolder: () => ipcRenderer.invoke('log:open-folder'),

  // Medienstatus des eingebetteten Players:
  // { browser, browserRunning, youtube, youtubeTitle, spotify, spotifyPlaying, spotifyTitle } oder null
  media: {
    status: () => ipcRenderer.invoke('media:status'),
    // Lädt das Lied in den eingebetteten Player (ohne Fokuswechsel)
    open: (target) => ipcRenderer.invoke('media:open', String(target)),
    // Zeigt die Player-Leiste rechts in der Jam-Oberfläche
    dock: (provider) => ipcRenderer.invoke('media:dock', String(provider)),
    // Blendet die Player-Leiste aus und gibt die Fensterbreite zurück
    undock: () => ipcRenderer.invoke('media:undock'),
    // Maße der Leiste an den Hauptprozess melden
    viewBounds: (bounds) => ipcRenderer.send('media:view-bounds', bounds),
    // Gemerkte Breite melden, damit das Fenster beim ersten Öffnen passend breit wird
    setSize: (width) => ipcRenderer.send('media:set-size', Number(width)),
    // Ist die Leiste gerade eingeblendet? (nach einem Neuladen der Oberfläche)
    isDocked: () => ipcRenderer.invoke('media:is-docked'),
    // YouTube-Skip-Hilfe: { enabled, skips }
    ads: () => ipcRenderer.invoke('media:ads'),
    onAds: (callback) => {
      ipcRenderer.on('player:ads', (_event, stats) => callback(stats));
    },
    // Experimenteller Request-Blocker (Testvariante): { available, enabled, rules, error }
    adblockStatus: () => ipcRenderer.invoke('adblock:status'),
    setAdblock: (enabled) => ipcRenderer.invoke('adblock:set', Boolean(enabled)),
    // Stoppt die Wiedergabe im Player, ohne andere Fenster zu berühren
    stop: () => ipcRenderer.invoke('media:stop'),
    // Holt den Player nur für die einmalige Spotify-Anmeldung in den Vordergrund
    focus: () => ipcRenderer.invoke('media:focus'),
    // Titel des Liedes oder Videos (oder null)
    title: (url) => ipcRenderer.invoke('media:title', String(url)),
    // Spiellänge eines YouTube-Videos in Sekunden (oder null)
    duration: (url) => ipcRenderer.invoke('media:duration', String(url)),
  },

  // Nativer Systemton-Abgriff (Windows): start() -> { ok, sampleRate, channels, device } | { ok: false, reason }
  loopback: {
    start: () => ipcRenderer.invoke('loopback:start'),
    stop: () => ipcRenderer.invoke('loopback:stop'),
    // Audio-Pakete (rohe Float-Samples, interleaved)
    onChunk: (callback) => {
      ipcRenderer.on('loopback:chunk', (_event, chunk) => callback(chunk));
    },
    onEnded: (callback) => {
      ipcRenderer.on('loopback:ended', (_event, code) => callback(code));
    },
  },

  // Einladungslink wurde geöffnet -> callback(code)
  onJoinLink: (callback) => {
    ipcRenderer.on('join-link', (_event, code) => callback(String(code)));
  },

  // Der Hauptprozess hat die Player-Leiste ein- oder ausgeblendet
  onPlayerDock: (callback) => {
    ipcRenderer.on('player:dock', (_event, provider) => callback(String(provider)));
  },
  onPlayerUndock: (callback) => {
    ipcRenderer.on('player:undock', () => callback());
  },
});
