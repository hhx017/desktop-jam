// Audio-Helfer: Ton abfangen, mischen, Testton, Opus-Einstellungen, Pegel,
// Latenzmessung. Stellt alles unter window.JamAudio bereit.
(() => {
  'use strict';

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------
  // Ton abfangen
  // ---------------------------------------------------------------------------

  /**
   * Holt einen Audio-Stream über getDisplayMedia(). Was genau aufgenommen wird
   * (System-Sound oder ein Programm), legt der Hauptprozess fest – siehe
   * window.desktopJam.prepareCapture().
   */
  async function captureDisplayAudio() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, // technisch nötig, wird gleich wieder gestoppt
        audio: {
          // Sprach-Filter aus, sonst klingt Musik dumpf und pumpt
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      if (err.name !== 'OverconstrainedError' && err.name !== 'TypeError') throw err;
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    }

    // Das Bild wird nicht gebraucht und nie übertragen
    stream.getVideoTracks().forEach((track) => {
      track.stop();
      stream.removeTrack(track);
    });

    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('Es wurde kein Ton geliefert.');

    // Manche Fehler zeigen sich erst kurz nach dem Start: Die Aufnahme beginnt
    // und bricht sofort wieder ab (z. B. wenn Windows die Quelle nicht kennt).
    await wait(350);
    if (track.readyState !== 'live') throw new Error('Die Aufnahme wurde sofort wieder beendet.');
    return stream;
  }

  /**
   * Künstlicher Stereo-Ton, um die Verbindung ohne echten Sound zu testen.
   * Rückgabe: { stream, stop }
   */
  function createTestTone(frequencies = [440, 554.37]) {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const destination = ctx.createMediaStreamDestination();
    const merger = ctx.createChannelMerger(2);
    const gain = ctx.createGain();
    gain.gain.value = 0.15;

    // Links und rechts verschiedene Töne – so hört man, ob Stereo ankommt
    frequencies.slice(0, 2).forEach((frequency, channel) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = frequency;
      osc.connect(merger, 0, channel);
      osc.start();
    });

    merger.connect(gain).connect(destination);
    ctx.resume().catch(() => {});
    return { stream: destination.stream, stop: () => ctx.close().catch(() => {}) };
  }

  /**
   * Ein Stream, der nur Stille liefert. Wird gesendet, solange keine Quelle
   * gewählt ist – so bleibt die Verbindung zu den Zuhörern bestehen.
   * Rückgabe: { stream, stop }
   */
  function createSilence() {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const destination = ctx.createMediaStreamDestination();
    const source = ctx.createConstantSource();
    source.offset.value = 0;
    source.connect(destination);
    source.start();
    ctx.resume().catch(() => {});
    return { stream: destination.stream, stop: () => ctx.close().catch(() => {}) };
  }

  /**
   * Mischt mehrere Streams zu einem (für mehrere ausgewählte Programme).
   * Rückgabe: { stream, remove(stream), size(), stop() }
   */
  function createMixer(streams) {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const destination = ctx.createMediaStreamDestination();
    destination.channelCount = 2;
    const nodes = new Map();

    for (const stream of streams) {
      const node = ctx.createMediaStreamSource(stream);
      node.connect(destination);
      nodes.set(stream, node);
    }
    ctx.resume().catch(() => {});

    return {
      stream: destination.stream,
      remove(stream) {
        const node = nodes.get(stream);
        if (!node) return;
        node.disconnect();
        nodes.delete(stream);
      },
      size: () => nodes.size,
      stop: () => ctx.close().catch(() => {}),
    };
  }

  // ---------------------------------------------------------------------------
  // Laufende Verbindung ändern (Host)
  // ---------------------------------------------------------------------------

  function audioSender(pc) {
    if (!pc) return null;
    const senders = pc.getSenders();
    return senders.find((sender) => sender.track && sender.track.kind === 'audio') || senders[0] || null;
  }

  /**
   * Tauscht die gesendete Tonspur aus, ohne die Verbindung neu aufzubauen.
   * Damit lässt sich die Quelle mitten im Jam wechseln.
   */
  async function replaceTrack(pc, track) {
    const sender = audioSender(pc);
    if (!sender) return false;
    try {
      await sender.replaceTrack(track);
      return true;
    } catch {
      return false;
    }
  }

  /** Ändert die Bitrate einer laufenden Verbindung (kbit/s). */
  async function setSenderBitrate(pc, kbps) {
    const sender = audioSender(pc);
    if (!sender) return false;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = Math.round(kbps * 1000);
      await sender.setParameters(params);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Opus-Einstellungen (SDP)
  // ---------------------------------------------------------------------------

  /**
   * Baut eine Funktion, die ein SDP auf Musik und geringe Latenz einstellt.
   *   bitrate: kbit/s, stereo: true/false, ptime: Paketlänge in ms (10 oder 20)
   * Standard bei WebRTC wäre Mono mit ca. 32 kbit/s und 20-ms-Paketen.
   *
   * Entscheidend ist das SDP des Empfängers (Zuhörer): Es sagt dem Sender
   * (Host), wie er kodieren soll.
   */
  function makeSdpTransform({ bitrate = 192, stereo = true, ptime = 10 } = {}) {
    const extra = {
      stereo: stereo ? '1' : '0',
      'sprop-stereo': stereo ? '1' : '0',
      maxaveragebitrate: String(Math.round(bitrate * 1000)),
      minptime: '10',
      useinbandfec: '1',
      usedtx: '0',
    };

    return function transform(sdp) {
      const match = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
      if (!match) return sdp;
      const pt = match[1];
      const fmtp = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
      let out = sdp;

      if (!fmtp.test(out)) {
        const line = Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(';');
        out = out.replace(match[0], `${match[0]}\r\na=fmtp:${pt} ${line}`);
      } else {
        out = out.replace(fmtp, (_line, params) => {
          const map = new Map(
            params.split(';').map((kv) => kv.trim()).filter(Boolean).map((kv) => {
              const i = kv.indexOf('=');
              return i === -1 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)];
            }),
          );
          for (const [k, v] of Object.entries(extra)) map.set(k, v);
          const joined = [...map].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';');
          return `a=fmtp:${pt} ${joined}`;
        });
      }

      // Paketlänge: vorhandene Angaben ersetzen, sonst hinter der fmtp-Zeile einfügen
      out = out.replace(/\r\na=(?:max)?ptime:\d+/g, '');
      out = out.replace(fmtp, (line) => `${line}\r\na=ptime:${ptime}\r\na=maxptime:${ptime}`);
      return out;
    };
  }

  // ---------------------------------------------------------------------------
  // Pegelanzeige
  // ---------------------------------------------------------------------------

  /**
   * Zeigt den Pegel eines MediaStreams als Balken an.
   * Gibt eine Funktion zurück, die die Anzeige wieder stoppt.
   */
  function attachMeter(stream, barEl) {
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser); // nicht an die Lautsprecher angeschlossen
    const data = new Float32Array(analyser.fftSize);
    let stopped = false;

    // setInterval statt requestAnimationFrame: läuft auch bei minimiertem Fenster
    const timer = setInterval(() => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
      barEl.style.width = `${Math.min(100, Math.round(peak * 140))}%`;
    }, 60);
    ctx.resume().catch(() => {});

    return () => {
      stopped = true;
      clearInterval(timer);
      barEl.style.width = '0%';
      ctx.close().catch(() => {});
    };
  }

  // ---------------------------------------------------------------------------
  // Empfangspuffer und Latenzmessung (Zuhörer)
  // ---------------------------------------------------------------------------

  /** Stellt die Zielgröße des Empfangspuffers ein (ms). 0 = so klein wie möglich. */
  function setJitterBuffer(pc, targetMs) {
    if (!pc) return;
    for (const receiver of pc.getReceivers()) {
      if (!receiver.track || receiver.track.kind !== 'audio') continue;
      try {
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = targetMs;
        else if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = targetMs / 1000;
      } catch { /* vom Browser nicht unterstützt */ }
    }
  }

  /**
   * Misst regelmäßig die Verzögerung einer Verbindung.
   * onUpdate bekommt { latencyMs, rttMs, bufferMs, relay, packetsPerSecond, kbps }.
   *
   * Die Gesamtverzögerung ist eine Schätzung:
   *   halbe Laufzeit hin und zurück (Netz)
   * + gemessener Empfangspuffer
   * + ein Paket (ptime)
   * + pauschal 25 ms für Aufnahme beim Host und Ausgabe beim Zuhörer
   */
  function watchLatency(pc, ptime, getExtras, onUpdate) {
    let last = null;

    const timer = setInterval(async () => {
      let report;
      try {
        report = await pc.getStats();
      } catch {
        return;
      }

      let inbound = null;
      let pair = null;
      const byId = new Map();
      report.forEach((stat) => {
        byId.set(stat.id, stat);
        if (stat.type === 'inbound-rtp' && stat.kind === 'audio') inbound = stat;
      });
      report.forEach((stat) => {
        if (stat.type === 'transport' && stat.selectedCandidatePairId) pair = byId.get(stat.selectedCandidatePairId) || pair;
      });
      if (!pair) {
        report.forEach((stat) => {
          if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') pair = stat;
        });
      }
      if (!inbound) return;

      const now = {
        delay: inbound.jitterBufferDelay || 0,
        emitted: inbound.jitterBufferEmittedCount || 0,
        packets: inbound.packetsReceived || 0,
        bytes: inbound.bytesReceived || 0,
        time: inbound.timestamp,
      };

      let bufferMs = null;
      let packetsPerSecond = null;
      let kbps = null;
      if (last && now.emitted > last.emitted) {
        bufferMs = ((now.delay - last.delay) / (now.emitted - last.emitted)) * 1000;
      }
      if (last && now.time > last.time) {
        packetsPerSecond = ((now.packets - last.packets) / (now.time - last.time)) * 1000;
        kbps = ((now.bytes - last.bytes) * 8) / (now.time - last.time);
      }
      last = now;

      const rttMs = pair && typeof pair.currentRoundTripTime === 'number' ? pair.currentRoundTripTime * 1000 : null;
      let relay = null;
      if (pair) {
        const local = byId.get(pair.localCandidateId);
        const remote = byId.get(pair.remoteCandidateId);
        relay = Boolean((local && local.candidateType === 'relay') || (remote && remote.candidateType === 'relay'));
      }

      if (bufferMs == null) return;
      // Jeder Anteil wird gemessen oder ist bekannt. Fehlt einer, steht das in der Anzeige.
      const extras = getExtras() || {};
      const parts = {
        network: rttMs == null ? null : rttMs / 2,
        buffer: bufferMs,
        packet: ptime,
        capture: typeof extras.captureMs === 'number' ? extras.captureMs : null,
        output: typeof extras.outputMs === 'number' ? extras.outputMs : null,
      };
      const known = Object.values(parts).filter((v) => v != null);
      const latencyMs = Math.round(known.reduce((sum, v) => sum + v, 0));
      const complete = Object.values(parts).every((v) => v != null);
      onUpdate({ latencyMs, complete, parts, rttMs, bufferMs, relay, packetsPerSecond, kbps });
    }, 1000);

    return () => clearInterval(timer);
  }

  /**
   * Misst die Ausgabe-Latenz des aktuellen Ausgabegeräts (ms). Liefert null,
   * wenn der Browser keinen Wert nennt.
   */
  async function measureOutputLatency() {
    let ctx = null;
    try {
      ctx = new AudioContext();
      await ctx.resume();
      const seconds = (ctx.outputLatency > 0 ? ctx.outputLatency : ctx.baseLatency) || 0;
      return seconds > 0 ? Math.round(seconds * 1000) : null;
    } catch {
      return null;
    } finally {
      if (ctx) ctx.close().catch(() => {});
    }
  }

  /** Verfügbare Ausgabegeräte: [{ id, label }] */
  async function listOutputs() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      let n = 0;
      return devices
        .filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d) => ({ id: d.deviceId, label: d.label || `Ausgabegerät ${++n}` }));
    } catch {
      return [];
    }
  }

  window.JamAudio = {
    captureDisplayAudio,
    createTestTone,
    createSilence,
    createMixer,
    replaceTrack,
    setSenderBitrate,
    makeSdpTransform,
    attachMeter,
    setJitterBuffer,
    watchLatency,
    measureOutputLatency,
    listOutputs,
  };
})();
