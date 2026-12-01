// Desktop Jam – Oberfläche und Verbindungslogik.
//
// So funktioniert ein Jam:
//   - Der Host meldet sich bei der Vermittlung (PeerJS) mit einer ID an, die den
//     Jam-Code enthält.
//   - Ein Zuhörer öffnet über die Vermittlung einen Datenkanal zum Host und
//     stellt sich vor ("hello": Name, ggf. Passwort).
//   - Lässt der Host ihn zu, ruft er den Zuhörer an und sendet den Ton (WebRTC).
//   - Der Ton läuft direkt zwischen den Rechnern, nicht über die Vermittlung.
//
// Der Jam startet sofort. Quelle, Pause, Zugang und Qualität ändert der Host
// danach in der Sitzungsübersicht – die Zuhörer bleiben dabei verbunden, weil
// nur die gesendete Tonspur ausgetauscht wird.
//
// Nachrichten über den Datenkanal:
//   Zuhörer -> Host:  hello { name, password }, stats { latency }, bye
//   Host -> Zuhörer:  welcome { hostName, count, paused }, need-password { wrong },
//                     waiting, denied, kicked, full, ended, count { count },
//                     paused { paused }
(() => {
  'use strict';

  const Settings = window.JamSettings;
  const Audio = window.JamAudio;
  const Auth = window.JamAuth;
  const api = window.desktopJam || null; // fehlt, wenn die Seite im Browser läuft
  const $ = (id) => document.getElementById(id);
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Vorsilbe, damit Jam-Codes nicht mit anderen Apps auf dem öffentlichen
  // Dienst kollidieren. "v3": mit gegenseitiger Bestätigung des Codes.
  const ID_PREFIX = 'desktopjam-v3-';
  // Ohne leicht verwechselbare Zeichen (0/O, 1/I/L)
  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const NETWORK_ERRORS = ['network', 'server-error', 'socket-error', 'socket-closed'];
  const JOIN_TIMEOUT_MS = 25000;
  const RECONNECT_DELAY_MS = 3000;
  const MAX_RECONNECTS = 8;

  // ---------------------------------------------------------------------------
  // Zustand
  // ---------------------------------------------------------------------------
  let role = null;   // null | 'host' | 'listener'
  let host = null;   // Sitzung als Host
  let lis = null;    // Sitzung als Zuhörer
  let playerDocked = false; // Player-Leiste rechts in der Oberfläche
  let playerProvider = null; // 'youtube' | 'spotify' | null
  let adStats = { enabled: true, skips: 0 };
  let boundsFrame = 0;
  let playerSize = { width: 420, height: 0 }; // 0 = ganze Fensterhöhe
  let sizeSaveTimer = 0;
  let resizing = null;
  let stopMeter = () => {};
  let appList = [];  // zuletzt geladene Programmliste
  let info = { version: '', platform: 'web', caps: { excludeSelf: false, perApp: false, perAppReliable: false, windowsBuild: 0 } };

  function diag(message) {
    if (api) api.log(message);
  }

  // ---------------------------------------------------------------------------
  // Hilfen
  // ---------------------------------------------------------------------------
  function newCode() {
    const random = new Uint32Array(6);
    crypto.getRandomValues(random);
    return [...random].map((n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
  }

  // Beitrittsschutz: Host und Zuhörer bestätigen gegenseitig den Jam-Code.
  // Das Passwort geht nie über den Dienst – nur ein HMAC über eine Nonce.
  const authKey = Auth.key;
  const authProof = Auth.proof;
  const newNonce = Auth.nonce;
  const isNonce = Auth.isNonce;
  const isProof = Auth.isProof;

  /** Macht aus einer Eingabe einen Code. Versteht auch eingefügte Einladungslinks. */
  function cleanCode(value) {
    const text = String(value || '');
    const link = /desktopjam:\/\/join\/([a-z0-9]{6})/i.exec(text);
    if (link) return link[1].toUpperCase();
    return text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }

  function cleanName(value, fallback) {
    const name = String(value || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
    return name || fallback;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const VIEWS = ['home', 'connecting', 'host', 'listen', 'settings', 'privacy', 'imprint', 'terms', 'about'];
  let settingsReturn = 'home'; // wohin "Zurück" in den Einstellungen führt

  function show(view) {
    for (const name of VIEWS) $(`view-${name}`).hidden = name !== view;
    document.querySelector('.page').scrollTop = 0;
  }

  /**
   * Wie show(), aber ohne den Nutzer aus den Einstellungen zu reißen: Ist er
   * gerade dort, merkt sich die App nur, wohin "Zurück" führen soll.
   */
  function showQuietly(view) {
    if (!$('view-settings').hidden) settingsReturn = view;
    else show(view);
  }

  /** Meldet dem Hauptprozess, ob ein Jam läuft (für das Weiterlaufen im Hintergrund). */
  function reportSession() {
    if (api && api.setSessionActive) api.setSessionActive(role !== null);
  }

  function showError(message) {
    $('error').hidden = !message;
    $('error-text').textContent = message || '';
  }

  /** Kleine Fehlermeldung direkt an der Warteschlange (Host oder Zuhörer). */
  function showQueueError(id, message) {
    const element = $(id);
    if (!element) return;
    element.hidden = !message;
    element.textContent = message || '';
  }

  function setDot(id, kind) {
    $(id).className = `dot ${kind}`;
  }

  /** Blendet die Player-Leiste ein oder aus und richtet die native View aus. */
  function setPlayerRail(docked) {
    playerDocked = Boolean(docked);
    $('player-rail').hidden = !playerDocked;
    document.body.classList.toggle('with-player', playerDocked);
    if (playerDocked) reportPlayerBounds();
    updateAdCounter();
  }

  /** Kleiner Zähler in der Player-Leiste: nur sichtbar, wenn die Hilfe läuft. */
  function updateAdCounter() {
    const badge = $('ad-counter');
    if (!badge) return;
    const active = playerDocked && playerProvider === 'youtube' && adStats.enabled;
    const total = adStats.skips || 0;
    badge.hidden = !active || !total;
    if (!badge.hidden) {
      badge.textContent = `${total} Werbung(en) übersprungen`;
    }
  }

  /** Meldet die Maße des Slots an den Hauptprozess (dort sitzt die WebContentsView). */
  function reportPlayerBounds() {
    if (!playerDocked || !api || !api.media || !api.media.viewBounds) return;
    cancelAnimationFrame(boundsFrame);
    boundsFrame = requestAnimationFrame(() => {
      boundsFrame = 0;
      if (!playerDocked) return;
      const rect = $('player-slot').getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      api.media.viewBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    });
  }

  function undockPlayer() {
    if (api && api.media && api.media.undock) api.media.undock().catch(() => {});
  }

  function applyPlayerSize(width, height, save = false) {
    const w = Math.min(900, Math.max(320, Math.round(Number(width) || 420)));
    const h = Math.min(1000, Math.max(0, Math.round(Number(height) || 0)));
    playerSize = { width: w, height: h };
    document.documentElement.style.setProperty('--player-w', `${w}px`);
    document.documentElement.style.setProperty('--player-h', h ? `${h}px` : '100%');
    $('player-width').value = String(w);
    $('player-height').value = String(h);
    if (api && api.media && api.media.setSize) api.media.setSize(w);
    reportPlayerBounds();
    if (save) {
      clearTimeout(sizeSaveTimer);
      sizeSaveTimer = setTimeout(() => Settings.savePlayerSize(w, h), 250);
    }
  }

  function startPlayerResize(event, axis) {
    event.preventDefault();
    resizing = {
      axis,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      width: playerSize.width,
      height: playerSize.height || $('player-rail').getBoundingClientRect().height,
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* egal */ }
  }

  function movePlayerResize(event) {
    if (!resizing || event.pointerId !== resizing.pointerId) return;
    if (resizing.axis === 'x') {
      applyPlayerSize(resizing.width + (resizing.startX - event.clientX), playerSize.height, true);
    } else {
      applyPlayerSize(playerSize.width, resizing.height + (event.clientY - resizing.startY), true);
    }
  }

  function stopPlayerResize(event) {
    if (!resizing || (event && event.pointerId !== resizing.pointerId)) return;
    resizing = null;
    clearTimeout(sizeSaveTimer);
    Settings.savePlayerSize(playerSize.width, playerSize.height);
  }

  function showConnecting(text, { password = false, wrong = false } = {}) {
    $('connecting-title').textContent = role === 'host' ? 'Jam wird gestartet' : 'Beitreten';
    $('connecting-text').textContent = text;
    $('connecting-spinner').hidden = password;
    $('password-form').hidden = !password;
    if (password) {
      $('password-label').textContent = wrong
        ? 'Falsches Passwort. Versuch es noch einmal.'
        : 'Dieser Jam ist mit einem Passwort geschützt.';
      $('password-input').value = '';
    }
    show('connecting');
    if (password) $('password-input').focus();
  }

  /** Färbt den Teil des Schiebereglers links vom Knopf ein. */
  function paintSlider(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 1;
    const percent = ((Number(input.value) - min) / (max - min)) * 100;
    input.style.setProperty('--p', `${percent}%`);
  }

  function fillOutputs(select, current) {
    return Audio.listOutputs().then((outputs) => {
      select.replaceChildren(new Option('Standardgerät', ''));
      for (const device of outputs) select.append(new Option(device.label, device.id));
      if (current && !outputs.some((d) => d.id === current)) {
        select.append(new Option('Gespeichertes Gerät (nicht angeschlossen)', current));
      }
      select.value = current;
    });
  }

  // ---------------------------------------------------------------------------
  // Sitzung beenden (für Host und Zuhörer)
  // ---------------------------------------------------------------------------
  function endSession(message) {
    if (role === 'host' && host) {
      clearTimeout(host.applyTimer);
      clearTimeout(host.startTimer);
      clearInterval(host.mediaTimer);
      for (const guest of host.guests.values()) {
        clearTimeout(guest.helloTimer);
        if (guest.conn.open) guest.conn.send({ type: 'ended' });
      }
      stopSource(host.source);
      const oldPeer = host.peer;
      // Kurz warten, damit die Abschiedsnachricht noch rausgeht
      if (oldPeer) setTimeout(() => { try { oldPeer.destroy(); } catch { /* egal */ } }, 250);
      diag('Jam beendet');
    }

    if (role === 'listener' && lis) {
      if (lis.conn && lis.conn.open) lis.conn.send({ type: 'bye' });
      const oldPeer = lis.peer;
      closeListenerLink();
      if (oldPeer) setTimeout(() => { try { oldPeer.destroy(); } catch { /* egal */ } }, 250);
    }

    undockPlayer();
    role = null;
    host = null;
    lis = null;

    stopMeter();
    stopMeter = () => {};
    $('audio').srcObject = null;

    $('start').disabled = false;
    $('join-button').disabled = false;
    settingsReturn = 'home';
    show('home');
    showError(message || null);
    reportSession();
  }

  // ===========================================================================
  // HOST: Quellen
  // ===========================================================================
  // Eine Quelle ist:
  //   { kind: 'system' | 'apps' | 'youtube' | 'spotify' | 'tone' | 'none', pids, label, note,
  //     stream, track, parts: [{ pid, label, stream }], mixer, stopExtra }
  // "parts" sind die einzelnen Aufnahmen; "stream" ist das, was gesendet wird.

  function captureErrorText(err) {
    if (err && ['NotAllowedError', 'NotSupportedError', 'NotReadableError', 'AbortError'].includes(err.name)) {
      return 'Windows hat die Aufnahme abgelehnt.';
    }
    return (err && err.message) || 'Unbekannter Fehler.';
  }

  function isLive(stream) {
    const track = stream.getAudioTracks()[0];
    return Boolean(track && track.readyState === 'live');
  }

  function finishSource(source) {
    source.track = source.stream.getAudioTracks()[0];
    return source;
  }

  function silentSource(kind, label) {
    const silence = Audio.createSilence();
    return finishSource({ kind, pids: [], label, note: '', stream: silence.stream, parts: [], mixer: null, stopExtra: silence.stop });
  }

  async function captureSystem() {
    // Zuerst der native Abgriff (Windows): direkt über WASAPI, ohne Browser-Umweg
    if (window.JamLoopback && window.JamLoopback.available) {
      const native = await window.JamLoopback.start();
      if (native.ok) {
        diag(`Systemton nativ aufgenommen: ${native.device || 'Standardgerät'}`);
        return { stream: native.stream, note: '', native: true, captureMs: native.captureMs };
      }
      diag(`Nativer Abgriff nicht verfügbar, nehme über den Browser auf: ${native.reason}`);
    }
    try {
      if (api) await api.prepareCapture({ kind: 'system' });
      return { stream: await Audio.captureDisplayAudio(), note: '' };
    } catch (err) {
      diag(`System-Sound fehlgeschlagen: ${err.name} ${err.message}`);
      // Zweiter Versuch ohne das Ausschließen von Desktop Jam
      if (!api || !info.caps.excludeSelf) {
        throw new Error(`Der System-Sound konnte nicht aufgenommen werden. ${captureErrorText(err)}`);
      }
      try {
        await api.prepareCapture({ kind: 'system-plain' });
        return { stream: await Audio.captureDisplayAudio(), note: 'Der Ton von Desktop Jam selbst wird mit übertragen.' };
      } catch (err2) {
        diag(`System-Sound (einfach) fehlgeschlagen: ${err2.name} ${err2.message}`);
        throw new Error(`Der System-Sound konnte nicht aufgenommen werden. ${captureErrorText(err2)}`);
      }
    }
  }

  /**
   * Ton genau aus dem eingebetteten Player. Der Hauptprozess übergibt dafür
   * den Frame des Player-Tabs an getDisplayMedia – damit wird kein Systemton
   * und kein anderes Programm mitaufgenommen.
   */
  async function capturePlayerAudio(provider) {
    if (api && api.media && api.media.dock) await api.media.dock(provider).catch(() => false);
    try {
      if (api) {
        const ready = await api.prepareCapture({ kind: provider });
        if (!ready || !ready.ok) throw new Error('Player-Tab ist nicht verfügbar.');
      }
      return { stream: await Audio.captureDisplayAudio(), native: false, note: '' };
    } catch (err) {
      diag(`Player-Ton fehlgeschlagen: ${err.name} ${err.message}`);
      throw new Error(`Der Ton des ${provider === 'youtube' ? 'YouTube' : 'Spotify'}-Players konnte nicht aufgenommen werden. ${captureErrorText(err)}`);
    }
  }

  /**
   * Öffnet eine Quelle. "reuse" ist die bisherige Quelle: Programme, die schon
   * aufgenommen werden, laufen ohne Unterbrechung weiter.
   */
  async function buildSource(spec, reuse) {
    if (spec.kind === 'none') return silentSource('none', 'Keine Quelle');

    if (spec.kind === 'tone') {
      const tone = Audio.createTestTone();
      return finishSource({ kind: 'tone', pids: [], label: 'Testton', note: '', stream: tone.stream, parts: [], mixer: null, stopExtra: tone.stop });
    }

    if (spec.kind === 'system') {
      const { stream, note, native, captureMs } = await captureSystem();
      return finishSource({
        kind: 'system', pids: [], label: 'Gesamter System-Sound', note,
        stream, parts: [{ pid: null, label: 'System-Sound', stream }], mixer: null,
        stopExtra: native ? () => window.JamLoopback.stop() : null,
        // Gemessene Aufnahmezeit (nur nativer Abgriff); null, wenn unbekannt
        captureMs: native && typeof captureMs === 'number' ? captureMs : null,
      });
    }

    if (spec.kind === 'youtube' || spec.kind === 'spotify') {
      const label = spec.kind === 'youtube' ? 'YouTube' : 'Spotify';
      const { stream, note } = await capturePlayerAudio(spec.kind);
      return finishSource({
        kind: spec.kind, pids: [], label: `${label} (Player)`, note,
        stream, parts: [{ pid: null, label: `${label}-Player`, stream }], mixer: null,
        stopExtra: null, captureMs: null,
      });
    }

    // Einzelne Programme
    const wanted = [...new Set(spec.pids)];
    if (wanted.length === 0) return silentSource('apps', 'Kein Programm ausgewählt');

    const parts = [];
    const failed = [];
    for (const pid of wanted) {
      const kept = reuse && reuse.parts.find((part) => part.pid === pid && isLive(part.stream));
      if (kept) {
        parts.push(kept);
        continue;
      }
      const app = appList.find((entry) => entry.pid === pid);
      const name = app ? app.name : `Programm ${pid}`;
      try {
        const ready = await api.prepareCapture({ kind: 'app', pid });
        if (!ready || !ready.ok) throw new Error('Programm nicht mehr gefunden');
        parts.push({ pid, label: name, stream: await Audio.captureDisplayAudio() });
      } catch (err) {
        diag(`Programm ${name} (${pid}) fehlgeschlagen: ${err.name} ${err.message}`);
        failed.push(name);
      }
    }

    if (parts.length === 0) {
      throw new Error(
        `Der Ton von ${failed.join(', ')} konnte nicht aufgenommen werden. ` +
        'Einzelne Programme brauchen Windows 11. Der gesamte System-Sound geht immer.',
      );
    }

    const mixer = parts.length > 1 ? Audio.createMixer(parts.map((part) => part.stream)) : null;
    return finishSource({
      kind: 'apps',
      pids: parts.map((part) => part.pid),
      label: parts.map((part) => part.label).join(', '),
      note: failed.length ? `Nicht aufgenommen: ${failed.join(', ')}` : '',
      stream: mixer ? mixer.stream : parts[0].stream,
      parts,
      mixer,
      stopExtra: null,
    });
  }

  /** Beendet eine Quelle. Aufnahmen in "keep" laufen weiter (sie gehören zur neuen Quelle). */
  function stopSource(source, keep = new Set(), keepExtra = false) {
    if (!source) return;
    for (const part of source.parts) {
      if (!keep.has(part.stream)) part.stream.getTracks().forEach((track) => track.stop());
    }
    if (!source.parts.some((part) => part.stream === source.stream)) {
      source.stream.getTracks().forEach((track) => track.stop());
    }
    if (source.mixer) source.mixer.stop();
    // Der native Loopback liefert immer denselben Stream. Wenn ihn die neue
    // Quelle weiterverwendet, darf der Helfer nicht gestoppt werden.
    if (source.stopExtra && !keepExtra) source.stopExtra();
  }

  function watchParts(session, source) {
    for (const part of source.parts) {
      if (part.watched) continue;
      part.watched = true;
      part.stream.getAudioTracks()[0].addEventListener('ended', () => onPartEnded(session, part));
    }
  }

  /** Eine Aufnahme ist von selbst zu Ende (Programm geschlossen o. Ä.). Der Jam läuft weiter. */
  function onPartEnded(session, part) {
    if (host !== session || !session.source || !session.source.parts.includes(part)) return;
    diag(`Quelle beendet: ${part.label}`);
    if (session.source.kind === 'apps') {
      const remaining = session.source.pids.filter((pid) => pid !== part.pid);
      requestSource(session, { kind: 'apps', pids: remaining, message: `${part.label} wurde beendet.` });
    } else {
      requestSource(session, { kind: 'none', message: 'Die Aufnahme des System-Sounds wurde beendet. Wähle eine Quelle.' });
    }
  }

  /** Welche Quelle beim Start? Die zuletzt benutzte, sonst der System-Sound. */
  async function initialSource(session) {
    const last = Settings.loadLastSource();
    try {
      if (last.kind === 'apps' && api && info.caps.perApp) {
        try { appList = await api.listApps(); } catch { appList = []; }
        const pids = appList.filter((app) => last.names.includes(app.name.toLowerCase())).map((app) => app.pid);
        if (pids.length === 0) {
          session.sourceError = 'Die zuletzt geteilten Programme laufen gerade nicht. Wähle eine Quelle.';
        }
        return await buildSource({ kind: 'apps', pids }, null);
      }
      // YouTube und Spotify sind ebenfalls als Quelle merkbar.
      if (api && (last.kind === 'youtube' || last.kind === 'spotify')) {
        return await buildSource({ kind: last.kind }, null);
      }
      return await buildSource({ kind: 'system' }, null);
    } catch (err) {
      session.sourceError = err.message;
      return buildSource({ kind: 'none' }, null);
    }
  }

  /** Wechselt die Quelle im laufenden Jam. Mehrere Anfragen werden nacheinander abgearbeitet. */
  function requestSource(session, spec) {
    session.wanted = spec;
    if (!session.switching) runSwitch(session);
  }

  async function runSwitch(session) {
    session.switching = true;
    renderHost();

    while (session.wanted && host === session) {
      const spec = session.wanted;
      session.wanted = null;
      let next;
      try {
        next = await buildSource(spec, session.source);
      } catch (err) {
        if (host !== session) break;
        // Es bleibt bei der bisherigen Quelle; die Auswahl springt dorthin zurück
        session.sourceError = err.message;
        session.choice = session.source.kind === 'none' ? null : session.source.kind;
        continue;
      }
      if (host !== session) {
        // Jam wurde inzwischen beendet: alles schließen, was neu geöffnet wurde
        stopSource(next);
        break;
      }
      applySource(session, next);
      session.sourceError = spec.message || '';
    }

    session.switching = false;
    if (host === session) {
      syncSourceControls();
      renderHost();
    }
  }

  function applySource(session, next) {
    const old = session.source;
    session.source = next;
    next.track.contentHint = 'music';
    next.track.enabled = !session.paused;
    watchParts(session, next);

    // Tonspur bei allen Zuhörern austauschen – ohne neue Verbindung
    for (const guest of session.guests.values()) {
      if (guest.state === 'admitted' && guest.call) Audio.replaceTrack(guest.call.peerConnection, next.track);
    }

    if (session.live) {
      stopMeter();
      stopMeter = Audio.attachMeter(next.stream, $('host-meter'));
    }
    if (old) {
      stopSource(old, new Set(next.parts.map((part) => part.stream)), next.stream === old.stream);
    }

    if (next.kind === 'system' || next.kind === 'youtube' || next.kind === 'spotify') {
      Settings.saveLastSource(next.kind);
    } else if (next.kind === 'apps' && next.parts.length) {
      Settings.saveLastSource('apps', next.parts.map((part) => part.label));
    }
    if (next.kind !== 'none') session.choice = next.kind;
    if (next.kind !== 'youtube' && next.kind !== 'spotify') undockPlayer();
    diag(`Quelle: ${next.label}`);
  }

  // ---------------------------------------------------------------------------
  // Quelle in der Sitzungsübersicht
  // ---------------------------------------------------------------------------
  function checkedPids() {
    return [...document.querySelectorAll('#app-list input:checked')].map((box) => Number(box.value));
  }

  /** Bringt Auswahlknöpfe und Programmliste auf den Stand der laufenden Quelle. */
  function syncSourceControls() {
    if (!host) return;
    const session = host;
    const source = session.source;

    $('source-system').checked = session.choice === 'system';
    $('source-apps').checked = session.choice === 'apps';
    $('source-youtube').checked = session.choice === 'youtube';
    $('source-spotify').checked = session.choice === 'spotify';
    $('source-tone').checked = session.choice === 'tone';
    $('app-picker').hidden = session.choice !== 'apps';

    if (source.kind === 'apps') {
      for (const box of document.querySelectorAll('#app-list input')) {
        box.checked = source.pids.includes(Number(box.value));
      }
    }

    if (appList.length) {
      $('app-picker-status').textContent = source.kind === 'apps'
        ? 'Änderungen gelten sofort.'
        : 'Wähle Programme aus. Bis dahin läuft die bisherige Quelle weiter.';
    }

    $('source-error').hidden = !session.sourceError;
    $('source-error-text').textContent = session.sourceError;
    if (session.sourceError) $('source-card').open = true;
  }

  function describeSourceOptions() {
    const caps = info.caps;
    $('source-system-note').textContent = caps.excludeSelf
      ? 'Alles, was dein Rechner abspielt – ohne den Ton von Desktop Jam selbst.'
      : 'Alles, was dein Rechner gerade abspielt.';

    $('source-apps').disabled = !api || !caps.perApp;
    $('source-apps-note').textContent =
      !api ? 'Nur in der Desktop-App verfügbar.' :
      !caps.perApp ? 'Braucht Windows 11 oder ein aktuelles Windows 10.' :
      !caps.perAppReliable ? 'Nur der Ton der ausgewählten Programme. Unter Windows 10 klappt das nicht immer.' :
      'Nur der Ton der ausgewählten Programme.';

    // Der eingebettete Player existiert nur in der Desktop-App.
    $('source-youtube').disabled = !api;
    $('source-spotify').disabled = !api;
    $('source-youtube-note').textContent = !api
      ? 'Nur in der Desktop-App verfügbar.'
      : 'Nur der Ton des YouTube-Players. Lieder kommen aus der Warteschlange.';
    $('source-spotify-note').textContent = !api
      ? 'Nur in der Desktop-App verfügbar.'
      : 'Nur der Ton des Spotify-Players. Einmalig im Player anmelden.';
  }

  async function refreshApps() {
    if (!api || !host) return;
    const session = host;
    const checked = new Set(session.source.kind === 'apps' ? session.source.pids : checkedPids());
    $('app-picker-status').textContent = 'Programme werden gesucht…';
    $('apps-refresh').disabled = true;
    try {
      appList = await api.listApps();
    } catch {
      appList = [];
    }
    $('apps-refresh').disabled = false;
    if (host !== session) return;

    const list = $('app-list');
    list.replaceChildren();
    for (const app of appList) {
      const item = el('label', 'item');
      const box = el('input');
      box.type = 'checkbox';
      box.value = String(app.pid);
      box.checked = checked.has(app.pid);
      let icon;
      if (app.icon && app.icon.startsWith('data:image/')) {
        icon = el('img');
        icon.src = app.icon;
        icon.alt = '';
      } else {
        icon = el('span', 'icon-fallback');
      }
      const text = el('span', 'text');
      text.append(el('strong', null, app.name), el('small', null, app.title));
      item.append(box, icon, text);
      list.append(item);
    }

    $('app-picker-status').textContent =
      appList.length === 0 ? 'Keine Programme mit Fenster gefunden.' :
      session.source.kind === 'apps' ? 'Änderungen gelten sofort.' :
      'Wähle Programme aus. Bis dahin läuft die bisherige Quelle weiter.';
  }

  async function onSourceChoice(kind) {
    if (!host) return;
    const session = host;
    clearTimeout(session.applyTimer);
    session.choice = kind;
    $('app-picker').hidden = kind !== 'apps';

    if (kind === 'apps') {
      refreshApps();
      return; // gewechselt wird erst, wenn ein Programm angekreuzt ist
    }

    // Die Player-Leiste sofort rechts in der Oberfläche einblenden.
    if ((kind === 'youtube' || kind === 'spotify') && api && api.media && api.media.dock) {
      await api.media.dock(kind).catch(() => false);
      if (host !== session) return;
    }
    requestSource(session, { kind });
  }

  function onAppToggle() {
    if (!host) return;
    const session = host;
    clearTimeout(session.applyTimer);
    // Kurz warten, falls gleich noch ein Häkchen folgt
    session.applyTimer = setTimeout(() => {
      if (host === session) requestSource(session, { kind: 'apps', pids: checkedPids() });
    }, 350);
  }

  // ===========================================================================
  // HOST: Jam
  // ===========================================================================
  async function startHost() {
    if (role) return;
    showError(null);
    role = 'host';
    reportSession();
    $('start').disabled = true;

    const settings = Settings.load();
    const mode = Settings.LATENCY_MODES[settings.latencyMode];
    const session = {
      peer: null,
      code: '',
      live: false,
      paused: false,
      settings,
      // So soll der Ton kodiert werden; geht mit dem Anruf an jeden Zuhörer
      audio: { bitrate: settings.bitrate, stereo: settings.stereo, ptime: mode.ptime },
      source: null,
      sourceError: '',
      choice: null,     // Auswahlknopf: 'system' | 'apps' | 'youtube' | 'spotify' | 'tone' | null
      switching: false, // gerade wird die Quelle gewechselt
      wanted: null,     // nächste gewünschte Quelle
      applyTimer: 0,
      guests: new Map(), // peerId -> Gast
      rejected: new Set(), // dauerhaft abgelehnte peerIds (nach „Entfernen“)
      queue: [],         // Warteschlange: { id, seq, provider, kind, label, url, openTarget, by }
      queueSeq: 0,       // fortlaufende Nummer – neue Lieder kommen immer ans Ende
      autoplay: settings.queueAutoplay !== false, // spielt automatisch weiter
      current: null,     // gerade gestarteter Eintrag (bleibt in der Liste sichtbar)
      lastPlayedSeq: 0,  // zuletzt gestartetes Lied, damit nichts übersprungen wird
      currentSince: 0,
      observedTitle: null,
      youtubeTitle: '', // Fenstertitel des eingebetteten Players
      misses: 0,
      starting: false,
      startTimer: 0,
      mediaTimer: 0,
    };
    host = session;
    showConnecting('Jam wird gestartet…');

    const source = await initialSource(session);
    if (host !== session) {
      stopSource(source); // inzwischen abgebrochen
      return;
    }
    applySource(session, source);
    diag(`Jam wird gestartet: Quelle "${source.label}", ${settings.bitrate} kbit/s, ${mode.ptime} ms Pakete`);
    openHostPeer(session, 0);
    startMediaWatch(session);
  }

  function openHostPeer(session, attempt) {
    const code = newCode();
    const p = new Peer(ID_PREFIX + code, Settings.peerOptions());
    session.peer = p;
    const alive = () => host === session && session.peer === p;

    p.on('open', () => {
      if (!alive()) return;
      if (session.live) {
        // Nach einer Unterbrechung wieder angemeldet
        renderHost();
        return;
      }
      session.live = true;
      session.code = code;
      openHostView(session);
      diag('Jam läuft');
    });

    p.on('connection', (conn) => {
      if (alive()) acceptConnection(session, conn);
    });

    // Verbindung zur Vermittlung weg: Wer schon zuhört, hört weiter (der Ton
    // läuft direkt). Neue Zuhörer können erst nach dem Neuverbinden beitreten.
    p.on('disconnected', () => {
      if (!alive() || !session.live) return;
      renderHost();
      setTimeout(() => { if (alive() && !p.destroyed) p.reconnect(); }, 3000);
    });

    p.on('error', (err) => {
      if (!alive()) return;
      if (err.type === 'unavailable-id' && !session.live && attempt < 3) {
        // Code zufällig schon vergeben: neuen würfeln
        p.destroy();
        openHostPeer(session, attempt + 1);
        return;
      }
      if (err.type === 'peer-unavailable') return; // Zuhörer war schon wieder weg
      diag(`Vermittlung (Host): ${err.type} ${err.message || ''}`);
      if (session.live) return; // der Jam läuft weiter, es wird neu verbunden
      if (NETWORK_ERRORS.includes(err.type)) {
        endSession('Die Vermittlung ist nicht erreichbar. Prüfe deine Internetverbindung oder die Einstellungen.');
      } else {
        endSession(`Der Jam konnte nicht gestartet werden (${err.type}).`);
      }
    });
  }

  function openHostView(session) {
    $('host-code').textContent = session.code;
    $('pause').checked = false;
    $('queue-auto').checked = session.autoplay;
    $('live-approval').checked = session.settings.requireApproval;
    $('live-password').value = session.settings.password;
    $('live-max').value = String(session.settings.maxListeners);
    $('live-bitrate').value = String(session.settings.bitrate);
    $('app-list').replaceChildren();
    $('listener-card').open = false;
    $('access-card').open = false;
    // Ohne laufende Quelle gleich die Auswahl zeigen
    $('source-card').open = session.source.kind === 'none' || (session.source.kind === 'apps' && session.source.pids.length === 0);

    describeSourceOptions();
    syncSourceControls();
    if (session.choice === 'apps') refreshApps();
    show('host');
    renderHost();
    stopMeter();
    stopMeter = Audio.attachMeter(session.source.stream, $('host-meter'));
  }

  // ---------------------------------------------------------------------------
  // Zuhörer annehmen
  // ---------------------------------------------------------------------------
  // ===========================================================================
  // WARTESCHLANGE (YouTube / Spotify)
  // ===========================================================================
  // Der Host spielt ab: „Abspielen“ lädt den Link in den eingebetteten Player,
  // dessen Ton wird dann über die gewählte Quelle geteilt. Zuhörer schlagen Lieder vor.
  const QUEUE_MAX = 50;
  const MEDIA_POLL_MS = 5000;  // wie oft geprüft wird, ob der aktuelle Titel durch ist
  const PLAY_GRACE_MS = 15000; // Startzeit, in der ein Titel nicht als beendet gilt
  const PLAY_MISSES = 2;       // Fehlschläge, bevor wirklich weitergeblättert wird
  const ADVANCE_BUFFER_MS = 3000; // kleine Pause nach der ermittelten Spiellänge

  function queueView(item) {
    return {
      id: item.id, seq: item.seq || 0, provider: item.provider, kind: item.kind || null,
      label: item.label, title: item.title || null, url: item.url, by: item.by,
    };
  }

  /** Anzeigename eines Eintrags: Titel, sobald bekannt, sonst die Art des Links. */
  function queueTitle(item) {
    return item.title || item.label;
  }

  /** Eintrag mit Kennzeichen (YouTube/Spotify), Titel und Vorschlagendem als DOM-Element. */
  function queueRow(item, index, current = false) {
    const li = document.createElement('li');
    li.className = current ? 'queue-item playing' : 'queue-item';

    const badge = document.createElement('span');
    badge.className = `provider ${item.provider}`;
    badge.textContent = item.provider === 'youtube' ? 'YouTube' : 'Spotify';

    const text = document.createElement('span');
    text.className = 'queue-text';
    const title = document.createElement('strong');
    title.textContent = `${index + 1}. ${queueTitle(item)}`;
    const meta = document.createElement('small');
    meta.textContent = `${current ? 'Spielt jetzt · ' : ''}vorgeschlagen von ${item.by}`;
    text.append(title, meta);

    li.append(badge, text);
    return li;
  }

  function sendQueue(session, guest) {
    if (!guest.conn || !guest.conn.open) return;
    guest.conn.send({
      type: 'queue',
      items: session.queue.map(queueView),
      currentId: session.current ? session.current.id : null,
    });
  }

  function broadcastQueue(session) {
    for (const guest of session.guests.values()) {
      if (guest.state === 'admitted') sendQueue(session, guest);
    }
  }

  /** Sagt den Zuhörern, welcher Eintrag gerade spielt. */
  function sendNow(session) {
    const id = session.current ? session.current.id : null;
    for (const guest of session.guests.values()) {
      if (guest.state === 'admitted' && guest.conn.open) guest.conn.send({ type: 'now', id });
    }
  }

  /** Fügt ein Lied hinzu. Gibt eine Fehlermeldung zurück oder null. */
  function addToQueue(session, parsed, by) {
    const id = `${parsed.provider}:${parsed.id}`;
    if (session.queue.some((entry) => entry.id === id)) return 'Dieses Lied ist schon in der Warteschlange.';
    if (session.queue.length >= QUEUE_MAX) return 'Die Warteschlange ist voll.';
    session.queueSeq += 1;
    const entry = {
      id, seq: session.queueSeq, provider: parsed.provider, kind: parsed.kind || null, label: parsed.label,
      title: null, duration: null, durationPromise: null,
      url: parsed.url, openTarget: parsed.openTarget, by: cleanName(by, 'Gast'),
    };
    // Immer hinten anfügen – die Reihenfolge entspricht der Einfügereihenfolge.
    session.queue.push(entry);
    broadcastQueue(session);
    renderQueue(session);
    resolveTitle(session, entry);
    entry.durationPromise = resolveDuration(session, entry);
    maybeAutoplay(session);
    return null;
  }

  /** Holt den Titel im Hintergrund nach; die Liste wird danach aktualisiert. */
  async function resolveTitle(session, entry) {
    const title = await window.desktopJam.media.title(entry.url).catch(() => null);
    if (!title || host !== session || !session.queue.includes(entry)) return;
    entry.title = title;
    broadcastQueue(session);
    renderQueue(session);
  }

  /**
   * Holt die Länge eines YouTube-Videos. Sie ist die zuverlässige Grundlage
   * für den Weiterlauf – unabhängig davon, welcher Tab gerade aktiv ist.
   */
  async function resolveDuration(session, entry) {
    const media = api && api.media;
    if (!media || !media.duration || entry.provider !== 'youtube') return null;
    const seconds = await media.duration(entry.url).catch(() => null);
    if (!seconds || host !== session || !session.queue.includes(entry)) return null;
    entry.duration = seconds;
    return seconds;
  }

  function onQueueAdd(session, guest, text) {
    const parsed = JamMedia.parseMediaLink(String(text || ''));
    if (!parsed) {
      guest.conn.send({ type: 'queue-error', message: 'Das ist kein YouTube- oder Spotify-Link.' });
      return;
    }
    const problem = addToQueue(session, parsed, guest.name);
    if (problem) guest.conn.send({ type: 'queue-error', message: problem });
  }

  function renderQueue(session) {
    const list = $('queue-list');
    list.innerHTML = '';
    session.queue.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0)).forEach((item, index) => {
      const current = Boolean(session.current && session.current.id === item.id);
      const li = queueRow(item, index, current);
      const actions = document.createElement('span');
      actions.className = 'queue-actions';

      const play = document.createElement('button');
      play.className = 'accent';
      if (current) {
        play.textContent = 'Überspringen';
        play.addEventListener('click', () => skipCurrent(session));
      } else {
        play.textContent = 'Abspielen';
        play.addEventListener('click', () => playQueued(session, item.id));
      }
      const remove = document.createElement('button');
      remove.className = 'subtle';
      remove.textContent = 'Entfernen';
      remove.addEventListener('click', () => removeQueued(session, item.id));

      actions.append(play, remove);
      li.appendChild(actions);
      list.appendChild(li);
    });
    $('queue-empty').hidden = session.queue.length > 0;
  }

  /** Lädt einen Link in den eingebetteten Player. */
  async function openItem(session, item) {
    const result = await window.desktopJam.media.open(item.openTarget).catch(() => null);
    if (!result || !result.ok) {
      showQueueError('queue-error', 'Der Link konnte nicht geöffnet werden.');
      return false;
    }
    showQueueError('queue-error', '');
    return true;
  }

  /** Stoppt den eingebetteten Player, damit kein Ton überlappt. */
  function stopPlayer(session) {
    const stop = api && api.media && api.media.stop;
    if (!stop || host !== session) return Promise.resolve(null);
    return stop().then((result) => {
      if (result && result.ok) diag('Player gestoppt');
      return result;
    }).catch(() => null);
  }

  function setCurrent(session, item) {
    session.current = item;
    session.lastPlayedSeq = item.seq || 0;
    session.currentSince = Date.now();
    session.observedTitle = null;
    session.misses = 0;
    renderQueue(session);
    sendNow(session);
  }

  async function playQueued(session, id) {
    const item = session.queue.find((entry) => entry.id === id);
    if (!item || host !== session) return;
    // Erst den alten Titel stoppen, dann den neuen laden.
    const previous = session.current;
    if (previous && previous.id !== id) await stopPlayer(session);
    if (host !== session) return;
    if (await openItem(session, item)) setCurrent(session, item);
  }

  function skipCurrent(session) {
    if (!session.current || host !== session) return;
    const finished = session.current;
    session.current = null;
    session.misses = 0;
    sendNow(session);
    finishItem(session, finished);
    diag(`Warteschlange: "${queueTitle(finished)}" übersprungen`);
  }

  /** Entfernt einen gespielten Eintrag und kümmert sich um den nächsten. */
  function finishItem(session, item) {
    if (session.queue.some((entry) => entry.id === item.id)) {
      session.queue = session.queue.filter((entry) => entry.id !== item.id);
      broadcastQueue(session);
    }
    renderQueue(session);
    stopPlayer(session).finally(() => maybeAutoplay(session));
  }

  function removeQueued(session, id) {
    const wasCurrent = session.current && session.current.id === id ? session.current : null;
    if (wasCurrent) {
      session.current = null;
      sendNow(session);
    }
    session.queue = session.queue.filter((entry) => entry.id !== id);
    broadcastQueue(session);
    renderQueue(session);
    if (wasCurrent) stopPlayer(session).finally(() => maybeAutoplay(session));
    else maybeAutoplay(session);
  }

  /** Startet den ersten Eintrag, falls gerade nichts läuft. */
  async function startNext(session) {
    if (host !== session || !session.autoplay || !session.live) return;
    if (session.current || session.starting || !session.queue.length) return;
    // Der nächste Eintrag ist der erste, der nach dem zuletzt gespielten
    // eingefügt wurde. So bleiben neue Lieder immer am Ende der Warteschlange,
    // auch wenn zwischendurch manuell ein anderes Lied gestartet wurde.
    const ordered = session.queue.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
    const next = ordered.find((entry) => (entry.seq || 0) > session.lastPlayedSeq) || ordered[0];
    session.starting = true;
    try {
      // Die Spiellänge sollte vor dem Öffnen bekannt sein, damit der Weiterlauf
      // nicht von einem zufälligen Fenstertitel abhängt.
      if (next.durationPromise) await next.durationPromise.catch(() => null);
      if (await openItem(session, next) && host === session) {
        setCurrent(session, next);
        diag(`Warteschlange spielt: ${queueTitle(next)}`);
      }
    } finally {
      session.starting = false;
    }
  }

  /** Kleine Pause, damit mehrere schnell hinzugefügte Links nicht doppelt starten. */
  function maybeAutoplay(session) {
    if (!session || host !== session || !session.live || !session.autoplay) return;
    if (session.current || session.starting || session.startTimer || !session.queue.length) return;
    session.startTimer = setTimeout(() => {
      session.startTimer = 0;
      startNext(session);
    }, 600);
  }

  /** Prüft regelmäßig den Player und blättert bei Bedarf zum nächsten Link weiter. */
  function autoAdvance(session, status) {
    if (!session.autoplay || !session.live || session.starting) return;
    if (!session.current) {
      maybeAutoplay(session);
      return;
    }
    const item = session.current;
    const duration = item.duration;

    if (duration && duration > 0) {
      // Bei bekannter Länge entscheidet nur die Zeit. Ein Tab-Wechsel des
      // Benutzers kann den Weiterlauf dann nicht mehr auslösen.
      if (Date.now() - session.currentSince < duration * 1000 + ADVANCE_BUFFER_MS) {
        session.misses = 0;
        return;
      }
    } else {
      // Rückfall, solange keine Länge ermittelt werden konnte: erst die
      // Startschonung, dann der Vergleich mit dem beobachteten Fenstertitel.
      if (Date.now() - session.currentSince < PLAY_GRACE_MS) return;
      if (status) {
        const seen = item.provider === 'youtube' ? status.youtubeTitle : status.spotifyTitle;
        if (seen && !session.observedTitle) session.observedTitle = seen;
      }
      if (window.JamQueue.isPlaying(item, status, session.observedTitle)) {
        session.misses = 0;
        return;
      }
      session.misses += 1;
      if (session.misses < PLAY_MISSES) return;
    }

    const finished = item;
    session.current = null;
    session.misses = 0;
    sendNow(session);
    finishItem(session, finished);
    diag(`Warteschlange: "${queueTitle(finished)}" ist durch, nächster Link folgt`);
  }

  /** Zeigt den Player-Status und treibt den automatischen Weiterlauf an. */
  function startMediaWatch(session) {
    let busy = false;
    const tick = async () => {
      if (host !== session) {
        clearInterval(session.mediaTimer);
        return;
      }
      if (busy) return;
      busy = true;
      let status = null;
      try {
        status = await window.desktopJam.media.status();
      } catch { /* ohne API (Browser-Ansicht) bleibt der Status unbekannt */ }
      busy = false;
      if (host !== session) return;

      // Der Titel kommt aus unserem eigenen Player – unabhängig davon,
      // welches Fenster der Benutzer gerade aktiv hat.
      if (status && status.youtube) session.youtubeTitle = status.youtubeTitle || '';

      let text;
      if (!status) {
        text = 'Player konnte nicht geprüft werden';
      } else {
        // Fenstertitel des Players auf den Liedtitel kürzen
        const cleanBrowser = (title) => String(title || '')
          .replace(/\s[-–]\s(Google Chrome|Microsoft Edge|Mozilla Firefox|Opera|Brave|Vivaldi)$/i, '')
          .replace(/\s[-–]\sYouTube$/i, '')
          .trim();
        const yt = status.youtube ? `YouTube: ${cleanBrowser(status.youtubeTitle)}` : null;
        const sp = status.spotifyPlaying ? `Spotify: ${status.spotifyTitle}`
          : status.spotify ? 'Spotify läuft (kein Titel)'
          : null;
        text = [yt, sp].filter(Boolean).join(' · ') || 'Kein Lied im Player';
      }
      if (session.current) text = `Spielt: ${queueTitle(session.current)} · ${text}`;
      $('media-status').textContent = text;
      autoAdvance(session, status);
    };
    session.mediaTimer = setInterval(tick, MEDIA_POLL_MS);
    tick();
  }

  $('queue-auto').addEventListener('change', (event) => {
    const session = host;
    if (!session) return;
    session.autoplay = event.target.checked;
    const saved = Settings.load();
    if (saved.queueAutoplay !== session.autoplay) Settings.save({ ...saved, queueAutoplay: session.autoplay });
    $('set-queue-auto').checked = session.autoplay;
    if (session.autoplay) {
      maybeAutoplay(session);
    } else {
      clearTimeout(session.startTimer);
      session.startTimer = 0;
    }
    diag(session.autoplay ? 'Warteschlange: automatisches Abspielen an' : 'Warteschlange: automatisches Abspielen aus');
  });

  $('queue-add-host').addEventListener('click', () => {
    const session = host;
    if (!session) return;
    const parsed = JamMedia.parseMediaLink($('queue-input').value);
    if (!parsed) return showQueueError('queue-error', 'Das ist kein YouTube- oder Spotify-Link.');
    const problem = addToQueue(session, parsed, cleanName(session.settings.name, 'Host'));
    if (problem) return showQueueError('queue-error', problem);
    $('queue-input').value = '';
    showQueueError('queue-error', '');
  });

  // Einmalige Spotify-Anmeldung im eingebetteten Player (danach ohne Fokuswechsel).
  $('player-focus').addEventListener('click', () => {
    const focus = api && api.media && api.media.focus;
    if (!focus) return showQueueError('queue-error', 'Player ist nicht verfügbar.');
    focus().then((ok) => showQueueError('queue-error', ok ? '' : 'Der Player konnte nicht in den Vordergrund geholt werden.'));
  });

  $('player-close').addEventListener('click', () => {
    undockPlayer();
    setPlayerRail(false);
  });

  $('player-size-toggle').addEventListener('click', () => {
    $('player-size').hidden = !$('player-size').hidden;
    reportPlayerBounds();
  });
  $('player-width').addEventListener('input', (event) => applyPlayerSize(event.target.value, playerSize.height, true));
  $('player-height').addEventListener('input', (event) => applyPlayerSize(playerSize.width, event.target.value, true));
  $('player-size-reset').addEventListener('click', () => applyPlayerSize(420, 0, true));
  $('player-grip-x').addEventListener('pointerdown', (event) => startPlayerResize(event, 'x'));
  $('player-grip-y').addEventListener('pointerdown', (event) => startPlayerResize(event, 'y'));
  window.addEventListener('pointermove', movePlayerResize);
  window.addEventListener('pointerup', stopPlayerResize);
  window.addEventListener('pointercancel', stopPlayerResize);

  // Gemerkte Größe wiederherstellen, noch bevor die Leiste zum ersten Mal erscheint.
  const savedPlayerSize = Settings.loadPlayerSize();
  applyPlayerSize(savedPlayerSize.width, savedPlayerSize.height);

  // Zuhörer: Lied vorschlagen
  function renderListenerQueue(items, nowId = null) {
    const session = lis;
    if (session) {
      session.queueItems = items;
      session.nowId = nowId;
    }
    const list = $('listen-queue-list');
    list.innerHTML = '';
    items.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0))
      .forEach((item, index) => list.appendChild(queueRow(item, index, item.id === nowId)));
    $('listen-queue-empty').hidden = items.length > 0;
  }

  $('listen-queue-add').addEventListener('click', () => {
    const text = $('listen-queue-input').value;
    if (!JamMedia.parseMediaLink(text)) return showQueueError('listen-queue-error', 'Das ist kein YouTube- oder Spotify-Link.');
    const session = lis;
    if (!session || !session.conn || !session.conn.open) {
      return showQueueError('listen-queue-error', 'Nicht mit dem Host verbunden.');
    }
    session.conn.send({ type: 'queue-add', text: text.trim() });
    $('listen-queue-input').value = '';
    showQueueError('listen-queue-error', '');
  });

  function acceptConnection(session, conn) {
    // Abgelehnte Gäste und eine Flut halb offener Verbindungen werden sofort
    // abgewiesen – sonst könnte jemand mit dem Code die Oberfläche überfüllen.
    const limit = Math.max(6, Number(session.settings.maxListeners) * 2);
    if (session.rejected.has(conn.peer) || session.guests.size >= limit) {
      try {
        conn.on('open', () => {
          conn.send({ type: session.rejected.has(conn.peer) ? 'denied' : 'full' });
          setTimeout(() => conn.close(), 400);
        });
      } catch { /* Verbindung war schon weg */ }
      return;
    }

    const guest = {
      id: conn.peer, conn, call: null, name: 'Gast', state: 'new',
      latency: null, helloTimer: 0, nonce: null, attempts: 0,
    };
    session.guests.set(guest.id, guest);

    // Jeder Zustand außer „admitted“ ist befristet.
    const expire = () => {
      if (guest.state !== 'admitted') removeGuest(session, guest);
    };
    guest.helloTimer = setTimeout(expire, 15000);

    conn.on('data', (msg) => {
      if (host !== session || !msg || typeof msg !== 'object') return;
      if (msg.type === 'hello') onHello(session, guest, msg);
      else if (msg.type === 'bye') removeGuest(session, guest);
      else if (msg.type === 'queue-add' && guest.state === 'admitted') onQueueAdd(session, guest, msg.text);
      else if (msg.type === 'stats' && guest.state === 'admitted') {
        const latency = Number(msg.latency);
        guest.latency = Number.isFinite(latency) && latency >= 0 && latency < 60000 ? Math.round(latency) : null;
        renderHost();
      }
    });
    conn.on('close', () => removeGuest(session, guest));
    conn.on('error', () => removeGuest(session, guest));
  }

  function admittedCount(session) {
    let count = 0;
    for (const guest of session.guests.values()) if (guest.state === 'admitted') count++;
    return count;
  }

  async function onHello(session, guest, msg) {
    if (guest.state !== 'new' && guest.state !== 'password') return;
    clearTimeout(guest.helloTimer);
    guest.name = cleanName(msg.name, 'Gast');

    if (admittedCount(session) >= session.settings.maxListeners) {
      guest.conn.send({ type: 'full' });
      setTimeout(() => removeGuest(session, guest), 500);
      return;
    }

    // Ohne gültigen Beweis kommt niemand rein – auch nicht mit geratenem Code.
    if (!isNonce(msg.nonce) || !isProof(msg.proof)) {
      guest.conn.send({ type: 'need-password', wrong: false });
      setTimeout(() => removeGuest(session, guest), 500);
      return;
    }
    guest.nonce = msg.nonce;
    const withPassword = Boolean(msg.withPassword);
    const key = await authKey(session.code, withPassword ? session.settings.password : '');
    const expected = await authProof(key, `${guest.nonce}|join`);
    if (expected !== msg.proof) {
      guest.attempts++;
      if (guest.attempts >= 5) {
        guest.conn.send({ type: 'denied' });
        setTimeout(() => removeGuest(session, guest), 500);
        return;
      }
      guest.state = 'password';
      guest.helloTimer = setTimeout(() => {
        if (guest.state === 'password') removeGuest(session, guest);
      }, 30000);
      guest.conn.send({ type: 'need-password', wrong: withPassword });
      return;
    }

    if (session.settings.requireApproval) {
      guest.state = 'pending';
      guest.helloTimer = setTimeout(() => {
        if (guest.state === 'pending') removeGuest(session, guest);
      }, 120000);
      guest.conn.send({ type: 'waiting' });
      renderHost();
      return;
    }

    await admit(session, guest);
  }

  async function admit(session, guest) {
    if (host !== session || !session.guests.has(guest.id)) return;
    if (admittedCount(session) >= session.settings.maxListeners) {
      guest.conn.send({ type: 'full' });
      setTimeout(() => removeGuest(session, guest), 500);
      return;
    }
    guest.state = 'admitted';
    clearTimeout(guest.helloTimer);
    sendQueue(session, guest);
    // Der Zuhörer prüft damit, dass wirklich der Host mit diesem Code antwortet.
    const key = await authKey(session.code, session.settings.password || '');
    const proof = await authProof(key, `${guest.nonce}|welcome`);
    if (host !== session || !session.guests.has(guest.id)) return;
    guest.conn.send({
      type: 'welcome',
      captureMs: session.source && typeof session.source.captureMs === 'number' ? session.source.captureMs : null,
      hostName: cleanName(session.settings.name, ''),
      count: admittedCount(session),
      paused: session.paused,
      auth: proof,
    });
    // Ton an diesen Zuhörer senden
    guest.call = session.peer.call(guest.id, session.source.stream, {
      metadata: { audio: session.audio },
      sdpTransform: Audio.makeSdpTransform(session.audio),
    });
    if (guest.call) guest.call.on('error', () => removeGuest(session, guest));
    diag(`Zuhörer beigetreten: ${guest.name}`);
    renderHost();
    broadcast(session, { type: 'count', count: admittedCount(session) });
  }

  function removeGuest(session, guest, farewell) {
    if (!session.guests.has(guest.id)) return;
    session.guests.delete(guest.id);
    clearTimeout(guest.helloTimer);
    // Wer entfernt wurde, bleibt für diese Sitzung draußen – auch wenn er mit
    // derselben Peer-ID sofort wieder versucht beizutreten.
    if (farewell === 'kicked' && session.rejected) session.rejected.add(guest.id);
    const wasAdmitted = guest.state === 'admitted';

    const close = () => {
      try { if (guest.call) guest.call.close(); } catch { /* egal */ }
      try { guest.conn.close(); } catch { /* egal */ }
    };
    if (farewell && guest.conn.open) {
      guest.conn.send({ type: farewell });
      setTimeout(close, 400); // Nachricht erst rausgehen lassen
    } else {
      close();
    }

    if (host !== session) return;
    renderHost();
    if (wasAdmitted) broadcast(session, { type: 'count', count: admittedCount(session) });
  }

  function broadcast(session, msg) {
    for (const guest of session.guests.values()) {
      if (guest.state === 'admitted' && guest.conn.open) guest.conn.send(msg);
    }
  }

  // ---------------------------------------------------------------------------
  // Änderungen während der Sitzung
  // ---------------------------------------------------------------------------
  function setPaused(paused) {
    if (!host || !host.live) return;
    host.paused = Boolean(paused);
    host.source.track.enabled = !host.paused;
    broadcast(host, { type: 'paused', paused: host.paused });
    renderHost();
  }

  /** Übernimmt Zugang und Qualität in die laufende Sitzung und speichert sie als Standard. */
  function applyLiveSettings() {
    if (!host) return;
    const session = host;
    const saved = Settings.save({
      ...Settings.load(),
      requireApproval: $('live-approval').checked,
      password: $('live-password').value,
      maxListeners: $('live-max').value,
      bitrate: Number($('live-bitrate').value),
    });
    const bitrateChanged = saved.bitrate !== session.audio.bitrate;
    session.settings = { ...session.settings, requireApproval: saved.requireApproval, password: saved.password, maxListeners: saved.maxListeners, bitrate: saved.bitrate };
    $('live-max').value = String(saved.maxListeners);

    if (bitrateChanged) {
      session.audio = { ...session.audio, bitrate: saved.bitrate };
      for (const guest of session.guests.values()) {
        if (guest.state === 'admitted' && guest.call) Audio.setSenderBitrate(guest.call.peerConnection, saved.bitrate);
      }
      diag(`Qualität: ${saved.bitrate} kbit/s`);
    }
    renderHost();
  }

  // ---------------------------------------------------------------------------
  // Sitzungsübersicht zeichnen
  // ---------------------------------------------------------------------------
  function renderHost() {
    if (!host || !host.live) return;
    const session = host;
    const admitted = [...session.guests.values()].filter((g) => g.state === 'admitted');
    const pending = [...session.guests.values()].filter((g) => g.state === 'pending');
    const offline = session.peer && session.peer.disconnected;

    if (session.paused) {
      setDot('host-dot', 'paused');
      $('host-status').textContent = 'Pausiert';
    } else if (offline) {
      setDot('host-dot', 'wait');
      $('host-status').textContent = 'Vermittlung unterbrochen, verbinde neu…';
    } else {
      setDot('host-dot', 'ok');
      $('host-status').textContent = 'Live';
    }
    $('pause').checked = session.paused;

    // Quelle
    const source = session.source;
    $('source-summary').textContent =
      session.switching ? 'Quelle wird gewechselt…' :
      source.note ? `${source.label}. ${source.note}` :
      source.label;

    // Zugang
    const { password, requireApproval } = session.settings;
    $('access-summary').textContent =
      password && requireApproval ? 'Mit Passwort und Bestätigung' :
      password ? 'Mit Passwort' :
      requireApproval ? 'Jeder Beitritt wird bestätigt' :
      'Jeder mit dem Code kann beitreten';

    // Beitrittsanfragen
    $('pending-list').replaceChildren(...pending.map((guest) => {
      const item = el('div', 'request');
      const text = el('span', 'text');
      text.append(el('strong', null, guest.name), document.createTextNode(' möchte beitreten'));
      const accept = el('button', 'accent', 'Annehmen');
      accept.addEventListener('click', () => admit(session, guest));
      const deny = el('button', null, 'Ablehnen');
      deny.addEventListener('click', () => removeGuest(session, guest, 'denied'));
      item.append(text, accept, deny);
      return item;
    }));

    // Zuhörer
    $('listener-summary').textContent =
      admitted.length === 0 ? 'Noch niemand verbunden' :
      `${admitted.length} verbunden: ${admitted.map((g) => g.name).join(', ')}`;
    $('listener-empty').hidden = admitted.length > 0;
    $('listener-list').replaceChildren(...admitted.map((guest) => {
      const item = el('div', 'item');
      const text = el('span', 'text');
      text.append(
        el('strong', null, guest.name),
        el('small', null, guest.latency == null ? 'Verzögerung wird gemessen…' : `Verzögerung ca. ${guest.latency} ms`),
      );
      const kick = el('button', null, 'Entfernen');
      kick.addEventListener('click', () => removeGuest(session, guest, 'kicked'));
      item.append(text, kick);
      return item;
    }));
  }

  // ===========================================================================
  // ZUHÖRER
  // ===========================================================================

  function join(code) {
    if (role) return;
    showError(null);
    role = 'listener';
    reportSession();
    lis = {
      code,
      password: null,
      nonce: newNonce(),
      authenticated: false, // Host hat den Code bestätigt
      peer: null,
      conn: null,
      call: null,
      connected: false,     // Ton läuft gerade
      everConnected: false, // Ton lief schon einmal -> bei Abbruch neu verbinden
      attempts: 0,
      joinTimer: 0,
      reconnectTimer: 0,
      stopLatency: null,
      lastStats: null,
      hostName: '',
      hostPaused: false,
      queueItems: [],
      nowId: null,
    };
    $('join-button').disabled = true;
    $('listen-code').textContent = code;
    $('listen-host').textContent = '';
    $('listen-count').textContent = '';
    showConnecting('Suche den Jam…');
    connectListener(lis);
  }

  function armJoinTimer(session, p) {
    clearTimeout(session.joinTimer);
    session.joinTimer = setTimeout(() => {
      retryOrEnd(session, p, 'Der Host antwortet nicht. Möglicherweise blockiert eines der Netzwerke die direkte Verbindung.');
    }, JOIN_TIMEOUT_MS);
  }

  function connectListener(session) {
    if (lis !== session) return;
    const p = new Peer(Settings.peerOptions());
    session.peer = p;
    session.connected = false;
    const alive = () => lis === session && session.peer === p;
    armJoinTimer(session, p);

    p.on('open', () => {
      if (!alive()) return;
      const conn = p.connect(ID_PREFIX + session.code, { reliable: true });
      session.conn = conn;

      conn.on('open', () => { if (alive()) sendHello(session); });
      conn.on('data', (msg) => { if (alive() && msg && typeof msg === 'object') onHostMessage(session, p, msg); });
      conn.on('close', () => retryOrEnd(session, p, 'Die Verbindung zum Host wurde getrennt.'));
      conn.on('error', () => retryOrEnd(session, p, 'Die Verbindung zum Host wurde getrennt.'));
    });

    // Der Host ruft an und sendet den Ton. Nur der bestätigte Host mit der
    // erwarteten Peer-ID darf hier ankommen.
    p.on('call', (call) => {
      if (!alive() || !session.authenticated || call.peer !== ID_PREFIX + session.code) {
        try { call.close(); } catch { /* egal */ }
        return;
      }
      session.call = call;
      const params = audioParams(call.metadata && call.metadata.audio);
      call.answer(undefined, { sdpTransform: Audio.makeSdpTransform(params) });
      call.on('stream', (remote) => { if (alive()) onRemoteStream(session, p, call, remote, params); });
      call.on('close', () => retryOrEnd(session, p, 'Die Verbindung zum Host wurde getrennt.'));
      call.on('error', () => retryOrEnd(session, p, 'Die Verbindung zum Host wurde getrennt.'));
    });

    p.on('error', (err) => {
      if (!alive()) return;
      if (err.type === 'peer-unavailable') {
        retryOrEnd(session, p, session.everConnected
          ? 'Der Jam ist nicht mehr erreichbar.'
          : 'Diesen Jam gibt es nicht (mehr). Prüfe den Code.');
      } else if (NETWORK_ERRORS.includes(err.type)) {
        // Läuft der Ton schon, ist die Vermittlung nicht mehr nötig
        if (!session.connected) {
          retryOrEnd(session, p, 'Die Vermittlung ist nicht erreichbar. Prüfe deine Internetverbindung oder die Einstellungen.');
        }
      } else {
        diag(`Vermittlung (Zuhörer): ${err.type} ${err.message || ''}`);
        if (!session.connected) retryOrEnd(session, p, `Beitreten fehlgeschlagen (${err.type}).`);
      }
    });
  }

  /** Vom Host gemeldete Audio-Einstellungen prüfen (kommen von außen). */
  function audioParams(raw) {
    const audio = raw && typeof raw === 'object' ? raw : {};
    const bitrate = Number(audio.bitrate);
    return {
      bitrate: Number.isFinite(bitrate) ? Math.min(510, Math.max(32, bitrate)) : 192,
      stereo: audio.stereo !== false,
      ptime: audio.ptime === 20 ? 20 : 10,
    };
  }

  async function sendHello(session) {
    if (!session.conn || !session.conn.open) return;
    const nonce = session.nonce || (session.nonce = newNonce());
    const key = await authKey(session.code, session.password);
    const proof = await authProof(key, `${nonce}|join`);
    if (!session.conn || !session.conn.open) return;
    // Kein Passwort im Klartext – nur der Beweis, dass es bekannt ist.
    session.conn.send({
      type: 'hello',
      name: cleanName(Settings.load().name, ''),
      nonce,
      proof,
      withPassword: Boolean(session.password),
    });
  }

  async function onHostMessage(session, p, msg) {
    switch (msg.type) {
      case 'welcome': {
        if (!session.nonce || !isProof(msg.auth)) {
          endSession('Der Host konnte nicht bestätigt werden.');
          break;
        }
        const key = await authKey(session.code, session.password);
        const expected = await authProof(key, `${session.nonce}|welcome`);
        if (lis !== session || expected !== msg.auth) {
          endSession('Die Verbindung zum Host konnte nicht bestätigt werden.');
          break;
        }
        session.authenticated = true;
        session.captureMs = typeof msg.captureMs === 'number' ? msg.captureMs : null;
        session.hostName = cleanName(msg.hostName, '');
        session.hostPaused = Boolean(msg.paused);
        $('listen-host').textContent = session.hostName ? `von ${session.hostName}` : '';
        setListenCount(msg.count);
        armJoinTimer(session, p);
        if (!session.everConnected) showConnecting('Verbinde mit dem Host…');
        break;
      }
      case 'need-password':
        clearTimeout(session.joinTimer);
        showConnecting('Passwort nötig', { password: true, wrong: Boolean(msg.wrong) });
        break;
      case 'waiting':
        clearTimeout(session.joinTimer);
        showConnecting('Warte auf die Bestätigung des Hosts…');
        break;
      case 'count':
        setListenCount(msg.count);
        break;
      case 'queue':
        renderListenerQueue(Array.isArray(msg.items) ? msg.items : [], msg.currentId || null);
        break;
      case 'now':
        if (lis) renderListenerQueue(lis.queueItems || [], msg.id || null);
        break;
      case 'queue-error':
        showQueueError('listen-queue-error', String(msg.message || 'Der Vorschlag wurde abgelehnt.'));
        break;
      case 'paused':
        session.hostPaused = Boolean(msg.paused);
        refreshListenStatus(session);
        break;
      case 'denied':
        endSession('Der Host hat den Beitritt abgelehnt.');
        break;
      case 'kicked':
        endSession('Der Host hat dich aus dem Jam entfernt.');
        break;
      case 'ended':
        endSession('Der Host hat den Jam beendet.');
        break;
      case 'full':
        endSession('Dieser Jam ist voll.');
        break;
    }
  }

  function setListenCount(count) {
    const n = Number(count);
    if (!Number.isFinite(n)) return;
    $('listen-count').textContent = n === 1 ? 'Du bist der einzige Zuhörer.' : `${n} Zuhörer im Jam`;
  }

  function onRemoteStream(session, p, call, remote, params) {
    const settings = Settings.load();
    session.connected = true;
    session.everConnected = true;
    session.attempts = 0;
    clearTimeout(session.joinTimer);

    const audio = $('audio');
    audio.srcObject = remote;
    audio.volume = Number($('volume').value);
    if (settings.outputDeviceId && audio.setSinkId) {
      audio.setSinkId(settings.outputDeviceId).catch(() => { /* Gerät nicht mehr da: Standard */ });
    }
    audio.play().catch(() => {});

    stopMeter();
    stopMeter = Audio.attachMeter(remote, $('listen-meter'));

    const pc = call.peerConnection;
    Audio.setJitterBuffer(pc, Settings.LATENCY_MODES[settings.latencyMode].jitter);
    if (session.stopLatency) session.stopLatency();
    // Ausgabe-Latenz des Geräts einmal messen; die Aufnahmezeit kommt vom Host
    session.outputMs = null;
    Audio.measureOutputLatency().then((ms) => { session.outputMs = ms; });
    session.stopLatency = Audio.watchLatency(pc, params.ptime, () => ({
      captureMs: session.captureMs,
      outputMs: session.outputMs,
    }), (stats) => {
      if (lis !== session || session.peer !== p) return;
      session.lastStats = stats;
      const route = stats.relay == null ? '' : stats.relay ? ', über ein Relay' : ', direkte Verbindung';
      const shown = stats.complete ? `${stats.latencyMs} ms` : `mind. ${stats.latencyMs} ms (teilweise geschätzt)`;
      const part = (v) => (v == null ? '?' : `${Math.round(v)}`);
      $('listen-latency').textContent = `Verzögerung ${shown}${route}`;
      $('listen-latency').title = `Netz ${part(stats.parts.network)} · Puffer ${part(stats.parts.buffer)} · Paket ${part(stats.parts.packet)}`
        + ` · Aufnahme beim Host ${part(stats.parts.capture)} · Ausgabe ${part(stats.parts.output)} (ms)`;
      if (session.conn && session.conn.open) session.conn.send({ type: 'stats', latency: stats.latencyMs });
    });

    if (pc) {
      pc.addEventListener('connectionstatechange', () => {
        if (lis !== session || session.peer !== p) return;
        if (pc.connectionState === 'failed') retryOrEnd(session, p, 'Die Verbindung zum Host ist abgebrochen.');
        else refreshListenStatus(session, pc.connectionState);
      });
    }

    // Was der Zuhörer während der Sitzung ändern kann
    $('live-buffer').value = settings.latencyMode;
    fillOutputs($('live-output'), settings.outputDeviceId);
    paintSlider($('volume'));

    $('listen-latency').textContent = 'Verzögerung wird gemessen…';
    showQuietly('listen');
    refreshListenStatus(session);
    diag(`Verbunden mit Jam: ${params.bitrate} kbit/s, ${params.ptime} ms Pakete`);
  }

  function refreshListenStatus(session, connectionState) {
    if (lis !== session || !session.connected) return;
    if (connectionState === 'disconnected') {
      setDot('listen-dot', 'wait');
      $('listen-status').textContent = 'Verbindung unterbrochen, versuche es weiter…';
    } else if (session.hostPaused) {
      setDot('listen-dot', 'paused');
      $('listen-status').textContent = 'Der Host hat pausiert.';
    } else {
      setDot('listen-dot', 'ok');
      $('listen-status').textContent = 'Verbunden – du hörst live mit.';
    }
  }

  /** Trennt die laufende Verbindung, ohne die Sitzung zu beenden. */
  function closeListenerLink() {
    if (!lis) return;
    clearTimeout(lis.joinTimer);
    clearTimeout(lis.reconnectTimer);
    if (lis.stopLatency) lis.stopLatency();
    lis.stopLatency = null;
    lis.lastStats = null;
    lis.peer = null;
    lis.conn = null;
    lis.call = null;
    lis.connected = false;
    lis.authenticated = false;
  }

  /**
   * Die Verbindung ist weg. Lief der Ton schon einmal, wird automatisch neu
   * verbunden; sonst endet der Beitritt mit einer Meldung.
   */
  function retryOrEnd(session, p, message) {
    if (lis !== session || session.peer !== p) return;

    if (!session.everConnected || session.attempts >= MAX_RECONNECTS) {
      endSession(message);
      return;
    }

    closeListenerLink();
    setTimeout(() => { try { p.destroy(); } catch { /* egal */ } }, 0);
    stopMeter();
    stopMeter = () => {};
    $('audio').srcObject = null;

    session.attempts++;
    setDot('listen-dot', 'wait');
    $('listen-status').textContent = `Verbindung verloren – verbinde neu (Versuch ${session.attempts} von ${MAX_RECONNECTS})…`;
    $('listen-latency').textContent = '';
    showQuietly('listen');
    diag(`Verbindung verloren, neuer Versuch ${session.attempts}`);
    session.reconnectTimer = setTimeout(() => connectListener(session), RECONNECT_DELAY_MS);
  }

  /** Puffer und Ausgabegerät lassen sich während des Zuhörens ändern. */
  function applyListenerSettings() {
    const saved = Settings.save({
      ...Settings.load(),
      latencyMode: $('live-buffer').value,
      outputDeviceId: $('live-output').value,
    });
    if (lis && lis.call) Audio.setJitterBuffer(lis.call.peerConnection, Settings.LATENCY_MODES[saved.latencyMode].jitter);
    const audio = $('audio');
    if (audio.setSinkId) audio.setSinkId(saved.outputDeviceId).catch(() => {});
  }

  // ===========================================================================
  // EINSTELLUNGEN (werden sofort gespeichert, wie in Windows)
  // ===========================================================================
  const LATENCY_HINTS = {
    low: 'Kleinster Puffer, kleine Pakete. Bei wackeligem Netz kurze Aussetzer.',
    balanced: 'Kleine Pakete, etwas Puffer gegen Aussetzer.',
    stable: 'Großer Puffer: kaum Aussetzer, aber mehr Verzögerung.',
  };

  function updateSettingsHints() {
    $('latency-hint').textContent = LATENCY_HINTS[$('set-latency').value] || '';
    $('bitrate-hint').textContent = `${$('set-bitrate').value} kbit/s`;
    const custom = $('mode-custom').checked;
    $('custom-fields').hidden = !custom;
    const serverText = custom ? ($('set-host').value.trim() || 'Eigener Server, Adresse fehlt noch') : 'Standard';
    $('server-summary').textContent = custom && !$('set-secure').checked
      ? `${serverText} – unverschlüsselt, nur im eigenen Netz nutzen`
      : serverText;
    const turn = $('set-turn-url').value.trim();
    $('relay-warning').hidden = !turn || Settings.isTurnUrl(turn);
    $('relay-summary').textContent = turn && Settings.isTurnUrl(turn) ? turn : 'Für Netze, in denen keine direkte Verbindung klappt';
  }

  function fillSettings(s) {
    $('set-name').value = s.name;
    $('set-background').checked = s.backgroundMode;
    $('set-links').checked = s.protocolLinks;
    $('set-queue-auto').checked = s.queueAutoplay;
    $('set-youtube-ads').checked = s.youtubeAdBlock;
    const blockerEl = $('set-youtube-blocker');
    if (blockerEl) blockerEl.checked = Boolean(s.youtubeRequestBlocker);
    $('set-latency').value = s.latencyMode;
    $('set-bitrate').value = String(s.bitrate);
    $('set-stereo').checked = s.stereo;
    $('set-max').value = String(s.maxListeners);
    $('set-password').value = s.password;
    $('set-approval').checked = s.requireApproval;
    $('mode-cloud').checked = s.serverMode !== 'custom';
    $('mode-custom').checked = s.serverMode === 'custom';
    $('set-host').value = s.host;
    $('set-port').value = s.port;
    $('set-path').value = s.path;
    $('set-secure').checked = s.secure;
    $('set-turn-url').value = s.turnUrl;
    $('set-turn-user').value = s.turnUser;
    $('set-turn-pass').value = s.turnPass;
    updateSettingsHints();
  }

  function readSettingsForm() {
    const blockerEl = $('set-youtube-blocker');
    return {
      name: $('set-name').value,
      backgroundMode: $('set-background').checked,
      protocolLinks: $('set-links').checked,
      queueAutoplay: $('set-queue-auto').checked,
      youtubeAdBlock: $('set-youtube-ads').checked,
      youtubeRequestBlocker: blockerEl ? blockerEl.checked : false,
      latencyMode: $('set-latency').value,
      bitrate: Number($('set-bitrate').value),
      stereo: $('set-stereo').checked,
      outputDeviceId: $('set-output').value,
      maxListeners: $('set-max').value,
      password: $('set-password').value,
      requireApproval: $('set-approval').checked,
      serverMode: $('mode-custom').checked ? 'custom' : 'cloud',
      host: $('set-host').value,
      port: $('set-port').value,
      path: $('set-path').value,
      secure: $('set-secure').checked,
      turnUrl: $('set-turn-url').value,
      turnUser: $('set-turn-user').value,
      turnPass: $('set-turn-pass').value,
    };
  }

  function openSettings() {
    // Aus einer laufenden Sitzung heraus führt "Zurück" wieder dorthin
    settingsReturn = !$('view-host').hidden ? 'host' : !$('view-listen').hidden ? 'listen' : 'home';
    const s = Settings.load();
    fillSettings(s);
    $('server-card').open = s.serverMode === 'custom';
    $('relay-card').open = Boolean(s.turnUrl);
    $('diag-info').textContent = 'Systemdaten und Log für die Fehlersuche';
    show('settings');
    fillOutputs($('set-output'), s.outputDeviceId);
    refreshAdblockStatus();
  }

  function saveSettingsForm() {
    const saved = Settings.save(readSettingsForm());
    $('set-max').value = String(saved.maxListeners);
    pushSettingsToMain(saved);
    updateSettingsHints();
    applySettingsToSession(saved);
    return saved;
  }

  /** Was sich im laufenden Jam ändern lässt, wirkt auch aus den Einstellungen heraus sofort. */
  function applySettingsToSession(saved) {
    if (role === 'host' && host && host.live) {
      host.settings = { ...host.settings, name: saved.name };
      host.autoplay = saved.queueAutoplay;
      $('queue-auto').checked = saved.queueAutoplay;
      if (saved.queueAutoplay) maybeAutoplay(host);
      else { clearTimeout(host.startTimer); host.startTimer = 0; }
      $('live-approval').checked = saved.requireApproval;
      $('live-password').value = saved.password;
      $('live-max').value = String(saved.maxListeners);
      $('live-bitrate').value = String(saved.bitrate);
      applyLiveSettings();
    } else if (role === 'listener' && lis) {
      $('live-buffer').value = saved.latencyMode;
      if (lis.call) Audio.setJitterBuffer(lis.call.peerConnection, Settings.LATENCY_MODES[saved.latencyMode].jitter);
      const audio = $('audio');
      if (audio.setSinkId) audio.setSinkId(saved.outputDeviceId).catch(() => {});
      fillOutputs($('live-output'), saved.outputDeviceId);
    }
  }

  function formatAdblockStatusText(status) {
    if (!status) return 'Status nicht verfügbar.';
    if (!status.available) return 'Testvariante nicht verfügbar (Filterdatei fehlt).';
    if (status.error) return `Fehler: ${String(status.error).slice(0, 120)}`;
    const rules = status.rules || 0;
    return status.enabled
      ? `Aktiv · ca. ${rules.toLocaleString('de-DE')} Regeln`
      : `Inaktiv · ca. ${rules.toLocaleString('de-DE')} Regeln lokal bereit`;
  }

  async function refreshAdblockStatus() {
    if (!api || !api.media || !api.media.adblockStatus) {
      const el = $('youtube-blocker-status');
      if (el) el.textContent = 'Nur in der Desktop-App verfügbar.';
      return;
    }
    try {
      const status = await api.media.adblockStatus();
      const el = $('youtube-blocker-status');
      if (el) el.textContent = formatAdblockStatusText(status);
    } catch {
      const el = $('youtube-blocker-status');
      if (el) el.textContent = 'Status konnte nicht geladen werden.';
    }
  }

  function pushSettingsToMain(s) {
    if (!api) return;
    const update = {
      backgroundMode: s.backgroundMode,
      protocolLinks: s.protocolLinks,
      youtubeAdBlock: s.youtubeAdBlock,
      youtubeRequestBlocker: s.youtubeRequestBlocker,
    };
    api.updateSettings(update).catch(() => {});
    adStats.enabled = Boolean(s.youtubeAdBlock);
    updateAdCounter();
  }

  async function copyDiagnostics() {
    const s = Settings.load();
    const lines = [
      `Desktop Jam ${info.version || '(Browser)'} – ${info.platform}, Windows-Build ${info.caps.windowsBuild || '–'}`,
      `Fähigkeiten: Programme=${info.caps.perApp}, zuverlässig=${info.caps.perAppReliable}, ohne eigene App=${info.caps.excludeSelf}`,
      `Einstellungen: Latenz=${s.latencyMode}, ${s.bitrate} kbit/s, Stereo=${s.stereo}, Vermittlung=${s.serverMode}, Relay=${Settings.isTurnUrl(s.turnUrl) ? 'ja' : 'nein'}`,
      '',
    ];
    if (api) {
      try { lines.push(await api.readLog()); } catch { /* kein Log */ }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      $('diag-info').textContent = 'In die Zwischenablage kopiert.';
    } catch {
      $('diag-info').textContent = 'Kopieren fehlgeschlagen.';
    }
  }

  // ===========================================================================
  // BEDIENUNG
  // ===========================================================================

  // Start
  $('start').addEventListener('click', startHost);

  const codeInput = $('code-input');
  codeInput.addEventListener('input', () => { codeInput.value = cleanCode(codeInput.value); });
  $('join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = cleanCode(codeInput.value);
    if (code.length !== 6) {
      showError('Der Code hat 6 Zeichen.');
      codeInput.focus();
      return;
    }
    $('join-hint').hidden = true;
    join(code);
  });

  // Verbindungsaufbau
  $('cancel').addEventListener('click', () => endSession());
  $('password-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!lis) return;
    lis.password = $('password-input').value;
    showConnecting('Prüfe das Passwort…');
    armJoinTimer(lis, lis.peer);
    sendHello(lis);
  });

  // Host: Sitzungsübersicht
  for (const kind of ['system', 'apps', 'youtube', 'spotify', 'tone']) {
    $(`source-${kind}`).addEventListener('change', () => onSourceChoice(kind));
  }
  $('app-list').addEventListener('change', onAppToggle);
  $('apps-refresh').addEventListener('click', refreshApps);
  $('pause').addEventListener('change', (event) => setPaused(event.target.checked));
  for (const id of ['live-approval', 'live-password', 'live-max', 'live-bitrate']) {
    $(id).addEventListener('change', applyLiveSettings);
  }
  $('stop').addEventListener('click', () => endSession());

  async function copyText(button, text) {
    const label = button.querySelector('span');
    const idle = label.textContent;
    try {
      await navigator.clipboard.writeText(text);
      label.textContent = 'Kopiert';
    } catch {
      label.textContent = 'Kopieren fehlgeschlagen';
    }
    setTimeout(() => { label.textContent = idle; }, 1500);
  }
  $('copy').addEventListener('click', () => copyText($('copy'), $('host-code').textContent));
  $('copy-invite').addEventListener('click', () => {
    if (!host) return;
    copyText($('copy-invite'), `Komm in meinen Desktop Jam! Code: ${host.code}\nMit installierter App geht auch der Link: desktopjam://join/${host.code}`);
  });

  // Zuhörer
  $('leave').addEventListener('click', () => endSession());
  // Lautstärke während des Jams: Regler zeigt Prozent, Stumm-Schalter wirkt unabhängig vom Regler
  let listenerMuted = false;
  function applyVolume() {
    const value = Number($('volume').value);
    $('audio').volume = value;
    $('audio').muted = listenerMuted;
    $('volume-value').textContent = listenerMuted ? 'stumm' : `${Math.round(value * 100)} %`;
    $('mute').textContent = listenerMuted ? 'Ton an' : 'Stumm';
  }
  $('volume').addEventListener('input', (event) => {
    paintSlider(event.target);
    applyVolume();
  });
  $('mute').addEventListener('click', () => {
    listenerMuted = !listenerMuted;
    applyVolume();
  });
  applyVolume();
  $('live-buffer').addEventListener('change', applyListenerSettings);
  $('live-output').addEventListener('change', applyListenerSettings);

  // Einstellungen
  for (const id of ['open-settings', 'host-settings', 'listen-settings']) {
    $(id).addEventListener('click', openSettings);
  }
  $('settings-back').addEventListener('click', () => { saveSettingsForm(); show(settingsReturn); });
  $('view-settings').addEventListener('change', saveSettingsForm);
  const blockerToggleEl = $('set-youtube-blocker');
  if (blockerToggleEl) {
    blockerToggleEl.addEventListener('change', () => {
      saveSettingsForm();
      refreshAdblockStatus();
    });
  }
  $('settings-reset').addEventListener('click', () => {
    fillSettings(Settings.normalize({}));
    $('set-output').value = '';
    saveSettingsForm();
    refreshAdblockStatus();
  });
  $('diag-copy').addEventListener('click', copyDiagnostics);
  $('diag-folder').addEventListener('click', () => { if (api) api.openLogFolder(); });
  $('diag-folder').hidden = !api;

  // Rechtliche Seiten und Info: immer aus den Einstellungen kommend,
  // „Zurück“ führt dorthin zurück und speichert keine Formulare.
  for (const [openId, view] of [
    ['open-privacy', 'privacy'], ['open-imprint', 'imprint'],
    ['open-terms', 'terms'], ['open-about', 'about'],
  ]) {
    $(openId).addEventListener('click', () => show(view));
    $(`${view}-back`).addEventListener('click', () => show('settings'));
  }

  // Fenster wird geschlossen: Gegenseite noch schnell informieren
  window.addEventListener('pagehide', () => {
    if (role === 'host' && host) {
      for (const guest of host.guests.values()) if (guest.conn.open) guest.conn.send({ type: 'ended' });
      if (host.peer) host.peer.destroy();
    } else if (role === 'listener' && lis) {
      if (lis.conn && lis.conn.open) lis.conn.send({ type: 'bye' });
      if (lis.peer) lis.peer.destroy();
    }
  });

  // Fenstergröße oder Leiste geändert: native Player-View nachziehen.
  window.addEventListener('resize', reportPlayerBounds);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(reportPlayerBounds).observe($('player-slot'));
  }

  if (api) {
    // Der Hauptprozess blendet die Leiste ein, sobald eine Player-Quelle aktiv wird.
    if (api.onPlayerDock) {
      api.onPlayerDock((provider) => {
        playerProvider = provider;
        setPlayerRail(true);
        const small = $('player-rail').querySelector('small');
        if (small) small.textContent = provider === 'spotify' ? 'Spotify' : 'YouTube';
        updateAdCounter();
      });
    }
    if (api.onPlayerUndock) api.onPlayerUndock(() => {
      playerProvider = null;
      setPlayerRail(false);
    });
    if (api.media && api.media.onAds) {
      api.media.onAds((stats) => {
        adStats = { ...adStats, ...(stats || {}) };
        updateAdCounter();
      });
    }
    if (api.media && api.media.ads) {
      api.media.ads().then((stats) => {
        adStats = { ...adStats, ...(stats || {}) };
        updateAdCounter();
      }).catch(() => {});
    }

    // Einladungslink geöffnet: Code nur eintragen. Eine fremde Seite darf
    // niemals ohne Bestätigung eine WebRTC-Verbindung auslösen.
    api.onJoinLink((raw) => {
      const code = cleanCode(raw);
      if (code.length !== 6 || role) return;
      show('home');
      codeInput.value = code;
      $('join-hint').hidden = false;
      codeInput.focus();
      codeInput.select();
    });

    api.getInfo().then((result) => {
      info = { ...info, ...result, caps: { ...info.caps, ...(result && result.caps) } };
      $('version').textContent = `Version ${info.version}`;
      $('about-version').textContent = info.version;
      // Unter Windows zeichnet die App ihre Titelleiste selbst
      document.body.classList.toggle('has-titlebar', info.platform === 'win32');
      reportPlayerBounds();
      // Nach einem Neuladen der Oberfläche die Leiste wiederherstellen
      if (api.media && api.media.isDocked) {
        api.media.isDocked().then(setPlayerRail).catch(() => {});
      }
    }).catch(() => {});
  }

  // Für Tests und Fehlersuche – nur mit „?debug=1“ in der Adresse, damit die
  // Diagnose-API im normalen Betrieb nicht den Jam-Code auslesen kann.
  if (/(?:^|[?&])debug=1(?:&|$)/.test(location.search)) {
    window.__jam = {
      state: () => ({
        role,
        host: host && {
          code: host.code, live: host.live, paused: host.paused, guests: host.guests.size,
          source: host.source && { kind: host.source.kind, label: host.source.label, pids: host.source.pids },
          bitrate: host.audio.bitrate,
        },
        listener: lis && {
          code: lis.code, connected: lis.connected, attempts: lis.attempts, stats: lis.lastStats,
          bufferTarget: lis.call && lis.call.peerConnection
            ? lis.call.peerConnection.getReceivers().map((r) => r.jitterBufferTarget)
            : null,
        },
      }),
      // Simuliert einen Verbindungsabbruch beim Zuhörer
      dropConnection: () => {
        if (lis && lis.peer) lis.peer.destroy();
      },
    };
  }

  paintSlider($('volume'));
  pushSettingsToMain(Settings.load());
  show('home');
})();
