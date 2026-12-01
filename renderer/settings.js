// Einstellungen: laden, speichern, Standardwerte. Stellt window.JamSettings bereit.
// Gespeichert wird lokal im Datenordner der App (localStorage).
(() => {
  'use strict';

  const STORAGE_KEY = 'settings';

  const DEFAULTS = {
    // Allgemein
    name: '',
    backgroundMode: true, // laufender Jam geht beim Schließen des Fensters weiter
    protocolLinks: true,
    queueAutoplay: true,  // Warteschlange spielt automatisch weiter
    youtubeAdBlock: true, // experimentelle Werbehilfe im YouTube-Player
    youtubeRequestBlocker: false, // experimenteller lokaler Request-Blocker (Testvariante)
    playerWidth: 420,     // Breite der Player-Leiste in der App
    playerHeight: 0,      // 0 = ganze Fensterhöhe
    // Audio
    latencyMode: 'low',   // 'low' | 'balanced' | 'stable'
    bitrate: 192,         // kbit/s
    stereo: true,
    outputDeviceId: '',   // '' = Standardgerät
    // Jam (gilt, wenn du Host bist)
    maxListeners: 10,
    password: '',
    requireApproval: false,
    // Verbindung
    serverMode: 'cloud',  // 'cloud' | 'custom'
    host: '',
    port: '',
    path: '/',
    secure: true,
    turnUrl: '',
    turnUser: '',
    turnPass: '',
  };

  // Was die Latenzmodi bedeuten:
  //   ptime  = Länge eines Audiopakets in ms (Host). Kleiner = weniger Verzögerung.
  //   jitter = Zielgröße des Empfangspuffers in ms (Zuhörer). Kleiner = weniger
  //            Verzögerung, aber anfälliger für Aussetzer bei wackeligem Netz.
  const LATENCY_MODES = {
    low: { label: 'Niedrigste Latenz', ptime: 10, jitter: 0 },
    balanced: { label: 'Ausgewogen', ptime: 10, jitter: 60 },
    stable: { label: 'Stabil', ptime: 20, jitter: 150 },
  };

  const BITRATES = [96, 128, 192, 256, 320];

  function clampInt(value, min, max, fallback) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /** Bringt beliebige (auch alte oder kaputte) Daten in eine gültige Form. */
  function normalize(raw) {
    const s = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
    // Version 0.2 nannte das Feld "mode"
    if (raw && raw.mode && !raw.serverMode) s.serverMode = raw.mode === 'custom' ? 'custom' : 'cloud';
    delete s.mode;

    s.name = String(s.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
    s.backgroundMode = Boolean(s.backgroundMode);
    delete s.minimizeToTray; // hieß bis Version 0.6 so und war standardmäßig aus
    s.protocolLinks = Boolean(s.protocolLinks);
    s.queueAutoplay = Boolean(s.queueAutoplay);
    s.youtubeAdBlock = Boolean(s.youtubeAdBlock);
    s.youtubeRequestBlocker = Boolean(s.youtubeRequestBlocker);
    s.playerWidth = clampInt(s.playerWidth, 320, 900, DEFAULTS.playerWidth);
    s.playerHeight = clampInt(s.playerHeight, 0, 1200, DEFAULTS.playerHeight);
    if (!LATENCY_MODES[s.latencyMode]) s.latencyMode = DEFAULTS.latencyMode;
    s.bitrate = BITRATES.includes(Number(s.bitrate)) ? Number(s.bitrate) : DEFAULTS.bitrate;
    s.stereo = Boolean(s.stereo);
    s.outputDeviceId = String(s.outputDeviceId || '');
    s.maxListeners = clampInt(s.maxListeners, 1, 20, DEFAULTS.maxListeners);
    s.password = String(s.password || '').slice(0, 64);
    s.requireApproval = Boolean(s.requireApproval);
    s.serverMode = s.serverMode === 'custom' ? 'custom' : 'cloud';
    s.host = String(s.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    s.port = String(s.port || '').trim();
    s.path = String(s.path || '/').trim() || '/';
    if (!s.path.startsWith('/')) s.path = `/${s.path}`;
    s.secure = Boolean(s.secure);
    s.turnUrl = String(s.turnUrl || '').trim();
    s.turnUser = String(s.turnUser || '');
    s.turnPass = String(s.turnPass || '');
    return s;
  }

  function load() {
    try {
      return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
    } catch {
      return normalize({});
    }
  }

  function save(settings) {
    const clean = normalize(settings);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  function isTurnUrl(value) {
    return /^turns?:.+/i.test(String(value || '').trim());
  }

  // Zuletzt geteilte Quelle: { kind: 'system' | 'youtube' | 'spotify' } oder
  // { kind: 'apps', names: [...] }. Programme werden über ihren Namen gemerkt,
  // weil sich Prozess-IDs ändern.
  const LAST_SOURCE_KEY = 'lastSource';
  const SAVED_PLAYER_SOURCES = new Set(['youtube', 'spotify']);

  function loadLastSource() {
    try {
      const raw = JSON.parse(localStorage.getItem(LAST_SOURCE_KEY) || '{}');
      if (raw.kind === 'apps' && Array.isArray(raw.names)) {
        return { kind: 'apps', names: raw.names.map((n) => String(n).toLowerCase()).slice(0, 20) };
      }
      if (SAVED_PLAYER_SOURCES.has(raw.kind)) return { kind: raw.kind, names: [] };
    } catch { /* Standard */ }
    return { kind: 'system', names: [] };
  }

  function saveLastSource(kind, names = []) {
    if (kind !== 'system' && kind !== 'apps' && !SAVED_PLAYER_SOURCES.has(kind)) return;
    localStorage.setItem(LAST_SOURCE_KEY, JSON.stringify({ kind, names: names.map((n) => String(n).toLowerCase()) }));
  }

  /** Gemerkte Größe der Player-Leiste (Breite/Höhe in Pixeln). */
  function loadPlayerSize() {
    const s = load();
    return { width: s.playerWidth, height: s.playerHeight };
  }

  function savePlayerSize(width, height) {
    return save({ ...load(), playerWidth: width, playerHeight: height });
  }

  /** Optionen für die Verbindung zur Vermittlung (PeerJS). */
  function peerOptions() {
    const s = load();
    const options = { debug: 1 };

    if (s.serverMode === 'custom' && s.host) {
      options.host = s.host;
      options.port = Number(s.port) || (s.secure ? 443 : 9000);
      options.path = s.path;
      options.secure = s.secure;
    }

    // Eigenes Relay (TURN) zusätzlich zu den Standard-Servern
    if (isTurnUrl(s.turnUrl)) {
      const base = (window.peerjs && window.peerjs.util && window.peerjs.util.defaultConfig) || {};
      const iceServers = [...(base.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }])];
      const turn = { urls: s.turnUrl };
      if (s.turnUser) turn.username = s.turnUser;
      if (s.turnPass) turn.credential = s.turnPass;
      iceServers.push(turn);
      options.config = { ...base, iceServers };
    }
    return options;
  }

  window.JamSettings = {
    DEFAULTS, LATENCY_MODES, BITRATES,
    load, save, normalize, peerOptions, isTurnUrl, loadLastSource, saveLastSource,
    loadPlayerSize, savePlayerSize,
  };
})();
