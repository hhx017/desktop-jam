// Beitrittsschutz für Desktop Jam.
//
// Host und Zuhörer bestätigen gegenseitig, dass sie den Jam-Code und ggf. das
// Passwort kennen. Übertragen wird nur ein HMAC über eine einmalige Zufallszahl;
// das Passwort selbst verlässt nie die App. Läuft im Browser und in Node.
(function (scope) {
  'use strict';

  const encoder = new TextEncoder();

  function key(code, password) {
    return scope.crypto.subtle.importKey(
      'raw', encoder.encode(`${code}|${password || ''}`),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
  }

  async function proof(signingKey, value) {
    const signature = await scope.crypto.subtle.sign('HMAC', signingKey, encoder.encode(value));
    return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function nonce() {
    const bytes = new Uint8Array(16);
    scope.crypto.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const isNonce = (value) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
  const isProof = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

  const api = { key, proof, nonce, isNonce, isProof };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.JamAuth = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
