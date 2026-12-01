# Desktop Jam

Desktop-App, mit der du den Sound deines Rechners live als „Jam“ teilst – den gesamten
System-Sound oder nur einzelne Programme. Der Host bekommt einen 6-stelligen Code,
Zuhörer treten mit derselben App per Code bei, auch von weit weg.

Stand: Version 0.6.1

## Was die App kann

- **Sofort starten**: „Jam starten“ legt direkt los. Alles Weitere änderst du in der
  Sitzungsübersicht, während der Jam läuft – die Zuhörer bleiben dabei verbunden.
- **Quelle live wechseln**: gesamter System-Sound, einzelne Programme (auch mehrere gemischt),
  YouTube oder Spotify aus dem eingebetteten Player – oder Testton
- **Geringe Latenz**: drei Latenzmodi, kleine Audiopakete, Anzeige der Verzögerung in Millisekunden
- **Zuhörerliste** beim Host mit Namen und Verzögerung; einzelne Zuhörer entfernen
- **Pause**: Übertragung stummschalten, ohne den Jam zu beenden
- **Zugang live ändern**: Passwort, Beitritt einzeln bestätigen, Höchstzahl Zuhörer
- **Qualität live ändern**: wirkt sofort bei allen Zuhörern
- **Automatisches Wiederverbinden** bei Aussetzern (bis zu 8 Versuche)
- **Einladungslink** `desktopjam://join/CODE` und Einladungstext zum Kopieren
- **Im Hintergrund weiterlaufen**: Schließt du das Fenster, läuft ein aktiver Jam weiter;
  das Symbol neben der Uhr holt das Fenster zurück (abschaltbar in den Einstellungen)
- **Einstellungen auch während eines Jams** über das Zahnrad oben rechts
- **Warteschlange für YouTube und Spotify**: Links werden automatisch nacheinander abgespielt
- **YouTube-Werbehilfe**: Skip-Hilfe (Standard) und optionaler lokaler Request-Blocker als Testvariante (in den Einstellungen)
- **Oberfläche im Stil von Windows 11**, hell oder dunkel nach dem Systemthema
- **Datenschutz, Impressum, Nutzungsbedingungen und Lizenzen** in der App unter
  *Einstellungen → Rechtliches & Info*

## Sicherheit & Datenschutz

- Host und Zuhörer bestätigen gegenseitig den Jam-Code. Ein Passwort wird nie im Klartext
  über den Vermittlungsdienst gesendet, sondern nur als kryptografischer Beweis.
- Einladungslinks tragen den Code nur in das Beitrittfeld ein; verbunden wird erst nach
  deinem Klick auf „Beitreten“.
- Entfernte Zuhörer bleiben für die laufende Sitzung ausgeschlossen; offene, nicht
  bestätigte Beitritte laufen nach kurzer Zeit ab.
- Der eingebettete Player darf nur bekannte Dienste laden, keine Popups öffnen und keine
  Bildschirm- oder Systemtonfreigabe anfordern.
- Jam-Codes, Passwörter und TURN-Zugangsdaten werden im Diagnose-Log unkenntlich gemacht.
- Die Texte unter *Einstellungen → Rechtliches & Info* sind Entwürfe. Die Angaben in
  Klammern (Impressum, Kontakt) müssen vor einer Veröffentlichung ersetzt werden.

## YouTube-Werbehilfe

- **Skip-Hilfe (Standard, aktiv):** betätigt nur den von YouTube angebotenen „Werbung überspringen"-Knopf, keine Filterlisten, keine Stream-Eingriffe, kein Spulen/Stummschalten.
- **Request-Blocker (Testvariante, optional, standardmäßig aus):** blockiert bekannte Werbe-/Tracker-Anfragen im eingebetteten Player mit lokal in die App eingebauten Listen (`assets/adblocker-engine.bin`). Es gibt keine Listenabrufe zur Laufzeit. Kann Wiedergabe/Anmeldung stören und blockiert nicht alle YouTube-Werbung (vor allem First-Party-/SSAI-Anzeigen bleiben oft sichtbar). Schalter: *Einstellungen → YouTube-Request-Blocker (Test)*.

**Grenzen (Skip):** Nur überspringbare Werbung wird übersprungen. Nicht überspringbare Pre-Rolls, Overlay-Ads und in den Stream geschnittene Werbung bleiben bestehen. Selektor-Änderungen durch YouTube können die Hilfe wirkungslos machen.ുന്നു Spotify bleibt unberührt.

## Voraussetzung

[Node.js](https://nodejs.org) ab Version 22.12. Prüfen mit `node --version`.

## Ausprobieren (ohne .exe)

```
npm install
npm start
```

Dabei entsteht im Projektordner die Datei `debug-log.txt` mit dem Diagnose-Log.

## Die .exe bauen

Vorher Desktop Jam beenden (auch im Infobereich neben der Uhr nachsehen).

### Eine einzelne .exe

Doppelklick auf **`build-exe.bat`** – oder im Terminal:

```
npm run dist:portable
```

Ergebnis: `dist\DesktopJam.exe`. Das ist eine einzige Datei, die du so weitergeben kannst.
Beim Start entpackt sie sich kurz selbst, deshalb dauert das Öffnen ein paar Sekunden.
Der Ablauf des Builds steht danach in `build-log.txt`.

### Alternative: Ordner mit .exe

```
npm run dist
```

Ergebnis: `dist\Desktop Jam-win32-x64\DesktopJam.exe`. Startet schneller, braucht aber die
Dateien im selben Ordner – zum Weitergeben den ganzen Ordner als ZIP verschicken.

### Hinweis zu Windows-Warnungen

Die App ist nicht signiert. Windows zeigt beim ersten Start deshalb „Der Computer wurde durch
Windows geschützt“. Mit *Weitere Informationen → Trotzdem ausführen* startet sie.

## Offline und lokal

Die portable EXE enthält alle eigenen Programmdateien und Bibliotheken: Electron, die
Oberfläche, PeerJS inklusive BinaryPack, die Tray-Symbole, den lokalen
Loopback-Helfer, die Widevine-Komponente und (für die Testvariante) die lokal
eingebaute Request-Blocker-Engine. Es gibt keine CDN-, Schrift- oder Skript-Adressen
im Internet und keine Filterlisten-Downloads zur Laufzeit.

Das heißt **nicht**, dass die App ohne Netz funktioniert:

- Ein Jam braucht den PeerJS-Vermittlungsdienst (Standard oder eigener Server) und
  eine direkte WebRTC-Verbindung; optional einen TURN-Server.
- YouTube- und Spotify-Inhalte werden gestreamt und benötigen Internet.
- Die Werbehilfe und die Rechtsseiten sind vollständig lokal.

Ohne Netz startet die Oberfläche also weiterhin, aber Streaming und Beitritt nicht.

## Benutzen

1. **Jam starten** – der Jam läuft sofort und du bekommst einen Code.
2. Code oder Einladung weitergeben.
3. Zuhörer geben den Code unter **Jam beitreten** ein.

Version 0.6.1 verwendet das neue Beitrittsverfahren (v3) mit gegenseitiger
Code-Bestätigung. Host und Zuhörer müssen beide mindestens Version 0.6.1 haben;
ältere Versionen können nicht mehr beitreten.

### Sitzungsübersicht (Host)

Während der Jam läuft, änderst du alles an einer Stelle:

| Karte | Was du ändern kannst |
|---|---|
| Quelle | System-Sound, einzelne Programme, YouTube, Spotify oder Testton. Der Wechsel wirkt sofort. |
| Pause | Stille senden, Zuhörer bleiben verbunden |
| Zuhörer | Wer zuhört und mit welcher Verzögerung; einzelne entfernen |
| Zugang | Beitritt bestätigen, Passwort, Höchstzahl |
| Qualität | Bitrate für alle Zuhörer |
| Warteschlange | YouTube-/Spotify-Links hinzufügen, automatisch weiterspielen, überspringen |

Beim Start nimmt die App die zuletzt benutzte Quelle. Hattest du zuletzt einzelne Programme
geteilt und sie laufen gerade nicht, startet der Jam ohne Quelle – es wird dann nichts
übertragen, bis du etwas auswählst.

Zuhörer stellen während des Zuhörens Lautstärke, Ausgabegerät und Puffer ein.

### Warteschlange (YouTube / Spotify)

Der Host und zugelassene Zuhörer können YouTube- und Spotify-Links in die Warteschlange
legen. Mit **Automatisch weiterspielen** (in der Warteschlange und unter *Einstellungen →
Allgemein*, standardmäßig an) öffnet die App den nächsten Link selbst, sobald der aktuelle
Titel durch ist. Ein Eintrag bleibt in der Liste sichtbar und ist als *Spielt jetzt*
markiert; mit **Überspringen** geht es sofort weiter.

Die Wiedergabe läuft in einem **eingebetteten Player rechts in der Jam-Oberfläche** – nicht
im Browser, nicht in der Spotify-App und nicht in einem zusätzlichen Fenster. Wählst du
YouTube oder Spotify als Quelle, klappt die Leiste auf und die App wird dafür breiter.
Der Player wird nie automatisch aktiviert: Wer gerade spielt oder per Alt+Tab wechselt,
wird nicht unterbrochen, und es werden keine Tasten an andere Programme gesendet. Vor dem
nächsten Lied stoppt die App einfach die eigene Wiedergabe; es bleiben keine Tabs offen.

Mit **Größe** in der Player-Leiste – oder durch Ziehen an ihrer linken und unteren Kante –
lässt sich Breite und Höhe anpassen; die Maße bleiben gespeichert. Höhe **0** bedeutet
„ganze Fensterhöhe“. Die Scrollbalken der Player-Seiten sind schlank und farbig auf das
Systemthema abgestimmt.

Bei YouTube wird die ermittelte Videospiellänge als Grundlage für den Weiterlauf
verwendet – der aktive Tab spielt dabei keine Rolle. Fällt die Längenabfrage aus, greift
der Vergleich mit dem Fenstertitel des Players. Bei Spotify gilt ein geänderter Titel
als Ende; Alben und Playlists laufen bis zum Stillstand.

**Spotify einmalig anmelden:** Über die Schaltfläche *Spotify im Player anmelden* in der
Warteschlange wird der Fokus bewusst auf den eingebetteten Player gelegt. Danach läuft die
Wiedergabe wieder ohne Fokuswechsel. Für die verschlüsselte Wiedergabe liegt eine
Widevine-CDM direkt neben der App. Der Ton wird ausschließlich aus dem Player-Tab
aufgenommen; ein separater Browser ist nicht nötig.

Hinweis: Electron 46 und Widevine sind experimentell; eine Änderung an den
DRM-Voraussetzungen von Spotify kann die Wiedergabe dort beeinträchtigen. YouTube
kann vor einem Video Werbung zeigen – der Weiterlauf richtet sich nach der
ermittelten Länge des eigentlichen Videos.

### Im Hintergrund

Läuft ein Jam (als Host oder Zuhörer) und du schließt das Fenster, wird es nur versteckt.
Neben der Uhr erscheint das Aktiv-Symbol von Desktop Jam: Ein Klick öffnet das Fenster
wieder, per Rechtsklick beendest du die App. Endet der Jam im Hintergrund, kommt das Fenster von selbst
zurück. Ohne laufenden Jam beendet Schließen die App wie gewohnt.

### Quellen

| Quelle | Was übertragen wird | Voraussetzung |
|---|---|---|
| Gesamter System-Sound | Alles, was der Rechner abspielt. Unter Windows 11 ohne den Ton von Desktop Jam selbst. | Windows 10/11 |
| Einzelne Programme | Nur die ausgewählten Programme samt ihrer Unterprozesse | Windows 11 (unter aktuellem Windows 10 ohne Gewähr) |
| YouTube | Nur der Ton des eingebetteten YouTube-Players | Desktop-App |
| Spotify | Nur der Ton des eingebetteten Spotify-Players | Desktop-App, einmalige Anmeldung im Player |
| Testton | Dauerton, links 440 Hz, rechts 554 Hz | – |

Bei YouTube oder Spotify erscheint der Player rechts in der Jam-Oberfläche.
Aufgenommen wird ausschließlich der Ton dieses Player-Tabs – kein System-Sound
und kein Ton anderer Programme. Welcher Dienst spielt, bestimmen die Links in
der Warteschlange; die Quellenwahl merkt sich die App für den nächsten Start.
Mit dem **×** in der Player-Leiste oder beim Wechsel zu einer anderen Quelle
verschwindet die Leiste wieder.

In der Programmliste stehen alle Programme mit sichtbarem Fenster. Wird ein ausgewähltes
Programm geschlossen, läuft der Jam mit den übrigen weiter (oder still, wenn es das einzige war). „Alles außer einem bestimmten
Programm“ geht nicht – wähle stattdessen die Programme aus, die du teilen willst.

### Latenz

Die angezeigte Verzögerung ist eine Schätzung: halbe Netzlaufzeit + gemessener Empfangspuffer
+ ein Audiopaket + pauschal 25 ms für Aufnahme und Ausgabe.

| Modus | Pakete (Host) | Empfangspuffer (Zuhörer) | Für |
|---|---|---|---|
| Niedrigste Latenz | 10 ms | so klein wie möglich | gute Verbindungen |
| Ausgewogen | 10 ms | ca. 60 ms | normales WLAN |
| Stabil | 20 ms | ca. 150 ms | wackelige Verbindungen |

Die Paketgröße legt der Host in den Einstellungen fest (gilt für neu beitretende Zuhörer),
den Puffer stellt jeder Zuhörer selbst ein – auch während des Zuhörens.
Unter die Laufzeit im Netz kommt keine Einstellung.

### Einladungslinks

`desktopjam://join/CODE` öffnet die App und tritt bei. Das funktioniert, sobald die fertige
App einmal gestartet wurde (sie trägt sich dabei für diese Links ein; abschaltbar in den
Einstellungen). Viele Chat-Programme machen solche Links nicht anklickbar – dann den Link in
die Adresszeile des Browsers einfügen oder einfach den Code eintippen. Auch ein eingefügter
Link im Code-Feld wird erkannt.

### Auf einem einzigen Rechner testen

Ein zweiter Start der App öffnet ein zweites Fenster. Nimm zum Testen den Testton oder
einzelne Programme. Unter Windows 10 nimmt „Gesamter System-Sound“ auch den Zuhörer-Ton
wieder auf (Echo).

## Vermittlung

Damit sich zwei Rechner finden, braucht es eine Vermittlungsstelle im Internet. Der Ton
selbst läuft danach direkt zwischen den Rechnern.

- **Standard**: der kostenlose öffentliche Dienst von [PeerJS](https://peerjs.com). Keine
  Einrichtung nötig, aber ohne Garantie, dass er immer erreichbar ist.
- **Eigener Server**: ein selbst betriebener PeerJS-Server. Start auf einem Server mit Node.js:
  ```
  npx -p peer peerjs --port 9000 --path /
  ```
  Host und Zuhörer tragen dann dieselbe Adresse, denselben Port und Pfad ein.
- **Eigenes Relay (TURN)**: für Netze, in denen keine direkte Verbindung zustande kommt.
  Die Zugangsdaten werden unverschlüsselt in den App-Einstellungen gespeichert.

## Wenn etwas nicht klappt

*Einstellungen → Diagnose kopieren* legt Systemdaten und das Log in die Zwischenablage.
In der fertigen App liegt das Log im Datenordner der App (*Log-Ordner öffnen*), beim Start
über `npm start` als `debug-log.txt` im Projektordner.

## Grenzen

- Gebaut und gedacht für Windows 10/11. Unter Linux startet die App mit `npm start`, die
  Aufnahme des System-Sounds ist dort aber nicht zuverlässig.
- Bis zu 20 Zuhörer einstellbar; der Host sendet an jeden einzeln, das kostet Upload.
- Zuhörer hören untereinander nicht exakt synchron.
- Das Passwort schützt den Beitritt, wird aber lokal im Klartext in den Einstellungen
  gespeichert. Es geht nicht über den Vermittlungsdienst; wer Zugriff auf dein
  Benutzerprofil hat, kann es dennoch lesen.
- Programme, deren Fenster von Windows selbst verwaltet werden (manche Store-Apps), fehlen
  in der Liste oder liefern keinen Ton.

## Aufbau

```
main.js              Hauptprozess: Fenster, Tray, Einladungslinks, Ton-Freigabe, Programmliste, Log
preload.js           Brücke zwischen Hauptprozess und Oberfläche
lib/core.js          Logik des Hauptprozesses ohne Electron (testbar)
lib/queue.js         Erkennt, ob ein Eintrag noch spielt (testbar)
renderer/
  index.html         Oberfläche
  app.js             Ablauf und Verbindungen (Host, Zuhörer, Einstellungen)
  audio.js           Ton abfangen, mischen, Opus-Einstellungen, Pegel, Latenzmessung
  settings.js        Einstellungen laden und speichern
  style.css
test/core.test.js    Tests für lib/core.js (npm test)
test/media.test.js   Tests für die Link-Erkennung
test/queue.test.js   Tests für den automatischen Weiterlauf
build/               App-Icon
scripts/build.mjs    Baut die Windows-App als Ordner (npm run dist)
build-exe.bat        Baut die einzelne .exe per Doppelklick
```

### So wird Ton abgefangen

Die Oberfläche ruft `getDisplayMedia()` auf. Der Hauptprozess beantwortet die Anfrage ohne
Dialog und gibt Chromium eine Audioquelle vor:

| Quelle | Chromium-Kennung |
|---|---|
| System-Sound | `loopback` |
| System-Sound ohne Desktop Jam | `loopbackWithoutChrome` |
| Ein Programm samt Unterprozessen | `applicationLoopback:<Prozess-ID>` |

Dahinter steckt die Windows-Schnittstelle „Process Loopback“. Eine eigene native Komponente
ist dadurch nicht nötig.

### Ablauf eines Jams

1. Der Host meldet sich bei der Vermittlung mit einer ID an, die den Jam-Code enthält.
2. Ein Zuhörer öffnet einen Datenkanal zum Host und stellt sich vor (Name, ggf. Passwort).
3. Lässt der Host ihn zu, ruft er ihn an und sendet den Ton (Opus über WebRTC).
4. Über den Datenkanal laufen Zuhörerzahl, Verzögerung, Pause, Entfernen und Beenden.

## Ideen für später

- Mikrofon dazumischen
- Lautstärkeregler pro Programm
- Reaktionen und kurzer Chat
- Zuhören im Browser per Link
