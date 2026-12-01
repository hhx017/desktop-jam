const test = require('node:test');
const assert = require('node:assert/strict');
const ads = require('../lib/youtube-ads');

test('Skip-Hilfe läuft nur auf echten YouTube-Seiten', () => {
  assert.equal(ads.isYouTubeUrl('https://www.youtube.com/watch?v=abcdefghijk'), true);
  assert.equal(ads.isYouTubeUrl('https://m.youtube.com/watch?v=abcdefghijk'), true);
  assert.equal(ads.isYouTubeUrl('https://youtu.be/abcdefghijk'), true);
  assert.equal(ads.isYouTubeUrl('https://www.youtube-nocookie.com/embed/abcdefghijk'), true);

  assert.equal(ads.isYouTubeUrl('https://open.spotify.com/track/1234567890'), false);
  assert.equal(ads.isYouTubeUrl('http://www.youtube.com/watch?v=abcdefghijk'), false);
  assert.equal(ads.isYouTubeUrl('https://evil.example/?next=https://www.youtube.com/'), false);
  assert.equal(ads.isYouTubeUrl('file:///C:/test.html'), false);
  assert.equal(ads.isYouTubeUrl('keine url'), false);
});

test('Skip-Selektoren decken alte und neue YouTube-Klassen sowie aria-labels ab', () => {
  for (const selector of [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    'button[aria-label*="Skip ad" i]',
    'button[aria-label*="Werbung überspringen" i]',
  ]) {
    assert.equal(ads.SKIP_SELECTORS.includes(selector), true);
  }
  // Zu allgemeine Beschriftungen dürfen nicht ausgelöst werden.
  assert.equal(ads.SKIP_SELECTORS.some((s) => s.includes('*="überspringen"')), false);
  assert.equal(ads.AD_MARKERS.includes('.ad-showing'), true);
});

test('Selektoren enthalten keine gefährlichen Zeichen', () => {
  for (const selector of [...ads.SKIP_SELECTORS, ...ads.AD_MARKERS]) {
    assert.equal(/^[^<>{}]+$/.test(selector), true);
  }
});

test('Player-Skript sucht in Shadow Roots und klickt nur den Skip-Knopf', () => {
  const script = ads.adScript();
  assert.equal(typeof script, 'string');
  assert.equal(script.includes('shadowRoot'), true);
  assert.equal(script.includes('ad-showing'), true);
  assert.equal(script.includes('adShowing ?'), false); // Klick erfolgt im if-Block
  assert.equal(script.includes('if (adShowing)'), true);
  assert.equal(script.includes('ytp-skip-ad-button'), true);
  assert.equal(script.includes('.click()'), true);
  assert.equal(script.includes('JSON.stringify'), true);

  // Kein Eingriff in den Videostream und keine Wiederherstellungslogik.
  assert.equal(script.includes('currentTime'), false);
  assert.equal(script.includes('playbackRate'), false);
  assert.equal(script.includes('muted'), false);
  assert.equal(ads.restoreScript, undefined);

  assert.doesNotThrow(() => new Function(script));
});
