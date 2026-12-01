const test = require('node:test');
const assert = require('node:assert/strict');
const { playerUrl, providerOf } = require('../lib/player-url');

test('YouTube-Link bleibt als Watch-Seite erhalten', () => {
  const target = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  assert.equal(playerUrl(target), target);
  assert.equal(providerOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube');
});

test('Spotify-URI wird zur Web-Adresse umgewandelt', () => {
  const target = 'spotify:track:4uLU6hMCjMI75M1A2tKUQC';
  assert.equal(playerUrl(target), 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
  assert.equal(providerOf(target), 'spotify');
  assert.equal(
    playerUrl('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'),
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  );
});

test('Unerlaubte Ziele werden abgelehnt', () => {
  assert.equal(playerUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(playerUrl('file:///C:/Windows/system32/calc.exe'), null);
  assert.equal(playerUrl(null), null);
  assert.equal(providerOf('file:///C:/Windows/system32/calc.exe'), null);
});
