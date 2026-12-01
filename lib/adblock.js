// Experimenteller, lokal mitgepackter Request-Blocker für den Player.
//
// Wichtig: Die Engine wird ausschließlich aus assets/adblocker-engine.bin
// geladen. Es gibt zur Laufzeit keine Listenabrufe, keine externen Dienste und
// keine Verarbeitung von Jam-Inhalten durch Dritte. Der Blocker wird nur auf
// ausdrücklichen Wunsch eingeschaltet (Standard: aus) und wirkt auf der
// vorhandenen Player-Session; YouTube-/Spotify-Anmeldungen bleiben erhalten.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ENGINE_FILE = path.join(__dirname, '..', 'assets', 'adblocker-engine.bin');

function defaultReadFile(file) {
  return fs.readFileSync(file);
}

function defaultDeserialize(bytes) {
  // Erst beim Einschalten laden – die Electron-Abhängigkeit soll den Start
  // der Oberfläche nicht unnötig belasten.
  const { ElectronBlocker } = require('@ghostery/adblocker-electron');
  return ElectronBlocker.deserialize(bytes);
}

function defaultGetSession() {
  return require('electron').session.defaultSession;
}

function defaultEnable(engine, session) {
  engine.enableBlockingInSession(session);
}

function defaultIsEnabled(engine, session) {
  return typeof engine.isBlockingEnabled === 'function' && engine.isBlockingEnabled(session);
}

function defaultDisable(engine, session) {
  if (defaultIsEnabled(engine, session)) engine.disableBlockingInSession(session);
}

/** Anzahl der geladenen Netzwerkfilter – für Anzeige und Diagnose. */
function ruleCount(engine) {
  const n = Number(engine && engine.filters && engine.filters.index && engine.filters.index.numberOfFilters);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Erzeugt einen steuerbaren Blocker. Die Abhängigkeiten sind einsetzbar, damit
 * sich Ein/Aus und Fehlerfälle ohne Electron testen lassen.
 */
function createController(options = {}) {
  const enginePath = options.enginePath || DEFAULT_ENGINE_FILE;
  const readFile = options.readFile || defaultReadFile;
  const deserialize = options.deserialize || defaultDeserialize;
  const getSession = options.getSession || defaultGetSession;
  const enableFn = options.enableFn || defaultEnable;
  const disableFn = options.disableFn || defaultDisable;
  const isEnabledFn = options.isEnabledFn || defaultIsEnabled;
  const exists = options.exists || ((file) => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  });

  let engine = null;
  let session = null;
  let enabled = false;
  let error = null;

  function load() {
    if (engine) return engine;
    try {
      const bytes = readFile(enginePath);
      engine = deserialize(bytes);
      error = null;
    } catch (err) {
      engine = null;
      error = String(err && err.message ? err.message : err);
    }
    return engine;
  }

  function active() {
    if (!enabled || !engine || !session) return false;
    try { return Boolean(isEnabledFn(engine, session)); } catch { return false; }
  }

  function status() {
    return {
      available: Boolean(engine) || exists(enginePath),
      enabled: active(),
      rules: ruleCount(engine),
      error,
    };
  }

  /** Lädt die Engine war, ohne sie schon zu aktivieren. */
  function prepare() {
    if (exists(enginePath)) load();
    return status();
  }

  /** Schaltet den Blocker in der Player-Session ein oder aus. */
  function setEnabled(value) {
    const want = Boolean(value);
    if (!want) {
      if (active()) {
        try { disableFn(engine, session); } catch (err) { error = String(err && err.message ? err.message : err); }
      }
      enabled = false;
      session = null;
      return status();
    }

    const ready = load();
    if (!ready) return status();

    try {
      const current = getSession();
      if (!isEnabledFn(ready, current)) enableFn(ready, current);
      session = current;
      enabled = true;
      error = null;
    } catch (err) {
      enabled = false;
      session = null;
      error = String(err && err.message ? err.message : err);
    }
    return status();
  }

  function dispose() {
    const result = setEnabled(false);
    engine = null;
    return result;
  }

  return { prepare, setEnabled, status, dispose };
}

const controller = createController();

module.exports = {
  DEFAULT_ENGINE_FILE,
  createController,
  ruleCount,
  prepare: () => controller.prepare(),
  setEnabled: (value) => controller.setEnabled(value),
  status: () => controller.status(),
  dispose: () => controller.dispose(),
};
