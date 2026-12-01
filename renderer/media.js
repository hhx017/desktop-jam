// Erkennt YouTube- und Spotify-Links und baut daraus die Ziele zum Öffnen.
// Läuft in der Oberfläche (window.JamMedia) und im Test (module.exports).
// Der Host prüft jeden Link noch einmal selbst – die Oberfläche ist nicht vertrauenswürdig.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JamMedia = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const SPOTIFY_ID = /^[A-Za-z0-9]{10,40}$/;
  const SPOTIFY_KINDS = ['track', 'album', 'playlist', 'episode'];
  const YOUTUBE_HOSTS = new Set([
    'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be',
  ]);
  const SPOTIFY_HOSTS = new Set(['open.spotify.com']);

  function youtubeItem(id) {
    return {
      provider: 'youtube',
      kind: 'video',
      id,
      label: 'YouTube-Video',
      // Öffnet im Standard-Browser
      url: `https://www.youtube.com/watch?v=${id}`,
      openTarget: `https://www.youtube.com/watch?v=${id}`,
    };
  }

  function spotifyItem(kind, id) {
    return {
      provider: 'spotify',
      kind,
      id,
      label: `Spotify ${kind === 'track' ? 'Titel' : kind === 'album' ? 'Album' : kind === 'playlist' ? 'Playlist' : 'Episode'}`,
      url: `https://open.spotify.com/${kind}/${id}`,
      // spotify:-Adressen öffnen die Spotify-App direkt
      openTarget: `spotify:${kind}:${id}`,
    };
  }

  /**
   * Liest einen Link und gibt ein Lied-Objekt zurück, oder null.
   * Erkennt: youtube.com/watch?v=, youtu.be/, music.youtube.com,
   *          open.spotify.com/track|album|playlist|episode/, spotify:track:…
   */
  function parseMediaLink(text) {
    if (typeof text !== 'string') return null;
    const raw = text.trim().slice(0, 500);
    if (!raw) return null;

    // Spotify-URI direkt
    const uri = raw.match(/^spotify:(track|album|playlist|episode):([A-Za-z0-9]{10,40})$/);
    if (uri && SPOTIFY_KINDS.includes(uri[1]) && SPOTIFY_ID.test(uri[2])) return spotifyItem(uri[1], uri[2]);

    let url;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();

    if (YOUTUBE_HOSTS.has(host)) {
      let id = null;
      if (host === 'youtu.be' || host === 'www.youtu.be') {
        id = url.pathname.split('/').filter(Boolean)[0] || null;
      } else if (url.pathname === '/watch') {
        id = url.searchParams.get('v');
      } else if (url.pathname.startsWith('/shorts/')) {
        id = url.pathname.split('/')[2] || null;
      }
      return id && YT_ID.test(id) ? youtubeItem(id) : null;
    }

    if (SPOTIFY_HOSTS.has(host)) {
      // Optionale Länderkennung: /intl-de/track/…
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] && parts[0].startsWith('intl-')) parts.shift();
      const [kind, id] = parts;
      if (SPOTIFY_KINDS.includes(kind) && id && SPOTIFY_ID.test(id)) return spotifyItem(kind, id);
    }

    return null;
  }

  /** Prüft ein Ziel, bevor die App es öffnet. Nur echte YouTube- und Spotify-Ziele sind erlaubt. */
  function isSafeOpenTarget(target) {
    if (typeof target !== 'string') return false;
    return /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(target)
      || /^spotify:(track|album|playlist|episode):[A-Za-z0-9]{10,40}$/.test(target);
  }

  return { parseMediaLink, isSafeOpenTarget };
});
