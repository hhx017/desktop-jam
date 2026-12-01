// Reine URL-Umwandlung für den eingebetteten Player.
// Läuft im Hauptprozess und in den Tests – ohne Electron-Abhängigkeiten.
'use strict';

const YOUTUBE_WATCH = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/;
const SPOTIFY_URI = /^spotify:(track|album|playlist|episode):([A-Za-z0-9]{10,40})$/;

// Der eingebettete Player darf nur bei den Diensten bleiben, die wir brauchen.
// Alles andere (auch http://) wird als Navigationsziel abgelehnt.
const PLAYER_ORIGINS = [
  'https://www.youtube.com',
  'https://youtube.com',
  'https://m.youtube.com',
  'https://youtu.be',
  'https://www.youtube-nocookie.com',
  'https://open.spotify.com',
  'https://accounts.spotify.com',
  'https://www.spotify.com',
  'https://spotify.link',
  'https://accounts.google.com',
  'https://consent.google.com',
  'https://www.google.com',
];

function allowedPlayerUrl(raw) {
  if (raw === 'about:blank') return true;
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'https:') return false;
    return PLAYER_ORIGINS.includes(url.origin);
  } catch {
    return false;
  }
}

/** Ziel-Adresse für das Player-Fenster, oder null bei einem unerlaubten Ziel. */
function playerUrl(target) {
  if (typeof target !== 'string') return null;
  const youtube = YOUTUBE_WATCH.exec(target);
  // Die normale Watch-Seite wird zuverlässig abgespielt. Die Einbettungs-Seite
  // wird von YouTube in vielen Umgebungen mit "Video nicht verfügbar" blockiert.
  if (youtube) return target;
  const spotify = SPOTIFY_URI.exec(target);
  if (spotify) return `https://open.spotify.com/${spotify[1]}/${spotify[2]}`;
  return null;
}

/** Liefert den Anbieter, zu dem ein Ziel gehört. */
function providerOf(target) {
  if (typeof target !== 'string') return null;
  if (YOUTUBE_WATCH.test(target)) return 'youtube';
  if (SPOTIFY_URI.test(target)) return 'spotify';
  return null;
}

module.exports = { playerUrl, providerOf, allowedPlayerUrl };
