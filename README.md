# ShopScout

Durchsucht mehrere Webshops gleichzeitig und vergleicht die Ergebnisse.

## Installation mit Docker Compose

Voraussetzungen: Git, Docker und Docker Compose v2.

```sh
git clone https://github.com/sittelle/ShopScout.git
cd ShopScout
docker compose up -d --build
docker compose exec shopscout cat /data/token
```

ShopScout läuft danach unter <http://127.0.0.1:8080>. Für die Anmeldung den ausgegebenen Zugriffsschlüssel verwenden und privat aufbewahren. Ein fertiges Image gibt es als `ghcr.io/sittelle/shopscout:latest`.

Daten und Schlüssel liegen unter `/data`. Damit sie erhalten bleiben, vor dem ersten Start eine `compose.override.yaml` anlegen:

```yaml
services:
  shopscout:
    volumes:
      - shopscout-data:/data
volumes:
  shopscout-data:
```

Aktualisieren mit `git pull --ff-only && docker compose up -d --build`.

Standardmäßig stehen die relevantesten Treffer oben. Bei gleicher Relevanz folgen günstigere Preise zuerst; Treffer ohne auswertbaren Preis stehen danach. Beträge werden ohne Währungsumrechnung verglichen.

## Konfiguration

Port und Adresse in einer `.env` neben `compose.yaml` festlegen. Standardmäßig ist ShopScout nur auf dem Host erreichbar. Für Fernzugriff VPN oder einen Reverse Proxy mit TLS verwenden.

```dotenv
BIND_ADDRESS=127.0.0.1
PORT=8080
```

Optionale Umgebungsvariablen am Container:

| Variable | Zweck |
| --- | --- |
| `SHOPSCOUT_TOKEN` | Eigener Zugriffsschlüssel (24–256 ASCII-Zeichen) statt `/data/token` |
| `SHOPSCOUT_PROXY` | Fester Proxy für Shopabrufe (`http://`, `https://` oder `socks5://`) |
| `SHOPSCOUT_AI_BASE_URL`, `SHOPSCOUT_AI_MODEL`, `SHOPSCOUT_AI_KEY` | OpenAI-kompatibler Endpunkt für die optionale KI-Prüfung |
| `SHOPSCOUT_HEADLESS=1` | Chromium ohne virtuellen Bildschirm starten |
| `SHOPSCOUT_FIREFOX=1` | Zurückgenommene Firefox-Erweiterung wieder einblenden |

## Offene Suchen

ShopScout speichert Suchtabs, letzte Ergebnisse, Filter und Suchverlauf im Browserprofil der jeweiligen App-Adresse. Sie bleiben bei einem Docker-Neustart und nach dem Schließen des Browsers erhalten. Bei knappem Speicher haben die Ergebnisse des aktiven Tabs Vorrang. Unterbrochene Suchen zeigen den letzten Zwischenstand. Prüfungen werden nicht automatisch wieder gestartet.

Nach dem Schließen eines Suchtabs kannst du ihn acht Sekunden lang mit **Rückgängig** wieder öffnen. Bei mehreren geschlossenen Tabs funktioniert das in umgekehrter Reihenfolge für bis zu zehn Tabs. **Abmelden** löscht die lokale Suchansicht samt Verlauf. Serverseitige Suchaufträge liegen unabhängig davon im Datenverzeichnis `/data`.

## Suchstatus und Preise

Die Shopliste im Suchstatus klappt nach dem letzten Shop automatisch ein. **Erneut suchen** wiederholt den abgeschickten Suchbegriff mit derselben Shopauswahl. **Erneut versuchen** fragt nach einem Fehler nur den betroffenen Shop ab. Die Wartezeiten der Shops gelten weiterhin.

**Pausieren** hält weitere Abfragen an. Bereits gesendete Anfragen können noch fertig werden. **Fortsetzen** setzt den laufenden Durchgang fort. **Abbrechen** erhält die bisherigen Treffer im Suchtab. Bei einem Suchauftrag bleiben der letzte Vergleichsstand und der Zeitplan erhalten. Pausen gelten für den laufenden Durchgang und überstehen keinen Neustart.

Preise erscheinen mit Dezimalkomma und zwei Nachkommastellen. Bei fehlender Währung verwendet ShopScout die Angabe unter **Shop bearbeiten → Manuelle Konfiguration → Währung**. Ohne Zuordnung erscheint ¤, bei fehlendem Betrag ein Strich. Es findet keine Umrechnung statt.

## Suchbegriffe, Verfeinerung und Artikelseiten

Suchbegriffe vergleicht ShopScout mit Artikelname, Marke, Hersteller, Farbe, Größe, Material und Artikelnummern aus der Trefferliste. **Alle Suchwörter** blendet Artikel aus, denen ein Begriff fehlt. Ohne diese Option erscheinen alle Ergebnisse der Shops.

**UND / ODER** neben der Ergebnissuche öffnet einen Editor für verschachtelte Gruppen. Du kannst dieselben Ausdrücke direkt in die Subsuche eingeben. Verwende Großbuchstaben für AND, OR, UND und ODER. Leerzeichen bedeuten UND. UND bindet stärker als ODER. Klammern legen fest, welche Begriffe zusammengehören.

- `TSG (Meta OR Evolution)` verlangt TSG und mindestens einen der beiden Modellnamen.
- `(TSG OR Pro-Tec) AND (schwarz OR blau)` kombiniert zwei unabhängige Gruppen.
- `TSG AND (Meta OR (Evolution AND blau))` verlangt die Farbe nur bei Evolution.

Du kannst bis zu fünf Klammerpaare ineinander verschachteln und 512 Zeichen verwenden. Die Bedingungen gelten ebenso für gespeicherte Aufträge. An die Shops geht weiterhin nur die Hauptsuche.

**In den Ergebnissen suchen** verfeinert die Treffer mit weiteren Begriffen. Dieselben Angaben und bereits geladene Beschreibungen werden durchsucht, der Shopname nicht. Mit **Artikelseiten durchsuchen** lädt ShopScout zusätzlich die Artikelseite. Das geschieht nur, wenn ein Artikel alle Suchbegriffe enthält, die übrigen Filter erfüllt und verfeinernde Begriffe noch fehlen. Aus anderen Gründen öffnet die Suche keine Artikelseiten, auch nicht bei fehlendem Preis oder fehlender Verfügbarkeit.

Suchaufträge laden Artikelseiten außerdem nur bei neuen Artikeln oder geändertem Preis. Kann eine Seite nicht geladen werden, versucht es der nächste Lauf erneut. Die Trefferzahl enthält nur Artikel, die ohne weiteren Seitenaufruf als passend erkannt wurden, sowie neu geprüfte Artikel. Ändern sich Suchkriterien, Shopauswahl oder Shopgruppe eines Auftrags, entfernt ShopScout dessen bisherige Meldungen.

## Outdoor Deutschland

[Bergfreunde.de als importierbare Shopvorlage](groups/outdoor-de.json) wird beim Start als eigene kuratierte Gruppe mit wöchentlichem Abgleich eingebunden. Für einen manuellen Import per URL verwende [die JSON-Quelle](https://raw.githubusercontent.com/sittelle/ShopScout/main/groups/outdoor-de.json).

Mit „Mammut Jacke“ kannst du die Suche testen. Bergfreunde leitet manche Begriffe wie „Kletterhelm“ direkt auf eine Kategorie weiter. Die Vorlage liest den aktuellen Preis aus der Produktliste und folgt dem Link zur nächsten Seite, standardmäßig bis zu drei Seiten. Bei „ab“ wird der Einstiegspreis erfasst. Für eine bestimmte Auswahl kannst du die gefilterte Kategorie unter **Aufträge → Seite überwachen** einfügen und die Vorschau prüfen.

## Shops in mehreren Gruppen

Unter **Shopgruppen → Shop hinzufügen** kannst du einen Shop manuell anlegen oder einen vorhandenen Shop auswählen, auch aus einer importierten oder synchronisierten Liste. Unter **Shopgruppen zuordnen** legst du beim Anlegen oder Bearbeiten weitere Gruppen fest. Alle Zuordnungen teilen die Konfiguration. Der Aktiv-Schalter gilt pro Gruppe. Entfernst du die ursprüngliche Zuordnung, bleibt die Konfiguration in den übrigen Gruppen erhalten. Bestehende, unabhängig angelegte Shops bleiben getrennt.

## Filterseiten überwachen

1. Füge die vollständige öffentliche HTTPS-Adresse einer Ergebnis- oder Kategorieseite direkt in das Suchfeld ein und wähle **Überwachen**. Alternativ öffnet **Seite überwachen** unter der Suche oder unter **Aufträge** denselben Dialog. Die Filter müssen in der URL enthalten sein. Alle Nutzer der Instanz sehen die Adresse.
2. ShopScout erkennt den Shop anhand der Domain. Bei mehreren passenden Zuordnungen wählst du die gewünschte Gruppe. Unter **Vorschau laden** prüfst du die Artikel und die Anzahl der geladenen Seiten. Es gelten die Artikelregeln und das Seitenlimit des Shops (standardmäßig drei Seiten). Für neue Aufträge muss die Vorschau mindestens einen Artikel enthalten.
3. Vergib einen Namen und wähle das Intervall (Vorgabe täglich). Optional kannst du Ergebnisse zusätzlich filtern. Die Vorschau dient beim Speichern als stiller erster Preisvergleich. Weitere Läufe melden neue Treffer und Preisänderungen über den zentral eingestellten Kanal. Eine andere URL erfordert eine neue Vorschau. Umbenennen erhält die Preise.

Alle Filterparameter bleiben beim Seitenabruf erhalten. Die Einstellung zur Artikelerkennung betrifft nur den Vergleich der einzelnen Produktlinks. Bei späteren manuellen Prüfungen öffnet ShopScout die überwachte Seite.

## Suchgruppen für Filterseiten

Unter **Suche → Neue Suchgruppe** wählst du bereits gespeicherte Seiten aus. Gib der Gruppe einen Namen und tippe auf **Speichern und suchen**. Die Auswahl der Shopgruppen enthält nun auch Suchgruppen und einzelne überwachte Seiten. Mit **Suchen** rufst du alle gewählten Filter-URLs gemeinsam ab. In der Ergebnisliste kannst du weiter filtern und sortieren. Ein manueller Abruf verändert keine Preisverläufe und verschickt keine Meldungen.

Suchgruppen verweisen auf die bestehenden Seitenaufträge. Ein Auftrag kann zu mehreren Gruppen gehören und behält seine eigenen Benachrichtigungskriterien. Standardmäßig bleiben die Intervalle unverändert. Ein neu gewähltes gemeinsames Intervall wird auf alle ausgewählten Seitenaufträge angewendet. Über **Gruppe bearbeiten** kannst du die Auswahl ändern oder die Gruppe entfernen. Die Seitenaufträge bleiben bestehen. Löschst du einen Seitenauftrag unter **Aufträge**, verschwindet er aus allen Suchgruppen. Leere Suchgruppen werden entfernt.

## Gespeicherte Suchen und Preisvergleich

Beim Speichern und Bearbeiten eines Auftrags kannst du die aktiven Filter und die Suche innerhalb der Ergebnisse unabhängig voneinander ein- oder ausschalten. Den Suchtext für die Ergebnisse kannst du im Auftrag ändern. Beim Öffnen der Suche gelten die ausgewählten Kriterien auch in der App.

Der erste erfolgreiche Durchlauf je Shop legt ohne Meldung die Vergleichspreise fest. Danach melden App oder Telegram neue Artikel und Preisänderungen, sofern der Treffer aktuell die gewählten Kriterien erfüllt. Änderungen an Titel oder Verfügbarkeit allein lösen keine Meldung aus. Neue Artikel ohne erkennbaren Preis werden ebenfalls einmal gemeldet, außer ein Preisfilter ist gesetzt. Wird der Preis später bekannt, folgt eine weitere Meldung. Fehlt vorübergehend der Preis, bleibt der letzte bekannte Wert erhalten. Bei Aufträgen aus älteren Versionen übernimmt der erste Lauf vorhandene Artikel ohne Preis still.

ShopScout speichert die Preise je Auftrag und Shop in SQLite und übernimmt vorhandene Vergleichsdaten automatisch. Für wechselnde Produktlinks nutzt der Vergleich die Shop-Artikelnummer (SKU) aus dem Suchergebnis. Erkannte Größen, Farben und Materialien bleiben getrennt. Standardmäßig zählt kein URL-Parameter für den Artikelvergleich. Unter „Artikelvergleich für Suchaufträge“ kannst du pro Shop die Namen identifizierender Parameter eintragen, etwa `id, variant`. Deren Werte zählen auch bei identischer SKU. Die Einstellung bleibt bei der Synchronisierung erhalten. Bei fehlender oder mehrdeutiger SKU gilt der bereinigte Produktlink. Der anklickbare Link behält weitere Parameter, abgesehen von nicht ausgewählten Shopify-Suchparametern wie `_sid`, `_pos` und `_ss`. Widersprechen sich ältere Preise für denselben bereinigten Link, setzt der nächste bekannte Preis einmalig still den Vergleichswert. Unter „Artikelvergleich für Suchaufträge“ lässt sich pro Shop lokal „Nur Produktlink“ wählen, etwa bei mehrfach vergebenen Artikelnummern. Die Einstellung bleibt beim Synchronisieren erhalten. Durch die frühere Begrenzung auf 300 Artikel je Shop können bereits vergessene URLs einmalig als neu erscheinen. Beim Löschen eines Auftrags werden seine Vergleichsdaten entfernt.

## Offene Shopprüfungen

Über das Zwischenablage-Symbol im Prüffenster kopierst du die Diagnose als JSON. Sie unterscheidet den ursprünglichen Suchabruf, den Aufruf im Prüffenster und die Anfrage deines Geräts an ShopScout. Dein Gerät ruft den Shop im Servermodus nicht selbst auf. Beim Kopieren liest ShopScout den aktuellen Stand aus dem Serverbrowser, ohne den Shop erneut aufzurufen. Wenn du nach der Prüfung bereits Treffer im Browser siehst, kannst du vor **Suche fortsetzen** nochmals kopieren.

Die Diagnose enthält ausgewählte Header, HTTP-Status und Zeitpunkt der erfassten Seitenaufrufe sowie bei Chromium die Fenstergröße. Sie zeigt an, ob der User-Agent „ShopScout“ enthält. Für Cookies werden die Namen der gesendeten und gesetzten Cookies sowie die gespeicherten und aktuellen Cookie-Metadaten des Shops aufgeführt. Unter `changesSinceSave` steht der Vergleich zur gespeicherten Sitzung, unter `changesSinceOpen` der Vergleich zum ersten erfassten Stand im Prüffenster. Ohne Vergleichsbasis steht dort `null`. „Geändert“ bezieht sich auf den Cookie-Wert. „Gelöscht“ bedeutet, dass das Cookie fehlt, etwa weil es abgelaufen ist. Pro Liste erscheinen bis zu 40 Einträge. Die Zähler berücksichtigen alle Cookies. Cookie-Werte, Zugangsschlüssel, Suchwerte und Seiteninhalte werden ausgelassen. Prüfe den Bericht vor dem Teilen, da Shopdomain und Browserkennung enthalten sind. Für ältere Prüfungen kann die ursprüngliche Aufzeichnung fehlen.

Im Abschnitt `compatibility` zählen `blocked` die von ShopScout gestoppten Anfragen, `networkFailures` andere Ladefehler und `httpErrors` Antworten ab HTTP 400. `javascriptErrors` enthält unbehandelte Ausnahmen nach Typ. `consoleErrors` zählt separat alle Fehlermeldungen der Konsole und kann dieselben Ereignisse enthalten. Die Zähler gelten jeweils seit dem Öffnen des Browsertabs. Sie enthalten keine Fehlertexte oder Ressourcenadressen. Ein blockiertes Bild allein belegt keine Ursache für eine Prüfung.

Braucht ein Shop eine manuelle Bestätigung, läuft die Suche bei den übrigen Shops weiter. Auf allen Seiten zeigt ShopScout offene Prüfungen an. Bei mehreren Einträgen kannst du Shop und Suchbegriff auswählen. Mit **Öffnen** startest du die Prüfung im Serverbrowser. **Suche fortsetzen** übernimmt die Ergebnisse, × überspringt die Prüfung.

Nach einer gelösten Prüfung testet ShopScout die übrigen offenen Prüfungen desselben Shops automatisch erneut. Ist keine Bestätigung mehr nötig, übernimmt ShopScout die Ergebnisse und entfernt den Eintrag. Andernfalls bleibt die Prüfung offen.

Offene Suchtabs behalten die Prüfungen im selben Browser. Bei Suchaufträgen speichert der Server die Prüfungen des letzten Laufs für alle Nutzer. Sobald ein neuer Lauf beginnt, verfallen die bisherigen Prüfungen dieses Auftrags. Die Vergleichsdaten der übersprungenen Shops bleiben erhalten. Nach einer Bestätigung verarbeitet ShopScout nur den betroffenen Shop und behält den Zeitplan bei.

## Telegram für Suchaufträge

Unter **Einstellungen** gilt ein gemeinsamer Bot und Chat für alle Nutzer dieser Instanz.

1. Bot-Token von @BotFather eintragen. Ein gespeicherter Token bleibt bei leerem Feld erhalten.
2. Im gewünschten Chat dem Bot `/start` senden und **Chat-ID erkennen** wählen. ShopScout prüft bis zu 100 ausstehende Updates auf `/start` oder `/shopscout` aus den letzten 15 Minuten. Bei mehreren Treffern den Chat auswählen. Bei aktivem Webhook oder anderweitig abgeholten Nachrichten die Chat-ID direkt eingeben.
3. Mit **Testnachricht senden** den Empfänger prüfen. Erst **Für alle Aufträge speichern** schaltet bestehende und neue Suchaufträge um.

Bis zum zentralen Speichern bleiben frühere Einzelziele aktiv. Gibt es genau ein bisheriges Ziel, kann es übernommen werden. **Telegram entfernen** löscht die gespeicherten Ziele. Ohne Telegram oder bei Sendefehlern erscheinen Meldungen in der App. Der Bot-Token liegt in der Serverdatenbank unter `/data` und wird beim Laden der Einstellungen nicht zurückgegeben.

## Livebild des Server-Browsers

Beim Öffnen einer Prüfung oder Diagnose passt ShopScout die Browseransicht an den verfügbaren Platz im Dialog an. Die App sendet dafür Breite und Höhe in CSS-Pixeln. Die Größe bleibt während der Sitzung stabil. Bei einer laufenden Suche bleibt der Tab offen. Ohne Größenangaben und für Hintergrundsuchen gelten 1024 × 768 Pixel. Chromium verwendet seinen eigenen User-Agent.

## Verzögert geladene Produktkarten

Unter **Shop bearbeiten → Manuelle Konfiguration** kann ein CSS-Selektor für Produktbereiche zum Nachladen angegeben werden. Chromium scrollt diese Bereiche nacheinander ins Sichtfeld und wartet auf die Nachladung. Pro Seite werden höchstens 40 Bereiche berücksichtigt; bei mehr Bereichen wird das Ergebnis als unvollständig markiert. Diese Option gilt für die Server-Browsersuche und benötigt den Suchmodus Automatisch oder Browser.

## Container-Voraussetzungen

- Chromium startet mit Sandbox. Blockiert der Docker-Host sie, das [seccomp-Profil von Playwright](https://github.com/microsoft/playwright/blob/main/utils/docker/seccomp_profile.json) lokal speichern und per `security_opt: ["seccomp=./seccomp_profile.json"]` einbinden.
- Der Container läuft schreibgeschützt. Xvfb braucht ein kleines tmpfs unter `/tmp`, das `compose.yaml` bereits einträgt. Ohne tmpfs läuft Chromium headless.
- Bei Startproblemen `docker compose up` ohne `-d` ausführen oder `docker compose logs shopscout` prüfen.

## Entwicklung

Mit Node.js 24: `npm ci`, `npm test`, `npm run build`, `npm start`. Für Browsertests `CHROMIUM_PATH` auf eine Chromium-Installation setzen.
