// Reine Logik des Hauptprozesses – ohne Electron, damit sie sich mit
// "npm test" prüfen lässt.

// Programme, die zwar ein Fenster haben, aber nie sinnvoll Ton liefern
const HIDDEN_PROCESSES = new Set([
  'applicationframehost',
  'explorer',
  'lockapp',
  'searchhost',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'systemsettings',
  'textinputhost',
  'widgets',
]);

/** "desktopjam://join/ABC123" -> "ABC123", sonst null. */
function parseJoinLink(arg) {
  if (typeof arg !== 'string') return null;
  const match = /^desktopjam:\/\/join\/([A-Za-z0-9]{6})\/?$/i.exec(arg.trim());
  return match ? match[1].toUpperCase() : null;
}

/** Sucht in den Startparametern nach einem Einladungslink. */
function findJoinLink(argv) {
  for (const arg of argv || []) {
    const code = parseJoinLink(arg);
    if (code) return code;
  }
  return null;
}

/** "10.0.26100" -> 26100. Andere Systeme -> 0. */
function windowsBuild(release) {
  const match = /^10\.0\.(\d+)/.exec(String(release || ''));
  return match ? Number(match[1]) : 0;
}

/**
 * Was kann dieses System beim Abfangen von Ton?
 * - excludeSelf: System-Sound ohne den Ton von Desktop Jam selbst
 * - perApp: Ton einzelner Programme
 * Chromium unterstützt beides offiziell ab Windows 11 (Build 22000).
 * Auf aktuellem Windows 10 (Build 19045) klappt es laut Berichten oft,
 * ist aber nicht garantiert -> perAppReliable = false.
 */
function captureCapabilities(platform, release) {
  const build = platform === 'win32' ? windowsBuild(release) : 0;
  return {
    platform,
    windowsBuild: build,
    excludeSelf: build >= 22000,
    perApp: build >= 19045,
    perAppReliable: build >= 22000,
  };
}

/**
 * Welche Chromium-Audioquelle gehört zu einer Aufnahme-Anfrage?
 *   { kind: 'system' }        -> System-Sound, wenn möglich ohne Desktop Jam
 *   { kind: 'system-plain' }  -> System-Sound komplett (Rückfall)
 *   { kind: 'app', pid }      -> nur dieses Programm samt Unterprozessen
 * Gibt null zurück, wenn die Anfrage ungültig ist.
 *
 * Wichtig: Die PID muss eine saubere Zahl sein. Chromium beendet seinen
 * Audiodienst, wenn hinter "applicationLoopback:" etwas anderes steht.
 */
function audioDeviceFor(spec, caps, knownPids) {
  if (!spec || typeof spec !== 'object') return null;
  switch (spec.kind) {
    case 'system':
      return caps.excludeSelf ? 'loopbackWithoutChrome' : 'loopback';
    case 'system-plain':
      return 'loopback';
    case 'app': {
      const pid = spec.pid;
      if (!caps.perApp) return null;
      if (!Number.isInteger(pid) || pid <= 0 || pid > 0xffffffff) return null;
      if (knownPids && !knownPids.has(pid)) return null;
      return `applicationLoopback:${pid}`;
    }
    default:
      return null;
  }
}

/**
 * Wertet die JSON-Ausgabe von PowerShell (Get-Process ... | ConvertTo-Json) aus.
 * Rückgabe: [{ pid, name, title, path }], sortiert nach Name.
 */
function parseProcessList(stdout, ownPids = new Set()) {
  let data;
  try {
    data = JSON.parse(String(stdout || '').trim() || '[]');
  } catch {
    return [];
  }
  // PowerShell liefert bei genau einem Treffer ein Objekt statt einer Liste
  const rows = Array.isArray(data) ? data : [data];
  const seen = new Set();
  const result = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const pid = Number(row.Id);
    const name = String(row.ProcessName || '').trim();
    const title = String(row.MainWindowTitle || '').trim();
    if (!Number.isInteger(pid) || pid <= 0 || !name) continue;
    if (ownPids.has(pid) || seen.has(pid)) continue;
    if (HIDDEN_PROCESSES.has(name.toLowerCase())) continue;
    seen.add(pid);
    result.push({ pid, name, title, path: typeof row.Path === 'string' ? row.Path : '' });
  }

  result.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }) || a.pid - b.pid);
  return result;
}

module.exports = {
  parseJoinLink,
  findJoinLink,
  windowsBuild,
  captureCapabilities,
  audioDeviceFor,
  parseProcessList,
};
