// Tests für die Logik des Hauptprozesses: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../lib/core');

test('Einladungslink wird erkannt', () => {
  assert.equal(core.parseJoinLink('desktopjam://join/abc123'), 'ABC123');
  assert.equal(core.parseJoinLink('desktopjam://join/ABC123/'), 'ABC123');
  assert.equal(core.parseJoinLink('DESKTOPJAM://JOIN/Q7Z2KP'), 'Q7Z2KP');
  assert.equal(core.parseJoinLink('desktopjam://join/abc12'), null);
  assert.equal(core.parseJoinLink('desktopjam://join/abc1234'), null);
  assert.equal(core.parseJoinLink('desktopjam://join/abc123?x=1'), null);
  assert.equal(core.parseJoinLink('https://example.com/join/abc123'), null);
  assert.equal(core.parseJoinLink(undefined), null);
});

test('Einladungslink wird in Startparametern gefunden', () => {
  assert.equal(core.findJoinLink(['C:\\app\\DesktopJam.exe', '--flag', 'desktopjam://join/xy34ab']), 'XY34AB');
  assert.equal(core.findJoinLink(['C:\\app\\DesktopJam.exe']), null);
  assert.equal(core.findJoinLink(undefined), null);
});

test('Windows-Build und Fähigkeiten', () => {
  assert.equal(core.windowsBuild('10.0.26100'), 26100);
  assert.equal(core.windowsBuild('6.8.0-generic'), 0);

  const win11 = core.captureCapabilities('win32', '10.0.22631');
  assert.deepEqual(
    { excludeSelf: win11.excludeSelf, perApp: win11.perApp, perAppReliable: win11.perAppReliable },
    { excludeSelf: true, perApp: true, perAppReliable: true },
  );

  const win10 = core.captureCapabilities('win32', '10.0.19045');
  assert.deepEqual(
    { excludeSelf: win10.excludeSelf, perApp: win10.perApp, perAppReliable: win10.perAppReliable },
    { excludeSelf: false, perApp: true, perAppReliable: false },
  );

  const oldWin10 = core.captureCapabilities('win32', '10.0.19041');
  assert.equal(oldWin10.perApp, false);

  const linux = core.captureCapabilities('linux', '6.8.0');
  assert.equal(linux.perApp, false);
  assert.equal(linux.excludeSelf, false);
});

test('Audioquelle für eine Aufnahme-Anfrage', () => {
  const win11 = core.captureCapabilities('win32', '10.0.26100');
  const win10 = core.captureCapabilities('win32', '10.0.19045');
  const linux = core.captureCapabilities('linux', '6.8.0');
  const known = new Set([4242]);

  assert.equal(core.audioDeviceFor({ kind: 'system' }, win11, known), 'loopbackWithoutChrome');
  assert.equal(core.audioDeviceFor({ kind: 'system' }, win10, known), 'loopback');
  assert.equal(core.audioDeviceFor({ kind: 'system-plain' }, win11, known), 'loopback');
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: 4242 }, win11, known), 'applicationLoopback:4242');

  // Unbekannte oder kaputte PIDs dürfen nie bei Chromium ankommen
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: 1 }, win11, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: '4242' }, win11, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: 4242.5 }, win11, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: -3 }, win11, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: '1; rm' }, win11, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'app', pid: 4242 }, linux, known), null);
  assert.equal(core.audioDeviceFor({ kind: 'weird' }, win11, known), null);
  assert.equal(core.audioDeviceFor(null, win11, known), null);
});

test('Programmliste aus PowerShell', () => {
  const json = JSON.stringify([
    { Id: 300, ProcessName: 'Spotify', MainWindowTitle: 'Spotify Premium', Path: 'C:\\Spotify\\Spotify.exe' },
    { Id: 100, ProcessName: 'chrome', MainWindowTitle: 'YouTube – Google Chrome', Path: 'C:\\Chrome\\chrome.exe' },
    { Id: 555, ProcessName: 'DesktopJam', MainWindowTitle: 'Desktop Jam', Path: 'C:\\x\\DesktopJam.exe' },
    { Id: 7, ProcessName: 'explorer', MainWindowTitle: 'Dokumente', Path: 'C:\\Windows\\explorer.exe' },
    { Id: 100, ProcessName: 'chrome', MainWindowTitle: 'Doppelt', Path: null },
    { Id: 'x', ProcessName: 'kaputt', MainWindowTitle: 'x' },
    { Id: 900, ProcessName: 'Game', MainWindowTitle: 'Spiel', Path: null },
  ]);
  const list = core.parseProcessList(json, new Set([555]));
  assert.deepEqual(list.map((p) => p.name), ['chrome', 'Game', 'Spotify']);
  assert.equal(list[1].path, '');
  assert.equal(list[0].title, 'YouTube – Google Chrome');

  // Ein einzelner Treffer kommt als Objekt statt als Liste
  const single = core.parseProcessList(JSON.stringify({ Id: 12, ProcessName: 'vlc', MainWindowTitle: 'VLC' }));
  assert.deepEqual(single, [{ pid: 12, name: 'vlc', title: 'VLC', path: '' }]);

  assert.deepEqual(core.parseProcessList(''), []);
  assert.deepEqual(core.parseProcessList('kein json'), []);
});
