// Entscheidungshilfen für den automatischen Weiterlauf der Warteschlange.
// Läuft in der Oberfläche (window.JamQueue) und im Test (module.exports).
// Es wird nur der Fenstertitel der Player ausgewertet – mehr hat die App nicht.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JamQueue = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Wörter, die im Fenstertitel nichts mit dem Lied zu tun haben.
  const NOISE = new Set([
    'youtube', 'youtubemusic', 'google', 'chrome', 'microsoft', 'edge',
    'firefox', 'opera', 'brave', 'vivaldi', 'spotify', 'free', 'premium',
  ]);

  /** Titel für den Vergleich normalize: Kleinbuchstaben, keine Sonderzeichen. */
  function normalizeTitle(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter((word) => word && word !== '-' && !NOISE.has(word))
      .join(' ');
  }

  /**
   * Passt der beobachtete Fenstertitel zum erwarteten Titel?
   * Fenstertitel enthalten meist mehr (Künstler, Browser, Plattform), daher
   * reicht ein gegenseitiges Enthalten. Fehlt ein Titel, wird nicht geurteilt.
   */
  function titleMatches(expected, actual) {
    const want = normalizeTitle(expected);
    const have = normalizeTitle(actual);
    if (!want || !have || want.length < 4 || have.length < 4) return true;
    // Titel wie "YouTube" oder "Spotify" heißen nur: noch kein Titel sichtbar.
    if (/^(youtube( music)?|spotify)$/.test(have)) return true;
    if (have.includes(want) || want.includes(have)) return true;

    // Fenstertitel sind manchmal gekürzt. Dann reicht eine hohe Worthaltigkeit
    // aus, solange beide Titel mehrere Wörter haben.
    const words = new Set(want.split(' '));
    const other = new Set(have.split(' '));
    if (words.size < 2 || other.size < 2) return false;
    let hits = 0;
    for (const word of words) if (other.has(word)) hits++;
    return hits / Math.min(words.size, other.size) >= 0.7;
  }

  /**
   * Läuft genau dieser Eintrag noch?
   * Bei Spotify-Alben und -Playlists zählt nur „läuft oder pausiert“, weil der
   * Fenstertitel dort bei jedem Lied wechselt. Bei einzelnen Titeln und bei
   * YouTube bedeutet ein anderer Titel: der Link ist durch.
   * Bei fehlender Statusinfo wird true geliefert, damit ein PowerShell-Aussetzer
   * nicht die Warteschlange überspringt.
   */
  function isPlaying(item, status, baseline = null) {
    if (!item || !status || typeof status !== 'object') return true;

    if (item.provider === 'youtube') {
      if (typeof status.youtube !== 'boolean') return true;
      if (!status.youtube) {
        // Kein YouTube-Titel im Fenster heißt meist nur: der Benutzer ist in
        // einem anderen Tab. Solange der Browser läuft, darf das nicht als
        // Liedende gelten.
        return status.browserRunning !== false;
      }
      // Zwei mögliche Vergleichswerte: der nachgeladene oEmbed-Titel und der
      // zuerst beobachtete Fenstertitel. Einer davon genügt – so fällt kein
      // Lied vorzeitig raus, wenn einer der Values noch nicht passt.
      const matches = (value) => (value ? titleMatches(value, status.youtubeTitle) : false);
      if (!item.title && !baseline) return true;
      return matches(item.title) || matches(baseline);
    }

    if (item.provider === 'spotify') {
      if (typeof status.spotifyPlaying !== 'boolean') return true;
      if (!status.spotifyPlaying) return false;
      if (item.kind === 'album' || item.kind === 'playlist') return true;
      const matches = (value) => (value ? titleMatches(value, status.spotifyTitle) : false);
      if (!item.title && !baseline) return true;
      return matches(item.title) || matches(baseline);
    }

    return true;
  }

  return { normalizeTitle, titleMatches, isPlaying };
});
