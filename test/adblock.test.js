const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const adblock = require('../lib/adblock');

test('adblock status ohne Datei ist verfügbar=false und enabled=false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dj-adblock-'));
  const missing = path.join(dir, 'fehlt.bin');
  const ctrl = adblock.createController({
    enginePath: missing,
    readFile: () => { throw new Error('sollte nicht gelesen werden'); },
  });
  const st = ctrl.status();
  assert.equal(st.available, false);
  assert.equal(st.enabled, false);
  assert.equal(st.rules, 0);
});

test('adblock kann mit Stub-Engine ein- und ausgeschaltet werden', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dj-adblock-'));
  const file = path.join(dir, 'engine.bin');
  fs.writeFileSync(file, 'stub');

  let enabled = false;
  const fakeEngine = {
    filters: { index: { numberOfFilters: 12345 } },
    isBlockingEnabled: () => enabled,
    enableBlockingInSession: () => { enabled = true; },
    disableBlockingInSession: () => { enabled = false; },
  };
  const fakeSession = { name: 'fake' };

  const ctrl = adblock.createController({
    enginePath: file,
    readFile: () => Buffer.from('stub'),
    deserialize: () => fakeEngine,
    getSession: () => fakeSession,
  });

  const off = ctrl.setEnabled(false);
  assert.equal(off.enabled, false);
  const on = ctrl.setEnabled(true);
  assert.equal(on.enabled, true);
  assert.equal(on.rules, 12345);
  const again = ctrl.setEnabled(true);
  assert.equal(again.enabled, true);
  ctrl.dispose();
  assert.equal(ctrl.status().enabled, false);
});

test('adblock meldet Deserialisierungsfehler und bleibt aus', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dj-adblock-'));
  const file = path.join(dir, 'engine.bin');
  fs.writeFileSync(file, 'kaputt');
  const ctrl = adblock.createController({
    enginePath: file,
    readFile: () => Buffer.from('kaputt'),
    deserialize: () => { throw new Error('kaputte Datei'); },
  });
  const st = ctrl.setEnabled(true);
  assert.equal(st.enabled, false);
  assert.equal(typeof st.error, 'string');
  assert.match(st.error, /kaputte Datei/);
});
