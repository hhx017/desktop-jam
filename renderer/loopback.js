// Nativer Systemton: holt die Audio-Pakete des Helfers und stellt sie als MediaStream bereit.
// Stellt window.JamLoopback bereit. Fehlt der Helfer, liefert start() { ok: false }.
(() => {
  'use strict';

  const api = window.desktopJam && window.desktopJam.loopback;
  let ctx = null;
  let node = null;
  let dest = null;
  const endedListeners = [];

  // Einmal registrieren; die Pakete gehen nur an den aktuellen Player
  if (api) {
    api.onChunk((chunk) => {
      if (!node) return;
      const buffer = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
      node.port.postMessage(buffer, [buffer]);
    });
    api.onEnded((code) => {
      endedListeners.forEach((cb) => cb(code));
    });
  }

  /** Startet den Helfer und gibt einen Audio-Stream zurück: { ok, stream } oder { ok: false, reason }. */
  async function start() {
    if (!api) return { ok: false, reason: 'nicht verfügbar' };
    if (node) return { ok: true, stream: dest.stream };

    const info = await api.start();
    if (!info || !info.ok) return { ok: false, reason: (info && info.reason) || 'unbekannt' };

    try {
      ctx = new AudioContext({ sampleRate: info.sampleRate, latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule('loopback-worklet.js');
      node = new AudioWorkletNode(ctx, 'loopback-player', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [info.channels],
        processorOptions: { channels: info.channels },
      });
      dest = ctx.createMediaStreamDestination();
      node.connect(dest);
      await ctx.resume();
      return { ok: true, stream: dest.stream, device: info.device, captureMs: info.captureMs };
    } catch (err) {
      await stop();
      return { ok: false, reason: err.message || 'Audio-Start fehlgeschlagen' };
    }
  }

  /** Stoppt den Helfer und gibt die Audio-Ressourcen frei. */
  async function stop() {
    const oldNode = node;
    const oldCtx = ctx;
    node = null;
    dest = null;
    ctx = null;
    if (oldNode) oldNode.disconnect();
    if (oldCtx) await oldCtx.close().catch(() => {});
    if (api) await api.stop().catch(() => {});
  }

  window.JamLoopback = {
    available: Boolean(api),
    start,
    stop,
    onEnded: (callback) => endedListeners.push(callback),
  };
})();
