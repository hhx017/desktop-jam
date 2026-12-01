const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../lib/auth');
const { allowedPlayerUrl } = require('../lib/player-url');

test('Nonce hat die erwartete Länge und Form', () => {
  const value = auth.nonce();
  assert.equal(auth.isNonce(value), true);
  assert.equal(auth.isNonce('abc'), false);
  assert.equal(auth.isNonce('z'.repeat(32)), false);
});

test('Beweis ist sechzehn Byte lang und deterministisch', async () => {
  const key = await auth.key('ABC234', '');
  const nonce = auth.nonce();
  const first = await auth.proof(key, `${nonce}|join`);
  const again = await auth.proof(key, `${nonce}|join`);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(first, again);
  assert.equal(auth.isProof(first), true);
  assert.equal(auth.isProof('abc'), false);
});

test('Host und Zuhörer kommen auf denselben Beweis', async () => {
  const code = 'ABC234';
  const password = 'geheim';
  const nonce = auth.nonce();

  const guestKey = await auth.key(code, password);
  const guestProof = await auth.proof(guestKey, `${nonce}|join`);

  const hostKey = await auth.key(code, password);
  const hostProof = await auth.proof(hostKey, `${nonce}|join`);

  assert.equal(guestProof, hostProof);

  const welcome = await auth.proof(hostKey, `${nonce}|welcome`);
  const guestWelcome = await auth.proof(guestKey, `${nonce}|welcome`);
  assert.equal(welcome, guestWelcome);
});

test('falscher Code oder falsches Passwort ergibt einen anderen Beweis', async () => {
  const nonce = auth.nonce();
  const good = await auth.proof(await auth.key('ABC234', 'geheim'), `${nonce}|join`);
  const wrongCode = await auth.proof(await auth.key('ABC235', 'geheim'), `${nonce}|join`);
  const wrongPassword = await auth.proof(await auth.key('ABC234', 'falsch'), `${nonce}|join`);
  const noPassword = await auth.proof(await auth.key('ABC234', ''), `${nonce}|join`);

  assert.notEqual(good, wrongCode);
  assert.notEqual(good, wrongPassword);
  assert.notEqual(good, noPassword);
});

test('Player lädt nur erlaubte https-Ziele', () => {
  assert.equal(allowedPlayerUrl('https://www.youtube.com/watch?v=abcdefghijk'), true);
  assert.equal(allowedPlayerUrl('https://open.spotify.com/track/1234567890'), true);
  assert.equal(allowedPlayerUrl('https://accounts.google.com/signin'), true);
  assert.equal(allowedPlayerUrl('about:blank'), true);

  assert.equal(allowedPlayerUrl('http://www.youtube.com/'), false);
  assert.equal(allowedPlayerUrl('https://evil.example/?next=https://www.youtube.com/'), false);
  assert.equal(allowedPlayerUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(allowedPlayerUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(allowedPlayerUrl('nicht-eine-url'), false);
});
