const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTitle, titleMatches, isPlaying } = require('../lib/queue.js');

const youtube = { id: 'yt:1', provider: 'youtube', kind: 'video', title: 'Never Gonna Give You Up' };
const spotifyTrack = { id: 'sp:1', provider: 'spotify', kind: 'track', title: 'Blinding Lights' };
const spotifyPlaylist = { id: 'sp:2', provider: 'spotify', kind: 'playlist', title: 'Release Radar' };

test('Titel werden für den Vergleich bereinigt', () => {
  assert.equal(normalizeTitle('Never Gonna Give You Up (Official Music Video) - YouTube'), 'never gonna give you up official music video');
});

test('Fenstertitel dürfen mehr als der erwartete Titel enthalten', () => {
  assert.equal(titleMatches('Never Gonna Give You Up', 'Never Gonna Give You Up (Official) - YouTube - Google Chrome'), true);
  assert.equal(titleMatches('Blinding Lights', 'The Weeknd - Blinding Lights'), true);
  assert.equal(titleMatches('Blinding Lights (Official Video)', 'Blinding Lights Official - YouTube - Google Chrome'), true);
});

test('Ein anderer Titel wird erkannt', () => {
  assert.equal(titleMatches('Never Gonna Give You Up', 'Some Other Song - YouTube - Google Chrome'), false);
  assert.equal(titleMatches('Blinding Lights', 'Save Your Tears - The Weeknd'), false);
});

test('Fehlende Titel werden nicht als Ende gewertet', () => {
  assert.equal(titleMatches('', 'Irgendwas'), true);
  assert.equal(titleMatches('Blinding Lights', ''), true);
  assert.equal(titleMatches('Blinding Lights', 'YouTube'), true);
});

test('YouTube: anderer Titel oder geschlossenes Fenster bedeutet Ende', () => {
  const playing = { youtube: true, youtubeTitle: 'Never Gonna Give You Up - YouTube - Chrome' };
  assert.equal(isPlaying(youtube, playing), true);
  assert.equal(isPlaying(youtube, { youtube: true, youtubeTitle: 'Nächster Empfehlungsvideo - YouTube - Chrome' }), false);
  assert.equal(isPlaying(youtube, { youtube: false, youtubeTitle: '', browserRunning: false }), false);
  assert.equal(isPlaying(youtube, { youtube: false, youtubeTitle: '', browserRunning: true }), true);
});

test('Spotify-Titel: nur solange der erwartete Titel läuft', () => {
  assert.equal(isPlaying(spotifyTrack, { spotifyPlaying: true, spotifyTitle: 'The Weeknd - Blinding Lights' }), true);
  assert.equal(isPlaying(spotifyTrack, { spotifyPlaying: true, spotifyTitle: 'The Weeknd - Save Your Tears' }), false);
  assert.equal(isPlaying(spotifyTrack, { spotifyPlaying: false, spotifyTitle: 'Spotify' }), false);
});

test('Spotify-Playlists laufen weiter, auch wenn das Lied wechselt', () => {
  assert.equal(isPlaying(spotifyPlaylist, { spotifyPlaying: true, spotifyTitle: 'Irgendein Lied - Interpret' }), true);
  assert.equal(isPlaying(spotifyPlaylist, { spotifyPlaying: false, spotifyTitle: 'Spotify' }), false);
});

test('Ohne nachgeladenen Titel gilt der erste beobachtete Fenstertitel', () => {
  const item = { ...youtube, title: null };
  const first = { youtube: true, youtubeTitle: 'My Song - YouTube - Chrome' };
  assert.equal(isPlaying(item, first, 'My Song - YouTube - Chrome'), true);
  assert.equal(isPlaying(item, { youtube: true, youtubeTitle: 'Other Song - YouTube - Chrome' }, 'My Song - YouTube - Chrome'), false);
});

test('Der beobachtete Fenstertitel hat Vorrang vor dem nachgeladenen Titel', () => {
  const item = { ...youtube, title: 'Anderer oEmbed-Titel' };
  const first = { youtube: true, youtubeTitle: 'Mein Video - YouTube - Brave' };
  assert.equal(isPlaying(item, first, 'Mein Video - YouTube - Brave'), true);
  assert.equal(isPlaying(item, { youtube: true, youtubeTitle: 'Nächstes Video - YouTube - Brave' }, 'Mein Video - YouTube - Brave'), false);
});

test('oEmbed-Titel und beobachteter Titel ergänzen sich', () => {
  const item = { ...youtube, title: 'Erwarteter Song' };
  assert.equal(isPlaying(item, { youtube: true, youtubeTitle: 'Erwarteter Song - YouTube - Brave' }, 'Falscher Starttitel'), true);
  assert.equal(isPlaying(item, { youtube: true, youtubeTitle: 'Beobachteter Song - YouTube - Brave' }, 'Beobachteter Song'), true);
  assert.equal(isPlaying(item, { youtube: true, youtubeTitle: 'Ganz anderes Lied - YouTube - Brave' }, 'Falscher Starttitel'), false);
});

test('Fehlende Statusinformation überspringt nichts', () => {
  assert.equal(isPlaying(youtube, null), true);
  assert.equal(isPlaying(spotifyTrack, {}), true);
  assert.equal(isPlaying(null, { youtube: true }), true);
});
