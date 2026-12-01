const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMediaLink, isSafeOpenTarget } = require('../renderer/media.js');

test('YouTube-Links werden erkannt', () => {
  const item = parseMediaLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42');
  assert.equal(item.provider, 'youtube');
  assert.equal(item.kind, 'video');
  assert.equal(item.id, 'dQw4w9WgXcQ');
  assert.equal(item.openTarget, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

test('Kurz-Links und Shorts und Music werden erkannt', () => {
  assert.equal(parseMediaLink('https://youtu.be/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(parseMediaLink('https://youtube.com/shorts/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(parseMediaLink('https://music.youtube.com/watch?v=dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
});

test('Link ohne https wird ebenfalls erkannt', () => {
  assert.equal(parseMediaLink('youtu.be/dQw4w9WgXcQ').provider, 'youtube');
});

test('Spotify-Links und URIs werden erkannt', () => {
  const track = parseMediaLink('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc');
  assert.equal(track.provider, 'spotify');
  assert.equal(track.kind, 'track');
  assert.equal(track.openTarget, 'spotify:track:4uLU6hMCjMI75M1A2tKUQC');

  const playlist = parseMediaLink('https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M');
  assert.equal(playlist.kind, 'playlist');
  assert.equal(playlist.openTarget, 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');

  assert.equal(parseMediaLink('spotify:album:1DFixLWuPkv3KT3TnV35m3').provider, 'spotify');
});

test('Ungültige Eingaben werden abgelehnt', () => {
  assert.equal(parseMediaLink(''), null);
  assert.equal(parseMediaLink('   '), null);
  assert.equal(parseMediaLink(42), null);
  assert.equal(parseMediaLink('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseMediaLink('https://www.youtube.com/watch?v=zu-kurz'), null);
  assert.equal(parseMediaLink('https://open.spotify.com/user/irgendwer'), null);
  assert.equal(parseMediaLink('javascript:alert(1)'), null);
  assert.equal(parseMediaLink('file:///C:/Windows/system.ini'), null);
});

test('Nur echte Ziele dürfen geöffnet werden', () => {
  assert.equal(isSafeOpenTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isSafeOpenTarget('spotify:track:4uLU6hMCjMI75M1A2tKUQC'), true);
  assert.equal(isSafeOpenTarget('https://evil.example/watch?v=dQw4w9WgXcQ'), false);
  assert.equal(isSafeOpenTarget('file:///C:/Windows/system32/calc.exe'), false);
  assert.equal(isSafeOpenTarget('cmd /c calc'), false);
});
