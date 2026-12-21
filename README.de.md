# Pier

*[English version: README.md](README.md)*

Pier ist ein kleines, selbst gehostetes Link-Dashboard: Anwendungen als Kacheln, Lesezeichen in Kategorien,
Bearbeitung direkt im UI (Drag & Drop, auch per Touch). Keine npm-Abhängigkeiten, nur Node.js ≥ 22.13 (SQLite ist
eingebaut), das Frontend kommt ohne Build-Schritt aus. Die Oberfläche gibt es auf Deutsch und Englisch und lässt sich
mit einer einfachen JSON-Datei um weitere Sprachen erweitern (siehe [Sprache hinzufügen](#sprache-hinzufügen)).

## Screenshots

Seiten mit Anwendungen und Lesezeichen, Podcasts und News-Feeds, im dunklen und hellen Design (das Design folgt
standardmäßig dem System). Die Demodaten sind erfunden; Podcasts und Feeds sind echte öffentliche.

| Dunkel | Hell |
|---|---|
| ![Seite Homelab, dunkel](docs/screenshots/home-dark.png) | ![Seite Homelab, hell](docs/screenshots/home-light.png) |
| ![Seite Podcasts, dunkel](docs/screenshots/podcasts-dark.png) | ![Seite Podcasts, hell](docs/screenshots/podcasts-light.png) |
| ![Seite News, dunkel](docs/screenshots/news-dark.png) | ![Seite News, hell](docs/screenshots/news-light.png) |

Am Handy passt sich das Layout an (Reiter, zwei Spalten, Wischen zwischen den Seiten):

<p>
<img src="docs/screenshots/mobile-home-dark.png" width="30%" alt="Handy, Homelab, dunkel">
<img src="docs/screenshots/mobile-podcasts-dark.png" width="30%" alt="Handy, Podcasts, dunkel">
<img src="docs/screenshots/mobile-news-dark.png" width="30%" alt="Handy, News, dunkel">
</p>
<p>
<img src="docs/screenshots/mobile-home-light.png" width="30%" alt="Handy, Homelab, hell">
<img src="docs/screenshots/mobile-podcasts-light.png" width="30%" alt="Handy, Podcasts, hell">
<img src="docs/screenshots/mobile-news-light.png" width="30%" alt="Handy, News, hell">
</p>

## Schnellstart

Mit Docker oder Podman (empfohlen). [`compose.yml`](compose.yml) in einen leeren Ordner laden; sie nutzt das fertige
Image `ghcr.io/zniehna/pier-dashboard`, es muss nichts gebaut werden:

```sh
docker compose up -d
docker logs pier          # zeigt den Einrichtungscode für die erste Anmeldung
```

Ohne Container:

```sh
npm start                 # http://localhost:5005, Daten in ./data
```

`http://localhost:5005` öffnen, den Einrichtungscode eingeben und den ersten Zugang anlegen (er wird Administrator).

Umgebungsvariablen:

| Variable | Bedeutung |
|---|---|
| `PORT` | Port, Standard `5005` |
| `DATA_DIR` | Datenordner, Standard `./data` (im Container `/data`) |
| `SETUP_CODE` | Fester Einrichtungscode statt eines zufälligen (mindestens 8 Zeichen) |
| `TRUSTED_PROXIES` | Kommagetrennte Adressen (z. B. `127.0.0.1,::1`). Nur diesen Absendern werden `CF-Connecting-IP` / `X-Forwarded-Proto` geglaubt. Standard: jedes private Netz |
| `PUBLIC_IP_URL` | Dienst, der die öffentliche IP des Servers nennt (Standard `api.ipify.org`); `off` schaltet ihn ab, siehe „Externe Adresse“ |

## Einstellungen

Neben der Überschrift steht die Version des laufenden Pier-Servers. Ein Klick auf die Versionsnummer
öffnet die zugehörigen Versionshinweise auf GitHub in einem neuen Tab.

Alles Weitere stellst du im UI unter ⚙ ein. Gespeichert wird es in der Datenbank in `data/`, die nicht im Repository
liegt. Die Standardwerte stehen in `config.default.json`; Werte aus dem UI überschreiben sie.

Hinter einer Domain (z. B. Cloudflare Tunnel) muss diese unter **Erlaubte Hostnamen** eingetragen sein, sonst
antwortet der Server mit `421`. Beim ersten Einrichten per IP-Adresse oder `localhost` aufrufen, das geht immer.

## Bedienung

- **Stift-Knopf** (Bearbeiten, oben neben dem Zahnrad; ein Haken beendet den Modus) schaltet den Editiermodus ein:
  Griff `⠿` zum Sortieren (Lesezeichen lassen sich auch zwischen Kategorien verschieben), `✎` zum Ändern, `＋` zum
  Hinzufügen.
- **Speichern unbestätigt** bedeutet, dass die Antwort auf den Speicherversuch fehlt oder unlesbar ist.
  Pier prüft bis zu drei Sekunden lang die Erreichbarkeit und lässt den Dialog offen. Kopiere bei Bedarf
  deine Eingaben, lade die Seite neu und prüfe den Eintrag, bevor du erneut speicherst.
- **Suche:** Taste `/` fokussiert das Feld, Enter öffnet den ersten Treffer; ohne Treffer wird im Web gesucht.
- **Icons:** `di:proxmox` ([Dashboard Icons](https://github.com/homarr-labs/dashboard-icons)), `mdi:home` (Material
  Design Icons) oder eine Bild-URL. Eigene Bilder lassen sich nicht hochladen; sie müssen unter einer Adresse
  erreichbar sein. Dashboard Icons und MDI werden vom jsDelivr-CDN geladen.
- **Nachrichten-Knopf:** Der Knopf „DLF“ links neben der Suche (am Handy nur das Symbol) spielt die neueste
  Nachrichtensendung des Deutschlandfunks (5–10 Minuten, Quelle: offizieller Podcast „Die Nachrichten“, auf Deutsch).
  Der Server liest nur den kleinen Feed; das Audio lädt dein Browser direkt vom Sender. Standardmäßig erscheint er nur bei deutscher
  Oberfläche; in den Einstellungen wählst du Automatisch, Immer an oder Aus.
- **Nachrichten-Feeds:** Eigener Bereich „Nachrichten“ auf jeder Seite (im Bearbeiten-Modus mit „＋ Feed“). RSS- und
  Atom-Feeds erscheinen als Karten mit scrollbarer Liste; Spalten (höchstens) und sichtbare Meldungen stellst du in
  den Einstellungen ein (Standard 3 und 5), auf schmalen Bildschirmen werden es automatisch weniger Spalten. Feeds
  werden erst geladen, wenn ihre Seite angezeigt wird.
- **Podcasts:** Bereich „Podcasts“ mit Audio-Player, der sich die Position je Episode merkt.
- **Externe Adresse:** Anwendungen können neben der lokalen Adresse eine externe haben (z. B. über den Tunnel). Wer
  nicht im Heimnetz ist, bekommt die externe; ohne externe Adresse bleibt es immer bei der lokalen. Als „im Heimnetz“
  gilt ein direkter Zugriff (LAN, WireGuard) oder ein Zugriff über den Tunnel von der eigenen öffentlichen IP. Der
  Server fragt diese IP alle 5 Minuten bei `api.ipify.org` ab (nur die Adresse des Servers geht nach außen);
  `PUBLIC_IP_URL=off` schaltet das ab, `PUBLIC_IP_URL=<Adresse>` nimmt einen anderen Dienst.
- **Erreichbarkeits-Punkte:** Ein kleiner Punkt zeigt bei internen Adressen (10.x, 172.16–31.x, 192.168.x, 100.64.x,
  fc00::/7), ob der Dienst antwortet (TCP-Verbindung zum Port, grün/rot). Von außen sind interne Adressen ohne externe
  Adresse rot. Adressen auf dem eigenen Gerät (`127.0.0.1`, `localhost`) prüft der Browser selbst. Öffentliche Seiten
  bekommen keinen Punkt. In den Einstellungen abschaltbar.
- **Notiz:** Taste `N` (Esc speichert und schließt; im Suchfeld erst Esc oder `Alt+N`) öffnet eine Notizseite. Ein
  gelbes „N“ neben der Uhr zeigt, dass es eine Notiz gibt. Eine Notiz je Benutzer, nicht im Export enthalten.
- **Seiten:** Seltener genutzte Einträge lassen sich auf weitere Seiten legen (Reiter; am Handy wischt man in der
  Bildschirmmitte).
- **Einstellungen** (⚙): Titel, Sprache, Design, Akzentfarbe, Schriftart, Websuche, Uhr und Zeitzone, Hostnamen,
  Export/Import als Lesezeichen-Datei (HTML im Netscape-Format mit Anwendungen, Kategorien, Lesezeichen und
  Einstellungen; Browser können sie ebenfalls einlesen). Der Import versteht auch Dateien aus Firefox, Chrome und
  Edge und fragt dabei, welcher Ordner in welche Kategorie soll (Duplikate werden übersprungen, passende
  `di:`-Icons vorgeschlagen). Alte JSON-Sicherungen lassen sich weiter einlesen. Eine vollständige Sicherung ist die
  Datei `data/dashboard.db`.
- **Notfall-Datei:** Eine einzelne HTML-Datei mit den Links der ersten Seite, ohne Skripte. Auf dem Handy ablegen,
  damit die Links auch erreichbar sind, wenn der Server nicht läuft.

## Sprache

Unter ⚙ → Sprache wählst du „Automatisch“ (Standard) oder eine feste Sprache. „Automatisch“ nimmt die Sprache des
Browsers (`Accept-Language`); gibt es dafür keine Sprachdatei, gilt Englisch. Die Einstellung gilt je Benutzer.
Meldungen des Servers, der Export und die Notfall-Datei folgen derselben Sprache.

### Sprache hinzufügen

1. `public/locales/en.json` nach `public/locales/<code>.json` kopieren, z. B. `fr.json` (der Code ist das
   BCP-47-Sprachkürzel, z. B. `fr`, `pt-BR`).
2. `"_name"` auf den Namen der Sprache in dieser Sprache setzen (`"Français"`); er erscheint in der Sprachauswahl.
3. Die Werte übersetzen. Schlüssel und Platzhalter wie `{name}` oder `{n}` bleiben unverändert. Ein Wert, der mit `@`
   beginnt, verweist auf einen anderen Schlüssel und bleibt so stehen.
4. Pier neu starten. Die Sprache erscheint in den Einstellungen, sonst ist nichts zu ändern.

Fehlende Texte in einer Sprachdatei werden durch den englischen ersetzt. `npm test` prüft, dass jede Sprachdatei
dieselben Schlüssel und Platzhalter wie `en.json` hat.

## Betrieb mit Docker oder Podman

Der empfohlene Weg ist die mitgelieferte `compose.yml`. Auf Proxmox läuft sie gut in einem kleinen Debian-LXC mit
Docker (Container-Einstellung `nesting=1,keyctl=1`, 512 MB RAM reichen).

- **Daten:** Datenbank und Einstellungen liegen im Volume `pier-data` (`/data` im Container). Zusätzlich lässt sich in
  den Einstellungen unter „Sicherung“ eine Datei exportieren (ohne Benutzer, Notiz und „Erlaubte Hostnamen“).
- **Log und Einrichtungscode:** `docker logs pier`.
- **Update:** `docker compose pull && docker compose up -d`. Das Volume bleibt unverändert. Die Images werden zu jedem
  Release automatisch gebaut (amd64 und arm64) und in der GitHub Container Registry veröffentlicht; selbst bauen ist
  nicht nötig. (Trotzdem aus dem Quelltext: `docker build -t pier .` und `image:` darauf zeigen lassen.)
- **Gesperrt (zu viele Fehlversuche):** `docker restart pier` hebt alle Sperren auf, sie liegen nur im Arbeitsspeicher.
- **Passwort vergessen:** `docker exec -it pier node scripts/user.js reset <name>`.
- **Cloudflare Tunnel:** Im bestehenden Tunnel eine Weiterleitung auf `http://<Rechner-IP>:5005` ergänzen; ein
  eigenes `cloudflared` im Container ist nicht nötig. Die App nimmt für die Sperren die echte IP aus
  `CF-Connecting-IP`, wenn die Anfrage aus dem lokalen Netz kommt. Danach unter ⚙ „Erlaubte Hostnamen“ die eigene
  Domain eintragen.
- **Eine bestehende Datenbank nie bei laufendem Container ersetzen** (die alte WAL überschreibt sie). Zum
  Wiederherstellen besser den Export importieren.

## Benutzer und Anmeldung

- **Ersteinrichtung:** Auf einer neuen Instanz zeigt Pier einen Einrichtungsdialog und verlangt einen
  **Einrichtungscode**. Der Server erzeugt ihn beim Start und schreibt ihn ins Log (`docker logs pier`, Zeile
  `Setup code for the first sign-in: …`); alternativ legst du ihn mit der Umgebungsvariable `SETUP_CODE` fest. Wer den
  Code kennt und den Dialog ausfüllt, wird Administrator. Sobald es einen Benutzer gibt, entfällt der Code.
- **Benutzerverwaltung** (⚙ → Benutzer verwalten, nur Administratoren): Benutzer anlegen (Rolle *Benutzer* oder
  *Administrator*), Passwort zurücksetzen, Benutzer löschen. Neue und zurückgesetzte Benutzer bekommen ein
  Einmal-Passwort (7 Tage gültig, wird nur einmal angezeigt) und legen beim ersten Anmelden ein eigenes fest. Der
  letzte Administrator lässt sich nicht löschen.
- **Passwort ändern** kann jeder selbst (⚙ → Passwort ändern). Mindestens 9 Zeichen, keine Allerweltspasswörter. Dabei
  enden alle anderen Sitzungen.
- Jeder Benutzer hat eigene Anwendungen, Lesezeichen und Einstellungen. Server-Einstellungen (Hostnamen) gelten für
  alle.
- **Kommandozeile** (auch bei Aussperrung): `node scripts/user.js list | create <name> <admin|user> | reset <name> | adopt <name>`.
  Das Passwort kann per `NEW_PASSWORD=…` vorgegeben werden, sonst wird ein Einmal-Passwort erzeugt.

## Sicherheit

- Passwörter: scrypt (N=2^15) mit Salz, Vergleich in konstanter Zeit; die Anmeldung antwortet bei falschem Benutzer
  und falschem Passwort gleich.
- Sitzungen: zufälliges Token im Cookie (`HttpOnly`, `SameSite=Strict`, hinter HTTPS zusätzlich `Secure`), in der
  Datenbank nur als Hash. Ablauf nach 7 Tagen Inaktivität bzw. 30 Tagen; Passwortänderung, Zurücksetzen und Löschen
  beenden Sitzungen.
- Ohne Anmeldung liefert jeder Pfad unter `/api/` nur `401`, auch unbekannte.
- Schutz vor Raten: Sperren mit wachsender Wartezeit je Benutzer+IP, je IP und je Benutzer; Anfragen-Limit je IP.
  Hinter dem Cloudflare Tunnel zählt `CF-Connecting-IP`.
- CSRF: `SameSite=Strict`, Header `X-Dashboard` und Prüfung von `Origin`/`Sec-Fetch-Site`. Host-Prüfung gegen
  DNS-Rebinding.
- Begrenzungen: Größe von Anfragen (standardmäßig 2 MiB, 96 MiB für vollständige Wiederherstellungen), Zahl der Einträge je Benutzer, Zeitlimits für langsame Verbindungen.
- Sicherheitsrelevante Ereignisse (Anmeldungen, Fehlversuche, Benutzeränderungen) stehen als JSON-Zeilen im Log, nie
  Passwörter.
- Eine Schicht wie Cloudflare Access davor bleibt sinnvoll als zweite Absicherung.

## Tests

```sh
npm test
```

## Entwicklung mit KI

Pier wurde mit Unterstützung von KI entwickelt (Claude Code von Anthropic). Der Betreuer entscheidet, was gebaut
wird, prüft jede Änderung im Browser, und die automatischen Tests laufen bei jedem Push. Behandle es wie jedes
junge Projekt: Lies die [Sicherheitshinweise](#sicherheit) und melde Probleme über die
[Sicherheitsrichtlinie](SECURITY.md) oder als Issue.
